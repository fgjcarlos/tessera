// A short history per tag kept in the browser, and the geometry of a trend over it. Shared by the equipment card and the
// synoptic's faceplate; pure, no DOM.
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

// A short history per tag, kept in the browser only (nothing is stored on the server: a reload starts it again).
export const HISTORY_CAP = 300; // samples per tag
export const HISTORY_SPAN = 5 * 60 * 1000; // what a trend shows, ms

/** Appends `[t, v]` to `buf` when the value changed (or a heartbeat is due); booleans are 1/0, `null` is a gap. Returns whether it did. */
export function pushSample(buf, t, v, cap = HISTORY_CAP, beat = 30000) {
  const n = typeof v === 'boolean' ? +v : v;
  if (n !== null && !isNum(n)) return false;
  const last = buf.at(-1);
  if (last && last[1] === n && t - last[0] < beat) return false;
  buf.push([t, n]);
  if (buf.length > cap) buf.splice(0, buf.length - cap);
  return true;
}

/** A tag `{ v, q }` as a sample: bad or stale is a gap (#481). */
export const pushTag = (buf, t, tag) => pushSample(buf, t, tag?.q === 'bad' || tag?.q === 'stale' ? null : tag?.v);

/**
 * A trend in a `w` × `h` box: the samples of the last `span` ms before `now` as `path` (and `area` closed to the
 * baseline), `last` the newest point (for a dot), `lines` the limits and `band` the normal range when they fall inside
 * the drawn range. The last value is held up to `now`, and a short history fills the width (the window shrinks to
 * the oldest sample) unless it is `fixed`. A `null` sample is a gap: the line is held up to it and starts again at
 * the next value, and there is no dot while the gap lasts. The range follows the data
 * and the normal band (at least a fifth of the scale), so a steady value is a line inside its band, not a wall.
 */
export function trendGeometry(samples, def, { now, span = HISTORY_SPAN, w, h, pad = 3, fixed }) {
  const runs = [[]]; // the stretches between gaps
  for (const [t, v] of samples) {
    if (t < now - span || t > now) continue;
    const run = runs.at(-1);
    if (v !== null) run.push([t, v]);
    else if (run.length) {
      run.push([t, run.at(-1)[1]]);
      runs.push([]);
    }
  }
  const open = runs.at(-1); // the stretch that goes on to now
  if (!open.length) runs.pop();
  else if (open.at(-1)[0] < now) open.push([now, open.at(-1)[1]]); // held: a steady signal is a line to now
  const pts = runs.flat();
  if (pts.length < 2) return { path: '', area: '', last: null, lines: [], band: null };
  const vals = pts.map((s) => s[1]).concat(def.band ?? []);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const room = Math.max((hi - lo) * 1.12, ((def.max ?? 100) - (def.min ?? 0)) * 0.2 || 1);
  const mid = (lo + hi) / 2;
  lo = mid - room / 2;
  hi = mid + room / 2;
  const y = (v) => +(pad + ((hi - v) / (hi - lo)) * (h - 2 * pad)).toFixed(1);
  const from = fixed ? now - span : pts[0][0];
  const win = now - from || 1;
  const x = (t) => +(pad + ((t - from) / win) * (w - 2 * pad)).toFixed(1);
  let path = '';
  let area = '';
  for (const run of runs) {
    const line = run.map(([t, v], i) => `${i ? 'L' : 'M'}${x(t)},${y(v)}`).join('');
    path += line;
    area += `${line}L${x(run.at(-1)[0])},${h}L${x(run[0][0])},${h}Z`;
  }
  const lines = ['lolo', 'lo', 'hi', 'hihi']
    .filter((k) => isNum(def[k]) && def[k] >= lo && def[k] <= hi)
    .map((key) => ({ key, y: y(def[key]) }));
  let band = null;
  if (def.band && def.band[1] >= lo && def.band[0] <= hi) {
    const top = y(Math.min(hi, def.band[1]));
    band = { y: top, h: +(y(Math.max(lo, def.band[0])) - top).toFixed(1) };
  }
  const end = pts.at(-1);
  return { path, area, last: open.length ? [x(end[0]), y(end[1])] : null, lines, band };
}
