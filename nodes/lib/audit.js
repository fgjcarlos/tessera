'use strict';
// Audit log (#301): who changed which widget, page or dashboard setting, with before/after. Traceability only: an
// append-only file, no hash chain, not a validated system (#318).
// Who: Node-RED calls log.audit({ event: 'flows.set' }, req) with req.user and req.ip for every POST /flows (editor,
// builder Apply & deploy, MCP server), inside its flows mutex and before the `flows:started` of that deploy. A log
// handler keeps it; the next `flows:started` takes it and compares every dashboard with the previous state.
// Where: <userDir>/tessera-audit/YYYY-MM-DD.jsonl (UTC day, one JSON object per line, owner-only), and the last state
// in state.json so a change made while Node-RED was stopped is logged at start. Settings: tessera.audit
// { enabled (true), days (365) }.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const FOLDER = 'tessera-audit';
const DEFAULT_DAYS = 365;
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;
// Canvas placement and wiring, not part of a dashboard; credentials are never kept (a deployed config has none).
const IGNORED = new Set(['x', 'y', 'z', 'g', 'wires', 'credentials']);
const SECRET_KEY = /pass(word)?|secret|token|api[-_]?key|credential|auth/i;
const URL_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi;
const REDACTED = '[redacted]';

function settingsOf(settings) {
  const a = (settings && settings.tessera && settings.tessera.audit) || {};
  const days = Number(a.days);
  return { enabled: a.enabled !== false, days: Number.isFinite(days) && days >= 1 ? Math.floor(days) : DEFAULT_DAYS };
}

/** A copy without secrets: secret-like keys at any depth and the user:password part of URLs in strings. */
function redact(v) {
  if (typeof v === 'string') return v.replace(URL_USERINFO, `$1${REDACTED}@`);
  if (Array.isArray(v)) return v.map(redact);
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_KEY.test(k) ? REDACTED : redact(x)]));
  return v;
}

const clean = (node) => redact(Object.fromEntries(Object.entries(node).filter(([k]) => !IGNORED.has(k))));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const nameOf = (n) => n.name || n.label || n.title || '';

/** `{ id: { dashboard, node } }` for every node of every dashboard, cleaned. */
function stateOf(dashboards) {
  const out = {};
  for (const [dashboard, nodes] of dashboards) for (const n of nodes) out[n.id] = { dashboard, node: clean(n) };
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

const userOf = (u) => {
  const name = u && (u.username || u.name || u.id);
  return name ? { name: String(name) } : null;
};

/**
 * Hook Node-RED's audit log and deploys, apply retention, and return `audit(entry)`: appends one entry (with its
 * `time`) for any part of Tessera (#302 alarm acknowledgements). `audit.idle()` resolves when every write is done.
 */
function init(RED, { collect, isWidgetType }) {
  const cfg = settingsOf(RED.settings);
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

  async function append(entry) {
    const time = new Date();
    const today = time.toISOString().slice(0, 10);
    await fs.promises.mkdir(dir(), { recursive: true, mode: 0o700 });
    await prune(today);
    const line = JSON.stringify({ time: time.toISOString(), ...entry }) + '\n';
    await fs.promises.appendFile(path.join(dir(), `${today}.jsonl`), line, { mode: 0o600 });
  }

  const audit = (entry) => (cfg.enabled ? enqueue(() => append(entry)) : Promise.resolve());
  audit.idle = () => queue;
  if (!cfg.enabled) return audit;

  const stateFile = () => path.join(dir(), 'state.json');
  async function saveState(state) {
    const tmp = path.join(dir(), `.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
    try {
      await fs.promises.writeFile(tmp, JSON.stringify({ nodes: state }), { flag: 'wx', mode: 0o600 });
      await fs.promises.rename(tmp, stateFile());
    } catch (err) {
      await fs.promises.unlink(tmp).catch(() => {});
      throw err;
    }
  }

  let prev = null; // the last state; null until the first flows:started (read from state.json then)
  let pending = null; // the flows.set waiting for its flows:started
  const handler = new EventEmitter();
  handler.on('log', (msg) => {
    if (msg && msg.event === 'flows.set')
      pending = { user: userOf(msg.user), ip: msg.ip || null, deploy: msg.type || null };
  });
  if (RED.log && RED.log.addHandler) RED.log.addHandler(handler);

  if (RED.events && RED.events.on)
    RED.events.on('flows:started', (ev) => {
      const flows = ev && ev.config && ev.config.flows;
      if (!Array.isArray(flows)) return;
      const who = pending;
      pending = null;
      const next = stateOf(collect(flows, isWidgetType));
      enqueue(async () => {
        await fs.promises.mkdir(dir(), { recursive: true, mode: 0o700 });
        const first = prev === null;
        if (first) {
          try {
            prev = JSON.parse(await fs.promises.readFile(stateFile(), 'utf8')).nodes || {};
          } catch (err) {
            if (err.code !== 'ENOENT')
              RED.log.warn(`[tessera] audit log: state.json unreadable, starting over: ${err.message}`);
            prev = next; // no earlier state: this start is the baseline, nothing to log
          }
        }
        const changes = diff(prev, next);
        prev = next;
        if (changes.length)
          await append({
            kind: 'config',
            source: first ? 'start' : 'deploy',
            deploy: who ? who.deploy : null,
            user: who ? who.user : null,
            ip: who ? who.ip : null,
            changes,
          });
        await saveState(next);
      });
    });

  // Retention at start too, not only when something is written.
  enqueue(() => prune(new Date().toISOString().slice(0, 10)));
  return audit;
}

module.exports = { init };
