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

// ---------------------------------------------------------------- drag and reorder in the tree (T3)
// A world: side has s1, s2 (stack); main has the section zone (0,0 6×3) framing a (0,0) and b (3,1), the loose
// out, out2, out3 (8,0), (8,1), (8,2) and a second section z2 (0,4 6×2).
const world = () =>
  L.buildTree(
    { id: 'p', title: 'T' },
    [
      sec('zone', 'main', 0, 0, 6, 3),
      it('a', 'main', 0, 0, 2, 1),
      it('b', 'main', 3, 1, 2, 1),
      it('out', 'main', 8, 0, 3, 1),
      it('out2', 'main', 8, 1, 3, 1),
      it('out3', 'main', 8, 2, 3, 1),
      sec('z2', 'main', 0, 4, 6, 2),
      it('s1', 'side', null, null, 1, 1, { order: 0 }),
      it('s2', 'side', null, null, 1, 1, { order: 1 }),
    ],
    'sidebar-left',
  );
const plan = (p) => p && { region: p.region, section: p.section, before: p.before, mode: p.mode };

test('dropPlan: a loose widget over a loose row goes before it (top half) or before the next one (bottom half)', () => {
  const t = world();
  assert.deepEqual(plan(L.dropPlan(t, 'out3', 'out', 0.2)), {
    region: 'main',
    section: null,
    before: 'out',
    mode: 'before',
  });
  assert.deepEqual(plan(L.dropPlan(t, 'out3', 'out', 0.8)), {
    region: 'main',
    section: null,
    before: 'out2',
    mode: 'after',
  });
  assert.deepEqual(plan(L.dropPlan(t, 'out', 'out3', 0.8)), {
    region: 'main',
    section: null,
    before: null,
    mode: 'after',
  }); // the end
  assert.equal(L.dropPlan(t, 'out3', 'out', 0.2).key, 'out'); // the row it marks is the one under the pointer
});

test('dropPlan: where the widget already is (or itself) is no drop', () => {
  const t = world();
  assert.equal(L.dropPlan(t, 'out2', 'out3', 0.2), null); // right before out3 already
  assert.equal(L.dropPlan(t, 'out2', 'out', 0.8), null); // right after out already
  assert.equal(L.dropPlan(t, 'out3', 'out3', 0.5), null);
});

test('dropPlan: a region row is the end of that region; the page row and unknown rows are no target', () => {
  const t = world();
  assert.deepEqual(plan(L.dropPlan(t, 'out', 'region:side', 0.5)), {
    region: 'side',
    section: null,
    before: null,
    mode: 'into',
  });
  assert.deepEqual(plan(L.dropPlan(t, 'a', 'region:main', 0.5)), {
    region: 'main',
    section: null,
    before: null,
    mode: 'into',
  });
  assert.equal(L.dropPlan(t, 'out', 'page:p', 0.5), null);
  assert.equal(L.dropPlan(t, 'out', 'nope', 0.5), null);
  assert.equal(L.dropPlan(t, 'nope', 'out', 0.5), null);
});

test('dropPlan: a widget over a section row goes into the frame, unless it is in it already', () => {
  const t = world();
  assert.deepEqual(plan(L.dropPlan(t, 'out', 'z2', 0.1)), {
    region: 'main',
    section: 'z2',
    before: null,
    mode: 'into',
  });
  assert.deepEqual(plan(L.dropPlan(t, 'out', 'z2', 0.9)), {
    region: 'main',
    section: 'z2',
    before: null,
    mode: 'into',
  });
  assert.deepEqual(plan(L.dropPlan(t, 's1', 'zone', 0.5)), {
    region: 'main',
    section: 'zone',
    before: null,
    mode: 'into',
  });
  assert.equal(L.dropPlan(t, 'a', 'zone', 0.5), null);
});

test('dropPlan: over a member row it goes among the members (also of another section); out of its frame onto a loose row', () => {
  const t = world();
  assert.deepEqual(plan(L.dropPlan(t, 'out', 'a', 0.2)), {
    region: 'main',
    section: 'zone',
    before: 'a',
    mode: 'before',
  });
  assert.deepEqual(plan(L.dropPlan(t, 'out', 'a', 0.8)), {
    region: 'main',
    section: 'zone',
    before: 'b',
    mode: 'after',
  });
  assert.deepEqual(plan(L.dropPlan(t, 'out', 'b', 0.8)), {
    region: 'main',
    section: 'zone',
    before: null,
    mode: 'after',
  });
  assert.deepEqual(plan(L.dropPlan(t, 'b', 'a', 0.2)), {
    region: 'main',
    section: 'zone',
    before: 'a',
    mode: 'before',
  }); // inside its own frame
  assert.deepEqual(plan(L.dropPlan(t, 'a', 'out2', 0.2)), {
    region: 'main',
    section: null,
    before: 'out2',
    mode: 'before',
  }); // out of the frame
  assert.deepEqual(plan(L.dropPlan(t, 'a', 's2', 0.2)), {
    region: 'side',
    section: null,
    before: 's2',
    mode: 'before',
  }); // into a stack region
});

test('dropPlan: a section goes before or after another section, or to the end of a region; never over widgets or into a frame', () => {
  const t = world();
  assert.deepEqual(plan(L.dropPlan(t, 'z2', 'zone', 0.2)), {
    region: 'main',
    section: null,
    before: 'zone',
    mode: 'before',
  });
  assert.deepEqual(plan(L.dropPlan(t, 'zone', 'z2', 0.8)), {
    region: 'main',
    section: null,
    before: null,
    mode: 'after',
  });
  assert.equal(L.dropPlan(t, 'zone', 'region:side', 0.5)?.region, 'side'); // refused later: sections go in grid regions
  assert.equal(L.dropPlan(t, 'z2', 'out', 0.2), null);
  assert.equal(L.dropPlan(t, 'z2', 'a', 0.2), null);
  assert.equal(L.dropPlan(t, 'zone', 'b', 0.8), null); // its own member
  assert.equal(L.dropPlan(t, 'zone', 'zone', 0.5), null);
});

test('shiftPlan: Alt+Up/Down moves a widget before the previous / after the next of its own kind in its container', () => {
  const t = world();
  assert.deepEqual(L.shiftPlan(t, 'out2', -1), { region: 'main', section: null, before: 'out' });
  assert.deepEqual(L.shiftPlan(t, 'out', 1), { region: 'main', section: null, before: 'out3' });
  assert.deepEqual(L.shiftPlan(t, 'out2', 1), { region: 'main', section: null, before: null });
  assert.equal(L.shiftPlan(t, 'out', -1), null); // the first loose one: the sections above are not its kind
  assert.equal(L.shiftPlan(t, 'out3', 1), null);
  assert.deepEqual(L.shiftPlan(t, 'b', -1), { region: 'main', section: 'zone', before: 'a' });
  assert.deepEqual(L.shiftPlan(t, 'a', 1), { region: 'main', section: 'zone', before: null });
  assert.equal(L.shiftPlan(t, 'a', -1), null);
  assert.deepEqual(L.shiftPlan(t, 's2', -1), { region: 'side', section: null, before: 's1' });
  assert.deepEqual(L.shiftPlan(t, 'z2', -1), { region: 'main', section: null, before: 'zone' });
  assert.equal(L.shiftPlan(t, 'z2', 1), null);
  assert.equal(L.shiftPlan(t, 'region:main', 1), null);
  assert.equal(L.shiftPlan(t, 'nope', 1), null);
});

test('slotIn: the first free cell of the frame that fits w×h, none when it cannot fit', () => {
  const zone = { id: 'zone', col: 0, row: 0, w: 6, h: 3, section: true };
  const items = [
    zone,
    { id: 'a', col: 0, row: 0, w: 2, h: 1 },
    { id: 'b', col: 3, row: 1, w: 2, h: 1 },
    { id: 'z2', col: 0, row: 4, w: 6, h: 2, section: true },
  ];
  assert.deepEqual(L.slotIn(items, zone, 3, 1), { col: 2, row: 0 });
  assert.deepEqual(L.slotIn(items, zone, 6, 1), { col: 0, row: 2 });
  assert.deepEqual(L.slotIn(items, zone, 1, 1), { col: 2, row: 0 });
  assert.equal(L.slotIn(items, zone, 7, 1), null); // wider than the frame
  assert.equal(L.slotIn(items, zone, 2, 4), null); // taller
  assert.equal(L.slotIn(items, zone, 4, 3), null); // no room left among the members
});

test('cellFor: the cell of the sibling it goes before; the end of a region is below everything; a section slot', () => {
  const items = [
    { id: 'zone', col: 0, row: 0, w: 6, h: 3, section: true },
    { id: 'a', col: 0, row: 0, w: 2, h: 1 },
    { id: 'out', col: 8, row: 0, w: 3, h: 1 },
    { id: 'out2', col: 8, row: 1, w: 3, h: 1 },
  ];
  const x = { id: 'x', col: 2, row: 7, w: 3, h: 2 };
  const main = (extra) => ({ region: 'main', section: null, before: null, ...extra });
  assert.deepEqual(L.cellFor(items, x, main({ before: 'out2' }), 12), { col: 8, row: 1 });
  assert.deepEqual(L.cellFor(items, { ...x, w: 5 }, main({ before: 'out2' }), 12), { col: 7, row: 1 }); // kept inside the grid
  assert.deepEqual(L.cellFor(items, x, main(), 12), { col: 2, row: 3 });
  // the widget itself and what it carries are not in the way
  assert.deepEqual(L.cellFor([...items, x], x, main(), 12), { col: 2, row: 3 });
  assert.deepEqual(L.cellFor(items, x, main(), 12, ['zone']), { col: 2, row: 2 });
  assert.deepEqual(L.cellFor(items, x, main({ section: 'zone' }), 12), { col: 2, row: 0 });
  assert.equal(L.cellFor(items, { ...x, w: 7 }, main({ section: 'zone' }), 12), null);
  assert.deepEqual(L.cellFor(items, x, main({ section: 'zone', before: 'a' }), 12), { col: 0, row: 0 });
});
