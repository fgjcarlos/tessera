// Free placement (#73): widgets in a grid region keep their column and row
// (`col`, `row`: 0-based grid cells) besides their size. Pure functions shared
// by the builder and the tests (test/placement.test.js).
//
// items: [{ id, col, row, w, h }]; col/row null → not placed yet (dashboards
// made before #73, or nodes created by tools without a position).

export const COLS = 12;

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
export function autoPlace(items, cols = COLS) {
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

const overlap = (a, b) => a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h;

/**
 * Removes overlaps by pushing items down, never up: gaps stay where the user
 * left them. The items in `first` (just moved or resized) keep their place;
 * the others are taken top to bottom and moved just below whatever they hit.
 * Every item must be placed. Returns new objects.
 */
export function resolve(items, first = [], cols = COLS) {
  const all = items.map((it) => ({
    ...it,
    w: width(it, cols),
    h: Math.max(1, it.h || 1),
    col: Math.max(0, Math.min(cols - width(it, cols), it.col ?? 0)),
    row: Math.max(0, it.row ?? 0),
  }));
  const fixed = all.filter((it) => first.includes(it.id));
  const rest = all
    .filter((it) => !first.includes(it.id))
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
export const readingOrder = (items) => [...items].sort((a, b) => a.row - b.row || a.col - b.col);

/** First free row below everything (to append widgets). */
export const bottom = (items) => Math.max(0, ...items.map((it) => (it.row ?? 0) + (it.h || 1)));

/** The first free spot for a w×h item, scanning row by row from `from` (e.g. right after an original). */
export function firstFree(items, w, h, from = { row: 0, col: 0 }, cols = COLS) {
  const occ = new Set();
  for (const it of items) mark(occ, it.row, it.col, width(it, cols), Math.max(1, it.h || 1));
  w = Math.max(1, Math.min(cols, w));
  for (let r = from.row; ; r++) {
    for (let c = r === from.row ? from.col : 0; c + w <= cols; c++)
      if (fits(occ, r, c, w, h)) return { row: r, col: c };
  }
}
