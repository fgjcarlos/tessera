'use strict';
// The runtime of the knob. Tessera's hub stores the last value and sends it to the browsers; the knob's changes go out of the node.
module.exports = function (RED) {
  const tessera = require('@fgjcarlos/node-red-tessera')(RED);
  const { num } = tessera;

  tessera.defineWidget('fgjcarlos-knob', {
    // the browser module (and the folder it's in) is served by the dashboard
    client: require.resolve('./client/knob.js'),
    // the builder palette entry and inspector fields
    catalog: {
      label: 'Knob',
      icon: 'circle-gauge',
      category: 'controls',
      description: 'A rotary knob to set a value',
      tags: ['knob', 'dial', 'rotary', 'setpoint'],
      size: [3, 2],
      outputs: 1,
      messages: { input: 'number → the value', output: 'number: the value the user set' },
      props: { label: 'Knob', min: 0, max: 100, step: 1, unit: '' },
      // props the builder edits in place (double-click the title); `style: [...]` would list the ones copy / paste style carries
      inline: ['label'],
      sample: { value: 40 },
      fields: [
        { key: 'label', label: 'Label', type: 'text', group: 'Content' },
        { key: 'unit', label: 'Unit', type: 'text', group: 'Content' },
        { key: 'min', label: 'Min', type: 'number', group: 'Behaviour' },
        { key: 'max', label: 'Max', type: 'number', group: 'Behaviour' },
        { key: 'step', label: 'Step', type: 'number', group: 'Behaviour', min: 0 },
      ],
    },
    // node config → the props the browser gets
    props: (c) => ({
      label: c.label || '',
      icon: c.uiIcon || '',
      unit: c.unit || '',
      min: num(c.min, 0),
      max: num(c.max, 100),
      step: num(c.step, 1),
    }),
    initial: () => null,
    // msg.payload → the state every browser shows
    input(msg, w) {
      const v = Number(msg.payload);
      if (Number.isFinite(v)) w.setState({ value: v }, msg);
    },
    // ctx.emit('change', value) in the browser → the node's output
    event(ev, value, w, clientId) {
      if (ev !== 'change' || !Number.isFinite(value)) return;
      const { min, max } = w.def.props;
      const inside = Math.min(max, Math.max(min, value)); // it comes from a browser: never trust it
      w.setState({ value: inside }); // every browser follows, this one too
      w.emit(inside, clientId);
    },
  });
};
