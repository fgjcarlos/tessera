'use strict';
// Node set `tessera-inputs`: dropdown, input.
// See nodes/lib/hub.js for the shared hub and widget factory.

const tessera = require('./lib/hub');

module.exports = function (RED) {
  const { hub, defineWidget, num, pick } = tessera(RED);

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
};
