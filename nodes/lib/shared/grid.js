'use strict';
// Generated from ui/src/lib/grid.js by ui/scripts/build-shared.mjs: do not edit.

// Dashboard grid (#74, #148): columns and row height are set per dashboard
// (tessera-base: gridCols, rowHeight), and tablets and phones may have columns of their own
// (tabletCols, phoneCols). Widget positions and sizes are in grid units, so changing the grid
// converts them to keep each page's look. Pure functions shared by the dashboard, the builder and
// the tests (test/grid.test.js). The runtime (nodes/tessera.js) and the editor bridge
// (nodes/tessera.html) use generated copies of this file (ui/scripts/build-shared.mjs, test/shared.test.js).
// The dashboard downloads this file: conversions (builder only) are in grid-convert.js.

const COLS_MIN = 4;
const COLS_MAX = 48;
const ROW_MIN = 16;
const ROW_MAX = 240;
// tablet: 0 = follow the desktop grid (placed cells kept); a number = its own count, widgets auto-flow
const TABLET_MIN = 4;
const TABLET_MAX = 16;
const PHONE_MIN = 2;
const PHONE_MAX = 8;
const GRIDS = {
  normal: { label: 'Normal', cols: 12, rowHeight: 104 },
  fine: { label: 'Fine', cols: 24, rowHeight: 44 }, // 2 rows + a 16 px gap = 104 px: exact conversions
  xfine: { label: 'Extra fine', cols: 48, rowHeight: 20 }, // 4 rows + 3 gaps of 8 px = 104 px
};
/** The grid the catalog's default sizes are written in. */
const BASE = GRIDS.normal;

// The gap between widgets (#385): '' Normal, tight (half), none. One table for JS and CSS (the page sets --cell-gap*).
const GAP_PX = { '': 16, tight: 8, none: 0 };

/** The gap setting of a config: '' (Normal), 'tight' or 'none'; anything else is Normal. */
const cleanGap = (v) => (v === 'tight' || v === 'none' ? v : '');

/** px between cells: 16 up to 24 columns, 8 above (a finer grid needs a finer gap); Tight is half, None is 0. */
const gapOf = (cols, gap = '') => GAP_PX[cleanGap(gap)] / (cols > 24 ? 2 : 1);

const PHONE_K = 0.75; // a phone's cells sit closer: 12 px for the 16 px Normal
/** px between cells on a phone: 12 (Normal), 6 (Tight), 0 (None). */
const phoneGapOf = (gap = '') => GAP_PX[cleanGap(gap)] * PHONE_K;

const whole = (v, min, max, def) => {
  const n = Math.round(Number(v));
  return n > 0 ? Math.min(max, Math.max(min, n)) : def;
};

/** { cols, rowHeight } from config values: 4–48 columns, rows of 16–240 px. */
const cleanGrid = (cols, rowHeight) => ({
  cols: whole(cols, COLS_MIN, COLS_MAX, BASE.cols),
  rowHeight: whole(rowHeight, ROW_MIN, ROW_MAX, BASE.rowHeight),
});

/** Tablet columns: 0 (follow the desktop grid) or 4–16. */
const cleanTablet = (v) => whole(v, TABLET_MIN, TABLET_MAX, 0);

/** Phone columns: 2–8, default 4. */
const cleanPhone = (v) => whole(v, PHONE_MIN, PHONE_MAX, 4);

/** The grid keys of a tessera-base config (runtime and editor): { gridCols, rowHeight, tabletCols, phoneCols, gap }. */
const cleanGridConfig = (c) => {
  const { cols, rowHeight } = cleanGrid(c.gridCols, c.rowHeight);
  return {
    gridCols: cols,
    rowHeight,
    tabletCols: cleanTablet(c.tabletCols),
    phoneCols: cleanPhone(c.phoneCols),
    gap: cleanGap(c.gap),
  };
};

/** A width of `cols` desktop columns on a tablet of `tablet` columns (round, 1..tablet). */
const tabletSpan = (width, cols, tablet) => Math.min(tablet, Math.max(1, Math.round((width * tablet) / cols)));

/**
 * Columns of a phone grid (`phone` of them) a widget takes: narrow, compact widgets (a quarter of
 * the desktop grid, one 104 px row or less) take half, the rest the full width.
 */
const phoneSpan = (g, cols, row, phone, compact, gap) =>
  compact && g.width * 4 <= cols && g.height * (row + gapOf(cols, gap)) <= 120 ? phone >> 1 : phone;

module.exports = {
  COLS_MIN,
  COLS_MAX,
  ROW_MIN,
  ROW_MAX,
  TABLET_MIN,
  TABLET_MAX,
  PHONE_MIN,
  PHONE_MAX,
  GRIDS,
  BASE,
  cleanGap,
  gapOf,
  phoneGapOf,
  cleanGrid,
  cleanTablet,
  cleanPhone,
  cleanGridConfig,
  tabletSpan,
  phoneSpan,
};
