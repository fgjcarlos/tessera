// Editing the phone order on the builder's Phone preview (#105, #106): pure, builder only (the dashboard's core
// has device.js). Moving a widget, a section with its members, and the rows of a widget on phones.

import { phoneIds, units, ordered } from './device.js';

/** The ids that travel with `id` when it is dragged on the phone preview: a section takes its members. */
export const phoneBlock = (items, id) => [id, ...(units(items).kids.get(id) ?? []).map((m) => m.id)];

/**
 * Drag on the phone preview: widget `id` goes to position `to` (0-based, in the list without it and, for a
 * section, without its members; clamped). Returns the `phoneOrder` of every item that can have changed so the
 * result is the order the author sees: its position, or null where that equals its reading position (stays
 * automatic; back in reading order, nothing is stored). Only phoneOrder: desktop geometry is not involved.
 * A section moves as a block among the units of the region, a member inside its block, and a widget dropped
 * inside a block lands before or after it.
 */
export function movePhone(items, id, to) {
  const { list, kids } = units(items);
  const owner = [...kids].find(([, ms]) => ms.some((m) => m.id === id))?.[0];
  const base = owner ? kids.get(owner) : list;
  const cur = ordered(base).filter((x) => x.id !== id);
  const size = (u) => 1 + (kids.get(u.id)?.length ?? 0);
  let start = 0;
  const at = owner
    ? to -
      phoneIds(items)
        .filter((x) => x !== id)
        .indexOf(owner) -
      1
    : cur.filter((u) => ((start += size(u)), start - size(u) / 2 <= to - 0.5)).length;
  const it = base.find((x) => x.id === id);
  if (it) cur.splice(Math.max(0, Math.min(cur.length, at)), 0, it);
  return Object.fromEntries(cur.map((x, pos) => [x.id, pos === base.indexOf(x) ? null : pos]));
}

/** Rows on a phone after dragging the resize handle `dy` px, one row being `step` px (row + gap). */
export const phoneRows = (rows, dy, step) => Math.min(99, Math.max(1, rows + Math.round(dy / step)));
