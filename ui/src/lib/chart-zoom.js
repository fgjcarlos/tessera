// The zoom of a chart's time axis (#449): pure functions on a range { from, to } in seconds. The positions of a pointer are
// fractions of the plot's width, 0 (left) to 1 (right). Loaded with the chart, never in the core.

export const MIN_SPAN = 5; // seconds: closer than this there is nothing to see

/** The range moved and cut to stay inside `ext`, and never shorter than MIN_SPAN; null when `ext` has no room for one. */
export function clampRange({ from, to }, ext) {
  const room = ext.to - ext.from;
  if (!(room >= MIN_SPAN)) return null;
  const span = Math.min(room, Math.max(MIN_SPAN, to - from));
  const start = Math.min(ext.to - span, Math.max(ext.from, (from + to - span) / 2));
  return { from: start, to: start + span };
}

/** Closer (`factor` < 1) or further, with the moment at `at` staying in its place. */
export function zoomAround({ from, to }, at, factor) {
  const x = from + (to - from) * at;
  return { from: x - (x - from) * factor, to: x + (to - x) * factor };
}

export const pan = ({ from, to }, by) => ({ from: from + (to - from) * by, to: to + (to - from) * by });

/** Two fingers that were at `was` are now at `now`: what was under each one stays under it. */
export function pinch({ from, to }, was, now) {
  const [a0, b0] = [Math.min(was[0], was[1]), Math.max(was[0], was[1])];
  const [a1, b1] = [Math.min(now[0], now[1]), Math.max(now[0], now[1])];
  const span = ((to - from) * Math.max(0.02, b0 - a0)) / Math.max(0.02, b1 - a1);
  const start = from + (to - from) * a0 - a1 * span;
  return { from: start, to: start + span };
}

/** Is it, to the eye, the range the chart shows on its own? */
export const sameRange = (a, b) => {
  const e = (b.to - b.from) * 0.005;
  return Math.abs(a.from - b.from) <= e && Math.abs(a.to - b.to) <= e;
};

const [M, H, D] = [60, 3600, 86400];
/** Steps between two marks of the time axis: uPlot's, without parts of a second and with 2, 3 and 20 minutes (a narrow chart had a single mark). */
export const TIME_STEPS = [
  ...[1, 2, 5, 10, 15, 30],
  ...[1, 2, 3, 5, 10, 15, 20, 30].map((n) => n * M),
  ...[1, 2, 3, 4, 6, 8, 12].map((n) => n * H),
  ...[1, 2, 3, 5, 7, 10, 15, 30, 60, 90, 180, 365].map((n) => n * D),
];

/** Does a text centred at `x` fit between `lo` and `hi` (px)? A little over 6 px per letter at the axis' size. */
export const fits = (text, x, lo, hi) => x - text.length * 3.1 >= lo && x + text.length * 3.1 <= hi;
