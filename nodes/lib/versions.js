'use strict';
// Version store (#109, S1/S4, D1/D2): on every deploy (`flows:started`) each dashboard (a tessera-base, its
// pages and the widgets on those pages: config only) is saved as a version in
// <userDir>/tessera-versions/<dashboard id>/<version id>.json, unless it is identical to its latest version.
// Writes are atomic (temp file + rename), ids are a strict whitelist (never a path) and every write goes through
// one queue, so a snapshot, its pruning and a rename never race.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FOLDER = 'tessera-versions';
const DEFAULT_MAX = 50;
const NAME_MAX = 80;
// A dashboard id is a folder name: no leading dot (so no `..`), no / or \. Node-RED ids are normally hex.
const APP_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/;
// A version id is its creation time in ms, zero padded: sorting the names sorts the versions.
const ID_RE = /^\d{15}$/;
const FILE_RE = /^(\d{15})\.json$/;

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** `tessera: { versionsMax: <n> }` in settings.js, 50 otherwise. */
function maxVersions(settings) {
  const v = settings && settings.tessera && Number(settings.tessera.versionsMax);
  return Number.isFinite(v) && v >= 1 ? Math.floor(v) : DEFAULT_MAX;
}

function root(settings) {
  if (!settings || !settings.userDir) throw httpError(500, 'settings.userDir is not set: no place for the versions');
  return path.join(settings.userDir, FOLDER);
}

const checkApp = (raw) => {
  if (!APP_RE.test(String(raw))) throw httpError(400, `invalid dashboard id "${raw}"`);
  return String(raw);
};
const checkId = (raw) => {
  if (!ID_RE.test(String(raw))) throw httpError(400, `invalid version id "${raw}"`);
  return String(raw);
};

/** The version ids of a dashboard, newest first. */
async function ids(dir) {
  try {
    return (await fs.promises.readdir(dir))
      .map((f) => (FILE_RE.exec(f) || [])[1])
      .filter(Boolean)
      .sort()
      .reverse();
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

const readVersion = async (dir, id) => JSON.parse(await fs.promises.readFile(path.join(dir, `${id}.json`), 'utf8'));

async function writeAtomic(file, text) {
  const tmp = path.join(path.dirname(file), `.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
  try {
    await fs.promises.writeFile(tmp, text, { flag: 'wx' });
    await fs.promises.rename(tmp, file);
  } catch (err) {
    await fs.promises.unlink(tmp).catch(() => {});
    throw err;
  }
}

// Same content, same hash, whatever the order of the nodes or of their keys.
const canon = (v) =>
  Array.isArray(v)
    ? v.map(canon)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, canon(v[k])]),
        )
      : v;
const hashOf = (nodes) =>
  crypto
    .createHash('sha256')
    .update(JSON.stringify(canon([...nodes].sort((a, b) => (a.id < b.id ? -1 : 1)))))
    .digest('hex');

// Config only: `wires` are not part of a dashboard (restoring never rewires), credentials are never stored
// (a deployed flow config has none; dropped anyway).
const strip = ({ wires, credentials, ...node }) => node;

/**
 * Every dashboard of a deployed config: Map(base id -> nodes), the base then its pages then its widgets.
 * A widget is a tessera-* node (or an extension widget type that registered in the hub) whose `page` is a page
 * of the dashboard. shortcut: an extension type whose package is not loaded at deploy time is not recognised
 * and so not stored, upgrade by listing the types in the snapshot if that bites.
 */
function collect(flows, isWidgetType) {
  const out = new Map();
  for (const base of flows.filter((n) => n && n.type === 'tessera-base')) {
    const pages = flows.filter((n) => n.type === 'tessera-page' && n.base === base.id);
    const pageIds = new Set(pages.map((p) => p.id));
    const widgets = flows.filter((n) => pageIds.has(n.page) && isWidgetType(n.type));
    out.set(base.id, [base, ...pages, ...widgets].map(strip));
  }
  return out;
}

const countsOf = (nodes) => ({
  pages: nodes.filter((n) => n.type === 'tessera-page').length,
  widgets: nodes.filter((n) => n.type !== 'tessera-base' && n.type !== 'tessera-page').length,
});

const summary = (v) => ({ id: v.id, time: v.time, name: v.name || '', counts: v.counts });

/** Save `nodes` as a new version of the dashboard unless its latest one has the same content; then prune. */
async function snapshot(settings, appId, nodes, warn = () => {}) {
  const dir = path.join(root(settings), checkApp(appId));
  await fs.promises.mkdir(dir, { recursive: true });
  const all = await ids(dir);
  const hash = hashOf(nodes);
  const latest = all[0] ? await readVersion(dir, all[0]).catch(() => null) : null;
  if (latest && latest.hash === hash) return null;

  // Never older than the latest version, so the id order is the creation order even within one millisecond.
  const ms = Math.max(Date.now(), all[0] ? Number(all[0]) + 1 : 0);
  const id = String(ms).padStart(15, '0');
  await writeAtomic(
    path.join(dir, `${id}.json`),
    JSON.stringify({ id, time: new Date(ms).toISOString(), name: '', hash, counts: countsOf(nodes), nodes }),
  );

  // Retention (D2): at most `versionsMax` unnamed versions. A named version is one the author chose to keep:
  // it is never pruned and does not count towards the limit.
  const max = maxVersions(settings);
  if (all.length + 1 > max) {
    // shortcut: reads every file to see its name (a version is a few KB and this runs only once the limit is
    // reached); the name lives only inside the file, so an index would be new state, upgrade if dashboards get huge.
    const unnamed = [];
    for (const old of [id, ...all]) {
      const v = await readVersion(dir, old).catch(() => null);
      if (v && !v.name) unnamed.push(old);
    }
    for (const old of unnamed.slice(max))
      await fs.promises
        .unlink(path.join(dir, `${old}.json`))
        .catch((err) => warn(`[tessera] could not prune version ${old} of dashboard ${appId}: ${err.message}`));
  }
  return id;
}

/** `name` for a human: trimmed, up to NAME_MAX characters, no control characters; empty clears it. */
function checkName(raw) {
  if (typeof raw !== 'string') throw httpError(400, 'name must be a string');
  const name = raw.trim();
  if (name.length > NAME_MAX) throw httpError(400, `name too long: up to ${NAME_MAX} characters`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) throw httpError(400, 'name must not contain control characters');
  return name;
}

function fail(RED, res, err) {
  const status = Number(err && err.status) || 500;
  if (status === 500 && RED.log && RED.log.error) RED.log.error(`[tessera] versions: ${err.message}`);
  res.status(status).json({ error: err.message });
}

/**
 * Subscribe to deploys and mount the admin endpoints. Called once by the hub (one per runtime, whatever the
 * number of node sets that load).
 */
function init(RED, hub) {
  let queue = Promise.resolve();
  const enqueue = (fn) => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };
  const isWidgetType = (t) => (typeof t === 'string' && t.startsWith('tessera-')) || hub.extensions.has(t);

  if (RED.events && RED.events.on)
    RED.events.on('flows:started', (ev) => {
      const flows = ev && ev.config && ev.config.flows;
      if (!Array.isArray(flows)) return;
      for (const [appId, nodes] of collect(flows, isWidgetType)) {
        if (!APP_RE.test(appId)) {
          RED.log.warn(`[tessera] no versions for dashboard "${appId}": its id is not a safe folder name`);
          continue;
        }
        enqueue(() => snapshot(RED.settings, appId, nodes, (m) => RED.log.warn(m))).catch((err) =>
          RED.log.warn(`[tessera] could not save a version of dashboard ${appId}: ${err.message}`),
        );
      }
    });

  // Reads wait for the snapshots already queued, so a list after a deploy includes it.
  const handler =
    (fn, { queued = false } = {}) =>
    (req, res) =>
      Promise.resolve()
        .then(() => (queued ? enqueue(() => fn(req, res)) : queue.then(() => fn(req, res))))
        .catch((err) => fail(RED, res, err));

  const read = RED.auth.needsPermission('flows.read');
  const write = RED.auth.needsPermission('flows.write');
  const dirOf = (req) => path.join(root(RED.settings), checkApp(req.params.app));
  const load = async (req) => {
    const dir = dirOf(req);
    const id = checkId(req.params.id);
    try {
      return { dir, version: await readVersion(dir, id) };
    } catch (err) {
      if (err.code === 'ENOENT') throw httpError(404, `no such version "${id}"`);
      throw err;
    }
  };

  RED.httpAdmin.get(
    '/tessera/versions/:app',
    read,
    handler(async (req, res) => {
      const dir = dirOf(req);
      const out = [];
      for (const id of await ids(dir)) {
        const v = await readVersion(dir, id).catch(() => null);
        if (v) out.push(summary(v));
      }
      res.json(out);
    }),
  );
  RED.httpAdmin.get(
    '/tessera/versions/:app/:id',
    read,
    handler(async (req, res) => {
      const { version } = await load(req);
      res.json({ ...summary(version), nodes: version.nodes });
    }),
  );
  RED.httpAdmin.post(
    '/tessera/versions/:app/:id/name',
    write,
    handler(
      async (req, res) => {
        const name = checkName(req.body && req.body.name);
        const { dir, version } = await load(req);
        version.name = name;
        await writeAtomic(path.join(dir, `${version.id}.json`), JSON.stringify(version));
        res.json(summary(version));
      },
      { queued: true },
    ),
  );
}

module.exports = { init, collect };
