'use strict';
// Generated from ui/src/lib/placement.js by ui/scripts/build-shared.mjs: do not edit.

const { membersOf } = require('./members');

// Free placement (#73): widgets in a grid region keep their column and row
// (`col`, `row`: 0-based grid cells) besides their size. Pure functions shared
// by the builder and the tests (test/placement.test.js).
//
// items: [{ id, col, row, w, h }]; col/row null → not placed yet (dashboards
// made before #73, or nodes created by tools without a position).
//
// Sections (#106) are items with `section: true`: frames that share cells with the widgets inside them
// (their members, derived: `membersOf`). They take no room from widgets and widgets none from them; two
// sections never overlap. Everything below treats the two kinds as separate layers.
//
// Lock (#107): an item with `locked: true` is a fixed obstacle for resolve(): never pushed, the others yield.

const COLS = 12;

const fits = (occ, r, c, w, h) => {
  for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) if (occ.has(`${y},${x}`)) return false;
  return true;
};
const mark = (occ, r, c, w, h) => {
  for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) occ.add(`${y},${x}`);
};
const width = (it, cols) => Math.max(1, Math.min(cols, it.w || 1));

/**
 * Gives a position to the items that have none, exactly where CSS grid
 * auto-placement (row-major, sparse) shows them today, around the placed ones.
 * Items are taken in the given order. Returns new objects; placed items are
 * kept as they are (clamped into the grid).
 */
function autoPlace(items, cols = COLS) {
  const secs = items.filter((it) => it.section);
  if (!secs.length) return flow(items, cols);
  const widgets = new Map(
    flow(
      items.filter((it) => !it.section),
      cols,
    ).map((it) => [it.id, it]),
  );
  // a section without a cell goes below everything, one after the other; the placed ones keep theirs
  const placed = secs.filter((it) => it.col != null && it.row != null).map((it) => flow([it], cols)[0]);
  let top = bottom([...widgets.values(), ...placed]);
  const frames = new Map(placed.map((it) => [it.id, it]));
  for (const it of secs) {
    if (frames.has(it.id)) continue;
    const f = { ...it, w: width(it, cols), h: Math.max(1, it.h || 1), col: 0, row: top };
    top += f.h;
    frames.set(it.id, f);
  }
  return items.map((it) => widgets.get(it.id) ?? frames.get(it.id));
}

function flow(items, cols) {
  const occ = new Set();
  const out = items.map((it) => ({ ...it, w: width(it, cols), h: Math.max(1, it.h || 1) }));
  for (const it of out) {
    if (it.col == null || it.row == null) continue;
    it.col = Math.max(0, Math.min(cols - it.w, it.col));
    it.row = Math.max(0, it.row);
    mark(occ, it.row, it.col, it.w, it.h);
  }
  let r = 0;
  let c = 0;
  for (const it of out) {
    if (it.col != null && it.row != null) continue;
    for (;;) {
      if (c + it.w > cols) {
        r++;
        c = 0;
        continue;
      }
      if (fits(occ, r, c, it.w, it.h)) break;
      c++;
    }
    it.col = c;
    it.row = r;
    mark(occ, r, c, it.w, it.h);
    c += it.w;
  }
  return out;
}

// widgets and sections are separate layers: only items of the same kind overlap
const overlap = (a, b) =>
  !a.section === !b.section && a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h;

// `membersOf` (which widgets a section frames) is in members.js: the dashboard's core uses it too, without the rest of this file
/**
 * The members of the sections that move: `to` is { id: { col, row } } (the new cells of the items that
 * move); returns [{ id, col, row }] for the members that follow, by the section's offset. Members that
 * are in `to` themselves move on their own.
 */
function carry(items, to) {
  const out = [];
  for (const s of items) {
    const t = to[s.id];
    if (!s.section || !t || (t.col === s.col && t.row === s.row)) continue;
    for (const m of membersOf(items, s))
      if (!to[m.id]) out.push({ id: m.id, col: m.col + t.col - s.col, row: m.row + t.row - s.row });
  }
  return out;
}

/** The rectangle { col, row, w, h } of a section made to keep its `members` (their bounding box) inside it. */
function clampSection(members, rect) {
  if (!members.length) return rect;
  const col = Math.min(rect.col, ...members.map((m) => m.col));
  const row = Math.min(rect.row, ...members.map((m) => m.row));
  const right = Math.max(rect.col + rect.w, ...members.map((m) => m.col + m.w));
  const below = Math.max(rect.row + rect.h, ...members.map((m) => m.row + m.h));
  return { col, row, w: right - col, h: below - row };
}

/** The items with `locked: true` also on the members of the locked sections (a locked frame locks what it holds). */
function withLocks(items) {
  const frames = items.filter((it) => it.section && it.locked && it.col != null && it.row != null);
  if (!frames.length) return items;
  const held = new Set(frames.flatMap((s) => membersOf(items, s).map((m) => m.id)));
  return items.map((it) => (held.has(it.id) && !it.locked ? { ...it, locked: true } : it));
}

/**
 * Whether the items `ids` (just moved or resized; `items` already locked with `withLocks`) sit on a locked item
 * that is not among them, or are wholly inside a locked section (they would become its members): the builder
 * refuses that position.
 */
const hitsLocked = (items, ids) =>
  items.some(
    (a) =>
      ids.includes(a.id) &&
      !a.locked &&
      items.some(
        (b) => b.locked && !ids.includes(b.id) && (overlap(a, b) || (b.section && membersOf([a], b).length > 0)),
      ),
  );

/**
 * Removes overlaps by pushing items down, never up: gaps stay where the user
 * left them. The items in `first` (just moved or resized) keep their place;
 * the others are taken top to bottom and moved just below whatever they hit.
 * Locked items stay where they are too, whoever hits them. Every item must be placed. Returns new objects.
 */
function resolve(items, first = [], cols = COLS) {
  if (!items.some((it) => it.section)) return pushDown(items, first, cols);
  // sections first: one pushed down takes its members along (the ones not moved by the caller)
  const frames = pushDown(
    items.filter((it) => it.section),
    first,
    cols,
  );
  const loose = items.filter((it) => !it.section);
  const carried = carry(
    items.filter((it) => it.section || !first.includes(it.id)),
    Object.fromEntries(frames.map((f) => [f.id, { col: f.col, row: f.row }])),
  );
  const to = new Map(carried.map((c) => [c.id, c]));
  // carried members are placed like the rest: if one lands on a widget the caller moved, it is pushed down
  const widgets = pushDown(
    loose.map((it) => ({ ...it, ...to.get(it.id) })),
    first,
    cols,
  );
  const out = new Map([...frames, ...widgets].map((it) => [it.id, it]));
  return items.map((it) => out.get(it.id));
}

function pushDown(items, first, cols) {
  const all = items.map((it) => ({
    ...it,
    w: width(it, cols),
    h: Math.max(1, it.h || 1),
    col: Math.max(0, Math.min(cols - width(it, cols), it.col ?? 0)),
    row: Math.max(0, it.row ?? 0),
  }));
  const stays = (it) => it.locked || first.includes(it.id);
  const fixed = all.filter(stays);
  const rest = all
    .filter((it) => !stays(it))
    .sort((a, b) => a.row - b.row || a.col - b.col || String(a.id).localeCompare(String(b.id)));
  const placed = [...fixed];
  for (const it of rest) {
    for (;;) {
      const hits = placed.filter((p) => overlap(p, it));
      if (!hits.length) break;
      it.row = Math.max(...hits.map((p) => p.row + p.h));
    }
    placed.push(it);
  }
  const byId = new Map(placed.map((it) => [it.id, it]));
  return items.map((it) => byId.get(it.id));
}

/** Reading order (rows top to bottom, then columns): phones and tools follow it. */
const readingOrder = (items) => [...items].sort((a, b) => a.row - b.row || a.col - b.col || !!b.section - !!a.section);

/** First free row below everything (to append widgets). */
const bottom = (items) => Math.max(0, ...items.map((it) => (it.row ?? 0) + (it.h || 1)));

/** The first free spot for a w×h item, scanning row by row from `from` (e.g. right after an original). */
function firstFree(items, w, h, from = { row: 0, col: 0 }, cols = COLS) {
  const occ = new Set();
  for (const it of items) mark(occ, it.row, it.col, width(it, cols), Math.max(1, it.h || 1));
  w = Math.max(1, Math.min(cols, w));
  for (let r = from.row; ; r++) {
    for (let c = r === from.row ? from.col : 0; c + w <= cols; c++)
      if (fits(occ, r, c, w, h)) return { row: r, col: c };
  }
}

// ------------------------------------------------------------ align, distribute, match size (#102)
// Multi-selection tools of the builder, in grid cells. They take the selection's placed items and
// return new objects in the same order; the caller runs settle() so overlaps are pushed down.

/**
 * Aligns the edges or centers of the items to the selection's bounding box.
 * how: 'left' | 'right' | 'hcenter' | 'top' | 'bottom' | 'vcenter'. Centers round toward the left/top.
 */
function align(items, how) {
  const l = Math.min(...items.map((it) => it.col));
  const r = Math.max(...items.map((it) => it.col + it.w));
  const t = Math.min(...items.map((it) => it.row));
  const b = Math.max(...items.map((it) => it.row + it.h));
  const at = {
    left: () => ({ col: l }),
    right: (it) => ({ col: r - it.w }),
    hcenter: (it) => ({ col: l + Math.floor((r - l - it.w) / 2) }),
    top: () => ({ row: t }),
    bottom: (it) => ({ row: b - it.h }),
    vcenter: (it) => ({ row: t + Math.floor((b - t - it.h) / 2) }),
  }[how];
  return items.map((it) => ({ ...it, ...at(it) }));
}

/**
 * Equal gaps between 3+ items along 'x' or 'y', the outer ones keeping their edges. A gap that
 * doesn't divide into whole cells is spread one cell at a time. Without room (the items are wider
 * than their span) the gaps are 0: as close as possible, moved left to stay inside the grid.
 */
function distribute(items, axis, cols = COLS) {
  if (items.length < 3) return items.map((it) => ({ ...it }));
  const [pos, size] = axis === 'x' ? ['col', 'w'] : ['row', 'h'];
  const sorted = [...items].sort((a, b) => a[pos] - b[pos]);
  const start = sorted[0][pos];
  const total = sorted.reduce((n, it) => n + it[size], 0);
  const free = Math.max(0, Math.max(...items.map((it) => it[pos] + it[size])) - start - total);
  const gaps = sorted.length - 1;
  let at = start;
  const to = new Map();
  sorted.forEach((it, i) => {
    to.set(it.id, at);
    at += it[size] + Math.floor(((i + 1) * free) / gaps) - Math.floor((i * free) / gaps);
  });
  const over = axis === 'x' ? Math.min(start, Math.max(0, start + total + free - cols)) : 0;
  return items.map((it) => ({ ...it, [pos]: to.get(it.id) - over }));
}

/**
 * Width, height or both ('width' | 'height' | 'both') of the reference item (`refId`) for all of them;
 * an item that no longer fits the grid is moved left, not cut.
 */
function matchSize(items, dim, refId, cols = COLS) {
  const ref = items.find((it) => it.id === refId) ?? items[0];
  return items.map((it) => {
    const w = dim === 'height' ? it.w : ref.w;
    return { ...it, w, h: dim === 'width' ? it.h : ref.h, col: Math.max(0, Math.min(cols - w, it.col)) };
  });
}

/** Ids of a subset of the items, taken in reading order, that don't overlap each other: they keep their cells in resolve(), the rest is pushed down. */
function keepers(items) {
  const kept = [];
  for (const it of readingOrder(items)) if (!kept.some((k) => overlap(k, it))) kept.push(it);
  return kept.map((it) => it.id);
}

module.exports = {
  COLS,
  autoPlace,
  carry,
  clampSection,
  withLocks,
  hitsLocked,
  resolve,
  readingOrder,
  bottom,
  firstFree,
  align,
  distribute,
  matchSize,
  keepers,
  membersOf,
};
