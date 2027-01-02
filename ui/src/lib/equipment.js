// Equipment widget (HMI spike #118): the signal table of each kind, limit evaluation and the in-browser history.
// Pure functions: the card and the faceplate only draw what these return. Each signal has its own tag, else `<prefix>/<Signal>` (`tagFor`);
// nodes/hmi.js keeps the same names (test/runtime.test.js checks both lists agree).
import { fmt } from './format.js';
import { t } from './i18n.js';

import { KINDS, resolve } from './equipment-kinds.js';

// The templates (KINDS: signals, scales, limits, symbol) are in ./equipment-kinds.js, shared with the runtime and the Node-RED dialog.
export { KINDS };

/** The tag a signal follows: its own (`props.tags`), else `<prefix>/<Signal>`, else '' (not bound). nodes/hmi.js applies the same rule. */
export const tagFor = (p, sig) => p.tags?.[sig] || (p.prefix ? `${p.prefix}/${sig}` : '');

/** What the faceplate header says about the tags: the prefix, else that each signal has its own, else none. */
export const headerTag = (p) => p.prefix || (Object.keys(p.tags ?? {}).length ? t('per-signal tags') : t('no tags'));

/** The signal definitions (`key` in each) of a kind, with the node's `limits` over a template's, or of the node's own `signals`. */
export const signalsFor = (kind, limits, signals) => resolve(kind, limits, signals).defs;

/** The view of a node from its props: `defs`, `primary`, `row`, `command`, `label` and `symbol` (the node's, else the template's). */
export const viewOf = (p) => {
  const v = resolve(p.kind, p.limits, p.signals);
  // the template's names and states are ours to translate (#98); the node's own `signals` are the author's
  for (const d of Object.values(v.defs)) {
    const own = p.signals?.find((s) => s.key === d.key);
    if (!own) d.label = t(d.label);
    if (d.short) d.short = t(d.short);
    if (d.bool && !own?.texts) d.texts = d.texts.map((x) => t(x));
  }
  return { ...v, symbol: p.symbol || v.symbol };
};

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const WORDS = { lolo: 'low low', lo: 'low', hi: 'high', hihi: 'high high' };
export const limitText = (limit) => t(WORDS[limit] ?? '');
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
 * equals), bad (the primary has no good data, or nothing has), stale, or normal; `text` is the state in words
 * (Running or Stopped when it has a `Run` signal). `primary` defaults to the template's. `shelved` (`engineState().shelved`,
 * #332) names signals whose engine alarms are all shelved: they keep their limit but weigh nothing (`pri` 0) and carry the shelf.
 */
export function summarize(kind, defs, tags, primary = resolve(kind).primary, shelved) {
  const evals = Object.fromEntries(
    Object.entries(defs).map(([key, d]) => {
      const e = evalSignal(d, tags?.[key]);
      return [key, shelved?.[key] ? { ...e, pri: 0, shelved: shelved[key] } : e];
    }),
  );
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
  const prim = evals[primary];
  if (prim.status === 'bad' || Object.values(evals).every((e) => e.status === 'none' || e.status === 'bad'))
    return { ...base, kind: 'bad', text: t('No data') };
  if (prim.status === 'stale') return { ...base, kind: 'stale', text: t('Stale') };
  return { ...base, kind: 'normal', text: evals.Run ? t(evals.Run.v ? 'Running' : 'Stopped') : t('Normal') };
}

/**
 * What the alarm engine says about the equipment (#332), from `state.alarms` (`{ <tag>: [alarm] }`, only with a Source; else
 * null): `shelved` by signal name (the shelf `{ user?, reason, until }`) for the signals with live engine alarms that are all
 * shelved, `firstOut` (any alarm of its tags), `level` (highest of the non-shelved ones, 0 for none).
 */
export function engineState(alarms, p, defs) {
  if (!alarms) return null;
  const out = { shelved: {}, firstOut: false, level: 0 };
  for (const key of Object.keys(defs)) {
    const list = alarms[tagFor(p, key)] ?? [];
    const live = list.filter((a) => !a.cleared);
    // shortcut: with several shelved alarms on one tag the first one's shelf is shown, not each
    if (live.length && live.every((a) => a.shelved)) out.shelved[key] = live[0].shelved;
    for (const a of list) {
      if (a.firstOut === true) out.firstOut = true;
      if (!a.shelved && a.level > out.level) out.level = a.level;
    }
  }
  return out;
}

/** A value for display: its decimals, `—` for no value, the on/off text of a boolean. */
export const fmtVal = (def, v) => (def.bool ? (typeof v === 'boolean' ? def.texts[+v] : '—') : fmt(v, def.dec ?? 1));

/** Position of a value on the scale, 0–1 (clamped). */
export const fraction = (def, v) => Math.min(1, Math.max(0, (v - def.min) / (def.max - def.min || 1)));

// The in-browser history and the trend geometry are in ./samples.js (the synoptic's faceplate uses them too).
export { HISTORY_CAP, HISTORY_SPAN, pushSample, pushTag, trendGeometry } from './samples.js';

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
export const stateTone = (theme, _kind, sum) =>
  theme !== 'classic' || sum.kind !== 'normal'
    ? priVar(sum.pri)
    : sum.evals.Run && !sum.evals.Run.v
      ? 'var(--muted)'
      : 'var(--ok)';
