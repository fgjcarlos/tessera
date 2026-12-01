// Per-device layout (#105). Devices follow the breakpoints of PageView.svelte:
// phone < 768 px, tablet 768–1023 px, desktop from 1024 px.

export const DEVICES = ['phone', 'tablet'];

/** `hideOn` as the runtime sends it: a list of known devices (anything else dropped). */
export const cleanHideOn = (v) => (Array.isArray(v) ? DEVICES.filter((d) => v.includes(d)) : []);

/**
 * Phone order of the widgets of one region. `items` are in reading order; each
 * `phoneOrder` is the position the widget takes on phones, and a widget without
 * it keeps its reading position. Ties: widgets with a phoneOrder first, then
 * reading order. Returns { id: rank } with ranks 0..n-1, for CSS `order`.
 */
export function phoneRanks(items) {
  const key = (it, i) => (Number.isFinite(it.phoneOrder) ? [it.phoneOrder, 0, i] : [i, 1, i]);
  const sorted = items
    .map((it, i) => ({ id: it.id, k: key(it, i) }))
    .sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.k[2] - b.k[2]);
  return Object.fromEntries(sorted.map((x, rank) => [x.id, rank]));
}
