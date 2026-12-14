'use strict';
// Audit log (#301): who changed which widget, page or dashboard setting, with before/after. Traceability only: an
// append-only file, no hash chain, not a validated system (#318).
// Who: Node-RED calls log.audit({ event: 'flows.set' }, req) with req.user and req.ip for every POST /flows (editor,
// builder Apply & deploy, MCP server), inside its flows mutex and before the `flows:started` of that deploy. A log
// handler keeps it (60 s at most: a rejected deploy never starts flows); the next `flows:started` takes it and compares
// every dashboard with the previous state. The single-flow Admin API (flow.add / flow.update / flow.remove) is audited
// only when it worked, just before its `flows:started` (setFlows does not await start: Node-RED 4 and 5); it replaces
// an older flows.set, and the api.error of a rejected POST /flows (409) drops its flows.set.
// Where: <userDir>/tessera-audit/YYYY-MM-DD.jsonl (UTC day, one JSON object per line, owner-only), and the last state
// in state.json so a change made while Node-RED was stopped is logged at start. An entry that fails to append waits in
// memory and is written before the next one; state.json follows only what was written (#351). Settings: tessera.audit
// { enabled (true), days (365) }.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { fileCsv } = require('./shared/csvExport');

const FOLDER = 'tessera-audit';
const DEFAULT_DAYS = 365;
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;
// Canvas placement and wiring, not part of a dashboard; credentials are never kept (a deployed config has none).
const IGNORED = new Set(['x', 'y', 'z', 'g', 'wires', 'credentials']);
const SECRET_KEY = /pass(word)?|secret|token|api[-_]?key|credential|auth/i;
const URL_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)([^\s/@]+)@/gi;
const URL_PARAM = /([?&])([^=&#\s]+)=([^&#\s]*)/g;
const REDACTED = '[redacted]';
const HASHED = /\[redacted:[0-9a-f]{16}\]/g;
const MAX_BACKLOG = 1000; // entries kept in memory while the audit folder cannot be written
const PENDING_TTL = 60000; // a flows.set older than this was rejected (409): it is not the author of a later start

function settingsOf(settings, warn) {
  const a = (settings && settings.tessera && settings.tessera.audit) || {};
  const days = Number(a.days);
  const ok = Number.isFinite(days) && days >= 1;
  if (a.days !== undefined && !ok)
    warn(
      `[tessera] audit log: tessera.audit.days must be a number >= 1 (got ${JSON.stringify(a.days)}), using ${DEFAULT_DAYS}`,
    );
  // capped: a date ~1e8 days back is out of range (toISOString throws); 100 000 days is 'for ever'
  return { enabled: a.enabled !== false, days: ok ? Math.min(Math.floor(days), 100000) : DEFAULT_DAYS };
}

/**
 * A copy without secrets: secret-like keys at any depth, the user:password part of URLs and secret-like query
 * parameters, each replaced by `mark(value)`. The state keeps a salted hash there (so a changed secret is a change),
 * the entries get `[redacted]` (see `show`).
 */
function redact(v, mark) {
  if (typeof v === 'string')
    return v
      .replace(URL_USERINFO, (_m, scheme, info) => `${scheme}${mark(info)}@`)
      .replace(URL_PARAM, (m, sep, k, x) => (SECRET_KEY.test(k) ? `${sep}${k}=${mark(x)}` : m));
  if (Array.isArray(v)) return v.map((x) => redact(x, mark));
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_KEY.test(k) ? mark(x) : redact(x, mark)]));
  return v;
}

/** What an entry shows: the hashes of the state never reach a day file. */
const show = (v) => JSON.parse(JSON.stringify(v).replace(HASHED, REDACTED));

const clean = (node, mark) => redact(Object.fromEntries(Object.entries(node).filter(([k]) => !IGNORED.has(k))), mark);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const nameOf = (n) => n.name || n.label || n.title || '';

/** `{ id: { dashboard, node } }` for every node of every dashboard, cleaned. */
function stateOf(dashboards, mark) {
  const out = {};
  for (const [dashboard, nodes] of dashboards) for (const n of nodes) out[n.id] = { dashboard, node: clean(n, mark) };
  return out;
}

/** added / changed / removed, in the order of the new config then the removed ones; only the keys that differ. */
function diff(prev, next) {
  const changes = [];
  const row = (d, n, action, before, after) => ({
    dashboard: d,
    id: n.id,
    type: n.type,
    name: nameOf(n),
    action,
    before,
    after,
  });
  for (const [id, { dashboard, node }] of Object.entries(next)) {
    const old = prev[id];
    if (!old) {
      changes.push(row(dashboard, node, 'added', null, node));
      continue;
    }
    const before = {};
    const after = {};
    for (const k of new Set([...Object.keys(old.node), ...Object.keys(node)]))
      if (!same(old.node[k], node[k])) {
        before[k] = k in old.node ? old.node[k] : null;
        after[k] = k in node ? node[k] : null;
      }
    if (Object.keys(after).length) changes.push(row(dashboard, node, 'changed', before, after));
  }
  for (const [id, { dashboard, node }] of Object.entries(prev))
    if (!next[id]) changes.push(row(dashboard, node, 'removed', node, null));
  return changes;
}

// Viewer (#303): GET /tessera/audit, one flat row per change or alarm action, for JSON and CSV alike.
const COLUMNS = [
  'time',
  'kind',
  'action',
  'user',
  'ip',
  'source',
  'deploy',
  'dashboard',
  'node',
  'type',
  'name',
  'alarm',
  'before',
  'after',
  'reason',
  'until',
];
const JSON_ROWS = 500; // what the editor dialog shows; narrow the filters or export the CSV for more
// shortcut: a CSV of more rows is cut there (each row is read into memory), stream the files if logs ever get that big
const CSV_ROWS = 100000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

/** The query of GET /tessera/audit, checked: from/to dates, user, kind, target, format. */
function filtersOf(q) {
  const str = (k, max = 200) => {
    const v = q[k];
    if (v === undefined || v === '') return '';
    if (typeof v !== 'string') throw badRequest(`${k} must be a string`);
    if (v.length > max) throw badRequest(`${k} is too long`);
    return v;
  };
  const date = (k) => {
    const v = str(k);
    if (v && !(DATE.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v)))
      throw badRequest(`${k} must be a date YYYY-MM-DD`);
    return v;
  };
  const f = {
    from: date('from'),
    to: date('to'),
    user: str('user').toLowerCase(),
    kind: str('kind'),
    target: str('target').toLowerCase(),
    format: str('format') || 'json',
  };
  if (f.from && f.to && f.from > f.to) throw badRequest('from is after to');
  if (f.kind && f.kind !== 'config' && f.kind !== 'alarm') throw badRequest('kind must be config or alarm');
  if (f.format !== 'json' && f.format !== 'csv') throw badRequest('format must be json or csv');
  return f;
}

/** The rows of one entry that pass the filters (an entry of another kind, or unknown, has none). */
function rowsOf(e, f, pageNow = () => null) {
  if (!e || typeof e !== 'object' || (f.kind && e.kind !== f.kind)) return [];
  const user = e.user && e.user.name != null ? String(e.user.name) : null;
  if (f.user && !(f.user === '-' ? user === null : user && user.toLowerCase().includes(f.user))) return [];
  const has = (...vs) => !f.target || vs.some((v) => v != null && String(v).toLowerCase().includes(f.target));
  const row = (r) => Object.fromEntries(COLUMNS.map((k) => [k, r[k] === undefined ? null : r[k]]));
  const common = { time: e.time, kind: e.kind, action: e.action, user, ip: e.ip };
  if (e.kind === 'alarm') {
    if (!has(e.node, e.alarm, e.text)) return [];
    const until = Number.isFinite(e.until) ? new Date(e.until).toISOString() : null;
    return [row({ ...common, node: e.node, name: e.text, alarm: e.alarm, reason: e.reason, until })];
  }
  if (e.kind !== 'config' || !Array.isArray(e.changes)) return [];
  // a change keeps only the keys that differ: a widget edit that did not move it has its page in the current state
  const pageOf = (v) => v && v.page;
  return e.changes
    .filter((c) => c && has(c.dashboard, c.id, c.name, pageOf(c.before), pageOf(c.after), pageNow(c.id)))
    .map((c) => row({ ...common, ...c, source: e.source, deploy: e.deploy, node: c.id }));
}

/** The rows of the day files from..to, newest first (files by day, lines from the last), up to `max` + 1. */
async function readRows(dir, f, max, pageNow) {
  const days = (await fs.promises.readdir(dir).catch(() => []))
    .map((n) => DAY_FILE.exec(n))
    .filter((m) => m && (!f.from || m[1] >= f.from) && (!f.to || m[1] <= f.to))
    .map((m) => m[0])
    .sort()
    .reverse();
  const rows = [];
  for (const name of days) {
    const text = await fs.promises.readFile(path.join(dir, name), 'utf8').catch(() => '');
    const lines = text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i]) continue;
      let e;
      try {
        e = JSON.parse(lines[i]);
      } catch {
        continue; // a torn or edited line: the others are still readable
      }
      rows.push(...rowsOf(e, f, pageNow));
      if (rows.length > max) return rows.slice(0, max + 1);
    }
  }
  return rows;
}

const cell = (v) => (v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

const userOf = (u) => {
  const name = u && (u.username || u.name || u.id);
  return name ? { name: String(name) } : null;
};

/**
 * Hook Node-RED's audit log and deploys, apply retention, and return `audit(entry)`: appends one entry (with its
 * `time`) for any part of Tessera (#302 alarm acknowledgements). `audit.idle()` resolves when every write is done.
 */
function init(RED, { collect, isWidgetType }) {
  const cfg = settingsOf(RED.settings, (m) => RED.log.warn(m));
  let queue = Promise.resolve();
  const enqueue = (fn) => {
    const run = queue.then(fn);
    queue = run.catch((err) => RED.log.warn(`[tessera] audit log: ${err.message}`));
    return run;
  };
  const dir = () => {
    if (!RED.settings || !RED.settings.userDir)
      throw new Error('settings.userDir is not set: no place for the audit log');
    return path.join(RED.settings.userDir, FOLDER);
  };

  let lastPrune = '';
  async function prune(today) {
    if (lastPrune === today) return;
    lastPrune = today;
    const oldest = new Date(Date.parse(today) - (cfg.days - 1) * 86400000).toISOString().slice(0, 10);
    for (const f of await fs.promises.readdir(dir()).catch(() => [])) {
      const m = DAY_FILE.exec(f);
      if (m && m[1] < oldest)
        await fs.promises
          .unlink(path.join(dir(), f))
          .catch((err) => RED.log.warn(`[tessera] audit log: could not remove ${f}: ${err.message}`));
    }
  }

  // Entries not written yet, oldest first (#351): an append that fails (disk full, EACCES, no userDir) keeps its entry,
  // with its own time, and every later write starts with it. In memory only: lost on a restart.
  const backlog = [];
  let unsaved = null; // the state to write to state.json once the backlog is written
  function keep(entry) {
    if (backlog.length >= MAX_BACKLOG) {
      const lost = backlog.shift();
      RED.log.warn(`[tessera] audit log: ${MAX_BACKLOG} entries could not be written, dropped the one of ${lost.time}`);
    }
    backlog.push({ time: new Date().toISOString(), ...entry });
  }
  async function flush() {
    if (!backlog.length && !unsaved) return;
    await fs.promises.mkdir(dir(), { recursive: true, mode: 0o700 });
    while (backlog.length) {
      await prune(new Date().toISOString().slice(0, 10));
      const e = backlog[0];
      await fs.promises.appendFile(path.join(dir(), `${e.time.slice(0, 10)}.jsonl`), JSON.stringify(e) + '\n', {
        mode: 0o600,
      });
      backlog.shift();
    }
    if (unsaved) {
      await saveState(unsaved);
      unsaved = null;
    }
  }

  const audit = (entry) =>
    cfg.enabled
      ? enqueue(() => {
          keep(entry);
          return flush();
        })
      : Promise.resolve();
  audit.idle = () => queue;
  let pageNow = () => null; // the page of a widget in the last state seen, once there is one

  // #303: only editor users who may deploy read it (user names and IPs are personal data)
  if (RED.httpAdmin && RED.auth)
    RED.httpAdmin.get('/tessera/audit', RED.auth.needsPermission('flows.write'), async (req, res) => {
      try {
        const f = filtersOf(req.query || {});
        await queue; // entries queued before this request are listed
        const max = f.format === 'csv' ? CSV_ROWS : JSON_ROWS;
        const rows = cfg.enabled ? await readRows(dir(), f, max, pageNow) : []; // off: an empty list, or a CSV of the header
        const truncated = rows.length > max;
        if (truncated) rows.length = max;
        if (f.format === 'json') return res.json({ enabled: cfg.enabled, rows, truncated });
        const name = `tessera-audit-${f.from || 'start'}-${f.to || 'now'}.csv`;
        res.set({
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${name}"`,
          'X-Tessera-Truncated': String(truncated), // the newest CSV_ROWS only: the dialog says so
        });
        res.send(
          '﻿' +
            fileCsv(
              COLUMNS,
              rows.map((r) => COLUMNS.map((k) => cell(r[k]))),
            ),
        );
      } catch (err) {
        const status = err.status || 500;
        if (status === 500) RED.log.warn(`[tessera] audit log viewer: ${err.message}`);
        res.status(status).json({ error: err.message });
      }
    });

  if (!cfg.enabled) return audit;

  const stateFile = () => path.join(dir(), 'state.json');
  async function saveState(state) {
    const tmp = path.join(dir(), `.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
    try {
      await fs.promises.writeFile(tmp, JSON.stringify({ salt, nodes: state }), { flag: 'wx', mode: 0o600 });
      await fs.promises.rename(tmp, stateFile());
    } catch (err) {
      await fs.promises.unlink(tmp).catch(() => {});
      throw err;
    }
  }

  let prev = null; // the last state; null until read from state.json or until the first flows:started
  pageNow = (id) => (prev && prev[id] && prev[id].node.page) || null;
  let started = false;
  let salt = crypto.randomBytes(32).toString('hex'); // per install, persisted in state.json
  // A secret in the state is a salted hash (HMAC-SHA256 of its JSON, 16 hex): changing it is a change, the value is
  // not recoverable and the hash never leaves state.json.
  const mark = (v) =>
    `[redacted:${crypto.createHmac('sha256', salt).update(JSON.stringify(v)).digest('hex').slice(0, 16)}]`;
  let pending = null; // the flows.set waiting for its flows:started
  const handler = new EventEmitter();
  handler.on('log', (msg) => {
    if (!msg) return;
    const who = (deploy) => ({ user: userOf(msg.user), ip: msg.ip || null, deploy, path: msg.path, at: Date.now() });
    if (msg.event === 'flows.set') pending = who(msg.type || null);
    else if (/^flow\.(add|update|remove)$/.test(msg.event) && !msg.error) pending = who(msg.event);
    else if (msg.event === 'api.error' && pending && msg.path === pending.path) pending = null; // e.g. a 409 deploy
  });
  if (RED.log && RED.log.addHandler) RED.log.addHandler(handler);

  if (RED.events && RED.events.on)
    RED.events.on('flows:started', (ev) => {
      const flows = ev && ev.config && ev.config.flows;
      if (!Array.isArray(flows)) return;
      const who = pending && Date.now() - pending.at < PENDING_TTL ? pending : null;
      pending = null;
      enqueue(async () => {
        const next = stateOf(collect(flows, isWidgetType), mark);
        const first = !started;
        started = true;
        if (prev === null) prev = next; // no earlier state: this start is the baseline, nothing to log
        const changes = diff(prev, next);
        prev = next; // the changes are in the backlog now: the next deploy must not take them again
        unsaved = next;
        if (changes.length)
          keep({
            kind: 'config',
            source: first ? 'start' : 'deploy',
            deploy: who ? who.deploy : null,
            user: who ? who.user : null,
            ip: who ? who.ip : null,
            changes: show(changes),
          });
        await flush();
      });
    });

  // Earlier state (and salt) from state.json, then retention: at start too, not only when something is written.
  // shortcut: a state.json from before salts has `[redacted]` for secrets, so each secret shows as changed once on
  // the first start after the upgrade; non-secret keys are compared as before.
  enqueue(async () => {
    try {
      const st = JSON.parse(await fs.promises.readFile(stateFile(), 'utf8'));
      if (typeof st.salt === 'string' && st.salt) salt = st.salt;
      prev = st.nodes || {};
    } catch (err) {
      if (err.code !== 'ENOENT')
        RED.log.warn(`[tessera] audit log: state.json unreadable, starting over: ${err.message}`);
    }
    await prune(new Date().toISOString().slice(0, 10));
  });
  return audit;
}

module.exports = { init };
