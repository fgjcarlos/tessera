'use strict';
// Node set `tessera-inputs`: dropdown, input, form, date/time picker, file input.
// See nodes/lib/hub.js for the shared hub and widget factory.

const tessera = require('./lib/hub');

const { asList, normalizeOptions, pickMany, sameValue } = require('./lib/shared/options');
const { isSet, cleanFields, validateForm, withoutPasswords } = require('./lib/shared/form');
const { configOf } = require('./lib/upload');
const orders = require('./lib/orders'); // #479

// Date / time picker: same rules as ui/src/lib/datetime.js (test/datetime.test.js compares both).
const DT_MODES = ['date', 'time', 'datetime', 'range'];
const DT_DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;
const realDay = (s) => {
  if (!DT_DATE.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
};

const isEmpty = (mode, v) => (mode === 'range' ? !v || (!v.from && !v.to) : !v);

// A min/max given as a date ('YYYY-MM-DD') bounds whole days, also in datetime mode.
const cut = (v, bound) => (bound.length === 10 ? v.slice(0, 10) : v);

function checkOne(mode, v, p) {
  const ok =
    mode === 'time' ? TIME.test(v) : mode === 'datetime' ? DATETIME.test(v) && realDay(v.slice(0, 10)) : realDay(v);
  if (!ok) return mode === 'time' ? 'Invalid time' : 'Invalid date';
  if (p.min && cut(v, p.min) < p.min) return `From ${p.min}`;
  if (p.max && cut(v, p.max) > p.max) return `Until ${p.max}`;
  return '';
}

/** Checks an input-form value against { min, max, required }. `{ ok, error }`. */
function checkValue(mode, value, p = {}) {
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

module.exports = function (RED) {
  const { hub, defineWidget, num, pick } = tessera(RED);

  defineWidget('tessera-dropdown', {
    roles: true, // #478
    props: (c) => ({
      label: c.label || 'Select',
      icon: c.uiIcon || '',
      placeholder: c.placeholder || '',
      options: normalizeOptions(c.options),
      ...(c.multiple === true && { multiple: true }), // #457: the value is an array, in and out
    }),
    initial: () => ({ value: null }),
    message(msg, w) {
      if (!Array.isArray(msg.options)) return;
      const options = normalizeOptions(msg.options);
      if (!(msg._client && msg._client.id)) w.def.props.options = options;
      hub.deliver(msg, { t: 'props', id: w.def.id, props: { options } });
    },
    orders: { same: orders.samePick },
    input(msg, w) {
      const known = (x) => {
        const opt = w.def.props.options.find((o) => sameValue(o.value, x));
        return opt ? opt.value : x;
      };
      const { payload } = msg;
      const v = w.def.props.multiple
        ? asList(payload).map(known)
        : payload === null || payload === ''
          ? null
          : known(payload);
      w.setState({ value: v }, msg);
      if (w.config.passthru) w.pass(msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'change') return;
      // Only values that are in the list: a browser can't make the node emit anything else.
      if (w.def.props.multiple) {
        if (!Array.isArray(value)) return;
        const { values, unknown } = pickMany(w.def.props.options, value);
        if (unknown) return;
        return w.sendOrder(values, clientId);
      }
      const opt = w.def.props.options.find((o) => sameValue(o.value, value));
      if (!opt) return;
      w.sendOrder(opt.value, clientId);
    },
  });

  // Input validation: same rules as ui/src/lib/validate.js; the server re-checks every value.
  function validateInput(raw, p) {
    const s = raw === null || raw === undefined ? '' : String(raw);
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
    roles: true, // #478
    props: (c) => ({
      label: c.label || 'Input',
      icon: c.uiIcon || '',
      mode: pick(c.mode, ['text', 'number', 'password', 'multiline'], 'text'),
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
    orders: {
      same(real, sent, w) {
        if (sent === null || sent === '') return real === null || real === ''; // emptied
        if (typeof sent !== 'number') return String(real ?? '') === sent; // a tag may hold the digits as a number
        return orders.sameNumber(real, sent, { ...w.def.props, tolerance: w.config.tolerance });
      },
    },
    input(msg, w) {
      // Passwords are never stored or sent to browsers.
      if (w.def.props.mode !== 'password') {
        const v = msg.payload;
        w.setState({ value: v === null || v === undefined ? null : v }, msg);
      }
      if (w.config.passthru) w.pass(msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'change') return;
      const r = validateInput(value, w.def.props);
      if (!r.ok) return;
      if (w.def.props.mode === 'password') return w.emit(r.value, clientId); // its value is not kept: no waiting
      w.sendOrder(r.value, clientId);
    },
  });

  // Date / time picker. The browser sends the value as its inputs hold it plus
  // the timestamp(s) in its own time zone; the server checks the format and
  // limits again. Datetime values are stored as ISO (UTC) so every browser
  // shows them in its local time.
  defineWidget('tessera-datetime', {
    roles: true, // #478
    props: (c) => ({
      label: c.label || 'Date',
      icon: c.uiIcon || '',
      mode: pick(c.mode, DT_MODES, 'date'),
      min: c.min ? String(c.min) : '',
      max: c.max ? String(c.max) : '',
      required: c.required === true,
    }),
    initial: () => ({ value: null }),
    input(msg, w) {
      const v = msg.payload;
      w.setState({ value: v === undefined || v === '' ? null : v }, msg);
      if (w.config.passthru) w.pass(msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'change' || !value || typeof value !== 'object') return;
      const p = w.def.props;
      const v = value.value;
      const ts = value.timestamp;
      if (isEmpty(p.mode, v)) {
        if (p.required) return;
        w.setState({ value: null });
        return w.emit(null, clientId, { timestamp: null });
      }
      if (!checkValue(p.mode, v, p).ok) return;
      const finite = (n) => typeof n === 'number' && Number.isFinite(n);
      if (p.mode === 'range' ? !(ts && finite(ts.from) && finite(ts.to)) : p.mode !== 'time' && !finite(ts)) return;
      const payload =
        p.mode === 'datetime' ? new Date(ts).toISOString() : p.mode === 'range' ? { from: v.from, to: v.to } : v;
      w.setState({ value: payload });
      w.emit(
        payload,
        clientId,
        p.mode === 'time' ? {} : { timestamp: p.mode === 'range' ? { from: ts.from, to: ts.to } : ts },
      );
    },
  });

  // Form: several fields sent together as one object. Values a browser types
  // are its own until submitted; msg.payload pre-fills (and is stored).
  // A password is never stored or sent to a browser: a pre-fill kept from when the field had another type goes too.
  const forgetPasswords = (w) => {
    const value = withoutPasswords(w.def.props.fields, w.state.value);
    if (value !== w.state.value) w.setState({ value: Object.keys(value).length ? value : null });
  };
  defineWidget('tessera-form', {
    roles: true, // #478
    props: (c) => ({
      label: c.label || 'Form',
      icon: c.uiIcon || '',
      fields: cleanFields(c.fields),
      submitLabel: c.submitLabel || 'Submit',
      cancelLabel: c.cancelLabel === undefined ? 'Cancel' : String(c.cancelLabel),
      resetOnSubmit: c.resetOnSubmit === true,
    }),
    initial: () => ({ value: null }),
    setup: forgetPasswords,
    // Cleaned before it is stored or sent: the default of a password field must not reach a browser.
    cleanUi: ({ fields, ...ui }) => (Array.isArray(fields) ? { ...ui, fields: cleanFields(fields) } : ui),
    message(msg, w) {
      if (msg.ui && Array.isArray(msg.ui.fields)) forgetPasswords(w);
    },
    input(msg, w) {
      // An object pre-fills the fields it names; null or {} resets them to their defaults.
      const v = msg.payload;
      const keys = new Set(w.def.props.fields.filter((f) => f.type !== 'password').map((f) => f.key));
      const value =
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(Object.entries(v).filter(([k]) => keys.has(k)))
          : null;
      w.setState({ value: value && Object.keys(value).length ? value : null }, msg);
      if (w.config.passthru) w.pass(msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'submit' || !value || typeof value !== 'object') return;
      // Re-check on the server: a browser can't make the node send invalid values.
      const r = validateForm(w.def.props.fields, value);
      if (r.ok) w.emit(r.value, clientId);
    },
  });

  // File input (#288): the browser asks for a one-time token (`ticket`) and uploads with POST /<path>/upload; everything
  // else is in nodes/lib/upload.js. The widget has no state and no wire input: msg.ui changes the props, which are hints
  // (the server checks the node's config).
  defineWidget('tessera-file-input', {
    props: (c) => {
      const cfg = configOf(c, c.id);
      return {
        label: c.label || 'Upload a file',
        icon: c.uiIcon || '',
        accept: cfg.exts.map((e) => `.${e}`),
        maxSize: cfg.max,
      };
    },
    stateless: () => true,
    setup: (w) => hub.uploads.configure(w),
    event(ev, value, w, clientId) {
      if (ev === 'ticket') hub.uploads.ticket(w, clientId, value).catch((err) => w.node.error(err));
      else if (ev === 'cancel') hub.uploads.cancel(w, clientId, value);
    },
  });
};

// For tests: compared with ui/src/lib/form.js.
module.exports.form = { cleanFields, validateForm };
module.exports.datetime = { checkValue };
