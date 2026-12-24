'use strict';
// What goes in the report, with no drawing: the period and the lists of the message, and the states and trends of the
// tag history. Pure but for `read`, the readHistory of Tessera's public API.

const DAY = 864e5;
const MAX_SPAN = 31 * DAY;
const PRIORITIES = ['critical', 'major', 'minor', 'info']; // = the priority 1..4 of tessera-alarm-rules
const COLORS = ['ok', 'warn', 'danger', 'info', 'off'];

const text = (v) => (v === undefined || v === null || typeof v === 'object' ? '' : String(v).trim());
const list = (v) => (Array.isArray(v) ? v : []);

function zoneOk(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz || undefined });
    return true;
  } catch {
    return false;
  }
}

// ms to add to an instant to get the wall clock of `tz`, read as if it were UTC
function offset(ms, tz) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz || undefined,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  });
  const p = {};
  for (const { type, value } of f.formatToParts(ms)) p[type] = +value;
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/** ms since the epoch, a Date or ISO 8601 -> ms, or null. A text without an offset is the local time of `tz`. */
function toTime(v, tz) {
  if (v instanceof Date) v = v.getTime();
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const local = /^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d(?::\d\d(?:\.\d+)?)?))?$/.exec(v.trim());
  if (!local) {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  const naive = Date.parse(`${local[1]}T${local[2] ?? '00:00'}Z`);
  return Number.isNaN(naive) ? null : naive - offset(naive - offset(naive, tz), tz);
}

/** The figures of the summary: a list of `{ label, value, unit }`, or an object `{ OEE: '82 %' }`. null: not given. */
function summaryOf(v) {
  if (!v || typeof v !== 'object') return null;
  const items = Array.isArray(v)
    ? v.filter((x) => x && typeof x === 'object')
    : Object.entries(v).map(([label, value]) => ({ label, value }));
  return items
    .map(({ label, value, unit }) => ({
      label: text(label),
      value: typeof value === 'number' && Number.isFinite(value) ? value : text(value),
      unit: text(unit),
    }))
    .filter((x) => x.label && x.value !== '')
    .slice(0, 24);
}

/**
 * The alarms of the period, by time: `[{ from, to, priority, text }]`; `from` null: raised before what the list tells,
 * `to` null: still active. `v` holds alarms (`{ text, time, clearTime, severity }`, as in the alarm list) or the messages
 * of tessera-alarm-rules as they came out, raised and cleared, which are paired here. null: not given.
 */
function alarmsOf(v, { from, to, tz }) {
  if (!Array.isArray(v)) return null;
  const out = [];
  const open = new Map(); // rule -> its alarm, raised and not cleared
  const priority = (a) => {
    const i = PRIORITIES.indexOf(a.severity);
    return i >= 0 ? i + 1 : [1, 2, 3, 4].includes(Number(a.priority)) ? Number(a.priority) : 2;
  };
  const time = (a) => toTime(a.ts ?? a.time, tz);
  const events = v.filter((a) => a && typeof a === 'object' && a.rule !== undefined && typeof a.state === 'string');
  events.sort((a, b) => time(a) - time(b));
  for (const a of events) {
    const was = open.get(a.rule);
    if (a.state === 'raised') {
      if (was) was.to = time(a); // its clearing did not get here
      const alarm = { from: time(a), to: null, priority: priority(a), text: text(a.text) || text(a.rule) };
      open.set(a.rule, alarm);
      out.push(alarm);
    } else if (a.state === 'cleared') {
      if (was) was.to = time(a);
      else out.push({ from: null, to: time(a), priority: priority(a), text: text(a.text) || text(a.rule) });
      open.delete(a.rule);
    } // acknowledged, shelved, escalated…: not when it started or ended
  }
  for (const a of v) {
    if (!a || typeof a !== 'object' || events.includes(a) || a.kind) continue; // kind: a shelve or an escalation
    const alarm = {
      from: toTime(a.time ?? a.ts, tz),
      to: toTime(a.clearTime, tz),
      priority: priority(a),
      text: text(a.text) || text(a.id),
    };
    if (alarm.text) out.push(alarm);
  }
  return out
    .filter((a) => (a.from ?? from) < to && (a.to ?? to) >= from)
    .sort((a, b) => (a.from ?? -Infinity) - (b.from ?? -Infinity) || a.priority - b.priority);
}

/** msg.payload -> { from, to, live, slot, summary, alarms }. It throws what is wrong with it. */
function requestOf(payload, { tz = '', now = Date.now() } = {}) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const from = toTime(p.from, tz);
  const end = toTime(p.to, tz);
  if (from === null || end === null)
    throw new Error('msg.payload needs from and to: ISO 8601 or ms, as tessera-schedule sends them');
  if (from >= end) throw new Error('msg.payload.from must be before msg.payload.to');
  if (from >= now) throw new Error('the period has not started');
  if (end - from > MAX_SPAN) throw new Error('the period is longer than 31 days');
  const to = Math.min(end, now);
  return {
    from,
    to,
    live: end > now,
    slot: text(p.slot),
    summary: summaryOf(p.summary),
    alarms: alarmsOf(p.alarms, { from, to, tz }),
  };
}

/** "true=Running:ok, false=Stopped" -> Map('true' -> { label, color }). A colour is one of COLORS, or left out. */
function namesOf(spec) {
  const out = new Map();
  for (const part of text(spec).split(',')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const value = part.slice(0, i).trim();
    let label = part.slice(i + 1).trim();
    const color = COLORS.find((c) => label.toLowerCase().endsWith(`:${c}`));
    if (color) label = label.slice(0, -color.length - 1).trim();
    if (value) out.set(value, { label: label || value, color });
  }
  return out;
}

const good = (r) => r && r[2] !== 'bad' && r[2] !== 'stale' && r[1] !== null && r[1] !== undefined;

/** The states a tag went through: `{ bands: [{ from, to, value }], unknown }`; `value` is a text, null = no data. */
async function statesOf(read, tag, from, to) {
  let first;
  // every change counts: a range that comes back reduced is asked for again in halves
  const rowsOf = async (a, b, depth) => {
    const r = await read({ tags: [tag], from: a, to: b, before: depth === 0 });
    if (depth === 0) first = r;
    const cut = r.reduced.includes(tag) || r.truncated.includes(tag);
    if (!cut || depth === 8 || b - a < 1000) return r.tags[tag] ?? [];
    const mid = Math.floor((a + b) / 2);
    return [...(await rowsOf(a, mid, depth + 1)), ...(await rowsOf(mid + 1, b, depth + 1))];
  };
  const rows = await rowsOf(from, to, 0);
  if (first.unknown.includes(tag)) return { bands: [], unknown: true };
  const start = first.before[tag];
  const bands = [];
  for (const r of start ? [[from, start[1], start[2]], ...rows] : rows) {
    const value = good(r) ? text(typeof r[1] === 'object' ? JSON.stringify(r[1]) : r[1]) : null;
    const last = bands.at(-1);
    if (last && last.value === value) continue;
    if (last) last.to = r[0];
    bands.push({ from: r[0], to, value });
  }
  if (bands.length && bands[0].from > from) bands.unshift({ from, to: bands[0].from, value: null });
  return { bands: bands.filter((b) => b.to > b.from), unknown: false };
}

/** The line of a tag: `{ points: [[ts, y]], min, max, unknown, other }`; y null = a gap, `other`: not numbers. */
async function trendOf(read, tag, from, to) {
  const r = await read({ tags: [tag], from, to, before: true, agg: 'minmax' });
  const rows = r.tags[tag] ?? [];
  const start = r.before[tag];
  const points = [];
  let min = Infinity;
  let max = -Infinity;
  let other = false;
  for (const row of start ? [[from, start[1], start[2]], ...rows] : rows) {
    let y = good(row) ? (typeof row[1] === 'boolean' ? +row[1] : row[1]) : null;
    if (y !== null && !(typeof y === 'number' && Number.isFinite(y))) [y, other] = [null, true];
    if (y === null && (points.at(-1) ?? [0, null])[1] === null) continue;
    points.push([row[0], y]);
    if (y !== null) [min, max] = [Math.min(min, y), Math.max(max, y)];
  }
  const last = points.at(-1);
  if (last && last[1] !== null && last[0] < to) points.push([to, last[1]]); // it holds its value
  return { points, min, max, unknown: r.unknown.includes(tag), other };
}

module.exports = {
  zoneOk,
  offset,
  toTime,
  requestOf,
  alarmsOf,
  summaryOf,
  namesOf,
  statesOf,
  trendOf,
  list,
  text,
  PRIORITIES,
};
