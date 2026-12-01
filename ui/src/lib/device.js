// Per-device layout (#105). Devices follow the breakpoints of PageView.svelte:
// phone < 768 px, tablet 768–1023 px, desktop from 1024 px.

export const DEVICES = ['phone', 'tablet'];

/** `hideOn` as the runtime sends it: a list of known devices (anything else dropped). */
export const cleanHideOn = (v) => (Array.isArray(v) ? DEVICES.filter((d) => v.includes(d)) : []);

/**
 * Widget ids of one region in the order they show on phones. `items` are in reading
 * order; each `phoneOrder` is the position the widget takes on phones, and a widget
 * without it keeps its reading position. Ties: widgets with a phoneOrder first, then
 * reading order.
 */
export function phoneIds(items) {
  const key = (it, i) => (Number.isFinite(it.phoneOrder) ? [it.phoneOrder, 0, i] : [i, 1, i]);
  return items
    .map((it, i) => ({ id: it.id, k: key(it, i) }))
    .sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.k[2] - b.k[2])
    .map((x) => x.id);
}

/** { id: rank } of `phoneIds`, ranks 0..n-1, for CSS `order`. */
export const phoneRanks = (items) => Object.fromEntries(phoneIds(items).map((id, rank) => [id, rank]));

/**
 * Drag on the phone preview: widget `id` goes to position `to` (0-based, in the list without it,
 * clamped). Returns the `phoneOrder` of every item of the region so the result is the order the
 * author sees: its position, or null where that equals its reading position (stays automatic;
 * back in reading order, nothing is stored). Only phoneOrder: desktop geometry is not involved.
 */
export function movePhone(items, id, to) {
  const ids = phoneIds(items);
  if (ids.includes(id)) {
    ids.splice(ids.indexOf(id), 1);
    ids.splice(Math.max(0, Math.min(ids.length, to)), 0, id);
  }
  const reading = items.map((it) => it.id);
  return Object.fromEntries(ids.map((x, pos) => [x, pos === reading.indexOf(x) ? null : pos]));
}

/** Rows on a phone after dragging the resize handle `dy` px, one row being `step` px (row + gap). */
export const phoneRows = (rows, dy, step) => Math.min(99, Math.max(1, rows + Math.round(dy / step)));
