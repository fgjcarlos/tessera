// Equipment widget (HMI spike #118): the signal table of each kind, limit evaluation and the in-browser history.
// Pure functions: the card and the faceplate only draw what these return. Each signal has its own tag, else `<prefix>/<Signal>` (`tagFor`);
// nodes/hmi.js keeps the same names (test/runtime.test.js checks both lists agree).
import { fmt } from './format.js';

const none = { min: 0, max: 100, lolo: null, lo: null, hi: null, hihi: null, band: null };

/**
 * Kinds of equipment. A signal has a scale (`min`–`max`), up to four limits (`lolo` < `lo` < normal band < `hi` < `hihi`:
 * the inner ones are priority 3, the outer ones priority 2) and a `band` (the normal range, drawn behind the bar).
 * `ink` is the quantity's colour in the classic theme (a token). Booleans (`bool`) have the texts for off and on; `fault` makes a true value priority 1.
 */
export const KINDS = {
  tank: {
    label: 'Culture tank',
    primary: 'O2',
    row: ['Temp', 'Level', 'Feed'],
    signals: {
      O2: {
        ...none,
        label: 'Dissolved O₂',
        ink: 'var(--series-1)',
        short: 'O₂',
        unit: 'mg/L',
        dec: 1,
        min: 4,
        max: 12,
        lolo: 6,
        lo: 6.5,
        band: [7.5, 10],
      },
      Temp: {
        ...none,
        ink: 'var(--series-4)',
        label: 'Temp',
        unit: '°C',
        dec: 1,
        min: 4,
        max: 24,
        lo: 8,
        hi: 17,
        hihi: 20,
        band: [11, 15],
      },
      Level: {
        ...none,
        ink: 'var(--series-5)',
        label: 'Level',
        unit: '%',
        dec: 0,
        lolo: 10,
        lo: 20,
        hi: 90,
        hihi: 95,
        band: [40, 85],
      },
      Feed: { label: 'Feeder', bool: true, texts: ['Off', 'On'] },
    },
  },
  pump: {
    label: 'Pump',
    primary: 'Speed',
    row: ['Current', 'Fault'],
    signals: {
      Run: { label: 'Run', bool: true, texts: ['Stopped', 'Running'] },
      Fault: { label: 'Fault', bool: true, texts: ['OK', 'Tripped'], fault: true },
      Speed: { ...none, ink: 'var(--series-2)', label: 'Speed', unit: '%', dec: 0 },
      Current: {
        ...none,
        ink: 'var(--series-1)',
        label: 'Current',
        unit: 'A',
        dec: 1,
        max: 60,
        hi: 45,
        hihi: 52,
        band: [8, 40],
      },
    },
  },
};

/** The tag a signal follows: its own (`props.tags`), else `<prefix>/<Signal>`, else '' (not bound). nodes/hmi.js applies the same rule. */
export const tagFor = (p, sig) => p.tags?.[sig] || (p.prefix ? `${p.prefix}/${sig}` : '');

const LIMITS = ['min', 'max', 'lolo', 'lo', 'hi', 'hihi'];
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const kindOf = (kind) => KINDS[kind] ?? KINDS.tank;

/** The signal definitions of a kind with the node's `limits` ({ O2: { lo: 7, hi: null } }) over the defaults. */
export function signalsFor(kind, limits) {
  const out = {};
  for (const [key, def] of Object.entries(kindOf(kind).signals)) {
    const o = limits?.[key];
    out[key] = { key, ...def };
    if (!o || typeof o !== 'object' || def.bool) continue;
    // null switches a limit off; the scale (min, max) always needs a number
    for (const k of LIMITS) if (isNum(o[k]) || (o[k] === null && k !== 'min' && k !== 'max')) out[key][k] = o[k];
    if (o.band === null || (Array.isArray(o.band) && o.band.length === 2 && o.band.every(isNum)))
      out[key].band = o.band;
  }
  return out;
}

const WORDS = { lolo: 'low low', lo: 'low', hi: 'high', hihi: 'high high' };
export const limitText = (limit) => WORDS[limit] ?? '';
const PRI = { lolo: 2, lo: 3, hi: 3, hihi: 2 };

/**
 * One signal against its tag `{ v, q }` (or nothing): `status` none (no tag or no usable value), bad (the source says so:
 * never shown, never an alarm), stale (last value, still judged) or good; `limit` the violated one with its `pri` and `dir`.
 */
export function evalSignal(def, tag) {
  const q = tag?.q;
  if (q === 'bad') return { status: 'bad', v: undefined, limit: null, pri: 0 };
  const v = tag?.v;
  const usable = def.bool ? typeof v === 'boolean' : isNum(v);
  if (!usable) return { status: 'none', v: undefined, limit: null, pri: 0 };
  const status = q === 'stale' ? 'stale' : 'good';
  if (def.bool) {
    const fault = def.fault && v;
    return { status, v, on: v, limit: fault ? 'fault' : null, pri: fault ? 1 : 0 };
  }
  let limit = null;
  if (isNum(def.hihi) && v > def.hihi) limit = 'hihi';
  else if (isNum(def.hi) && v > def.hi) limit = 'hi';
  else if (isNum(def.lolo) && v < def.lolo) limit = 'lolo';
  else if (isNum(def.lo) && v < def.lo) limit = 'lo';
  return {
    status,
    v,
    limit,
    pri: limit ? PRI[limit] : 0,
    dir: limit ? (limit[0] === 'h' ? 'high' : 'low') : undefined,
  };
}

/**
 * The whole equipment from its tags by signal name: `kind` alarm (worst priority, the first in table order among
 * equals), bad (the primary has no good data, or nothing has), stale, or normal; `text` is the state in words.
 */
export function summarize(kind, defs, tags) {
  const k = kindOf(kind);
  const evals = Object.fromEntries(Object.entries(defs).map(([key, d]) => [key, evalSignal(d, tags?.[key])]));
  let worst = null;
  let count = 0;
  for (const [key, e] of Object.entries(evals)) {
    if (e.pri) count++;
    if (e.pri && (!worst || e.pri < worst.pri)) worst = { key, ...e };
  }
  const base = { evals, pri: worst?.pri ?? 0, key: worst?.key, count };
  if (worst) {
    const d = defs[worst.key];
    const text = worst.limit === 'fault' ? d.label : `${d.short ?? d.label} ${limitText(worst.limit)}`;
    return { ...base, kind: 'alarm', text };
  }
  const prim = evals[k.primary];
  if (prim.status === 'bad' || Object.values(evals).every((e) => e.status === 'none' || e.status === 'bad'))
    return { ...base, kind: 'bad', text: 'No data' };
  if (prim.status === 'stale') return { ...base, kind: 'stale', text: 'Stale' };
  return { ...base, kind: 'normal', text: kind === 'pump' ? (evals.Run?.v ? 'Running' : 'Stopped') : 'Normal' };
}

/** A value for display: its decimals, `—` for no value, the on/off text of a boolean. */
export const fmtVal = (def, v) => (def.bool ? (typeof v === 'boolean' ? def.texts[+v] : '—') : fmt(v, def.dec ?? 1));

/** Position of a value on the scale, 0–1 (clamped). */
export const fraction = (def, v) => Math.min(1, Math.max(0, (v - def.min) / (def.max - def.min || 1)));

// ------------------------------------------------------------------------------------------ history
// A short history per tag, kept in the browser only (nothing is stored on the server: a reload starts it again).
export const HISTORY_CAP = 300; // samples per tag
export const HISTORY_SPAN = 5 * 60 * 1000; // what a trend shows, ms

/** Appends `[t, v]` to `buf` when the value changed (or a heartbeat is due); booleans are 1/0. Returns whether it did. */
export function pushSample(buf, t, v, cap = HISTORY_CAP, beat = 30000) {
  const n = typeof v === 'boolean' ? +v : v;
  if (!isNum(n)) return false;
  const last = buf.at(-1);
  if (last && last[1] === n && t - last[0] < beat) return false;
  buf.push([t, n]);
  if (buf.length > cap) buf.splice(0, buf.length - cap);
  return true;
}

/**
 * A trend in a `w` × `h` box: the samples of the last `span` ms before `now` as `path` (and `area` closed to the
 * baseline), `last` the newest point (for a dot), `lines` the limits and `band` the normal range when they fall inside
 * the drawn range. The last value is held up to `now`, and a short history fills the width (the window shrinks to
 * the oldest sample). The range follows the data
 * and the normal band (at least a fifth of the scale), so a steady value is a line inside its band, not a wall.
 */
export function trendGeometry(samples, def, { now, span = HISTORY_SPAN, w, h, pad = 3 }) {
  const pts = samples.filter(([t]) => t >= now - span && t <= now);
  if (pts.length && pts.at(-1)[0] < now) pts.push([now, pts.at(-1)[1]]); // held: a steady signal is a line to now
  if (pts.length < 2) return { path: '', area: '', last: null, lines: [], band: null };
  const vals = pts.map((s) => s[1]).concat(def.band ?? []);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const room = Math.max((hi - lo) * 1.12, ((def.max ?? 100) - (def.min ?? 0)) * 0.2 || 1);
  const mid = (lo + hi) / 2;
  lo = mid - room / 2;
  hi = mid + room / 2;
  const y = (v) => +(pad + ((hi - v) / (hi - lo)) * (h - 2 * pad)).toFixed(1);
  const from = pts[0][0];
  const win = now - from || 1;
  const x = (t) => +(pad + ((t - from) / win) * (w - 2 * pad)).toFixed(1);
  const xy = pts.map(([t, v]) => [x(t), y(v)]);
  const path = xy.map(([px, py], i) => `${i ? 'L' : 'M'}${px},${py}`).join('');
  const lines = ['lolo', 'lo', 'hi', 'hihi']
    .filter((k) => isNum(def[k]) && def[k] >= lo && def[k] <= hi)
    .map((key) => ({ key, y: y(def[key]) }));
  let band = null;
  if (def.band && def.band[1] >= lo && def.band[0] <= hi) {
    const top = y(Math.min(hi, def.band[1]));
    band = { y: top, h: +(y(Math.max(lo, def.band[0])) - top).toFixed(1) };
  }
  return { path, area: `${path}L${xy.at(-1)[0]},${h}L${xy[0][0]},${h}Z`, last: xy.at(-1), lines, band };
}

/** The colour of a priority (1 is the most urgent); grey (the ISA-101 normal) for none. */
export const priVar = (pri) => (pri ? `var(--hmi-alarm-${pri})` : 'var(--hmi-normal)');

/** The text colour on a priority's badge: the status foreground (alarm for 1, warn for the rest). */
export const priFg = (pri) => (pri === 1 ? 'var(--alarm-fg)' : 'var(--warn-fg)');

// ------------------------------------------------------------------------------------------ colour style
/** The look of a card: `classic` (colour, the default, also for nodes saved before the option) or `isa101` (greys). */
export const themeOf = (t) => (t === 'isa101' ? 'isa101' : 'classic');

/**
 * The colour of the whole equipment (icon, state text, border): the priority's while there is an alarm and grey
 * for no data or stale in both looks; in classic a normal state is green (a stopped pump grey).
 */
export const stateTone = (theme, kind, sum) =>
  theme !== 'classic' || sum.kind !== 'normal'
    ? priVar(sum.pri)
    : kind === 'pump' && !sum.evals.Run?.v
      ? 'var(--muted)'
      : 'var(--ok)';
