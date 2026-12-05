'use strict';
// Node set `tessera-indicators`: stat, text, status, progress, gauge.
// See nodes/lib/hub.js for the shared hub and widget factory.

const tessera = require('./lib/hub');

// Status states and colours: generated from ui/src/lib/status.js (ui/scripts/build-shared.mjs).
const { STATUS_COLORS, cleanStates } = require('./lib/shared/status');
// Sparkline ring size, shared with the browser (ui/src/lib/stat.js): `init` sends this many samples.
const { STAT_HISTORY } = require('./lib/shared/stat');

module.exports = function (RED) {
  const { hub, defineWidget, num, pick, reading } = tessera(RED);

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
    // #203: a tag feed keeps its numeric samples of one coalesce window here, so the flush sends all of them.
    setup(w) {
      w.sampleQueue = [];
      w.coalesceFlush = () => ({
        t: 'sample',
        id: w.node.id,
        value: w.state.value,
        ts: w.state.ts,
        samples: w.sampleQueue.splice(0),
      });
    },
    input(msg, w) {
      const value = msg.payload;
      const history = (w.state.history || []).slice(-(STAT_HISTORY - 1));
      if (typeof value === 'number') history.push(value);
      const ts = Date.now();
      const perClient = !!(msg && msg._client && msg._client.id);
      if (!perClient) w.state = { value, history, ts };
      const samples = typeof value === 'number' ? [value] : [];
      // A tag feed is coalesced: queue the sample, the hub flush sends one message per window. A wire (or a
      // per-client message) goes out at once, and still persists the full history above for `init`.
      if (w.fromTag) {
        w.sampleQueue.push(...samples);
        return hub.coalesce(w);
      }
      hub.deliver(msg, { t: 'sample', id: w.node.id, value, ts, samples });
    },
  });

  const TEXT_SIZES = ['sm', 'md', 'lg', 'xl'];
  const TEXT_ALIGN = ['left', 'center', 'right'];
  const TEXT_COLORS = STATUS_COLORS;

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
      w.setState({ value: reading(msg.payload) }, msg);
    },
  });
};
