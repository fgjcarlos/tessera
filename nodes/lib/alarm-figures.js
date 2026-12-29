'use strict';
// The figures of the alarms of a tessera-alarm-rules node (#464): what happened to them is kept in day files, and any
// period is computed from there. Only a tessera-alarm-figures node records: without one nothing is written.
// Where: <dir>/YYYY-MM-DD.jsonl (UTC day), one JSON object per line, each after a line break, so a line cut by a crash
// loses only itself. A line is a change of one alarm, { t, id, on, text?, severity? }, or { t, open }: every alarm that
// waits for an acknowledgement at that moment, [{ id, raised, held, shelved }]. A file, and each start of the node,
// begins with an `open` line: a period needs no file older than the last one before it.
const fs = require('node:fs');
const path = require('node:path');

const DAY = 864e5;
const HOUR = 36e5;
const TOP = 10; // how many of the most frequent alarms are given
const BACKLOG = 10000; // lines that wait in memory while the folder cannot be written: the oldest go first
const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.jsonl$/;
const fileOf = (t) => `${new Date(t).toISOString().slice(0, 10)}.jsonl`;
const minutes = (ms) => Math.round(ms / 600) / 100;

/** ms an open alarm has waited at `t`; the time it was shelved does not count (as in the escalation, #294). */
const waited = (a, t) => Math.max(0, t - a.raised - a.held - (a.shelved === null ? 0 : t - a.shelved));

/** Applies one line to `open` (id → alarm). Returns the wait it ended: { acknowledged: ms }, { missed: true } or null. */
function step(open, line) {
  if (line.open) {
    open.clear();
    for (const a of line.open) open.set(a.id, { ...a });
    return null;
  }
  const a = open.get(line.id);
  if (line.on === 'raised') {
    open.set(line.id, { id: line.id, raised: line.t, held: 0, shelved: null });
    return a ? { missed: true } : null; // raised again before anybody acknowledged the last one
  }
  if (!a) return null;
  if (line.on === 'shelved') a.shelved = line.t;
  else if (line.on === 'unshelved' && a.shelved !== null) {
    a.held += Math.max(0, line.t - a.shelved);
    a.shelved = null;
  } else if (line.on === 'acknowledged') {
    open.delete(line.id);
    return { acknowledged: waited(a, line.t) };
  }
  return null;
}

function parse(text) {
  const lines = [];
  for (const row of text.split('\n')) {
    if (!row) continue;
    try {
      const line = JSON.parse(row);
      if (line && Number.isFinite(line.t) && (Array.isArray(line.open) || typeof line.id === 'string'))
        lines.push(line);
    } catch {
      // cut or edited by hand: the others are still good
    }
  }
  return lines;
}

/** `dir`: its folder; `keep`: days; `onError(err)`: a write that failed, null when one works again. */
function createRecorder({ dir, keep, onError }) {
  const open = new Map();
  let backlog = [];
  let current = ''; // the file that already has its `open` line from this start
  let failed = false;
  const files = async () => {
    try {
      return (await fs.promises.readdir(dir)).filter((f) => DAY_FILE.test(f)).sort();
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
  };
  const readFile = async (f) => parse(await fs.promises.readFile(path.join(dir, f), 'utf8'));

  async function prune() {
    const oldest = fileOf(Date.now() - keep * DAY);
    for (const f of await files()) if (f < oldest) await fs.promises.unlink(path.join(dir, f));
  }
  async function write(lines, now) {
    const file = fileOf(now);
    const fresh = file !== current;
    if (fresh) backlog.push({ t: now, open: [...open.values()].map((a) => ({ ...a })) });
    current = file;
    for (const line of lines) {
      step(open, line);
      backlog.push(line);
    }
    backlog = backlog.slice(-BACKLOG);
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.appendFile(path.join(dir, file), backlog.map((l) => `\n${JSON.stringify(l)}`).join(''));
      backlog = [];
      if (fresh) await prune();
      if (failed) onError(null);
      failed = false;
    } catch (err) {
      if (!failed) onError(err);
      failed = true;
    }
  }

  let known = false; // there was a record before this start
  let queue = (async () => {
    const last = (await files()).at(-1);
    if (!last) return;
    known = true;
    for (const line of await readFile(last)) step(open, line);
  })().catch(onError);
  const enqueue = (fn) => (queue = queue.then(fn).catch(onError));

  return {
    idle: () => queue,
    /** What a rules node says of one alarm (its output payload); `raised`: when the alarm was, for a new one. */
    add({ rule: id, state: on, ts, text, severity, until }, raised) {
      const line = (l) => enqueue(() => write([l], ts));
      if (on === 'raised') line({ t: raised ?? ts, id, on, text, severity });
      else if (on === 'acknowledged' || on === 'shelved') line({ t: ts, id, on });
      // a shelve that ran out while Node-RED was stopped ended at its time, not at the start
      else if (on === 'unshelved') line({ t: Math.min(ts, until ?? ts), id, on });
    },
    /** The alarms of the rules node as it starts, or as this one does: what changed with nobody recording. */
    sync(active) {
      const now = Date.now();
      enqueue(() => {
        const waiting = active.filter((a) => !a.ack);
        const isKnown = (a) => open.get(a.id)?.raised === a.time;
        const missing = waiting.filter((a) => !isKnown(a));
        for (const id of [...open.keys()]) if (!waiting.some((a) => a.id === id)) open.delete(id);
        for (const a of waiting.filter(isKnown)) {
          const o = open.get(a.id);
          if (o.shelved !== null && !a.shelved) step(open, { t: now, id: a.id, on: 'unshelved' });
          else if (o.shelved === null && a.shelved) o.shelved = a.shelved.time;
        }
        // the first time, the alarms that are already up only wait: they were raised before the record begins
        if (!known) for (const a of missing) step(open, { t: a.time, id: a.id, on: 'raised' });
        const lines = known
          ? missing.map((a) => ({ t: a.time, id: a.id, on: 'raised', text: a.text, severity: a.severity }))
          : [];
        for (const a of missing) if (a.shelved) lines.push({ t: a.shelved.time, id: a.id, on: 'shelved' });
        known = true;
        current = '';
        return write(lines, now);
      });
    },
    /** The figures of [from, to) (ms); a period that has not ended goes up to now. */
    async figures(from, to) {
      const now = Date.now();
      const end = Math.min(to, now);
      await queue;
      const waiting = backlog.slice();
      const all = await files();
      const before = all.filter((f) => f <= fileOf(from)).at(-1) ?? '';
      const state = new Map();
      const counts = new Map();
      const waits = [];
      let raised = 0;
      let missed = 0;
      let start = null; // when the record begins
      const take = (line) => {
        start ??= line.t;
        if (line.t >= to && to < now) return;
        const ended = step(state, line);
        if (line.t < from || line.open) return;
        if (ended?.missed) missed++;
        if (ended?.acknowledged !== undefined) waits.push(ended.acknowledged);
        if (line.on !== 'raised') return;
        raised++;
        const c = counts.get(line.id) ?? { id: line.id, value: 0 };
        counts.set(line.id, { ...c, value: c.value + 1, text: line.text, severity: line.severity });
      };
      for (const f of all) if (f >= before && f <= fileOf(end)) (await readFile(f)).forEach(take);
      waiting.forEach(take);

      const partial = start === null || start > from;
      const span = Math.max(0, end - (partial ? (start ?? end) : from));
      // a record of a few minutes would turn one alarm into dozens per hour
      const hours = (partial ? Math.max(span, Math.min(HOUR, end - from)) : span) / HOUR;
      const texts = [...counts.values()].map((c) => c.text);
      const frequent = [...counts.values()]
        .sort((a, b) => b.value - a.value || (a.id < b.id ? -1 : 1))
        .slice(0, TOP)
        // two rules with the same text are two alarms: a chart joins equal labels
        .map(({ id, value, text, severity }) => ({
          label: texts.indexOf(text) === texts.lastIndexOf(text) ? text : `${text} (${id})`,
          value,
          rule: id,
          severity,
        }));
      const open = [...state.values()].map((a) => waited(a, end));
      const longest = (list) => (list.length ? minutes(list.reduce((m, x) => Math.max(m, x), 0)) : null);
      return {
        raised,
        perHour: hours > 0 ? Math.round((raised / hours) * 100) / 100 : 0,
        frequent,
        acknowledged: {
          count: waits.length,
          average: waits.length ? minutes(waits.reduce((sum, x) => sum + x, 0) / waits.length) : null,
          longest: longest(waits),
        },
        waiting: { count: open.length, longest: longest(open) },
        missed,
        partial,
      };
    },
  };
}

const DEFAULTS = { hours: 24, keep: 31 };

/** A time of a message: ms or ISO 8601 → ms, or NaN. */
const timeOf = (v) => (typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN);

/** msg.payload → { from, to } in ms: its from and to, or the last `hours` (its own, else the node's). It throws what is wrong. */
function periodOf(payload, hours) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const now = Date.now();
  if (p.from === undefined && p.to === undefined) {
    const h = p.hours === undefined ? hours : Number(p.hours);
    if (!(h > 0 && h <= 87600)) throw new Error('hours must be a number above 0');
    return { from: now - h * HOUR, to: now };
  }
  const [from, to] = [timeOf(p.from), timeOf(p.to)];
  if (!(Math.abs(from) <= 864e13 && Math.abs(to) <= 864e13))
    throw new Error('from and to must both be ISO 8601 or ms, as tessera-schedule sends them');
  if (from >= to) throw new Error('from must be before to');
  if (from >= now) throw new Error('the period has not started');
  return { from, to };
}

module.exports = { createRecorder, periodOf, DEFAULTS };
