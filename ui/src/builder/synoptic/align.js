// Align and distribute for the synoptic editor (#114 U4), over the box each item is drawn in (a turned symbol by what shows).
// Pure (no DOM, no Svelte). Builder chunk only. Pipes are not arranged: their ends follow the equipment they join, and a
// pipe's points are not a box. Every function returns a new array and leaves its input alone.
import { bounds, moveItem } from './geometry.js';

const r3 = (v) => Math.round(v * 1000) / 1000;

/** The selected items that can be arranged (everything but pipes). */
export const movable = (items, ids) => items.filter((it) => ids.includes(it.id) && it.type !== 'pipe');

// each item of `list` moved by what `delta(box)` says; the rest stay
function shift(items, list, delta) {
  const by = new Map(list.map((it) => [it.id, delta(bounds(it), it)]));
  return items.map((it) => {
    const d = by.get(it.id);
    if (!d || (!d[0] && !d[1])) return it;
    const m = moveItem(it, d[0], d[1]);
    return { ...m, x: r3(m.x), y: r3(m.y) };
  });
}

const EDGE = {
  left: (b, u) => [u.x - b.x, 0],
  center: (b, u) => [u.x + u.w / 2 - (b.x + b.w / 2), 0],
  right: (b, u) => [u.x + u.w - (b.x + b.w), 0],
  top: (b, u) => [0, u.y - b.y],
  middle: (b, u) => [0, u.y + u.h / 2 - (b.y + b.h / 2)],
  bottom: (b, u) => [0, u.y + u.h - (b.y + b.h)],
};

/** Two or more items aligned to the box of the selection: `left`, `center`, `right`, `top`, `middle` or `bottom`. */
export function align(items, ids, mode) {
  const list = movable(items, ids);
  if (list.length < 2 || !EDGE[mode]) return [...items];
  const boxes = list.map(bounds);
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const u = { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
  return shift(items, list, (b) => EDGE[mode](b, u).map(r3));
}

/** Three or more items spread along `axis` (`h` or `v`) with equal gaps between them; the outer two stay where they are. */
export function distribute(items, ids, axis) {
  const list = movable(items, ids);
  if (list.length < 3 || !['h', 'v'].includes(axis)) return [...items];
  const [p, len] = axis === 'h' ? ['x', 'w'] : ['y', 'h'];
  const sorted = list.map((it) => [it, bounds(it)]).sort((a, b) => a[1][p] - b[1][p]);
  const lo = sorted[0][1][p];
  const hi = Math.max(...sorted.map(([, b]) => b[p] + b[len]));
  const gap = (hi - lo - sorted.reduce((n, [, b]) => n + b[len], 0)) / (sorted.length - 1);
  const target = new Map();
  let at = lo;
  for (const [it, b] of sorted) {
    target.set(it.id, at - b[p]);
    at += b[len] + gap;
  }
  return shift(items, list, (b, it) => {
    const d = r3(target.get(it.id));
    return axis === 'h' ? [d, 0] : [0, d];
  });
}
