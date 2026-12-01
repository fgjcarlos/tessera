'use strict';
// Free placement (#73): converting today's auto-flow to positions must not move
// anything; overlaps are resolved by pushing down; reading order for phones.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let P;
test.before(async () => {
  P = await import('../ui/src/lib/placement.js');
});

const at = (items) => Object.fromEntries(items.map((it) => [it.id, [it.col, it.row]]));

test('autoPlace: same cells as CSS grid auto-flow (row-major, sparse)', () => {
  const items = [
    { id: 'a', w: 6, h: 1 },
    { id: 'b', w: 6, h: 2 },
    { id: 'c', w: 8, h: 1 }, // doesn't fit after b on row 1 → row 1 is taken by b on the right
    { id: 'd', w: 4, h: 1 },
    { id: 'e', w: 3, h: 1 }, // sparse: never goes back to holes before the cursor
  ];
  assert.deepEqual(at(P.autoPlace(items)), { a: [0, 0], b: [6, 0], c: [0, 2], d: [8, 2], e: [0, 3] });
  // b spans rows 0–1 on the right: c (8 wide) can't start at row 1, d can't either
});

test('autoPlace: around placed items, clamped into the grid', () => {
  const items = [
    { id: 'p', col: 0, row: 0, w: 4, h: 2 },
    { id: 'q', w: 4, h: 1 },
    { id: 'r', w: 8, h: 1 },
    { id: 'wide', col: 10, row: 5, w: 6, h: 1 }, // too far right: clamped to col 6
    { id: 'big', w: 20, h: 1 }, // wider than the grid: 12
  ];
  assert.deepEqual(at(P.autoPlace(items)), { p: [0, 0], q: [4, 0], r: [4, 1], wide: [6, 5], big: [0, 2] });
});

test('resolve: the moved item keeps its cell, what it lands on is pushed down', () => {
  const items = [
    { id: 'a', col: 0, row: 0, w: 6, h: 1 },
    { id: 'b', col: 6, row: 0, w: 6, h: 1 },
    { id: 'c', col: 0, row: 1, w: 12, h: 1 },
    { id: 'gap', col: 0, row: 4, w: 3, h: 1 }, // a gap above it: kept
  ];
  // move b to the start of row 1, onto c
  items[1] = { ...items[1], col: 0, row: 1 };
  const out = P.resolve(items, ['b']);
  assert.deepEqual(at(out), { a: [0, 0], b: [0, 1], c: [0, 2], gap: [0, 4] });
  // a tall item pushes a chain
  const tall = P.resolve(
    [
      { id: 'x', col: 0, row: 0, w: 4, h: 3 },
      { id: 'y', col: 0, row: 1, w: 4, h: 1 },
      { id: 'z', col: 0, row: 2, w: 4, h: 1 },
    ],
    ['x'],
  );
  assert.deepEqual(at(tall), { x: [0, 0], y: [0, 3], z: [0, 4] });
});

test('resolve: no overlaps left, whatever the input', () => {
  const rnd = (n) => Math.floor(Math.random() * n);
  for (let k = 0; k < 200; k++) {
    const items = Array.from({ length: 12 }, (_, i) => ({
      id: `w${i}`,
      col: rnd(12),
      row: rnd(6),
      w: 1 + rnd(8),
      h: 1 + rnd(3),
    }));
    const out = P.resolve(items, [items[0].id]);
    for (const a of out) {
      assert.ok(a.col >= 0 && a.col + a.w <= 12, 'inside the grid');
      for (const b of out)
        if (a !== b)
          assert.ok(
            !(a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h),
            `${a.id} overlaps ${b.id}`,
          );
    }
    assert.deepEqual([out[0].col, out[0].row], [Math.min(items[0].col, 12 - items[0].w), items[0].row]);
  }
});

test('readingOrder, bottom and firstFree', () => {
  const items = [
    { id: 'b', col: 6, row: 0, w: 6, h: 1 },
    { id: 'c', col: 0, row: 2, w: 3, h: 2 },
    { id: 'a', col: 0, row: 0, w: 6, h: 1 },
  ];
  assert.deepEqual(
    P.readingOrder(items).map((i) => i.id),
    ['a', 'b', 'c'],
  );
  assert.equal(P.bottom(items), 4);
  assert.equal(P.bottom([]), 0);
  // right after a: row 0 is full → row 1, col 0
  assert.deepEqual(P.firstFree(items, 6, 1, { row: 0, col: 6 }), { row: 1, col: 0 });
  assert.deepEqual(P.firstFree(items, 3, 1, { row: 2, col: 0 }), { row: 2, col: 3 });
});

test('plain items are laid out the same with or without `section: false` (sections change nothing for widgets)', () => {
  const plain = [
    { id: 'a', col: 0, row: 0, w: 6, h: 1 },
    { id: 'b', col: 6, row: 0, w: 6, h: 2 },
    { id: 'c', w: 8, h: 1 }, // no cell
    { id: 'd', col: 0, row: 0, w: 4, h: 1 }, // overlaps a
    { id: 'e', w: 3, h: 1 },
  ];
  const flagged = plain.map((it) => ({ ...it, section: false }));
  const strip = (items) => items.map(({ section, ...it }) => it); // eslint-disable-line no-unused-vars
  assert.deepEqual(strip(P.autoPlace(flagged)), P.autoPlace(plain));
  const placed = P.autoPlace(plain);
  assert.deepEqual(
    strip(
      P.resolve(
        placed.map((it) => ({ ...it, section: false })),
        ['d'],
      ),
    ),
    P.resolve(placed, ['d']),
  );
  assert.deepEqual(strip(P.readingOrder(placed.map((it) => ({ ...it, section: false })))), P.readingOrder(placed));
  assert.deepEqual(P.keepers(placed.map((it) => ({ ...it, section: false }))), P.keepers(placed));
});
