'use strict';
// Node set `tessera-inputs`: dropdown, input, form.
// See nodes/lib/hub.js for the shared hub and widget factory.

const tessera = require('./lib/hub');

// Dropdown options: same rules as ui/src/lib/options.js (normalizeOptions).
function typed(value, type) {
  if (type === 'num') return Number(value);
  if (type === 'bool') return value === true || value === 'true';
  return value;
}
function normalizeOptions(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((o) => {
      if (o === null || o === undefined) return null;
      if (typeof o !== 'object') return { label: String(o), value: o };
      if (o.value === undefined || o.value === null || o.value === '') return null;
      const value = typed(o.value, o.type);
      if (typeof value === 'number' && !Number.isFinite(value)) return null;
      return { label: o.label === undefined || o.label === '' ? String(value) : String(o.label), value };
    })
    .filter(Boolean);
}
const sameValue = (a, b) => a === b || (a != null && b != null && String(a) === String(b));

// Form fields: same rules as ui/src/lib/form.js (test/form.test.js compares both).
const FIELD_TYPES = ['text', 'number', 'select', 'toggle', 'date'];
const isSet = (v) => v !== null && v !== undefined && v !== '';
const numOr = (v, d) => (isSet(v) && Number.isFinite(Number(v)) ? Number(v) : d);
const toBoolF = (v) => v === true || v === 1 || v === 'true' || v === 'on' || v === '1';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Real calendar days only: JavaScript would roll 2026-02-30 over to March.
const validDate = (s) => {
  if (!DATE.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
};

function fieldOptions(raw) {
  const list =
    typeof raw === 'string'
      ? raw
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean)
      : raw;
  return normalizeOptions(list);
}

function coerce(f, raw) {
  switch (f.type) {
    case 'toggle':
      return toBoolF(raw);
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

function cleanFields(list) {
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
      required: toBoolF(f.required),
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

function checkField(f, raw) {
  switch (f.type) {
    case 'toggle':
      return { ok: true, value: toBoolF(raw) };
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

function validateForm(fields, values) {
  const value = {};
  const errors = {};
  for (const f of fields) {
    const r = checkField(f, values ? values[f.key] : undefined);
    if (r.ok) value[f.key] = r.value;
    else errors[f.key] = r.error;
  }
  return { ok: !Object.keys(errors).length, value, errors };
}

module.exports = function (RED) {
  const { hub, defineWidget, num, pick } = tessera(RED);

  defineWidget('tessera-dropdown', {
    props: (c) => ({
      label: c.label || 'Select',
      icon: c.uiIcon || '',
      placeholder: c.placeholder || '',
      options: normalizeOptions(c.options),
    }),
    initial: () => ({ value: null }),
    message(msg, w) {
      if (!Array.isArray(msg.options)) return;
      const options = normalizeOptions(msg.options);
      if (!(msg._client && msg._client.id)) w.def.props.options = options;
      hub.deliver(msg, { t: 'props', id: w.node.id, props: { options } });
    },
    input(msg, w) {
      const opt = w.def.props.options.find((o) => sameValue(o.value, msg.payload));
      const v = msg.payload === null || msg.payload === '' ? null : opt ? opt.value : msg.payload;
      w.setState({ value: v }, msg);
      if (w.config.passthru) w.node.send(msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'change') return;
      // Only values that are in the list: a browser can't make the node emit anything else.
      const opt = w.def.props.options.find((o) => sameValue(o.value, value));
      if (!opt) return;
      w.setState({ value: opt.value }, null, clientId);
      w.emit(opt.value, clientId);
    },
  });

  // Input validation: same rules as ui/src/lib/validate.js; the server re-checks every value.
  function validateInput(raw, p) {
    const s = raw === null || raw === undefined ? '' : String(raw);
    const isSet = (v) => v !== null && v !== undefined && v !== '';
    if (p.mode === 'number') {
      const t = s.trim();
      if (!t) return p.required ? { ok: false } : { ok: true, value: null };
      const n = Number(t.replace(',', '.'));
      if (!Number.isFinite(n)) return { ok: false };
      if (isSet(p.min) && n < Number(p.min)) return { ok: false };
      if (isSet(p.max) && n > Number(p.max)) return { ok: false };
      return { ok: true, value: n };
    }
    if (p.required && !s.trim()) return { ok: false };
    let re = null;
    try {
      re = p.pattern ? new RegExp(`^(?:${p.pattern})$`, 'u') : null;
    } catch {
      re = null;
    }
    if (re && s && !re.test(s)) return { ok: false };
    return { ok: true, value: s };
  }

  defineWidget('tessera-input', {
    props: (c) => ({
      label: c.label || 'Input',
      icon: c.uiIcon || '',
      mode: pick(c.mode, ['text', 'number', 'password'], 'text'),
      placeholder: c.placeholder || '',
      unit: c.unit || '',
      min: num(c.min, null),
      max: num(c.max, null),
      step: num(c.step, 1),
      required: c.required === true,
      pattern: c.pattern || '',
      patternMessage: c.patternMessage || '',
      sendOn: pick(c.sendOn, ['enter', 'change'], 'enter'),
    }),
    initial: () => ({ value: null }),
    input(msg, w) {
      // Passwords are never stored or sent to browsers.
      if (w.def.props.mode !== 'password') {
        const v = msg.payload;
        w.setState({ value: v === null || v === undefined ? null : v }, msg);
      }
      if (w.config.passthru) w.node.send(msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'change') return;
      const r = validateInput(value, w.def.props);
      if (!r.ok) return;
      if (w.def.props.mode !== 'password') w.setState({ value: r.value }, null, clientId);
      w.emit(r.value, clientId);
    },
  });

  // Form: several fields sent together as one object. Values a browser types
  // are its own until submitted; msg.payload pre-fills (and is stored).
  defineWidget('tessera-form', {
    props: (c) => ({
      label: c.label || 'Form',
      icon: c.uiIcon || '',
      fields: cleanFields(c.fields),
      submitLabel: c.submitLabel || 'Submit',
      cancelLabel: c.cancelLabel === undefined ? 'Cancel' : String(c.cancelLabel),
      resetOnSubmit: c.resetOnSubmit === true,
    }),
    initial: () => ({ value: null }),
    message(msg, w) {
      if (msg.ui && Array.isArray(msg.ui.fields)) {
        const fields = cleanFields(msg.ui.fields);
        if (!(msg._client && msg._client.id)) w.def.props.fields = fields;
        hub.deliver(msg, { t: 'props', id: w.node.id, props: { fields } });
      }
    },
    input(msg, w) {
      // An object pre-fills the fields it names; null or {} resets them to their defaults.
      const v = msg.payload;
      const keys = new Set(w.def.props.fields.map((f) => f.key));
      const value =
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(Object.entries(v).filter(([k]) => keys.has(k)))
          : null;
      w.setState({ value: value && Object.keys(value).length ? value : null }, msg);
      if (w.config.passthru) w.node.send(msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'submit' || !value || typeof value !== 'object') return;
      // Re-check on the server: a browser can't make the node send invalid values.
      const r = validateForm(w.def.props.fields, value);
      if (r.ok) w.emit(r.value, clientId);
    },
  });
};

// For tests: compared with ui/src/lib/form.js.
module.exports.form = { cleanFields, validateForm, coerce };
