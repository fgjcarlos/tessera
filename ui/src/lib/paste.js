// Copy/paste between pages (#92), builder only: where a copied block of widgets lands. Pure, shared by
// the builder and the tests (test/paste.test.js).
import { convert } from './grid-convert.js';

/**
 * A copied block keeps its relative positions: its top-left corner goes to the first free spot of the
 * target grid where the WHOLE block fits (scanning row by row, as `firstFree` does). Sizes are converted
 * when the source grid differs, and clamped to the target's columns.
 *
 * block: [{ id, col, row, width, height }] in grid `from` (col/row null: no cell, e.g. a stack region);
 * others: what is already there, [{ id, col, row, w, h }] in grid `to`.
 * Returns { id: { col, row, width, height } } in grid `to`.
 */
export function pasteBlock(others, block, from, to) {
  const same = from.cols === to.cols && from.rowHeight === to.rowHeight;
  const items = block.map((g) => {
    const c = same ? { ...g } : convert(g, from, to);
    c.width = Math.max(1, Math.min(to.cols, c.width));
    if (c.col != null) c.col = Math.max(0, Math.min(to.cols - c.width, c.col));
    return c;
  });
  const placed = items.filter((g) => g.col != null && g.row != null);
  const out = Object.fromEntries(items.map((g, i) => [block[i].id, g]));
  if (!placed.length) return out;
  const c0 = Math.min(...placed.map((g) => g.col));
  const r0 = Math.min(...placed.map((g) => g.row));
  const rel = placed.map((g) => ({ ...g, col: g.col - c0, row: g.row - r0 }));
  const bw = Math.max(...rel.map((g) => g.col + g.width));
  // Scan the candidate corners row by row (like `firstFree`, but the whole block must fit, not just
  // its bounding row); below everything always fits, so it terminates.
  const occupied = others.filter((o) => o.col != null && o.row != null);
  const free = (g, row, col) =>
    occupied.every(
      (o) =>
        !(
          col + g.col < o.col + o.w &&
          o.col < col + g.col + g.width &&
          row + g.row < o.row + o.h &&
          o.row < row + g.row + g.height
        ),
    );
  for (let row = 0; ; row++) {
    for (let col = 0; col + bw <= to.cols; col++) {
      if (!rel.every((g) => free(g, row, col))) continue;
      for (const g of rel) {
        out[g.id].col = col + g.col;
        out[g.id].row = row + g.row;
      }
      return out;
    }
  }
}
