'use strict';
// Copy/paste between pages (#92): a block of widgets keeps its relative positions, lands on the
// first free spot that fits all of it, and is converted when the grids differ.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let P;
let G;
test.before(async () => {
  P = await import('../ui/src/lib/paste.js');
  G = await import('../ui/src/lib/grid-convert.js');
});

const N = { cols: 12, rowHeight: 104 };
const F = { cols: 24, rowHeight: 44 };
const at = (out) => Object.fromEntries(Object.entries(out).map(([id, g]) => [id, [g.col, g.row]]));
const a = { id: 'a', col: 2, row: 3, width: 4, height: 1 };
const b = { id: 'b', col: 6, row: 4, width: 2, height: 1 };

test('pasteBlock: empty target → the block moves to the top-left corner, offsets kept', () => {
  assert.deepEqual(at(P.pasteBlock([], [a, b], N, N)), { a: [0, 0], b: [4, 1] });
});

test('pasteBlock: first free spot that fits the whole block, not just its first widget', () => {
  const block = [
    { id: 'a', col: 0, row: 0, width: 4, height: 1 },
    { id: 'b', col: 0, row: 1, width: 8, height: 1 },
  ];
  const others = [{ id: 'x', col: 4, row: 1, w: 1, h: 1 }];
  // row 0 would fit `a`, but `b` (below it) would hit x: the next spot where both fit
  assert.deepEqual(at(P.pasteBlock(others, block, N, N)), { a: [0, 1], b: [0, 2] });
});

test('pasteBlock: never overlaps what is there, goes below a full page', () => {
  const others = [{ id: 'x', col: 0, row: 0, w: 12, h: 2 }];
  assert.deepEqual(at(P.pasteBlock(others, [a], N, N)), { a: [0, 2] });
});

test('pasteBlock: a widget wider than the grid is clamped to it', () => {
  const out = P.pasteBlock([], [{ id: 'w', col: 0, row: 0, width: 14, height: 2 }], N, N);
  assert.deepEqual([out.w.col, out.w.width, out.w.height], [0, 12, 2]);
});

test('pasteBlock: same grid keeps sizes; different grid converts them (and the whole block fits)', () => {
  assert.deepEqual([P.pasteBlock([], [a], N, N).a.width, P.pasteBlock([], [a], N, N).a.height], [4, 1]);
  const out = P.pasteBlock([], [a, b], N, F);
  const c = G.convert(a, N, F);
  assert.deepEqual([out.a.width, out.a.height], [c.width, c.height]);
  assert.equal(out.a.width, 8);
  assert.deepEqual(at(out), { a: [0, 0], b: [8, 2] }); // b: 4 cells right, one row down → 8 cols, 2 fine rows
  // and back to the normal grid
  assert.equal(P.pasteBlock([], [{ id: 'f', col: 0, row: 0, width: 24, height: 2 }], F, N).f.width, 12);
});

test('pasteBlock: widgets without a cell (stack regions) keep no cell and do not move the block', () => {
  const out = P.pasteBlock([], [{ id: 's', col: null, row: null, width: 3, height: 1 }, a], N, N);
  assert.deepEqual([out.s.col, out.s.row], [null, null]);
  assert.deepEqual([out.a.col, out.a.row], [0, 0]);
});
