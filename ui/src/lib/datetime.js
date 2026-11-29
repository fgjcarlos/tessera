// Date / time picker: conversions between what the flow sends, what the
// native inputs edit, and what the node outputs. Pure functions shared by the
// widget, the docs and the tests. Keep checkValue in sync with the copy in
// nodes/inputs.js (the server re-checks; test/datetime.test.js compares both).
//
// Input forms (what <input> holds): date 'YYYY-MM-DD', time 'HH:MM',
// datetime 'YYYY-MM-DDTHH:MM' (the browser's local time), range { from, to }.

export const MODES = ['date', 'time', 'datetime', 'range'];

const pad = (n) => String(n).padStart(2, '0');
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;
const realDate = (s) => {
  if (!DATE.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
};

const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** A timestamp (ms) or an ISO/date string → Date, or null. */
function toDate(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? new Date(raw) : null;
  if (typeof raw !== 'string' || !raw) return null;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? new Date(t) : null;
}

/** What the flow sent (msg.payload, stored on the server) → the input form, in local time. */
export function toInput(mode, raw) {
  if (mode === 'range') {
    const [from, to] = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw.from, raw.to] : [];
    return { from: toInput('date', from), to: toInput('date', to) };
  }
  if (raw === null || raw === undefined || raw === '') return '';
  const s = typeof raw === 'string' ? raw.trim() : raw;
  if (mode === 'time') {
    if (typeof s === 'string' && /^\d{2}:\d{2}(:\d{2})?$/.test(s)) return TIME.test(s.slice(0, 5)) ? s.slice(0, 5) : '';
    const d = toDate(s);
    return d ? localTime(d) : '';
  }
  if (typeof s === 'string' && DATE.test(s)) return mode === 'datetime' ? `${s}T00:00` : s;
  if (mode === 'datetime' && typeof s === 'string' && DATETIME.test(s)) return s; // already local
  const d = toDate(s);
  if (!d) return '';
  return mode === 'datetime' ? `${localDate(d)}T${localTime(d)}` : localDate(d);
}

const isEmpty = (mode, v) => (mode === 'range' ? !v || (!v.from && !v.to) : !v);

// A min/max given as a date ('YYYY-MM-DD') bounds whole days, also in datetime mode.
const cut = (v, bound) => (bound.length === 10 ? v.slice(0, 10) : v);

function checkOne(mode, v, p) {
  const ok =
    mode === 'time' ? TIME.test(v) : mode === 'datetime' ? DATETIME.test(v) && realDate(v.slice(0, 10)) : realDate(v);
  if (!ok) return mode === 'time' ? 'Invalid time' : 'Invalid date';
  if (p.min && cut(v, p.min) < p.min) return `From ${p.min}`;
  if (p.max && cut(v, p.max) > p.max) return `Until ${p.max}`;
  return '';
}

/** Checks an input-form value against { min, max, required }. `{ ok, error }`. */
export function checkValue(mode, value, p = {}) {
  if (isEmpty(mode, value)) return p.required ? { ok: false, error: 'Required' } : { ok: true };
  if (mode === 'range') {
    if (!value.from || !value.to) return { ok: false, error: !value.from ? 'Pick a start date' : 'Pick an end date' };
    const e = checkOne('date', value.from, p) || checkOne('date', value.to, p);
    if (e) return { ok: false, error: e };
    if (value.from > value.to) return { ok: false, error: 'End before start' };
    return { ok: true };
  }
  const e = checkOne(mode, value, p);
  return e ? { ok: false, error: e } : { ok: true };
}

/**
 * The browser's half of the output: the timestamp(s) of an input-form value in
 * its local time zone. Date: local midnight; datetime: that minute; range:
 * { from: start of the first day, to: end of the last day }; time: none.
 */
export function timestampOf(mode, value) {
  if (isEmpty(mode, value)) return null;
  if (mode === 'time') return null;
  if (mode === 'range') {
    return { from: new Date(`${value.from}T00:00`).getTime(), to: new Date(`${value.to}T23:59:59.999`).getTime() };
  }
  return new Date(mode === 'date' ? `${value}T00:00` : value).getTime();
}
