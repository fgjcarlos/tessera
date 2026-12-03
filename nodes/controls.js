'use strict';
// Node set `tessera-controls`: button, switch, slider.
// See nodes/lib/hub.js for the shared hub and widget factory.

const tessera = require('./lib/hub');

module.exports = function (RED) {
  const { defineWidget, num, toBool, reading } = tessera(RED);

  defineWidget('tessera-button', {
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
    props: (c) => ({ label: c.label || 'Switch', description: c.description || '', icon: c.uiIcon || '' }),
    initial: () => ({ value: false }),
    input(msg, w) {
      w.setState({ value: toBool(msg.payload) }, msg);
      if (w.config.passthru) w.node.send(msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'change') return;
      const v = !!value;
      w.setState({ value: v });
      w.emit(v, clientId);
    },
  });

  defineWidget('tessera-slider', {
    props: (c) => ({
      label: c.label || 'Slider',
      min: num(c.min, 0),
      max: num(c.max, 100),
      step: num(c.step, 1),
      unit: c.unit || '',
    }),
    initial: (c) => ({ value: num(c.min, 0) }),
    input(msg, w) {
      const v = reading(msg.payload);
      if (v === null) return; // a missing reading changes nothing and is not passed through
      w.setState({ value: v }, msg);
      if (w.config.passthru) w.node.send(msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'change') return;
      const v = Number(value);
      w.setState({ value: v });
      w.emit(v, clientId);
    },
  });
};
