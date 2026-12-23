// The Layers section's logic (#114 U4): the rows in z-order, reordering and renaming an id. Z-order is the array order of
// `items` (the last one is drawn on top). Pure (no DOM, no Svelte). Builder chunk only. Every function returns a new array
// and leaves its input alone; the editor puts the result in the draft inside one undo step.

import { t } from '../../lib/i18n.js';
// the schema's id rule (synoptic-schema.js keeps it private); Apply validates again, so this only says why early
const ID = /^[a-z][a-z0-9_-]{0,31}$/;

const label = (it) =>
  it.type === 'symbol'
    ? it.sym
    : it.type === 'image'
      ? it.src
      : it.type === 'pipe'
        ? t(it.kind ?? 'pipe')
        : (it.text ?? it.label ?? '');

/** `[{ id, type, label }]` top first: what is drawn last comes first, as a layers panel lists it. */
export const rows = (items) => items.map((it) => ({ id: it.id, type: it.type, label: label(it) })).reverse();

/** The selection moved in z-order: `front`, `back`, `forward` or `backward` (one step; a block moves together). */
export function reorder(items, ids, mode) {
  const on = new Set(ids);
  const out = [...items];
  const sel = (i) => on.has(out[i].id);
  if (mode === 'front') return [...out.filter((it) => !on.has(it.id)), ...out.filter((it) => on.has(it.id))];
  if (mode === 'back') return [...out.filter((it) => on.has(it.id)), ...out.filter((it) => !on.has(it.id))];
  if (mode === 'forward')
    for (let i = out.length - 2; i >= 0; i--) {
      if (sel(i) && !sel(i + 1)) [out[i], out[i + 1]] = [out[i + 1], out[i]];
    }
  else if (mode === 'backward')
    for (let i = 1; i < out.length; i++) {
      if (sel(i) && !sel(i - 1)) [out[i], out[i - 1]] = [out[i - 1], out[i]];
    }
  return out;
}

/** A row dropped on `targetId`: the items go just above it in z-order (`above`) or just below it, keeping their order. */
export function place(items, ids, targetId, above) {
  const on = new Set(ids);
  if (on.has(targetId) || !items.some((it) => it.id === targetId)) return [...items];
  const moved = items.filter((it) => on.has(it.id));
  const rest = items.filter((it) => !on.has(it.id));
  const i = rest.findIndex((it) => it.id === targetId);
  rest.splice(i + (above ? 1 : 0), 0, ...moved);
  return rest;
}

/** Why `to` can't be the id of `from`, or '' when it can: the schema's rule and no clash with another item. */
export function checkId(items, from, to) {
  if (!ID.test(to)) return t('the id must match [a-z][a-z0-9_-]{0,31}');
  if (to !== from && items.some((it) => it.id === to)) return t('the id {name} is already used', { name: to });
  return '';
}

/** `from` renamed to `to` (checked with `checkId`) and the pipes that start or end at it pointing at the new id. */
export const renameItem = (items, from, to) =>
  items.map((it) => {
    const o = it.id === from ? { ...it, id: to } : { ...it };
    for (const k of ['from', 'to']) if (o[k]?.[0] === from) o[k] = [to, o[k][1]];
    return o;
  });
