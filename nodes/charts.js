'use strict';
// Node set `tessera-charts`: chart, bar, pie.
// See nodes/lib/hub.js for the shared hub and widget factory.

const tessera = require('./lib/hub');

// Bar and pie data: same rules as ui/src/lib/categorical.js (test/categorical.test.js compares both).
const toNum = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));

/** { label: value } or [{ label, value, series? }] → { [series]: { [label]: value } } (in order). */
function groups(payload, fallback, single) {
  const out = new Map();
  const put = (series, label, value) => {
    const v = toNum(value);
    if (label === undefined || label === null || label === '' || !Number.isFinite(v)) return;
    if (!out.has(series)) out.set(series, new Map());
    out.get(series).set(String(label), v);
  };
  if (Array.isArray(payload)) {
    for (const it of payload) {
      if (!it || typeof it !== 'object') continue;
      put(!single && it.series != null && it.series !== '' ? String(it.series) : fallback, it.label, it.value);
    }
  } else if (payload && typeof payload === 'object') {
    for (const [label, value] of Object.entries(payload)) put(fallback, label, value);
  }
  return out;
}

/**
 * Applies a msg.payload. Each series in the message replaces that series
 * (bar charts: one series per msg.topic); `single` (pie) replaces everything.
 * null, [] or {} clear the chart.
 */
function applyData(state, payload, { topic, single = false } = {}) {
  const fallback = topic === undefined || topic === null || topic === '' || single ? 'value' : String(topic);
  const g = groups(payload, fallback, single);
  if (!g.size) {
    const empty =
      payload === null ||
      (Array.isArray(payload) && !payload.length) ||
      (typeof payload === 'object' && !Object.keys(payload).length);
    return empty ? { labels: [], series: [], data: {} } : state;
  }
  const data = single ? {} : { ...state.data };
  const series = single ? [] : state.series.slice();
  const labels = single ? [] : state.labels.slice();
  for (const [s, values] of g) {
    data[s] = Object.fromEntries(values);
    if (!series.includes(s)) series.push(s);
    for (const l of values.keys()) if (!labels.includes(l)) labels.push(l);
  }
  // drop labels no series has any more
  const used = labels.filter((l) => series.some((s) => data[s] && l in data[s]));
  return { labels: used, series, data };
}

module.exports = function (RED) {
  const { hub, defineWidget, num, pick, reading } = tessera(RED);

  defineWidget('tessera-chart', {
    props: (c) => ({
      label: c.label || 'Chart',
      unit: c.unit || '',
      window: num(c.window, 300),
      maxPoints: num(c.maxPoints, 2000),
      gaps: c.gaps === true, // off when missing: charts deployed before the option keep skipping a missing reading
      exportable: c.exportable !== false, // #251: the CSV download button, on by default (a node deployed before it reads on)
    }),
    initial: () => ({ points: [] }),
    input(msg, w) {
      // [] clears; number appends a point to series msg.topic
      if (Array.isArray(msg.payload) && msg.payload.length === 0) {
        return w.setState({ points: [] }, msg);
      }
      const y = reading(msg.payload);
      const { maxPoints, gaps } = w.def.props;
      if (y === null && !gaps) return; // a missing reading is no point (not a 0)
      const p = [Number(msg.timestamp) || Date.now(), msg.topic || 'value', y];
      if (!(msg._client && msg._client.id)) {
        // gaps: a series that already ends in a gap gets no second one (a dead sensor is not a point flood)
        if (y === null) {
          const last = w.state.points.findLast((q) => q[1] === p[1]);
          if (last && last[2] === null) return;
        }
        // by timestamp, after equal ones (same rule as ui/src/lib/points.js); an old point is trimmed first
        const pts = w.state.points;
        let i = pts.length;
        // shortcut: linear walk-back is O(n) per late point, so a fully reversed backfill is O(n²) in maxPoints (fine at the default 2000), upgrade to binary search or collect the batch and sort once if a very large maxPoints gets reversed history
        while (i && pts[i - 1][0] > p[0]) i--;
        pts.splice(i, 0, p);
        if (pts.length > maxPoints) pts.splice(0, pts.length - maxPoints);
      }
      hub.deliver(msg, { t: 'append', id: w.node.id, points: [p] });
    },
  });

  // Bar and pie: categorical values. A click (or Enter) on a bar or a slice
  // sends { label, series, value }.
  function categorical(single, props) {
    return {
      props,
      initial: () => ({ labels: [], series: [], data: {} }),
      input(msg, w) {
        const topic = single ? undefined : msg.topic;
        w.setState(applyData(w.state, msg.payload, { topic, single }), msg);
      },
      event(ev, value, w, clientId) {
        if (ev !== 'select' || !value || typeof value !== 'object') return;
        const series = single ? 'value' : String(value.series);
        const v = w.state.data[series] && w.state.data[series][String(value.label)];
        if (typeof v !== 'number') return; // only values the server has
        w.emit({ label: String(value.label), series, value: v }, clientId);
      },
    };
  }

  const barProps = (c) => ({
    label: c.label || 'Bar chart',
    icon: c.uiIcon || '',
    unit: c.unit || '',
    decimals: num(c.decimals, 0),
    orientation: pick(c.orientation, ['vertical', 'horizontal'], 'vertical'),
    stacked: c.stacked === true,
    showValues: c.showValues !== false,
    min: num(c.min, null),
    max: num(c.max, null),
    exportable: c.exportable !== false, // #251
  });
  const pieProps = (c) => ({
    label: c.label || 'Pie chart',
    icon: c.uiIcon || '',
    unit: c.unit || '',
    decimals: num(c.decimals, 0),
    donut: c.donut !== false,
    labels: pick(c.labels, ['percent', 'value', 'none'], 'percent'),
    exportable: c.exportable !== false, // #251
  });
  defineWidget('tessera-bar', categorical(false, barProps));
  defineWidget('tessera-pie', categorical(true, pieProps));
};

// For tests: compared with ui/src/lib/categorical.js.
module.exports.applyData = applyData;
