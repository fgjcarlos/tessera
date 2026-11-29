// Grid conversions (#74), builder only: kept apart from grid.js so the
// dashboard's core bundle doesn't carry them. See grid.js.
import { GAP, GRIDS, BASE } from './grid.js';

// rows: a span of n rows is n·row + (n−1)·gap px; a top edge at row r is r·(row + gap) px.
const spanRows = (n, from, to) => Math.max(1, Math.round((n * (from + GAP) - GAP + GAP) / (to + GAP)));
const startRow = (r, from, to) => Math.max(0, Math.round((r * (from + GAP)) / (to + GAP)));

/**
 * A widget's geometry in another grid, keeping its place and size on screen
 * (as close as the new cells allow). `col`/`row` may be null (not placed).
 */
export function convert(g, from, to) {
  const fx = to.cols / from.cols;
  const width = Math.max(1, Math.min(to.cols, Math.round(g.width * fx)));
  const out = { ...g, width, height: spanRows(g.height, from.rowHeight, to.rowHeight) };
  if (g.col != null) out.col = Math.max(0, Math.min(to.cols - width, Math.round(g.col * fx)));
  if (g.row != null) out.row = startRow(g.row, from.rowHeight, to.rowHeight);
  return out;
}

/** A default size from the catalog ([w, h] in the base grid) in `to`. */
export function sizeIn([w, h], to) {
  const g = convert({ width: w, height: h, col: null, row: null }, BASE, to);
  return [g.width, g.height];
}

/** A number of rows (e.g. a region's minimum height) in another grid. */
export const rowsIn = (n, from, to) => (n ? spanRows(n, from.rowHeight, to.rowHeight) : n);

/** Which preset a grid is, or null (custom). */
export const presetOf = (g) =>
  Object.keys(GRIDS).find((k) => GRIDS[k].cols === g.cols && GRIDS[k].rowHeight === g.rowHeight) ?? null;
