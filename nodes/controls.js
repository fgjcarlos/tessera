'use strict';
// Node set `tessera-controls`: button, switch, slider, segmented, color.
// See nodes/lib/hub.js for the shared hub and widget factory.

const tessera = require('./lib/hub');

const { normalizeOptions, sameValue } = require('./lib/shared/options');
const orders = require('./lib/orders'); // #479

// '#rgb' or '#rrggbb' (any case) → '#rrggbb'; anything else → null.
function hexColor(v) {
  if (typeof v !== 'string') return null;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v.trim());
  if (!m) return null;
  const h = m[1].toLowerCase();
  return '#' + (h.length === 3 ? [...h].map((c) => c + c).join('') : h);
}

// Swatches come as a comma/space separated string (editor) or an array (msg.ui).
const swatchList = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[\s,]+/)).map(hexColor).filter(Boolean);

const DEFAULT_SWATCHES = '#ef4444, #f97316, #facc15, #22c55e, #06b6d4, #3b82f6, #8b5cf6, #ec4899, #ffffff';

module.exports = function (RED) {
  const { hub, defineWidget, num, toBool, reading } = tessera(RED);

  defineWidget('tessera-button', {
    roles: true, // #478
    props: (c) => ({
      label: c.label || (c.uiIcon || c.uiIconRight ? '' : 'Button'),
      variant: c.variant || 'solid',
      color: c.color || 'accent',
      size: c.size || 'md',
      icon: c.uiIcon || '',
      iconRight: c.uiIconRight || '',
      fullWidth: c.fullWidth !== false,
      confirm: c.confirm || '',
    }),
    event(ev, _value, w, clientId) {
      if (ev !== 'click') return;
      const { node, config } = w;
      RED.util.evaluateNodeProperty(config.payload, config.payloadType || 'str', node, {}, (err, val) => {
        if (err) return node.error(err);
        w.emit(val, clientId);
      });
    },
  });

  defineWidget('tessera-switch', {
    roles: true, // #478
    props: (c) => ({
      label: c.label || 'Switch',
      description: c.description || '',
      icon: c.uiIcon || '',
      confirm: c.confirm || '',
    }),
    initial: () => ({ value: false }),
    orders: { same: orders.sameBool },
    input(msg, w) {
      w.setState({ value: toBool(msg.payload) }, msg);
      if (w.config.passthru) w.pass(msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'change') return;
      w.sendOrder(!!value, clientId);
    },
  });

  defineWidget('tessera-slider', {
    roles: true, // #478
    props: (c) => ({
      label: c.label || 'Slider',
      min: num(c.min, 0),
      max: num(c.max, 100),
      step: num(c.step, 1),
      unit: c.unit || '',
      sendOn: c.sendOn === 'drag' ? 'drag' : 'release',
      confirm: c.confirm || '',
    }),
    initial: (c) => ({ value: num(c.min, 0) }),
    orders: {
      same: (real, sent, w) => orders.sameNumber(real, sent, { ...w.def.props, tolerance: w.config.tolerance }),
    },
    input(msg, w) {
      const v = reading(msg.payload);
      if (v === null) return; // a missing reading changes nothing and is not passed through
      w.setState({ value: v }, msg);
      if (w.config.passthru) w.pass(msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'change') return;
      w.sendOrder(Number(value), clientId);
    },
  });

  defineWidget('tessera-segmented', {
    roles: true, // #478
    props: (c) => ({
      label: c.label || '',
      icon: c.uiIcon || '',
      orientation: c.orientation === 'vertical' ? 'vertical' : 'horizontal',
      options: normalizeOptions(c.options),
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
      const opt = w.def.props.options.find((o) => sameValue(o.value, msg.payload));
      const v = msg.payload === null || msg.payload === '' ? null : opt ? opt.value : msg.payload;
      w.setState({ value: v }, msg);
      if (w.config.passthru) w.pass(msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'change') return;
      // Only values that are in the list: a browser can't make the node emit anything else.
      const opt = w.def.props.options.find((o) => sameValue(o.value, value));
      if (!opt) return;
      w.sendOrder(opt.value, clientId);
    },
  });

  defineWidget('tessera-color', {
    roles: true, // #478
    props: (c) => ({
      label: c.label || 'Color',
      icon: c.uiIcon || '',
      swatches: swatchList(c.swatches === undefined ? DEFAULT_SWATCHES : c.swatches),
      custom: c.custom !== false,
    }),
    initial: () => ({ value: null }),
    input(msg, w) {
      const v = hexColor(msg.payload);
      if (v === null) return; // not a colour: the value stays and nothing is passed through
      w.setState({ value: v }, msg);
      if (w.config.passthru) w.pass(msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'change') return;
      const v = hexColor(value);
      const p = w.def.props; // msg.ui merges into it (swatches may then be a string or an array)
      if (!v || (!p.custom && !swatchList(p.swatches).includes(v))) return;
      w.setState({ value: v });
      w.emit(v, clientId);
    },
  });
};
