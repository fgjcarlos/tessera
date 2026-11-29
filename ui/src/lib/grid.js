// Dashboard grid (#74): columns and row height are set per dashboard
// (tessera-base: gridCols, rowHeight). Widget positions and sizes are in grid
// units, so changing the grid converts them to keep each page's look. Pure
// functions shared by the dashboard, the builder and the tests
// (test/grid.test.js). The runtime and the editor bridge clean the same values.
// The dashboard downloads this file: conversions (builder only) are in grid-convert.js.

export const GAP = 16; // px between cells (wide screens)
export const COLUMN_CHOICES = [12, 24];
export const ROW_MIN = 32;
export const ROW_MAX = 240;
export const GRIDS = {
  normal: { label: 'Normal', cols: 12, rowHeight: 104 },
  fine: { label: 'Fine', cols: 24, rowHeight: 44 }, // 2 rows + gap = 104 px: exact conversions
};
/** The grid the catalog's default sizes are written in. */
export const BASE = GRIDS.normal;

/** { cols, rowHeight } from config values: 12 or 24 columns, 32–240 px rows. */
export function cleanGrid(cols, rowHeight) {
  const c = Number(cols);
  const r = Math.round(Number(rowHeight));
  return {
    cols: COLUMN_CHOICES.includes(c) ? c : BASE.cols,
    rowHeight: Number.isFinite(r) && r > 0 ? Math.min(ROW_MAX, Math.max(ROW_MIN, r)) : BASE.rowHeight,
  };
}
