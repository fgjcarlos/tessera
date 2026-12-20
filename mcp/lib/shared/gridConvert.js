'use strict';
// Generated from ui/src/lib/grid-convert.js by ui/scripts/build-shared.mjs: do not edit.

const { gapOf, GRIDS, BASE } = require('./grid');

// Grid conversions (#74, #148), builder only: kept apart from grid.js so the
// dashboard's core bundle doesn't carry them. See grid.js.
// rows: n rows (a span) or the n rows above a widget (its row) are n·(row + gap) px; the gap depends
// on the column count and the dashboard's gap setting (gapOf; a grid is { cols, rowHeight, gap? }). With two gaps,
// both grids are measured with the smaller one, so the conversion is symmetrical and, with Normal, Normal (104 px)
// ↔ Extra fine (4 rows of 20 + 3 gaps of 8) is exact. With another gap the presets are not exact: it rounds.
const ratio = (n, from, to) => {
  const g = Math.min(gapOf(from.cols, from.gap), gapOf(to.cols, to.gap));
  return Math.round((n * (from.rowHeight + g)) / (to.rowHeight + g));
};
const spanRows = (n, from, to) => Math.max(1, ratio(n, from, to));
const startRow = (r, from, to) => Math.max(0, ratio(r, from, to));

/**
 * A widget's geometry in another grid, keeping its place and size on screen
 * (as close as the new cells allow). `col`/`row` may be null (not placed).
 */
function convert(g, from, to) {
  const fx = to.cols / from.cols;
  const width = Math.max(1, Math.min(to.cols, Math.round(g.width * fx)));
  const out = { ...g, width, height: spanRows(g.height, from, to) };
  if (g.col != null) out.col = Math.max(0, Math.min(to.cols - width, Math.round(g.col * fx)));
  if (g.row != null) out.row = startRow(g.row, from, to);
  return out;
}

/** A default size from the catalog ([w, h] in the base grid) in `to`. */
function sizeIn([w, h], to) {
  const g = convert({ width: w, height: h, col: null, row: null }, BASE, to);
  return [g.width, g.height];
}

/** A number of rows (e.g. a region's minimum height) in another grid. */
const rowsIn = (n, from, to) => (n ? spanRows(n, from, to) : n);

/** Which preset a grid is, or null (custom). */
const presetOf = (g) =>
  Object.keys(GRIDS).find((k) => GRIDS[k].cols === g.cols && GRIDS[k].rowHeight === g.rowHeight) ?? null;

module.exports = {
  convert,
  sizeIn,
  rowsIn,
  presetOf,
};
