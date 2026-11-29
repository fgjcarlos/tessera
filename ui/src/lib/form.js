// Form widget: field definitions, initial values and validation.
// Pure functions shared by the widget, the inspector, the docs and the tests.
// Keep in sync with the form helpers in nodes/inputs.js (the server re-checks
// every submitted form; test/form.test.js compares both).

import { normalizeOptions, sameValue } from './options.js';

export const FIELD_TYPES = ['text', 'number', 'select', 'toggle', 'date'];

const isSet = (v) => v !== null && v !== undefined && v !== '';
const numOr = (v, d) => (isSet(v) && Number.isFinite(Number(v)) ? Number(v) : d);
const toBool = (v) => v === true || v === 1 || v === 'true' || v === 'on' || v === '1';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Real calendar days only: JavaScript would roll 2026-02-30 over to March.
const validDate = (s) => {
  if (!DATE.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
};

/** Options of a select field: a list (strings or { label, value }) or a comma-separated string. */
export function fieldOptions(raw) {
  const list =
    typeof raw === 'string'
      ? raw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : raw;
  return normalizeOptions(list);
}

/**
 * Editor/msg.ui field list → clean definitions:
 * `{ key, label, type, required, value, placeholder, options, min, max, step }`.
 * Drops entries without a key and repeated keys.
 */
export function cleanFields(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const f of list) {
    if (!f || typeof f !== 'object') continue;
    const key = String(f.key ?? '').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const type = FIELD_TYPES.includes(f.type) ? f.type : 'text';
    const field = {
      key,
      label: f.label ? String(f.label) : key,
      type,
      required: toBool(f.required),
      placeholder: f.placeholder ? String(f.placeholder) : '',
      options: type === 'select' ? fieldOptions(f.options) : [],
      min: type === 'number' ? numOr(f.min, null) : null,
      max: type === 'number' ? numOr(f.max, null) : null,
      step: type === 'number' ? numOr(f.step, null) : null,
    };
    field.value = coerce(field, f.value);
    out.push(field);
  }
  return out;
}

/** A default or pre-filled value, in the shape the field edits (never throws). */
export function coerce(f, raw) {
  switch (f.type) {
    case 'toggle':
      return toBool(raw);
    case 'number':
      return isSet(raw) && Number.isFinite(Number(raw)) ? Number(raw) : null;
    case 'select': {
      const o = f.options.find((x) => sameValue(x.value, raw));
      return o ? o.value : null;
    }
    case 'date': {
      if (!isSet(raw)) return '';
      const s = String(raw);
      if (validDate(s)) return s;
      const t = typeof raw === 'number' ? raw : Date.parse(s);
      return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : '';
    }
    default:
      return raw === null || raw === undefined ? '' : String(raw);
  }
}

/** Values to show: each field's default, overridden by `prefill` (msg.payload) where it has the key. */
export function initialValues(fields, prefill) {
  const out = {};
  const has = prefill && typeof prefill === 'object' && !Array.isArray(prefill);
  for (const f of fields) {
    out[f.key] = has && Object.prototype.hasOwnProperty.call(prefill, f.key) ? coerce(f, prefill[f.key]) : f.value;
  }
  return out;
}

/** Checks one field. Returns `{ ok: true, value }` (typed) or `{ ok: false, error }`. */
export function checkField(f, raw) {
  switch (f.type) {
    case 'toggle':
      return { ok: true, value: toBool(raw) };
    case 'number': {
      const t = raw === null || raw === undefined ? '' : String(raw).trim();
      if (!t) return f.required ? { ok: false, error: 'Required' } : { ok: true, value: null };
      const n = Number(t.replace(',', '.'));
      if (!Number.isFinite(n)) return { ok: false, error: 'Not a number' };
      if (f.min !== null && n < f.min) return { ok: false, error: `Min ${f.min}` };
      if (f.max !== null && n > f.max) return { ok: false, error: `Max ${f.max}` };
      return { ok: true, value: n };
    }
    case 'select': {
      if (!isSet(raw)) return f.required ? { ok: false, error: 'Required' } : { ok: true, value: null };
      const o = f.options.find((x) => sameValue(x.value, raw));
      return o ? { ok: true, value: o.value } : { ok: false, error: 'Not an option' };
    }
    case 'date': {
      const s = isSet(raw) ? String(raw) : '';
      if (!s) return f.required ? { ok: false, error: 'Required' } : { ok: true, value: null };
      return validDate(s) ? { ok: true, value: s } : { ok: false, error: 'Invalid date' };
    }
    default: {
      const s = raw === null || raw === undefined ? '' : String(raw);
      if (f.required && !s.trim()) return { ok: false, error: 'Required' };
      return { ok: true, value: s };
    }
  }
}

/** Checks every field. `{ ok, value: { key: typed }, errors: { key: message } }`. */
export function validateForm(fields, values = {}) {
  const value = {};
  const errors = {};
  for (const f of fields) {
    const r = checkField(f, values?.[f.key]);
    if (r.ok) value[f.key] = r.value;
    else errors[f.key] = r.error;
  }
  return { ok: !Object.keys(errors).length, value, errors };
}
