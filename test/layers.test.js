'use strict';
// Layers panel (#107): the pure logic of the tree (ui/src/lib/layers.js): page → region → section → widgets in the
// canvas's reading order, the search filter, the flattened list of visible rows and the keyboard navigation over it.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let L;
test.before(async () => {
  L = await import('../ui/src/lib/layers.js');
});

// item: what the panel reads of a widget (see Layers.svelte)
const it = (id, region, col, row, w = 1, h = 1, extra = {}) => ({
  id,
  type: 'gauge',
  label: id.toUpperCase(),
  region,
  col,
  row,
  w,
  h,
  order: 0,
  ...extra,
});
const sec = (id, region, col, row, w, h, extra = {}) => it(id, region, col, row, w, h, { type: 'section', ...extra });
const keys = (node) => (node.children ?? []).map((c) => c.key);

test('buildTree: page → region → section → members, then loose widgets; regions without widgets are left out', () => {
  const items = [
    it('loose', 'main', 8, 0),
    it('b', 'main', 3, 1, 2, 1),
    sec('zone', 'main', 0, 0, 6, 3),
    it('a', 'main', 0, 0, 2, 1),
    it('side1', 'side', null, null, 1, 1, { order: 0 }),
  ];
  const tree = L.buildTree({ id: 'p1', title: 'Plant' }, items, 'sidebar-left');
  assert.equal(tree.kind, 'page');
  assert.equal(tree.label, 'Plant');
  assert.equal(tree.key, 'page:p1');
  assert.deepEqual(keys(tree), ['region:side', 'region:main']); // the template's order; no empty regions
  const [side, main] = tree.children;
  assert.equal(side.label, 'Sidebar');
  assert.deepEqual(keys(side), ['side1']);
  assert.deepEqual(keys(main), ['zone', 'loose']);
  assert.equal(main.children[0].kind, 'section');
  assert.deepEqual(keys(main.children[0]), ['a', 'b']); // reading order inside the frame
  assert.equal(main.children[1].kind, 'widget');
  assert.equal(main.label, 'Main');
});

test('buildTree: a region without widgets is not listed, an empty page is just its root', () => {
  const tree = L.buildTree({ id: 'p', title: 'T' }, [it('x', 'band', 0, 0)], 'band');
  assert.deepEqual(keys(tree), ['region:band']);
  const none = L.buildTree({ id: 'p', title: 'T' }, [], 'grid');
  assert.deepEqual(none.children, []);
});

test('buildTree: reading order is the canvas one (row, column; unplaced ones by order); a missing label falls back to the type', () => {
  const items = [
    it('c', 'main', 0, 2),
    it('b', 'main', 4, 0),
    it('a', 'main', 0, 0),
    { ...it('d', 'main', null, null), label: '', order: 7 },
  ];
  const tree = L.buildTree({ id: 'p', title: 'T' }, items, 'grid');
  assert.deepEqual(keys(tree.children[0]), ['a', 'b', 'c', 'd']);
  assert.equal(tree.children[0].children[3].label, 'gauge');
});

test('buildTree: a widget only partly inside a frame is loose; one inside two frames belongs to the first', () => {
  const items = [
    sec('s1', 'main', 0, 0, 4, 2),
    sec('s2', 'main', 0, 0, 4, 2), // same rectangle (should not happen after settle, but a widget is never listed twice)
    it('in', 'main', 1, 0, 2, 1),
    it('half', 'main', 3, 0, 2, 1),
  ];
  const main = L.buildTree({ id: 'p', title: 'T' }, items, 'grid').children[0];
  assert.deepEqual(keys(main), ['s1', 's2', 'half']);
  assert.deepEqual(keys(main.children[0]), ['in']);
  assert.deepEqual(keys(main.children[1]), []);
});

test('buildTree: a section in a stack region (no cells) has no members and widgets are by order', () => {
  const items = [
    it('w2', 'side', null, null, 1, 1, { order: 2 }),
    sec('s', 'side', null, null, 6, 2, { order: 1 }),
    it('w0', 'side', null, null, 1, 1, { order: 0 }),
  ];
  const side = L.buildTree({ id: 'p', title: 'T' }, items, 'sidebar-left').children[0];
  assert.deepEqual(keys(side), ['s', 'w0', 'w2']);
});

const sample = () =>
  L.buildTree(
    { id: 'p', title: 'T' },
    [
      sec('zone', 'main', 0, 0, 6, 3, { label: 'Pumps' }),
      it('a', 'main', 0, 0, 2, 1, { label: 'Pump A' }),
      it('b', 'main', 3, 1, 2, 1, { label: 'Tank', type: 'tank' }),
      it('out', 'main', 8, 0, 1, 1, { label: 'Outside' }),
      it('s1', 'side', null, null, 1, 1, { label: 'Switch', type: 'switch' }),
    ],
    'sidebar-left',
  );
const ids = (tree) => L.flatten(tree, () => true).map((r) => r.node.key);

test('filterTree: label or type, case-insensitive, keeps the ancestors of a match, drops the rest', () => {
  const t = sample();
  assert.deepEqual(ids(L.filterTree(t, 'pump a')), ['page:p', 'region:main', 'zone', 'a']);
  assert.deepEqual(ids(L.filterTree(t, 'TANK')), ['page:p', 'region:main', 'zone', 'b']);
  assert.deepEqual(ids(L.filterTree(t, 'swit')), ['page:p', 'region:side', 's1']);
  assert.deepEqual(ids(L.filterTree(t, 'gauge')), ['page:p', 'region:main', 'zone', 'a', 'out']); // by type
});

test('filterTree: every word must match; a matching section does not bring its members; no match leaves the root', () => {
  const t = sample();
  assert.deepEqual(ids(L.filterTree(t, 'pump zzz')), ['page:p']);
  assert.deepEqual(ids(L.filterTree(t, 'pumps')), ['page:p', 'region:main', 'zone']);
  assert.deepEqual(ids(L.filterTree(t, 'gauge pump')), ['page:p', 'region:main', 'zone', 'a']);
  assert.deepEqual(ids(L.filterTree(t, '')), ids(t));
  assert.deepEqual(ids(L.filterTree(t, '   ')), ids(t));
  assert.equal(ids(t).length, 8); // the tree it was given is not changed
});

test('flatten: only rows under open nodes, with their level, parent and open state', () => {
  const closed = new Set(['region:side', 'zone']);
  const rows = L.flatten(sample(), (k) => !closed.has(k));
  assert.deepEqual(
    rows.map((r) => [r.node.key, r.level, r.parent, r.open]),
    [
      ['page:p', 1, null, true],
      ['region:side', 2, 'page:p', false],
      ['region:main', 2, 'page:p', true],
      ['zone', 3, 'region:main', false],
      ['out', 3, 'region:main', null], // a leaf has no open state
    ],
  );
});

test('ancestorsOf: the keys to open to show a widget (none for an unknown id or the root)', () => {
  const t = sample();
  assert.deepEqual(L.ancestorsOf(t, 'a'), ['page:p', 'region:main', 'zone']);
  assert.deepEqual(L.ancestorsOf(t, 's1'), ['page:p', 'region:side']);
  assert.deepEqual(L.ancestorsOf(t, 'nope'), []);
  assert.deepEqual(L.ancestorsOf(t, 'page:p'), []);
});

test('navigate: Up/Down/Home/End move over the visible rows and stop at the ends', () => {
  const rows = L.flatten(sample(), () => true); // page, side, s1, main, zone, a, b, out
  const at = (key, k) => L.navigate(rows, key, k);
  assert.deepEqual(at('region:main', 'ArrowDown'), { focus: 'zone' });
  assert.deepEqual(at('zone', 'ArrowUp'), { focus: 'region:main' });
  assert.deepEqual(at('page:p', 'ArrowUp'), { focus: 'page:p' });
  assert.deepEqual(at('out', 'ArrowDown'), { focus: 'out' });
  assert.deepEqual(at('zone', 'Home'), { focus: 'page:p' });
  assert.deepEqual(at('zone', 'End'), { focus: 'out' });
});

test('navigate: Right opens a closed node, then enters it; Left closes an open node, then goes to the parent', () => {
  const closed = new Set(['zone']);
  const rows = L.flatten(sample(), (k) => !closed.has(k));
  const at = (key, k) => L.navigate(rows, key, k);
  assert.deepEqual(at('zone', 'ArrowRight'), { focus: 'zone', open: true });
  assert.deepEqual(at('region:main', 'ArrowRight'), { focus: 'zone' }); // open: the first child
  assert.deepEqual(at('out', 'ArrowRight'), { focus: 'out' }); // a leaf: nothing
  assert.deepEqual(at('region:main', 'ArrowLeft'), { focus: 'region:main', open: false });
  assert.deepEqual(at('zone', 'ArrowLeft'), { focus: 'region:main' }); // closed: the parent
  assert.deepEqual(at('out', 'ArrowLeft'), { focus: 'region:main' });
  assert.deepEqual(at('page:p', 'ArrowLeft'), { focus: 'page:p', open: false });
});

test('navigate: Left on a closed root stays, unknown keys and unknown rows do nothing', () => {
  const rows = L.flatten(sample(), (k) => k !== 'page:p');
  assert.deepEqual(L.navigate(rows, 'page:p', 'ArrowLeft'), { focus: 'page:p' });
  assert.deepEqual(L.navigate(rows, 'page:p', 'ArrowRight'), { focus: 'page:p', open: true });
  assert.equal(L.navigate(rows, 'page:p', 'a'), null);
  assert.equal(L.navigate(rows, 'gone', 'ArrowDown'), null);
});
