// Per-device layout (#105). The devices (phone < 768 px, tablet 768–1023 px, desktop from 1024 px, as in
// PageView.svelte) and `cleanHideOn` are in rules.js, shared with the runtime and the editor.

import { DEVICES, cleanHideOn } from './rules.js';
import { membersOf } from './members.js';

export { DEVICES, cleanHideOn };

// Sections (#106, D8): where a section's cells are, its members are the widgets inside it (members.js `membersOf`).
// On phones, and on a tablet with columns of its own, the section is a header followed by its members.

/** A widget as the ordering below needs it: its geometry g (edit-state `geom`) in the shape of placement.js items. */
export const phoneItem = (w, g) => ({ id: w.id, ...g, w: g.width, h: g.height, section: w.type === 'section' });

// widgets and sections of a region (reading order) → { list: the units, kids: section id → its members }.
// A widget inside several sections (they should not overlap, D3, but imported flows may) belongs to the first.
export function units(items) {
  const taken = new Set();
  const kids = new Map(
    items
      .filter((s) => s.section && s.col != null)
      .map((s) => {
        const ms = membersOf(items, s).filter((m) => !taken.has(m.id));
        ms.forEach((m) => taken.add(m.id));
        return [s.id, ms];
      }),
  );
  return { list: items.filter((it) => !taken.has(it.id)), kids };
}

// `flow`: the tablet flow has no phoneOrder, only reading order
const key = (it, i, flow) => (!flow && Number.isFinite(it.phoneOrder) ? [it.phoneOrder, 0, i] : [i, 1, i]);
export const ordered = (items, flow) =>
  items
    .map((it, i) => ({ it, k: key(it, i, flow) }))
    .sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.k[2] - b.k[2])
    .map((x) => x.it);

/**
 * Widget ids of one region in the order they show on phones. `items` are in reading order; each
 * `phoneOrder` is the position the widget takes on phones, and a widget without it keeps its reading
 * position. Ties: widgets with a phoneOrder first, then reading order. A section and its members are one
 * block, placed by the section's own position; inside it the members follow the same rule among themselves.
 */
export function phoneIds(items, flow = false) {
  const { list, kids } = units(items);
  return ordered(list, flow).flatMap((it) => [it.id, ...ordered(kids.get(it.id) ?? [], flow).map((m) => m.id)]);
}

/** { id: rank } of `phoneIds`, ranks 0..n-1, for CSS `order`. */
export const phoneRanks = (items, flow) => Object.fromEntries(phoneIds(items, flow).map((id, rank) => [id, rank]));
