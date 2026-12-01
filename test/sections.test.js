'use strict';
// Sections (#106): membership is derived (a widget whose whole rectangle lies inside the section),
// sections share cells with their members, never overlap each other, move their members and can't
// shrink past them.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let P;
test.before(async () => {
  P = await import('../ui/src/lib/placement.js');
});

const sec = (id, col, row, w, h) => ({ id, section: true, col, row, w, h });
const wd = (id, col, row, w, h) => ({ id, col, row, w, h });
const at = (items) => Object.fromEntries(items.map((it) => [it.id, [it.col, it.row]]));
const ids = (items) => items.map((it) => it.id).sort();
const byId = (items) => Object.fromEntries(items.map((it) => [it.id, it]));

test('membersOf: the whole rectangle must be inside, sections and unplaced widgets never are', () => {
  const s = sec('s', 2, 1, 6, 3);
  const items = [
    s,
    wd('in', 2, 1, 3, 1), // touching the top-left corner
    wd('edge', 5, 3, 3, 1), // ends exactly on the right/bottom edge
    wd('half', 6, 2, 3, 1), // sticks out to the right
    wd('above', 3, 0, 2, 2), // starts above
    wd('none', null, null, 2, 1),
    wd('out', 9, 1, 2, 1),
    sec('inner', 3, 2, 2, 1), // sections never nest
  ];
  assert.deepEqual(ids(P.membersOf(items, s)), ['edge', 'in']);
});

test('autoPlace: sections keep their cells and take no room from widgets', () => {
  const out = P.autoPlace([sec('s', 0, 0, 12, 3), wd('a', null, null, 6, 1), wd('b', null, null, 6, 1)]);
  assert.deepEqual(at(out), { s: [0, 0], a: [0, 0], b: [6, 0] }); // a and b share the section's cells
});

test('autoPlace: a section without a cell goes below everything, clamped to the grid', () => {
  const out = P.autoPlace([wd('a', 0, 0, 12, 2), sec('s', null, null, 20, 3)]);
  assert.deepEqual(at(out), { a: [0, 0], s: [0, 2] });
  assert.equal(out[1].w, 12);
});

test('resolve: widgets and sections never push each other, sections push sections', () => {
  const items = [sec('s', 0, 0, 12, 4), wd('a', 0, 0, 4, 1), wd('b', 0, 0, 4, 1), sec('t', 0, 2, 12, 2)];
  const o = byId(P.resolve(items, ['a']));
  assert.deepEqual([o.a.col, o.a.row], [0, 0]); // a keeps its cell
  assert.deepEqual([o.b.col, o.b.row], [0, 1]); // b is pushed below a, not below the section
  assert.deepEqual([o.s.col, o.s.row], [0, 0]); // the first section keeps its place
  assert.equal(o.t.row, 4); // the second one, overlapping the first, is pushed under it
});

test('resolve: a pushed section takes its members along', () => {
  const items = [
    sec('s', 0, 0, 12, 4),
    sec('t', 0, 2, 12, 3), // overlaps s: pushed down by 2
    wd('m', 1, 4, 2, 1), // inside t only
    wd('far', 0, 9, 2, 1),
  ];
  const o = byId(P.resolve(items, ['s']));
  assert.equal(o.t.row, 4);
  assert.equal(o.m.row, 6);
  assert.equal(o.far.row, 9);
});

// mulberry32: the same layouts on every run, so a failure can be reproduced from its message
const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

test('resolve: random sections and widgets never overlap their own kind', () => {
  const next = seeded(106);
  const rnd = (n) => Math.floor(next() * n);
  const hit = (a, b) => a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h;
  for (let k = 0; k < 100; k++) {
    const items = Array.from({ length: 10 }, (_, i) => ({
      id: `i${i}`,
      section: i < 3,
      col: rnd(12),
      row: rnd(8),
      w: 1 + rnd(6),
      h: 1 + rnd(3),
    }));
    const out = P.resolve(items, ['i0', 'i5']);
    for (const a of out)
      for (const b of out)
        if (a !== b && !!a.section === !!b.section)
          assert.ok(
            !hit(a, b),
            `${a.id} overlaps ${b.id}\ninput:  ${JSON.stringify(items)}\noutput: ${JSON.stringify(out)}`,
          );
  }
});

test('every page template has `main`, a grid region: where a section sent to another page lands', async () => {
  const R = await import('../ui/src/lib/regions.js');
  for (const [id, t] of Object.entries(R.TEMPLATES)) {
    assert.ok(t.stack.includes('main'), `${id} has main`);
    assert.equal(R.REGIONS.main.kind, 'grid');
  }
});

test('readingOrder: a section comes before the widgets that start at the same cell', () => {
  const out = P.readingOrder([wd('a', 0, 0, 2, 1), sec('s', 0, 0, 6, 3)]);
  assert.deepEqual(
    out.map((it) => it.id),
    ['s', 'a'],
  );
});

test('keepers: a widget over a section does not count as overlapping it', () => {
  assert.deepEqual(P.keepers([sec('s', 0, 0, 6, 3), wd('a', 0, 0, 2, 1), wd('b', 1, 0, 2, 1)]).sort(), ['a', 's']);
});

test('carry: the members of a moved section follow by the same offset, unless they move on their own', () => {
  const items = [sec('s', 2, 1, 6, 3), wd('a', 2, 1, 3, 1), wd('b', 5, 3, 3, 1), wd('out', 9, 1, 2, 1)];
  assert.deepEqual(P.carry(items, { s: { col: 4, row: 0 } }), [
    { id: 'a', col: 4, row: 0 },
    { id: 'b', col: 7, row: 2 },
  ]);
  assert.deepEqual(P.carry(items, { s: { col: 4, row: 0 }, a: { col: 0, row: 0 } }), [{ id: 'b', col: 7, row: 2 }]);
  assert.deepEqual(P.carry(items, { s: { col: 2, row: 1 } }), []); // not moved
  assert.deepEqual(P.carry(items, { out: { col: 0, row: 0 } }), []); // not a section
});

test('clampSection: grows leaving the members, never shrinks past their bounding box', () => {
  const members = [wd('a', 3, 2, 2, 1), wd('b', 6, 3, 2, 2)];
  // wanted 4×2 from (2,1): the members reach column 8 and row 5
  assert.deepEqual(P.clampSection(members, { col: 2, row: 1, w: 4, h: 2 }), { col: 2, row: 1, w: 6, h: 4 });
  assert.deepEqual(P.clampSection(members, { col: 2, row: 1, w: 9, h: 6 }), { col: 2, row: 1, w: 9, h: 6 });
  // the top-left corner can't go past the members either
  assert.deepEqual(P.clampSection(members, { col: 5, row: 4, w: 6, h: 3 }), { col: 3, row: 2, w: 8, h: 5 });
  assert.deepEqual(P.clampSection([], { col: 2, row: 1, w: 1, h: 1 }), { col: 2, row: 1, w: 1, h: 1 });
});
