'use strict';
// Node set `tessera-charts`: chart, bar, pie.
// See nodes/lib/hub.js for the shared hub and widget factory.

const tessera = require('./lib/hub');
// State colours of the timeline: generated from ui/src/lib/status.js (ui/scripts/build-shared.mjs).
const { cleanStates } = require('./lib/shared/status');
const { cleanLimits } = require('./lib/shared/chartAxis');
const { trimChanges } = require('./lib/shared/timeline');

// The states a new state timeline starts with, shaped like the status widget's `states`.
const TIMELINE_STATES = [
  { value: 'run', label: 'Run', color: 'success' },
  { value: 'idle', label: 'Idle', color: 'warning' },
  { value: 'stop', label: 'Stop', color: 'neutral' },
  { value: 'fault', label: 'Fault', color: 'danger' },
];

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

  // #268: the tags a chart follows: the list `tags` plus the single `tag` of #158 (kept: charts bound with it still work).
  // Each tag is a series named by its full name (the tag table feeds `msg.topic` = the name).
  const names = (list) => [
    ...new Set(
      list
        .filter((n) => typeof n === 'string')
        .map((n) => n.trim())
        .filter(Boolean),
    ),
  ];
  const listed = (c) => names(Array.isArray(c.tags) ? c.tags : []); // the `tags` list alone
  const chartTags = (c) => names([...listed(c), c.tag]);

  defineWidget('tessera-chart', {
    props: (c) => ({
      label: c.label || 'Chart',
      unit: c.unit || '',
      min: num(c.min, null), // #449: null = automatic, as before
      max: num(c.max, null),
      limits: cleanLimits(c.limits), // #449: lines across the plot: { value, label, color, axis? }
      rightSeries: String(c.rightSeries ?? ''), // #449: the series on a second axis, with its own unit; none = one axis
      rightUnit: c.rightUnit || '',
      rightMin: num(c.rightMin, null),
      rightMax: num(c.rightMax, null),
      window: num(c.window, 300),
      maxPoints: num(c.maxPoints, 2000),
      gaps: c.gaps === true, // off when missing: charts deployed before the option keep skipping a missing reading
      exportable: c.exportable !== false, // #251: the CSV download button, on by default (a node deployed before it reads on)
      tags: chartTags(c), // #268: the browser asks the history of these (GET /<path>/history) when `range` is set
      range: pick(c.range, ['1h', '8h', '24h', '7d'], ''), // '' = a flow-fed chart, as before: no history, no range picker
    }),
    tags: chartTags,
    // A bad or stale tag. One tag keeps the veil of #158 (the tile says "No data"); with several it would hide the good
    // ones. A chart with a `tags` list also gets, with gaps on, one gap in the tag's series (a null reading, see input);
    // one bound only with the single `tag` is as before #268: the veil and nothing else.
    quality(w, name, q) {
      if (w.def.props.tags.length === 1) {
        w.def.props.quality = q; // like hub.show: a browser opened later gets it in init
        hub.broadcast({ t: 'props', id: w.node.id, props: { quality: q } });
      }
      if (q && listed(w.config).length) w.receive({ payload: null, topic: name }); // input() keeps it only with gaps on
    },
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

  // State timeline (#89): `points` = [[timestamp, series, state], ...] by timestamp, bounded by maxChanges and
  // delivered like the chart's (`append` for one change, `state` when a history replaces a series).
  // A band is the span from one change of a series to the next one; the last stays open (`to: null`).
  defineWidget('tessera-state-timeline', {
    props: (c) => ({
      label: c.label || 'State timeline',
      window: num(c.window, 28800),
      maxChanges: num(c.maxChanges, 2000),
      states: cleanStates(Array.isArray(c.states) ? c.states : TIMELINE_STATES),
    }),
    initial: () => ({ points: [] }),
    input(msg, w) {
      const { maxChanges } = w.def.props;
      // one change, or null when there is no usable state (null, '', objects): never a state called "null"
      const change = (topic, payload, timestamp) => {
        const state =
          payload === null || payload === undefined || typeof payload === 'object' ? '' : String(payload).trim();
        return (
          state && [
            Number(timestamp) || Date.now(),
            topic === undefined || topic === null || topic === '' ? 'value' : String(topic),
            state,
          ]
        );
      };
      const pts = w.state.points;
      if (Array.isArray(msg.payload)) {
        // [] clears; a history replaces every series it names (loading it twice is the same as once)
        if (!msg.payload.length) return w.setState({ points: [] }, msg);
        const items = msg.payload
          .map((it) => (it && typeof it === 'object' ? change(it.topic ?? msg.topic, it.payload, it.timestamp) : null))
          .filter(Boolean);
        if (!items.length) return;
        const names = new Set(items.map((p) => p[1]));
        // sort is stable: equal timestamps keep their order
        const next = pts
          .filter((p) => !names.has(p[1]))
          .concat(items)
          .sort((a, b) => a[0] - b[0]);
        return w.setState({ points: trimChanges(next, maxChanges) }, msg);
      }
      const p = change(msg.topic, msg.payload, msg.timestamp);
      if (!p) return;
      if (!(msg._client && msg._client.id)) {
        const last = pts.findLast((q) => q[1] === p[1]);
        if (last && last[2] === p[2] && last[0] <= p[0]) return; // no change: a poller repeating the state is not history
        // by timestamp, after equal ones (same rule as the chart); an old change is trimmed first
        let i = pts.length;
        while (i && pts[i - 1][0] > p[0]) i--;
        pts.splice(i, 0, p);
        const kept = trimChanges(pts, maxChanges);
        if (kept !== pts) pts.splice(0, pts.length, ...kept);
      }
      hub.deliver(msg, { t: 'append', id: w.node.id, points: [p] });
    },
    // A click sends the band: only its identifiers come from the browser, the rest from the stored history.
    event(ev, value, w, clientId) {
      if (ev !== 'select' || !value || typeof value !== 'object' || typeof value.from !== 'number') return;
      const series = String(value.series);
      const pts = w.state.points;
      // the last change at that time: the browser draws it (an earlier one at the same time is a zero-length band)
      const i = pts.findLastIndex((p) => p[1] === series && p[0] === value.from);
      if (i < 0) return;
      const next = pts.slice(i + 1).find((p) => p[1] === series);
      w.emit({ series, state: pts[i][2], from: pts[i][0], to: next ? next[0] : null }, clientId);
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
