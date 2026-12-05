// A short history per tag kept in the browser, and the geometry of a trend over it. Shared by the equipment card and the
// synoptic's faceplate; pure, no DOM.
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

// A short history per tag, kept in the browser only (nothing is stored on the server: a reload starts it again).
export const HISTORY_CAP = 300; // samples per tag
export const HISTORY_SPAN = 5 * 60 * 1000; // what a trend shows, ms

/** Appends `[t, v]` to `buf` when the value changed (or a heartbeat is due); booleans are 1/0. Returns whether it did. */
export function pushSample(buf, t, v, cap = HISTORY_CAP, beat = 30000) {
  const n = typeof v === 'boolean' ? +v : v;
  if (!isNum(n)) return false;
  const last = buf.at(-1);
  if (last && last[1] === n && t - last[0] < beat) return false;
  buf.push([t, n]);
  if (buf.length > cap) buf.splice(0, buf.length - cap);
  return true;
}

/**
 * A trend in a `w` × `h` box: the samples of the last `span` ms before `now` as `path` (and `area` closed to the
 * baseline), `last` the newest point (for a dot), `lines` the limits and `band` the normal range when they fall inside
 * the drawn range. The last value is held up to `now`, and a short history fills the width (the window shrinks to
 * the oldest sample). The range follows the data
 * and the normal band (at least a fifth of the scale), so a steady value is a line inside its band, not a wall.
 */
export function trendGeometry(samples, def, { now, span = HISTORY_SPAN, w, h, pad = 3 }) {
  const pts = samples.filter(([t]) => t >= now - span && t <= now);
  if (pts.length && pts.at(-1)[0] < now) pts.push([now, pts.at(-1)[1]]); // held: a steady signal is a line to now
  if (pts.length < 2) return { path: '', area: '', last: null, lines: [], band: null };
  const vals = pts.map((s) => s[1]).concat(def.band ?? []);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const room = Math.max((hi - lo) * 1.12, ((def.max ?? 100) - (def.min ?? 0)) * 0.2 || 1);
  const mid = (lo + hi) / 2;
  lo = mid - room / 2;
  hi = mid + room / 2;
  const y = (v) => +(pad + ((hi - v) / (hi - lo)) * (h - 2 * pad)).toFixed(1);
  const from = pts[0][0];
  const win = now - from || 1;
  const x = (t) => +(pad + ((t - from) / win) * (w - 2 * pad)).toFixed(1);
  const xy = pts.map(([t, v]) => [x(t), y(v)]);
  const path = xy.map(([px, py], i) => `${i ? 'L' : 'M'}${px},${py}`).join('');
  const lines = ['lolo', 'lo', 'hi', 'hihi']
    .filter((k) => isNum(def[k]) && def[k] >= lo && def[k] <= hi)
    .map((key) => ({ key, y: y(def[key]) }));
  let band = null;
  if (def.band && def.band[1] >= lo && def.band[0] <= hi) {
    const top = y(Math.min(hi, def.band[1]));
    band = { y: top, h: +(y(Math.max(lo, def.band[0])) - top).toFixed(1) };
  }
  return { path, area: `${path}L${xy.at(-1)[0]},${h}L${xy[0][0]},${h}Z`, last: xy.at(-1), lines, band };
}
