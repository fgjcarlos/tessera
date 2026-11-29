'use strict';
// Dashboard grid (#74): config cleaning and conversions between grids.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let G;
test.before(async () => {
  G = { ...(await import('../ui/src/lib/grid.js')), ...(await import('../ui/src/lib/grid-convert.js')) };
});

test('cleanGrid: 12 or 24 columns, rows within 32–240 px', () => {
  assert.deepEqual(G.cleanGrid(24, 48), { cols: 24, rowHeight: 48 });
  assert.deepEqual(G.cleanGrid('24', '64.4'), { cols: 24, rowHeight: 64 });
  assert.deepEqual(G.cleanGrid(16, 10), { cols: 12, rowHeight: 32 });
  assert.deepEqual(G.cleanGrid(undefined, ''), { cols: 12, rowHeight: 104 });
  assert.deepEqual(G.cleanGrid(12, 900), { cols: 12, rowHeight: 240 });
});

test('convert: normal → fine keeps the place on screen, and back', () => {
  const { normal, fine } = G.GRIDS;
  const g = { width: 6, height: 1, col: 3, row: 2 };
  const f = G.convert(g, normal, fine);
  assert.deepEqual(f, { width: 12, height: 2, col: 6, row: 4 }); // exact: 2 fine rows + gap = 1 normal row
  assert.deepEqual(G.convert(f, fine, normal), g);
  // unplaced widgets stay unplaced; widths stay inside the grid
  assert.deepEqual(G.convert({ width: 12, height: 3, col: null, row: null }, normal, fine), {
    width: 24,
    height: 6,
    col: null,
    row: null,
  });
  assert.deepEqual(G.convert({ width: 1, height: 1, col: 23, row: 0 }, fine, normal), {
    width: 1,
    height: 1,
    col: 11,
    row: 0,
  });
});

test('sizeIn, rowsIn and presetOf', () => {
  assert.deepEqual(G.sizeIn([3, 1], G.GRIDS.fine), [6, 2]);
  assert.deepEqual(G.sizeIn([6, 3], G.GRIDS.normal), [6, 3]);
  assert.equal(G.rowsIn(4, G.GRIDS.normal, G.GRIDS.fine), 8);
  assert.equal(G.rowsIn(undefined, G.GRIDS.normal, G.GRIDS.fine), undefined);
  assert.equal(G.presetOf({ cols: 24, rowHeight: 44 }), 'fine');
  // every size and row converts exactly both ways with the presets
  for (let h = 1; h < 10; h++)
    for (let r = 0; r < 10; r++) {
      const g = { width: 4, height: h, col: 2, row: r };
      const f = G.convert(g, G.GRIDS.normal, G.GRIDS.fine);
      assert.deepEqual([f.height, f.row], [2 * h, 2 * r]);
      assert.deepEqual(G.convert(f, G.GRIDS.fine, G.GRIDS.normal), g);
    }
  assert.equal(G.presetOf({ cols: 24, rowHeight: 60 }), null);
});
