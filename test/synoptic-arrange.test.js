'use strict';
// #114 U4: the synoptic editor's arranging logic (ui/src/builder/synoptic/{layers,align,clipboard}.js): z-order and layer
// rows, renaming an id, align and distribute, copy/paste between diagrams. Pure, so it runs without a DOM.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const layers = () => import('../ui/src/builder/synoptic/layers.js');
const align = () => import('../ui/src/builder/synoptic/align.js');
const clip = () => import('../ui/src/builder/synoptic/clipboard.js');
const schema = () => import('../ui/src/lib/synoptic-schema.js');

const sym = (id, x, y, w = 40, h = 40, extra = {}) => ({ id, type: 'symbol', sym: 'core/tank', x, y, w, h, ...extra });
const ids = (items) => items.map((it) => it.id);
const abc = () => [sym('a', 0, 0), sym('b', 50, 0), sym('c', 100, 0), sym('d', 150, 0)];

// ------------------------------------------------------------------------------------------------ layers

test('layer rows list the items top first (drawn last = first) with what identifies each', async () => {
  const { rows } = await layers();
  const items = [
    sym('tank', 0, 0),
    {
      id: 'p1',
      type: 'pipe',
      kind: 'belt',
      pts: [
        [0, 0],
        [9, 9],
      ],
    },
    { id: 'title', type: 'text', x: 0, y: 0, text: 'Plant 1' },
    { id: 'go', type: 'command', x: 0, y: 0, label: 'Start' },
    { id: 'lvl', type: 'value', x: 0, y: 0 },
  ];
  assert.deepEqual(
    rows(items).map((r) => [r.id, r.type, r.label]),
    [
      ['lvl', 'value', ''],
      ['go', 'command', 'Start'],
      ['title', 'text', 'Plant 1'],
      ['p1', 'pipe', 'belt'],
      ['tank', 'symbol', 'core/tank'],
    ],
  );
  assert.deepEqual(rows([]), []);
});

test('bring to front / send to back keep the relative order of the selection', async () => {
  const { reorder } = await layers();
  assert.deepEqual(ids(reorder(abc(), ['b', 'a'], 'front')), ['c', 'd', 'a', 'b']);
  assert.deepEqual(ids(reorder(abc(), ['c', 'd'], 'back')), ['c', 'd', 'a', 'b']);
  assert.deepEqual(ids(reorder(abc(), ['d'], 'front')), ['a', 'b', 'c', 'd'], 'already on top: unchanged');
  assert.deepEqual(ids(reorder(abc(), ['a'], 'back')), ['a', 'b', 'c', 'd']);
});

test('bring forward / send backward move one step; a block moves together and stops at the edge', async () => {
  const { reorder } = await layers();
  assert.deepEqual(ids(reorder(abc(), ['b'], 'forward')), ['a', 'c', 'b', 'd']);
  assert.deepEqual(ids(reorder(abc(), ['c'], 'backward')), ['a', 'c', 'b', 'd']);
  assert.deepEqual(ids(reorder(abc(), ['a', 'b'], 'forward')), ['c', 'a', 'b', 'd']);
  assert.deepEqual(ids(reorder(abc(), ['b', 'c'], 'backward')), ['b', 'c', 'a', 'd']);
  assert.deepEqual(ids(reorder(abc(), ['c', 'd'], 'forward')), ['a', 'b', 'c', 'd'], 'the top stays');
  assert.deepEqual(ids(reorder(abc(), ['a', 'b'], 'backward')), ['a', 'b', 'c', 'd'], 'the bottom stays');
  assert.deepEqual(ids(reorder(abc(), ['a', 'c'], 'forward')), ['b', 'a', 'd', 'c'], 'apart: each moves');
  const before = abc();
  reorder(before, ['b'], 'front');
  assert.deepEqual(ids(before), ['a', 'b', 'c', 'd'], 'the input is not mutated');
});

test('dragging a row puts the item above or below the one it is dropped on', async () => {
  const { place } = await layers();
  assert.deepEqual(ids(place(abc(), ['a'], 'c', true)), ['b', 'c', 'a', 'd'], 'above c = drawn after it');
  assert.deepEqual(ids(place(abc(), ['d'], 'b', false)), ['a', 'd', 'b', 'c'], 'below b = drawn before it');
  assert.deepEqual(ids(place(abc(), ['a', 'd'], 'b', true)), ['b', 'a', 'd', 'c']);
  assert.deepEqual(ids(place(abc(), ['b'], 'b', true)), ['a', 'b', 'c', 'd'], 'on itself: unchanged');
  assert.deepEqual(ids(place(abc(), ['a', 'b'], 'b', false)), ['a', 'b', 'c', 'd'], 'on one of the dragged: unchanged');
  assert.deepEqual(ids(place(abc(), ['a'], 'zz', true)), ['a', 'b', 'c', 'd'], 'unknown target: unchanged');
});

test('renaming: the schema rule and uniqueness are checked; pipes pointing at the item follow it', async () => {
  const { checkId, renameItem } = await layers();
  const items = [
    sym('tank', 0, 0),
    sym('pump', 100, 0),
    {
      id: 'p1',
      type: 'pipe',
      pts: [
        [40, 20],
        [100, 20],
      ],
      from: ['tank', 'out'],
      to: ['pump', 'in'],
    },
    {
      id: 'p2',
      type: 'pipe',
      pts: [
        [0, 0],
        [9, 9],
      ],
      to: ['tank', 'in'],
    },
  ];
  assert.equal(checkId(items, 'tank', 'tank-1'), '');
  assert.equal(checkId(items, 'tank', 'tank'), '', 'the same id is not a clash with itself');
  assert.match(checkId(items, 'tank', 'pump'), /already used/);
  assert.match(checkId(items, 'tank', 'Tank'), /must match \[a-z\]\[a-z0-9_-\]\{0,31\}/);
  assert.match(checkId(items, 'tank', '1tank'), /must match/);
  assert.match(checkId(items, 'tank', ''), /must match/);
  assert.match(checkId(items, 'tank', 'a'.repeat(33)), /must match/);
  assert.equal(checkId(items, 'tank', 'a'.repeat(32)), '');

  const out = renameItem(items, 'tank', 'tank-1');
  assert.deepEqual(ids(out), ['tank-1', 'pump', 'p1', 'p2']);
  assert.deepEqual(out[2].from, ['tank-1', 'out']);
  assert.deepEqual(out[2].to, ['pump', 'in']);
  assert.deepEqual(out[3].to, ['tank-1', 'in']);
  assert.equal(items[0].id, 'tank', 'the input is not mutated');
  assert.deepEqual(items[2].from, ['tank', 'out']);
  assert.equal((await schema()).cleanDiagram({ v: 1, items: out }).error, undefined, 'the schema accepts the result');
});

// ------------------------------------------------------------------------------------------------ align

const at = (items, id) => items.find((it) => it.id === id);

test('align left, centre, right, top, middle, bottom to the box of the selection', async () => {
  const { align: run } = await align();
  const items = [sym('a', 10, 100, 20, 20), sym('b', 60, 40, 40, 60), sym('c', 200, 0, 30, 10), sym('z', 500, 500)];
  const sel = ['a', 'b', 'c']; // box: x 10–230, y 0–120
  const x = (mode) => run(items, sel, mode).map((it) => it.x);
  const y = (mode) => run(items, sel, mode).map((it) => it.y);
  assert.deepEqual(x('left'), [10, 10, 10, 500]);
  assert.deepEqual(x('right'), [210, 190, 200, 500]);
  assert.deepEqual(x('center'), [110, 100, 105, 500]);
  assert.deepEqual(y('top'), [0, 0, 0, 500]);
  assert.deepEqual(y('bottom'), [100, 60, 110, 500]);
  assert.deepEqual(y('middle'), [50, 30, 55, 500]);
  assert.deepEqual(
    run(items, sel, 'left').map((it) => it.y),
    [100, 40, 0, 500],
    'the other axis is untouched',
  );
  assert.equal(items[0].x, 10, 'the input is not mutated');
});

test('align uses the drawn box: a symbol turned 90° is aligned by what shows', async () => {
  const { align: run } = await align();
  // 100 × 20 turned 90° about its centre (60, 20) draws as 20 × 100: x 50–70, y -30–70
  const items = [sym('a', 10, 10, 100, 20, { rot: 90 }), sym('b', 200, 0, 40, 40)];
  const out = run(items, ['a', 'b'], 'left');
  assert.equal(at(out, 'a').x, 10, 'it already draws at x 50, the left of the selection');
  assert.equal(at(out, 'b').x, 50);
  const right = run(items, ['a', 'b'], 'right'); // the box ends at 240: a (drawn 50–70) moves 170
  assert.equal(at(right, 'a').x, 180);
  assert.equal(at(out, 'a').rot, 90);
});

test('align moves free text, values and commands; pipes and unselected items stay; fewer than two do nothing', async () => {
  const { align: run, movable } = await align();
  const items = [
    { id: 't', type: 'text', x: 30, y: 5, text: 'Hi' },
    { id: 'v', type: 'value', x: 90, y: 50 },
    {
      id: 'p',
      type: 'pipe',
      pts: [
        [0, 0],
        [100, 0],
      ],
    },
  ];
  assert.deepEqual(ids(movable(items, ['t', 'v', 'p'])), ['t', 'v'], 'pipes are not arranged');
  const out = run(items, ['t', 'v', 'p'], 'left');
  assert.deepEqual([at(out, 't').x, at(out, 'v').x], [30, 30]);
  assert.deepEqual(at(out, 'p'), items[2]);
  assert.deepEqual(run(items, ['t'], 'left'), items);
  assert.deepEqual(run(items, [], 'left'), items);
  assert.deepEqual(run(items, ['t', 'p'], 'left'), items, 'one item and a pipe is still one item');
});

test('distribute spreads the items with equal gaps between the outer two, which stay; needs three', async () => {
  const { distribute } = await align();
  const items = [sym('a', 0, 0, 20, 20), sym('b', 30, 0, 40, 20), sym('c', 70, 0, 10, 20), sym('d', 200, 0, 20, 20)];
  const h = distribute(items, ['d', 'c', 'b', 'a'], 'h'); // box x 0–220, widths 20+40+10+20 = 90 → gap 130/3
  const gap = 130 / 3;
  assert.equal(at(h, 'a').x, 0);
  assert.ok(Math.abs(at(h, 'b').x - (20 + gap)) < 0.01);
  assert.ok(Math.abs(at(h, 'c').x - (20 + gap + 40 + gap)) < 0.01);
  assert.equal(at(h, 'd').x, 200);
  assert.deepEqual(
    h.map((it) => it.y),
    [0, 0, 0, 0],
  );

  const col = [sym('a', 0, 0, 20, 20), sym('b', 5, 10, 20, 20), sym('c', 9, 100, 20, 20)];
  const v = distribute(col, ['a', 'b', 'c'], 'v'); // box y 0–120, heights 60 → gap 30
  assert.deepEqual(
    v.map((it) => it.y),
    [0, 50, 100],
  );
  assert.deepEqual(
    v.map((it) => it.x),
    [0, 5, 9],
  );

  assert.deepEqual(distribute(items, ['a', 'b'], 'h'), items, 'two items: nothing to distribute');
  assert.deepEqual(distribute(items, ['a', 'b', 'zz'], 'h'), items, 'an unknown id is not an item');
});

// ------------------------------------------------------------------------------------------------ clipboard

const plant = () => [
  sym('tank', 100, 100, 80, 120, { bind: { level: { tag: 'PLC1/Tank1_Level' } } }),
  sym('pump', 300, 150, 60, 60, {
    rot: 90,
    bind: { running: { tag: 'PLC1/P1_Run' } },
    cmd: { action: 'toggle', tag: 'PLC1/P1_Run' },
  }),
  {
    id: 'p1',
    type: 'pipe',
    kind: 'pipe',
    pts: [
      [180, 180],
      [300, 180],
    ],
    from: ['tank', 'out'],
    to: ['pump', 'in'],
    pin: true,
  },
  { id: 'title', type: 'text', x: 100, y: 50, text: 'Line 1' },
];

test('serialize/parse: the payload carries the selected items in z-order and nothing else; foreign text is not ours', async () => {
  const { serialize, parse, MIME } = await clip();
  assert.match(MIME, /^application\/x-tessera-/);
  const items = plant();
  const text = serialize(items, ['title', 'tank']);
  const got = parse(text);
  assert.deepEqual(ids(got.items), ['tank', 'title']);
  assert.deepEqual(got.items[0], items[0]);
  assert.equal(parse('hello'), null);
  assert.equal(parse(''), null);
  assert.equal(parse('{"items":[]}'), null, 'JSON that is not ours');
  assert.equal(parse(undefined), null);
  const bad = parse(text.replace('"id":"tank"', '"id":"Tank"'));
  assert.match(bad.error, /id must match/, 'ours but invalid: the schema says why');
  assert.equal(parse(serialize(items, [])), null, 'an empty selection copies nothing');
});

test('paste into the same diagram: ids are regenerated, offset by one grid step, tags and everything else kept', async () => {
  const { paste } = await clip();
  const items = plant();
  const copied = [items[0], items[3]];
  const r = paste(items, copied, 10);
  assert.equal(r.error, undefined);
  assert.deepEqual(ids(r.items), ['tank', 'pump', 'p1', 'title', 'tank-2', 'title-2']);
  assert.deepEqual(r.ids, ['tank-2', 'title-2']);
  assert.deepEqual(at(r.items, 'tank-2'), { ...items[0], id: 'tank-2', x: 110, y: 110 });
  assert.deepEqual(at(r.items, 'title-2'), { ...items[3], id: 'title-2', x: 110, y: 60 });
  assert.deepEqual(r.items.slice(0, 4), items, 'what was there is untouched, in place');
  assert.equal(at(r.items, 'tank-2').bind.level.tag, 'PLC1/Tank1_Level');
  assert.equal(items.length, 4, 'the input is not mutated');
  assert.equal(items[0].x, 100);
  const again = paste(r.items, copied, 20); // a second paste lands two steps from the original
  assert.deepEqual(again.ids, ['tank-3', 'title-3']);
  assert.equal(at(again.items, 'tank-3').x, 120);
  const [first] = paste([sym('pump-2', 0, 0), sym('pump', 0, 0)], [sym('pump-2', 5, 5)], 10).ids;
  assert.equal(first, 'pump-3', 'a numbered id goes on from its number');
  assert.deepEqual(
    paste([sym('x', 0, 0)], [sym('x', 0, 0), sym('x-2', 0, 0)], 10).ids,
    ['x-3', 'x-2'],
    'never takes an id the paste holds',
  );
});

test('paste into another diagram keeps ids that do not clash and regenerates the ones that do', async () => {
  const { paste } = await clip();
  const target = [sym('tank', 0, 0), sym('other', 100, 0)];
  const r = paste(target, plant(), 10);
  assert.deepEqual(ids(r.items), ['tank', 'other', 'tank-2', 'pump', 'p1', 'title']);
  assert.deepEqual(r.ids, ['tank-2', 'pump', 'p1', 'title']);
});

test('pasted pipes: endpoints inside the set are remapped; outside they are dropped and the points stay', async () => {
  const { paste } = await clip();
  const items = plant();
  const both = paste(items, [items[0], items[1], items[2]], 10);
  const p = at(both.items, 'p1-2');
  assert.deepEqual(
    [p.from, p.to],
    [
      ['tank-2', 'out'],
      ['pump-2', 'in'],
    ],
  );
  assert.deepEqual(p.pts, [
    [190, 190],
    [310, 190],
  ]);
  assert.equal(p.pin, true);

  const only = paste(items, [items[2]], 10); // the pipe alone: both ends are outside the set
  const q = at(only.items, 'p1-2');
  assert.equal('from' in q, false);
  assert.equal('to' in q, false);
  assert.deepEqual(q.pts, [
    [190, 190],
    [310, 190],
  ]);
  assert.equal(q.kind, 'pipe');

  const half = paste(items, [items[0], items[2]], 10); // from is in the set, to is not
  const h = at(half.items, 'p1-2');
  assert.deepEqual(h.from, ['tank-2', 'out']);
  assert.equal('to' in h, false);

  const other = paste([], [items[0], items[2]], 10); // ids that do not clash keep their references
  assert.deepEqual(at(other.items, 'p1').from, ['tank', 'out']);
  assert.equal(items[2].to[0], 'pump', 'the original pipe is untouched');
});

test('paste respects the limit of 500 items: all or nothing, the diagram is not touched', async () => {
  const { paste } = await clip();
  const { LIMITS } = await schema();
  const full = Array.from({ length: LIMITS.items - 1 }, (_, i) => sym(`s${i}`, 0, 0));
  assert.equal(paste(full, [sym('n', 0, 0)], 10).items.length, LIMITS.items, 'exactly the limit fits');
  const r = paste(full, [sym('n', 0, 0), sym('m', 0, 0)], 10);
  assert.match(r.error, /501.*500|500.*501/);
  assert.equal(r.items, undefined);
  assert.equal(full.length, LIMITS.items - 1);
});

test('what is pasted is valid for the schema, also after several pastes', async () => {
  const { paste, serialize, parse } = await clip();
  const { cleanDiagram } = await schema();
  let items = plant();
  const next = parse(serialize(items, ['tank', 'pump', 'p1'])).items;
  for (let i = 1; i <= 3; i++) items = paste(items, next, 10 * i).items;
  const r = cleanDiagram({ v: 1, items });
  assert.equal(r.error, undefined);
  assert.equal(r.diagram.items.length, 4 + 9);
  assert.deepEqual(r.tags.sort(), ['PLC1/P1_Run', 'PLC1/Tank1_Level']);
});

test('the in-memory clipboard holds the last copy for when the system one is not available', async () => {
  const { remember, recall } = await clip();
  remember('{"x":1}');
  assert.equal(recall(), '{"x":1}');
});
