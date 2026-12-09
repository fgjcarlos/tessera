// What chart, bar and pie export (#251, design note on #90 §5): pure columns + rows for `download()` of
// csv-export.js. Loaded on click next to it (`await import('../lib/chart-csv.js')`), never statically, so it
// is its own chunk and touches neither the core nor a widget's size budget.

const iso = (ts) => {
  const d = new Date(ts);
  return Number.isFinite(d.getTime()) ? d.toISOString() : '';
};

/**
 * The chart's points in the x range on screen: `time` (ISO 8601 UTC), `series`, `value` (raw; a gap is empty).
 * `min`/`max` are the uPlot x scale in seconds, read at click time — the trailing `window` at this base, so
 * a later pan/zoom follows. No range (the plot was never drawn) = nothing to export, the header alone.
 * @param {[number, string, number|null][]} points `[ts_ms, series, y]`, in timestamp order
 */
export function chartCsv(points, { min, max } = {}) {
  const inside = (t) => t / 1000 >= min && t / 1000 <= max; // the same division as the plot's x data
  return {
    columns: ['time', 'series', 'value'],
    rows: points.filter(([t]) => inside(t)).map(([t, s, y]) => [iso(t), s, y ?? '']),
  };
}

/**
 * Bar and pie: `label` + one column per series, one row per label, raw numbers (not the on-screen rounding),
 * a missing value empty. A pie is `single`: its one series is `value`, whatever the state holds.
 * @param {{ labels: string[], series: string[], data: Record<string, Record<string, number>> }} [state]
 */
export function categoricalCsv(state, { single = false } = {}) {
  const { labels = [], series = [], data = {} } = state ?? {};
  const cols = single ? ['value'] : series;
  return {
    columns: ['label', ...cols],
    rows: labels.map((l) => [l, ...cols.map((s) => data[s]?.[l] ?? '')]),
  };
}
