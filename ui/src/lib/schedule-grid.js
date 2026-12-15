// The week grid of the schedule dialog (#296), as pure functions: minutes <-> pixels, 15-minute snapping, slots split
// per day (an overnight slot is drawn in both days), drag -> slot, and the week an exception is drawn in. The dialog
// (shell/ScheduleDialog.svelte) only renders these results. Slots and exceptions are the node's own shape: days
// 'mon'…'sun', times 'HH:MM' ('24:00' as an end), exception dates 'YYYY-MM-DD'. Builder chunk only.

import { DAYS, parseHM, parseDay, parseSpan, occurrences, overlaps } from './schedule.js';

export const STEP = 15;
export const DAY_MIN = 1440;
const DAY_MS = 86400000;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const snap = (min) => clamp(Math.round(min / STEP) * STEP, 0, DAY_MIN);
export const minToY = (min, ppm) => min * ppm;
export const yToMin = (y, ppm) => clamp(y / ppm, 0, DAY_MIN);
const pad = (n) => String(n).padStart(2, '0');
export const hm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

/** A slot being dragged out on `day` (0 = Monday) from minute m0 to m1, either direction: at least one step long. */
export function slotFromDrag(day, m0, m1) {
  let a = snap(Math.min(m0, m1));
  let b = snap(Math.max(m0, m1));
  if (b - a < STEP) {
    b = Math.min(DAY_MIN, a + STEP);
    a = b - STEP;
  }
  return { days: [DAYS[day]], start: hm(a), end: hm(b) };
}

// a slot's days (indexes) and times (minutes), or null when it would not parse
function parsed(s) {
  const days = [...new Set(Array.isArray(s?.days) ? s.days.map((d) => DAYS.indexOf(d)) : [])];
  const start = parseHM(s?.start);
  const end = parseHM(s?.end, true);
  return !days.length || days.includes(-1) || start === null || end === null ? null : { days, start, end };
}

/**
 * Where a slot is drawn: one piece per day it covers, plus the next day for the part after midnight. `head` is the
 * piece with the slot's start edge (draggable), `tail` the one with its end edge.
 */
export function pieces(s) {
  const p = parsed(s);
  if (!p) return [];
  const out = [];
  for (const day of [...p.days].sort()) {
    if (p.end > p.start) out.push({ day, from: p.start, to: p.end, head: true, tail: true });
    else {
      out.push({ day, from: p.start, to: DAY_MIN, head: true, tail: p.end === 0 });
      if (p.end > 0) out.push({ day: (day + 1) % 7, from: 0, to: p.end, head: false, tail: true });
    }
  }
  return out;
}

/** The pieces on one day, by start; `lane` / `lanes` put overlapping ones side by side. `i` indexes the list. */
export function dayPieces(slots, day) {
  const list = [];
  slots.forEach((s, i) => {
    for (const { day: d, ...p } of pieces(s)) if (d === day) list.push({ i, ...p });
  });
  list.sort((a, b) => a.from - b.from || a.i - b.i);
  let group = []; // the cluster of pieces that overlap one another
  let groupEnd = 0;
  const lastEnd = []; // per lane, where its last piece ends
  const flush = () => group.forEach((p) => (p.lanes = lastEnd.length));
  for (const p of list) {
    if (p.from >= groupEnd) {
      flush();
      group = [];
      lastEnd.length = 0;
    }
    let lane = lastEnd.findIndex((end) => end <= p.from);
    if (lane < 0) lane = lastEnd.length;
    lastEnd[lane] = p.to;
    p.lane = lane;
    group.push(p);
    groupEnd = Math.max(groupEnd, p.to);
  }
  flush();
  return list;
}

/**
 * Dragging an edge of a slot to `minute`: the new `{ start }` or `{ end }` text (`{}` for an invalid slot). The start
 * never reaches the end (an overnight slot keeps its start after its end), and the end of an overnight slot is the
 * one drawn in the next day, so it stays before the start.
 */
export function resize(s, edge, minute) {
  const p = parsed(s);
  if (!p) return {};
  const m = snap(minute);
  const night = p.end <= p.start;
  if (edge === 'start')
    return { start: hm(night ? clamp(m, p.end + STEP, DAY_MIN - STEP) : clamp(m, 0, p.end - STEP)) };
  if (night && p.end > 0) return { end: hm(clamp(m, STEP, Math.max(STEP, p.start - STEP))) };
  return { end: hm(clamp(m, p.start + STEP, DAY_MIN)) };
}

/** Indexes of the slots (in the list) that overlap another, by the runtime's own rule. */
export function clashes(slots) {
  const at = [];
  const ok = [];
  slots.forEach((s, i) => {
    const p = parsed(s);
    if (p) (at.push(i), ok.push({ ...p, days: p.days.sort() }));
  });
  return new Set(
    overlaps(ok)
      .flat()
      .map((j) => at[j]),
  );
}

// ---------------------------------------------------------------- weeks and exceptions
const dayText = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);

/** The Monday of the week of a 'YYYY-MM-DD' date (null when invalid). */
export function weekStart(text) {
  const n = parseDay(text);
  return n === null ? null : dayText(n - ((((n + 3) % 7) + 7) % 7));
}
export const addDays = (text, k) => dayText(parseDay(text) + k);
export const weekDates = (monday) => Array.from({ length: 7 }, (_, d) => addDays(monday, d));

/**
 * The parts of the exceptions that fall in the week starting on `monday`: `{ i, day, from, to, name }` (day 0 =
 * Monday), the runtime's own reading: no times = the whole day, and an end before the start runs into the next day.
 */
export function exceptionPieces(exceptions, monday) {
  const mon = parseDay(monday);
  const out = [];
  if (mon === null) return out;
  exceptions.forEach((e, i) => {
    const dates = parseSpan(e?.from, e?.to);
    const whole = !e?.start && !e?.end;
    const start = whole ? 0 : parseHM(e?.start);
    const end = whole ? DAY_MIN : parseHM(e?.end, true);
    if (dates === null || start === null || end === null) return;
    const name = typeof e.name === 'string' ? e.name.trim() : '';
    const spans = occurrences(dates, mon - 1, mon + 6); // a yearly exception: this week's year (or two)
    const inside = (n) => spans.some(([from, to]) => n >= from && n <= to);
    for (let day = 0; day < 7; day++) {
      const n = mon + day;
      if (end <= start && end > 0 && inside(n - 1)) out.push({ i, day, from: 0, to: end, name });
      if (inside(n)) out.push({ i, day, from: start, to: end > start ? end : DAY_MIN, name });
    }
  });
  return out;
}
