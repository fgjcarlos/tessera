// The symbol palette's logic (#114 U3): the index → entries, search, category groups, ids and the new item. Pure (no DOM, no
// Svelte), so the tests run it as is. Builder chunk only. Only core and pack symbols (the index lists nothing else).
import { t } from '../../lib/i18n.js';
import { LIMITS } from '../../lib/synoptic-schema.js';

export const MIME = 'application/x-tessera-symbol'; // the drag payload: the symbol's `<pack>/<name>`
const SYM = /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/;
const ORDER = ['equipment', 'instruments', 'values', 'commands', 'shapes', 'states'];
const BOX = 60; // a manifest without a usable size

// lower case, no accents: "Válvula" matches "valvula"
export const norm = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/** `symbols/index.json` → the entries the palette shows; a manifest that does not fit is skipped, never a failure. */
export function parseIndex(json) {
  const out = [];
  for (const m of Array.isArray(json?.symbols) ? json.symbols : []) {
    if (typeof m?.id !== 'string' || !SYM.test(m.id)) continue;
    const [pack, name] = m.id.split('/');
    const [w, h] = Array.isArray(m.size) ? m.size : [];
    const ok = (v) => Number.isFinite(v) && v > 0 && v <= LIMITS.canvas;
    out.push({
      id: m.id,
      pack,
      name,
      label: typeof m.label === 'string' && m.label ? m.label : name,
      category: typeof m.category === 'string' && m.category ? m.category : 'other',
      tags: Array.isArray(m.tags) ? m.tags.filter((t) => typeof t === 'string') : [],
      size: [ok(w) ? w : BOX, ok(h) ? h : BOX],
    });
  }
  return out;
}

/** Entries whose label (in English or translated), id or tags hold every word of `query` (any case, accents ignored). */
export function search(entries, query) {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return entries;
  return entries.filter((e) => {
    const hay = norm([e.label, t(e.label), e.id, ...e.tags].join(' '));
    return words.every((w) => hay.includes(w));
  });
}

const rank = (c) => (ORDER.includes(c) ? ORDER.indexOf(c) : ORDER.length);

/** `[{ category, entries }]` in the usual order (known categories first, the rest by name); entries by label. */
export function groups(entries) {
  const by = new Map();
  for (const e of entries) by.set(e.category, [...(by.get(e.category) ?? []), e]);
  return [...by]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([category, list]) => ({ category, entries: list.toSorted((a, b) => t(a.label).localeCompare(t(b.label))) }));
}

/** An id free in `items`: `<name>`, then `<name>-2`, `<name>-3`… Existing ids are never touched. */
export function uniqueId(items, name) {
  const taken = new Set(items.map((it) => it.id));
  const base = name.slice(0, 26); // ids are at most 32 characters
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

export const isFull = (items) => items.length >= LIMITS.items;

/** The new `symbol` item: its box centred on (x, y) with the top-left on the grid, inside the canvas where it fits. */
export function newItem(entry, items, x, y, canvas = {}) {
  const [w, h] = entry.size;
  const g = canvas.grid > 0 ? canvas.grid : 1;
  const at = (v, len, max) =>
    Math.max(0, Math.min(Math.round((v - len / 2) / g) * g, max ? Math.max(0, max - len) : Infinity));
  return {
    id: uniqueId(items, entry.name),
    type: 'symbol',
    sym: entry.id,
    x: at(x, w, canvas.w),
    y: at(y, h, canvas.h),
    w,
    h,
  };
}

/**
 * The new `image` item for `src` (`media/<name>`, #115): `size` ([w, h], the file's own) scaled down to fit 80 % of the
 * canvas and placed like a symbol (centred on (x, y), on the grid, inside the canvas). Its id is the file's name made one.
 */
export function newImage(src, size, items, x, y, canvas = {}) {
  const name =
    decodeURIComponent(src.slice(6))
      .replace(/\.[^.]*$/, '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^[^a-z]+/, '') || 'image';
  const [w, h] = size;
  const k = Math.min(1, ((canvas.w || 1200) * 0.8) / w, ((canvas.h || 700) * 0.8) / h);
  const fit = [Math.max(10, Math.round(w * k)), Math.max(10, Math.round(h * k))];
  const { sym: _, ...item } = newItem({ id: '', name, size: fit }, items, x, y, canvas);
  return { ...item, type: 'image', src };
}

/** Where a click-added item goes: (x, y) moved one grid step down-right while another item sits exactly there. */
export function freeSpot(items, x, y, step = 10) {
  while (items.some((it) => it.x === x && it.y === y)) ((x += step), (y += step));
  return [x, y];
}
