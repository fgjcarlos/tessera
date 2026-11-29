'use strict';
// Node set `tessera-indicators`: stat, text, status, progress, gauge.
// See nodes/lib/hub.js for the shared hub and widget factory.

const tessera = require('./lib/hub');

module.exports = function (RED) {
  const { defineWidget, num, pick } = tessera(RED);

  const HIST = 40;
  defineWidget('tessera-stat', {
    props: (c) => ({
      label: c.label || 'Value',
      unit: c.unit || '',
      decimals: num(c.decimals, 1),
      icon: c.uiIcon || '',
      warn: num(c.warn, null),
      alarm: num(c.alarm, null),
      sparkline: c.sparkline !== false,
    }),
    initial: () => ({ value: null, history: [] }),
    input(msg, w) {
      const value = msg.payload;
      const history = (w.state.history || []).slice(-(HIST - 1));
      if (typeof value === 'number') history.push(value);
      w.setState({ value, history, ts: Date.now() }, msg);
    },
  });

  const TEXT_SIZES = ['sm', 'md', 'lg', 'xl'];
  const TEXT_ALIGN = ['left', 'center', 'right'];
  const TEXT_COLORS = ['neutral', 'accent', 'success', 'warning', 'danger'];

  defineWidget('tessera-text', {
    props: (c) => ({
      label: c.label || '',
      icon: c.uiIcon || '',
      format: c.format || '',
      size: pick(c.size, TEXT_SIZES, 'md'),
      align: pick(c.align, TEXT_ALIGN, 'left'),
      color: pick(c.color, TEXT_COLORS, 'neutral'),
      markdown: c.markdown === true,
    }),
    initial: () => ({ value: null }),
    input(msg, w) {
      w.setState({ value: msg.payload }, msg);
    },
  });

  // Status states: same shape and defaults as ui/src/lib/status.js (cleanStates).
  const DEFAULT_STATES = [
    { value: 'true', label: 'On', color: 'success', icon: '', blink: false },
    { value: 'false', label: 'Off', color: 'neutral', icon: '', blink: false },
  ];
  function cleanStates(list) {
    if (!Array.isArray(list)) return DEFAULT_STATES.map((s) => ({ ...s }));
    return list
      .filter((s) => s && typeof s === 'object' && s.value !== undefined && s.value !== null && s.value !== '')
      .map((s) => ({
        value: String(s.value),
        label: s.label ? String(s.label) : '',
        color: pick(s.color, TEXT_COLORS, 'neutral'),
        icon: s.icon ? String(s.icon) : '',
        blink: s.blink === true || s.blink === 'true',
      }));
  }

  defineWidget('tessera-status', {
    props: (c) => ({
      label: c.label || 'Status',
      icon: c.uiIcon || '',
      style: pick(c.style, ['led', 'pill', 'tile'], 'led'),
      states: cleanStates(c.states),
    }),
    initial: () => ({ value: null }),
    input(msg, w) {
      const v = msg.payload;
      w.setState({ value: v !== null && typeof v === 'object' ? JSON.stringify(v) : v }, msg);
    },
  });

  defineWidget('tessera-progress', {
    props: (c) => ({
      label: c.label || 'Level',
      icon: c.uiIcon || '',
      unit: c.unit || '',
      min: num(c.min, 0),
      max: num(c.max, 100),
      decimals: num(c.decimals, 0),
      warn: num(c.warn, null),
      alarm: num(c.alarm, null),
      orientation: pick(c.orientation, ['horizontal', 'vertical'], 'horizontal'),
      showValue: c.showValue === true,
    }),
    initial: () => ({ value: null }),
    input(msg, w) {
      const v = Number(msg.payload);
      w.setState({ value: msg.payload === null || msg.payload === '' || !Number.isFinite(v) ? null : v }, msg);
    },
  });

  defineWidget('tessera-gauge', {
    props: (c) => ({
      label: c.label || 'Gauge',
      unit: c.unit || '',
      min: num(c.min, 0),
      max: num(c.max, 100),
      decimals: num(c.decimals, 1),
      warn: num(c.warn, null),
      alarm: num(c.alarm, null),
    }),
    initial: () => ({ value: null }),
    input(msg, w) {
      w.setState({ value: Number(msg.payload) }, msg);
    },
  });
};
