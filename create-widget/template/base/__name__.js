'use strict';
// The runtime of the widget, in Node.js. Tessera keeps the state, sends it to every browser and to the ones that open
// later. The guide: https://fgjcarlos.github.io/tessera/guides/widget-package/
module.exports = function (RED) {
  const tessera = require('@fgjcarlos/node-red-tessera')(RED);
  const { num } = tessera;

  tessera.defineWidget('__type__', {
    // the browser module: the dashboard serves its folder
    client: require.resolve('./client/__name__.js'),

    // the entry in the builder's palette, and the fields of its inspector
    catalog: {
      label: '__label__',
      icon: '__icon__',
      category: '__category__',
      description: 'A number with buttons to change it',
      tags: ['number', 'setpoint'],
      size: [3, 2],
      outputs: 1,
      messages: { input: 'number: the value shown', output: 'number: the value after a button is pressed' },
      props: { label: '__label__', unit: '', min: 0, max: 100, step: 1 },
      inline: ['label'],
      sample: { value: 40 }, // the state shown in the builder
      fields: [
        { key: 'label', label: 'Label', type: 'text', group: 'Content' },
        { key: 'unit', label: 'Unit', type: 'text', group: 'Content' },
        { key: 'min', label: 'Min', type: 'number', group: 'Behaviour' },
        { key: 'max', label: 'Max', type: 'number', group: 'Behaviour' },
        { key: 'step', label: 'Step', type: 'number', group: 'Behaviour', min: 0 },
      ],
    },

    // the configuration of the node → the props the browser gets
    props: (config) => ({
      label: config.label || '',
      icon: config.uiIcon || '',
      unit: config.unit || '',
      min: num(config.min, 0),
      max: num(config.max, 100),
      step: num(config.step, 1),
    }),
    initial: () => null,

    // msg.payload → the state of every browser
    input(msg, w) {
      const value = Number(msg.payload);
      if (Number.isFinite(value)) w.setState({ value }, msg);
    },

    // ctx.emit(event, value) in the browser → here. Never trust `value`: it comes from a browser. The sum is done here,
    // not in the browser, so two operators pressing at once don't undo each other.
    event(event, value, w, clientId) {
      if (event !== 'step' || (value !== 1 && value !== -1)) return;
      const { min, max, step } = w.def.props;
      const next = Number(((w.state?.value ?? min) + value * step).toFixed(6));
      const clamped = Math.min(max, Math.max(min, next));
      w.setState({ value: clamped }); // every browser follows
      w.emit(clamped, clientId); // the output of the node
    },
  });
};
