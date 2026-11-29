// Bar and pie charts: categorical data and axis helpers. Pure functions shared
// by the widgets, the docs and the tests. Keep applyData in sync with the copy
// in nodes/charts.js (test/categorical.test.js compares both).
//
// State: { labels: ['Mon', 'Tue'], series: ['2025', '2026'], data: { '2025': { Mon: 3, Tue: 5 }, … } }

export const EMPTY = { labels: [], series: [], data: {} };

const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));

/** { label: value } or [{ label, value, series? }] → { [series]: { [label]: value } } (in order). */
function groups(payload, fallback, single) {
  const out = new Map();
  const put = (series, label, value) => {
    const v = num(value);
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
export function applyData(state, payload, { topic, single = false } = {}) {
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

/** Tick values for an axis from min to max: "nice" steps (1, 2, 5 × 10ⁿ). */
export function niceTicks(min, max, count = 5) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (min === max) max = min + 1;
  const raw = (max - min) / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const lo = Math.floor(min / step + 1e-9) * step;
  const hi = Math.ceil(max / step - 1e-9) * step;
  const out = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(+v.toFixed(10));
  return out;
}

/** Theme color of the i-th series or slice (the six --series-N tokens, then lighter/darker variants). */
export function seriesColor(i) {
  const base = `var(--series-${(i % 6) + 1})`;
  const round = Math.floor(i / 6) % 3;
  return round === 0 ? base : `color-mix(in srgb, ${base} 60%, ${round === 1 ? 'var(--fg)' : 'var(--bg)'})`;
}
