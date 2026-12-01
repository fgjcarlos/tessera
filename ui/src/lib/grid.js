// Dashboard grid (#74, #148): columns and row height are set per dashboard
// (tessera-base: gridCols, rowHeight), and tablets and phones may have columns of their own
// (tabletCols, phoneCols). Widget positions and sizes are in grid units, so changing the grid
// converts them to keep each page's look. Pure functions shared by the dashboard, the builder and
// the tests (test/grid.test.js). The runtime (nodes/tessera.js) and the editor bridge
// (nodes/tessera.html) use generated copies of this file (ui/scripts/build-shared.mjs, test/shared.test.js).
// The dashboard downloads this file: conversions (builder only) are in grid-convert.js.

export const COLS_MIN = 4;
export const COLS_MAX = 48;
export const ROW_MIN = 16;
export const ROW_MAX = 240;
// tablet: 0 = follow the desktop grid (placed cells kept); a number = its own count, widgets auto-flow
export const TABLET_MIN = 4;
export const TABLET_MAX = 16;
export const PHONE_MIN = 2;
export const PHONE_MAX = 8;
export const GRIDS = {
  normal: { label: 'Normal', cols: 12, rowHeight: 104 },
  fine: { label: 'Fine', cols: 24, rowHeight: 44 }, // 2 rows + a 16 px gap = 104 px: exact conversions
  xfine: { label: 'Extra fine', cols: 48, rowHeight: 20 }, // 4 rows + 3 gaps of 8 px = 104 px
};
/** The grid the catalog's default sizes are written in. */
export const BASE = GRIDS.normal;

/** px between cells: 16 up to 24 columns, 8 above (a finer grid needs a finer gap). */
export const gapOf = (cols) => (cols > 24 ? 8 : 16);

const whole = (v, min, max, def) => {
  const n = Math.round(Number(v));
  return n > 0 ? Math.min(max, Math.max(min, n)) : def;
};

/** { cols, rowHeight } from config values: 4–48 columns, rows of 16–240 px. */
export const cleanGrid = (cols, rowHeight) => ({
  cols: whole(cols, COLS_MIN, COLS_MAX, BASE.cols),
  rowHeight: whole(rowHeight, ROW_MIN, ROW_MAX, BASE.rowHeight),
});

/** Tablet columns: 0 (follow the desktop grid) or 4–16. */
export const cleanTablet = (v) => whole(v, TABLET_MIN, TABLET_MAX, 0);

/** Phone columns: 2–8, default 4. */
export const cleanPhone = (v) => whole(v, PHONE_MIN, PHONE_MAX, 4);

/** The grid keys of a tessera-base config (runtime and editor): { gridCols, rowHeight, tabletCols, phoneCols }. */
export const cleanGridConfig = (c) => {
  const { cols, rowHeight } = cleanGrid(c.gridCols, c.rowHeight);
  return { gridCols: cols, rowHeight, tabletCols: cleanTablet(c.tabletCols), phoneCols: cleanPhone(c.phoneCols) };
};

/** A width of `cols` desktop columns on a tablet of `tablet` columns (round, 1..tablet). */
export const tabletSpan = (width, cols, tablet) => Math.min(tablet, Math.max(1, Math.round((width * tablet) / cols)));

/**
 * Columns of a phone grid (`phone` of them) a widget takes: narrow, compact widgets (a quarter of
 * the desktop grid, one 104 px row or less) take half, the rest the full width.
 */
export const phoneSpan = (g, cols, row, phone, compact) =>
  compact && g.width * 4 <= cols && g.height * (row + gapOf(cols)) <= 120 ? phone >> 1 : phone;
