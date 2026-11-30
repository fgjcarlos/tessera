'use strict';
// #102 align / distribute / match size: pure grid-unit logic of the builder's multi-selection tools.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let P;
test.before(async () => {
  P = await import('../ui/src/lib/placement.js');
});

const box = (id, col, row, w, h) => ({ id, col, row, w, h });
const cells = (items) => Object.fromEntries(items.map((it) => [it.id, [it.col, it.row, it.w, it.h]]));
const trio = () => [box('a', 1, 2, 2, 1), box('b', 5, 0, 4, 3), box('c', 10, 4, 1, 2)];

test('align: edges and centers against the selection bounding box (in cells)', () => {
  const t = trio(); // box: cols 1–11 (l=1, r=11), rows 0–6 (t=0, b=6)
  assert.deepEqual(cells(P.align(t, 'left')), { a: [1, 2, 2, 1], b: [1, 0, 4, 3], c: [1, 4, 1, 2] });
  assert.deepEqual(cells(P.align(t, 'right')), { a: [9, 2, 2, 1], b: [7, 0, 4, 3], c: [10, 4, 1, 2] });
  assert.deepEqual(cells(P.align(t, 'top')), { a: [1, 0, 2, 1], b: [5, 0, 4, 3], c: [10, 0, 1, 2] });
  assert.deepEqual(cells(P.align(t, 'bottom')), { a: [1, 5, 2, 1], b: [5, 3, 4, 3], c: [10, 4, 1, 2] });
  // centers: (10 - w) / 2 from the left edge, halves round toward the left/top
  assert.deepEqual(cells(P.align(t, 'hcenter')), { a: [5, 2, 2, 1], b: [4, 0, 4, 3], c: [5, 4, 1, 2] });
  assert.deepEqual(cells(P.align(t, 'vcenter')), { a: [1, 2, 2, 1], b: [5, 1, 4, 3], c: [10, 2, 1, 2] });
});

test('align: size never changes, input is not mutated, input order is kept', () => {
  const t = trio();
  const before = JSON.stringify(t);
  const out = P.align(t, 'right');
  assert.equal(JSON.stringify(t), before);
  assert.deepEqual(
    out.map((it) => it.id),
    ['a', 'b', 'c'],
  );
  assert.deepEqual(
    out.map((it) => [it.w, it.h]),
    t.map((it) => [it.w, it.h]),
  );
});

test('distribute: equal gaps between the outer widgets, which stay put', () => {
  const t = [box('c', 10, 0, 2, 1), box('a', 0, 0, 2, 1), box('b', 3, 0, 2, 1)]; // any order in
  // span 0–12, widths 6 → 6 free cells → gaps of 3
  assert.deepEqual(cells(P.distribute(t, 'x', 12)), { c: [10, 0, 2, 1], a: [0, 0, 2, 1], b: [5, 0, 2, 1] });
  const v = [box('a', 0, 0, 3, 1), box('b', 0, 1, 3, 2), box('c', 0, 8, 3, 1)]; // free = 9 - 4 = 5 → 2 + 3
  assert.deepEqual(cells(P.distribute(v, 'y', 12)), { a: [0, 0, 3, 1], b: [0, 3, 3, 2], c: [0, 8, 3, 1] });
});

test('distribute: a fractional gap is spread one cell at a time (gaps differ by at most 1)', () => {
  const t = [box('a', 0, 0, 1, 1), box('b', 1, 0, 1, 1), box('c', 2, 0, 1, 1), box('d', 9, 0, 1, 1)];
  // free = 10 - 4 = 6 over 3 gaps → 2 each
  assert.deepEqual(
    P.distribute(t, 'x', 12).map((it) => it.col),
    [0, 3, 6, 9],
  );
  const u = [box('a', 0, 0, 1, 1), box('b', 1, 0, 1, 1), box('c', 8, 0, 1, 1)]; // free = 9 - 3 = 6 → 3, 3
  assert.deepEqual(
    P.distribute(u, 'x', 12).map((it) => it.col),
    [0, 4, 8],
  );
  const w = [box('a', 0, 0, 1, 1), box('b', 1, 0, 1, 1), box('c', 7, 0, 1, 1)]; // free = 8 - 3 = 5 → 2, 3
  assert.deepEqual(
    P.distribute(w, 'x', 12).map((it) => it.col),
    [0, 3, 7],
  );
});

test('distribute: no room → as close as possible (no gaps), kept inside the grid', () => {
  const t = [box('a', 0, 0, 4, 1), box('b', 1, 1, 4, 1), box('c', 2, 2, 4, 1)]; // widths 12 > span 6
  assert.deepEqual(
    P.distribute(t, 'x', 12).map((it) => it.col),
    [0, 4, 8],
  );
  const edge = [box('a', 6, 0, 4, 1), box('b', 7, 1, 4, 1), box('c', 8, 2, 4, 1)]; // would end at 18: shifted left
  assert.deepEqual(
    P.distribute(edge, 'x', 12).map((it) => it.col),
    [0, 4, 8],
  );
  const tall = [box('a', 0, 0, 1, 3), box('b', 0, 1, 1, 3), box('c', 0, 2, 1, 3)]; // rows have no limit
  assert.deepEqual(
    P.distribute(tall, 'y', 12).map((it) => it.row),
    [0, 3, 6],
  );
});

test('distribute: needs 3+ widgets (two have nothing between them)', () => {
  const t = [box('a', 0, 0, 2, 1), box('b', 5, 0, 2, 1)];
  assert.deepEqual(cells(P.distribute(t, 'x', 12)), cells(t));
});

test('matchSize: width / height / both follow the reference and stay inside the grid', () => {
  const t = [box('a', 0, 0, 3, 2), box('b', 4, 0, 6, 1), box('c', 8, 3, 2, 4)];
  assert.deepEqual(cells(P.matchSize(t, 'width', 'a', 12)), { a: [0, 0, 3, 2], b: [4, 0, 3, 1], c: [8, 3, 3, 4] });
  assert.deepEqual(cells(P.matchSize(t, 'height', 'a', 12)), { a: [0, 0, 3, 2], b: [4, 0, 6, 2], c: [8, 3, 2, 2] });
  assert.deepEqual(cells(P.matchSize(t, 'both', 'b', 12)), { a: [0, 0, 6, 1], b: [4, 0, 6, 1], c: [6, 3, 6, 1] });
  // the 6-wide reference does not fit at col 8: the widget is moved left, not cut
  assert.equal(P.matchSize(t, 'width', 'b', 12).find((it) => it.id === 'c').col, 6);
});

test('keepers: a reading-order subset that does not overlap (the rest is pushed down by resolve)', () => {
  const t = [box('b', 2, 0, 4, 1), box('a', 0, 0, 4, 1), box('c', 8, 0, 2, 1), box('d', 0, 5, 2, 1)];
  assert.deepEqual(P.keepers(t), ['a', 'c', 'd']); // b overlaps a
  assert.deepEqual(P.keepers([]), []);
});

test('align + resolve: what ends up overlapping is pushed down, below it too', () => {
  const t = [box('a', 0, 0, 4, 1), box('b', 6, 0, 4, 1), box('other', 0, 1, 12, 1)];
  const moved = P.align(t.slice(0, 2), 'left'); // both at col 0, row 0
  const next = [...moved, t[2]];
  const out = P.resolve(next, P.keepers(moved), 12);
  assert.deepEqual(cells(out), { a: [0, 0, 4, 1], b: [0, 1, 4, 1], other: [0, 2, 12, 1] });
});
