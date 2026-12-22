// Page layout grids: which columns each template gets (gridStyle) and the thumbnails (thumbRects).
// band-sidebar used to split main/side 50/50: its first row (the band, 2 cells) was picked as the
// "widest" row, so the side region lost its configured width.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

let regions;
test.before(async () => {
  regions = { ...(await import('../ui/src/lib/regions.js')), ...(await import('../ui/src/lib/regions-edit.js')) };
});

test('band-sidebar: side keeps its width next to main, the band spans both columns', () => {
  const g = regions.gridStyle('band-sidebar');
  assert.equal(g.cols, 'minmax(0, 1fr) 340px');
  assert.equal(g.areas, '"band band" "main side"');
  assert.equal(regions.gridStyle('band-sidebar', { side: { size: 400 } }).cols, 'minmax(0, 1fr) 400px');
});

test('band-sidebar thumbnail: band spans the width, main is wider than side', () => {
  const [band, main, side] = regions.thumbRects('band-sidebar');
  assert.equal(band.w, 48);
  assert.ok(main.w > side.w);
  assert.equal(main.w + 3 + side.w, 48);
  assert.ok(main.y > band.y && side.y === main.y);
});

test('other layouts keep their columns and areas', () => {
  const cols = (id, r) => regions.gridStyle(id, r).cols;
  assert.equal(cols('grid'), 'minmax(0, 1fr)');
  assert.equal(cols('sidebar-left'), '340px minmax(0, 1fr)');
  assert.equal(cols('sidebar-right', { side: { size: 280 } }), 'minmax(0, 1fr) 280px');
  assert.equal(cols('band'), 'minmax(0, 1fr)');
  assert.equal(cols('three-columns'), '300px minmax(0, 1fr) 300px');
  assert.equal(cols('two-columns'), 'minmax(0, 50fr) minmax(0, 50fr)');
  assert.equal(cols('two-columns', { main: { size: 25 } }), 'minmax(0, 25fr) minmax(0, 75fr)');
  assert.equal(regions.gridStyle('band').areas, '"band" "main"');
  assert.equal(regions.gridStyle('sidebar-left').areas, '"side main"');
});

test('phones stack every layout in its stack order', () => {
  assert.equal(regions.gridStyle('band-sidebar').areasSm, '"band" "main" "side"');
  assert.equal(regions.gridStyle('band').areasSm, '"band" "main"');
  assert.equal(regions.gridStyle('sidebar-left').areasSm, '"side" "main"');
});

test('thumbnails of the other layouts keep their shape', () => {
  const r = (id) => regions.thumbRects(id).map((x) => [x.x, x.y, x.w, x.h].map((n) => +n.toFixed(2)));
  assert.equal(r('grid').length, 1);
  assert.deepEqual(
    r('two-columns').map((x) => x[2]),
    [22.5, 22.5],
  );
  const [left, main] = regions.thumbRects('sidebar-left');
  assert.ok(left.w < main.w);
  const [band, bmain] = regions.thumbRects('band');
  assert.equal(band.w, 48);
  assert.equal(bmain.w, 48);
  assert.equal(regions.thumbRects('three-columns').length, 3);
});
