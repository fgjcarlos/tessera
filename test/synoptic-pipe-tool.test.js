'use strict';
// #114 (U5b): the pipe tool's logic (port hit testing, pipe creation, segment drag + pin, pinned ends following moved
// equipment, re-route on move, the upstream-pump flow suggestion). Pure: no DOM, no Svelte.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let P;
let S;
test.before(async () => {
  P = await import('../ui/src/builder/synoptic/pipe-tool.js');
  S = await import('../ui/src/lib/synoptic-schema.js');
});

const core = (name) => ({
  ...JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'ui', 'symbols', 'core', `${name}.json`), 'utf8')),
  id: `core/${name}`,
});
const manifests = () => P.manifestMap({ symbols: ['tank', 'pump', 'fan', 'valve', 'value-tag'].map(core) });

const tank = { id: 'tank', type: 'symbol', sym: 'core/tank', x: 20, y: 30, w: 80, h: 120 }; // out: (60, 150) s
const pump = { id: 'pump', type: 'symbol', sym: 'core/pump', x: 180, y: 90, w: 60, h: 60 }; // in: (180, 123.36) w
const diagram = (...extra) => ({ v: 1, canvas: { w: 400, h: 240, grid: 10 }, items: [tank, pump, ...extra] });

const ortho = (pts) => pts.every((p, i) => !i || p[0] === pts[i - 1][0] || p[1] === pts[i - 1][1]);
const inside = (pts, o) =>
  pts.some((b, i) => {
    if (!i) return false;
    const a = pts[i - 1];
    const [x1, y1, x2, y2] = [o.x, o.y, o.x + o.w, o.y + o.h];
    const overlap =
      Math.min(a[0], b[0]) < x2 && Math.max(a[0], b[0]) > x1 && Math.min(a[1], b[1]) < y2 && Math.max(a[1], b[1]) > y1;
    return overlap && (a[1] === b[1] ? a[1] > y1 && a[1] < y2 : a[0] > x1 && a[0] < x2);
  });
const near = (a, b) => Math.abs(a - b) < 1e-3;

test('manifestMap keys the index manifests by id and skips what is not a manifest', () => {
  const m = P.manifestMap({ symbols: [core('tank'), { nope: 1 }, null, { id: 5 }] });
  assert.deepEqual(Object.keys(m), ['core/tank']);
  assert.equal(m['core/tank'].ports.length, 2);
  assert.deepEqual(P.manifestMap(null), {});
  assert.deepEqual(P.manifestMap({ symbols: 'x' }), {});
});

test('portsOf lists the ports of symbols (rotation included); no manifest, no ports, other types: nothing', () => {
  const d = diagram(
    { id: 'lbl', type: 'text', x: 0, y: 0, text: 'x' },
    { id: 'ghost', type: 'symbol', sym: 'acme/none', x: 0, y: 0, w: 10, h: 10 },
    { id: 'val', type: 'symbol', sym: 'core/value-tag', x: 0, y: 0, w: 60, h: 20 },
  );
  const ports = P.portsOf(d.items, manifests());
  assert.deepEqual(
    ports.map((p) => p.key),
    ['tank.in', 'tank.out', 'pump.in', 'pump.out'],
  );
  const out = ports.find((p) => p.key === 'tank.out');
  assert.deepEqual(out.ref, ['tank', 'out']);
  assert.ok(near(out.x, 60) && near(out.y, 150) && out.dir === 's');
  const turned = P.portsOf([{ ...tank, rot: 90 }], manifests()).find((p) => p.key === 'tank.out');
  assert.ok(near(turned.x, 0) && near(turned.y, 90) && turned.dir === 'w'); // 90° clockwise: the bottom goes to the left
});

test('nearestPort: the closest within the radius, not on the skipped item', () => {
  const ports = P.portsOf(diagram().items, manifests());
  assert.equal(P.nearestPort(ports, 62, 152, 10).key, 'tank.out');
  assert.equal(P.nearestPort(ports, 75, 150, 10), null); // 15 away
  assert.equal(P.nearestPort(ports, 62, 152, 10, 'tank'), null); // the start item is skipped
  assert.equal(P.nearestPort(ports, 178, 125, 10, 'tank').key, 'pump.in');
});

test('usedPorts: every end a pipe is attached to', () => {
  const used = P.usedPorts([
    tank,
    {
      id: 'p',
      type: 'pipe',
      pts: [
        [0, 0],
        [1, 0],
      ],
      from: ['tank', 'out'],
      to: ['pump', 'in'],
    },
    {
      id: 'q',
      type: 'pipe',
      pts: [
        [0, 0],
        [1, 0],
      ],
    },
  ]);
  assert.deepEqual([...used].sort(), ['pump.in', 'tank.out']);
});

test('createPipe: port to port, orthogonal, process kind, id pipe then pipe-2; the schema accepts it', () => {
  const d = diagram();
  const a = P.createPipe(d, manifests(), ['tank', 'out'], ['pump', 'in']);
  assert.equal(a.id, 'pipe');
  assert.equal(a.type, 'pipe');
  assert.equal(a.kind, 'pipe'); // the schema's name for a process pipe
  assert.deepEqual(a.from, ['tank', 'out']);
  assert.deepEqual(a.to, ['pump', 'in']);
  assert.equal(a.pin, undefined);
  assert.ok(a.pts.length >= 2 && ortho(a.pts));
  assert.ok(near(a.pts[0][0], 60) && near(a.pts[0][1], 150)); // starts at the port
  assert.ok(near(a.pts.at(-1)[0], 180) && near(a.pts.at(-1)[1], 123.36));
  assert.doesNotThrow(() => {
    const r = S.cleanDiagram({ ...d, items: [...d.items, a] });
    if (r.error) throw new Error(r.error);
  });
  const b = P.createPipe({ ...d, items: [...d.items, a] }, manifests(), ['pump', 'out'], ['tank', 'in']);
  assert.equal(b.id, 'pipe-2');
  assert.equal(a.id, 'pipe'); // existing ids are never touched
});

test('createPipe avoids a third item between the two', () => {
  const mid = { id: 'mid', type: 'symbol', sym: 'core/tank', x: 110, y: 140, w: 30, h: 60 };
  const d = diagram(mid);
  const pipe = P.createPipe(d, manifests(), ['tank', 'out'], ['pump', 'in']);
  assert.ok(ortho(pipe.pts));
  assert.equal(inside(pipe.pts, mid), false);
  const plain = P.createPipe(diagram(), manifests(), ['tank', 'out'], ['pump', 'in']);
  assert.notDeepEqual(pipe.pts, plain.pts); // and the free one would have crossed it
  assert.equal(inside(plain.pts, mid), true);
});

test('createPipe refuses what is not two ports of two different items', () => {
  const d = diagram();
  assert.equal(P.createPipe(d, manifests(), ['tank', 'out'], ['tank', 'in']), null); // same item
  assert.equal(P.createPipe(d, manifests(), ['tank', 'nope'], ['pump', 'in']), null); // no such port
  assert.equal(P.createPipe(d, manifests(), ['gone', 'out'], ['pump', 'in']), null); // no such item
  assert.equal(P.createPipe(d, {}, ['tank', 'out'], ['pump', 'in']), null); // manifests not loaded
  assert.equal(d.items.length, 2); // nothing mutated
});

test('previewTo: a route from the port to a free point, orthogonal, leaving along the port dir', () => {
  const pts = P.previewTo(diagram(), manifests(), ['tank', 'out'], 300, 200);
  assert.ok(ortho(pts));
  assert.deepEqual(pts[0].map(Math.round), [60, 150]);
  assert.ok(pts[1][0] === 60 && pts[1][1] > 150); // down first: the tank's outlet faces south
  assert.deepEqual(pts.at(-1), [300, 200]);
  assert.equal(P.previewTo(diagram(), manifests(), ['tank', 'nope'], 1, 1), null);
});

test('segments lists the interior segments only (the ends keep their port stubs)', () => {
  assert.deepEqual(
    P.segments([
      [0, 0],
      [10, 0],
    ]),
    [],
  );
  assert.deepEqual(
    P.segments([
      [0, 0],
      [10, 0],
      [10, 10],
    ]),
    [],
  );
  assert.deepEqual(
    P.segments([
      [0, 0],
      [10, 0],
      [10, 10],
      [20, 10],
    ]),
    [{ j: 1, horizontal: false }],
  );
  assert.deepEqual(
    P.segments([
      [0, 0],
      [0, 10],
      [30, 10],
      [30, 5],
      [40, 5],
    ]).map((s) => [s.j, s.horizontal]),
    [
      [1, true],
      [2, false],
    ],
  );
  assert.deepEqual(
    P.segments([
      [0, 0],
      [5, 5],
      [9, 9],
      [20, 20],
    ]),
    [],
  ); // diagonals are not draggable
});

const Z = [
  [60, 150],
  [60, 190],
  [160, 190],
  [160, 123.36],
  [180, 123.36],
];

test('dragSegment: a horizontal segment moves only in y, a vertical one only in x; the path stays orthogonal', () => {
  const up = P.dragSegment(Z, 1, 33, -17, 10); // dx is ignored on a horizontal segment; 190 − 17 → 173 → 170
  assert.deepEqual(up, [
    [60, 150],
    [60, 170],
    [160, 170],
    [160, 123.36],
    [180, 123.36],
  ]);
  const down = P.dragSegment(Z, 1, 99, 24, 10);
  assert.deepEqual(down, [
    [60, 150],
    [60, 210],
    [160, 210],
    [160, 123.36],
    [180, 123.36],
  ]);
  assert.ok(ortho(down));
  const V = [
    [0, 0],
    [20, 0],
    [20, 100],
    [100, 100],
  ]; // the middle one is vertical
  assert.deepEqual(P.dragSegment(V, 1, 47, 12, 10), [
    [0, 0],
    [70, 0],
    [70, 100],
    [100, 100],
  ]);
});

test('dragSegment: grid snap, Alt (grid 0) rounds to whole units, and the input is not mutated', () => {
  const before = JSON.stringify(Z);
  assert.equal(P.dragSegment(Z, 1, 0, 23, 10)[1][1], 210);
  assert.equal(P.dragSegment(Z, 1, 0, 23, 0)[1][1], 213);
  assert.equal(JSON.stringify(Z), before);
});

test('dragSegment keeps the stubs at the ports pointing the way they did (at least 10 units)', () => {
  const squeezed = P.dragSegment(Z, 1, 0, -500, 10); // far above the tank's outlet at y 150
  assert.equal(squeezed[1][1], 160);
  assert.equal(squeezed[0][1], 150);
  const W = [
    [0, 0],
    [30, 0],
    [30, 50],
    [100, 50],
  ]; // vertical segment 1 at x 30; the start stub points east
  assert.equal(P.dragSegment(W, 1, -500, 0, 0)[1][0], 10);
  assert.equal(P.dragSegment(W, 1, 500, 0, 0)[1][0], 90); // the end stub also keeps 10 before the end at x 100
});

test('dragSegment: a segment pushed onto its neighbour line merges into one; ends and out-of-range indexes do nothing', () => {
  const T = [
    [0, 0],
    [0, 40],
    [60, 40],
    [60, 80],
    [100, 80],
  ];
  const merged = P.dragSegment(T, 2, -100, 0, 0); // segment 2 is vertical at x 60 → dragged to x 10; segment 1 stays horizontal
  assert.ok(ortho(merged));
  assert.deepEqual(P.dragSegment(T, 0, 10, 10, 0), T); // terminal
  assert.deepEqual(P.dragSegment(T, 9, 10, 10, 0), T);
  assert.deepEqual(P.dragSegment(T, 1, 0, 0, 0), T); // no move, same pts
});

test('adjustPinned: an end that moved gets a new stub, the interior stays', () => {
  const a = { x: 90, y: 150 }; // the tank moved 30 right
  assert.deepEqual(P.adjustPinned(Z, a, null), [
    [90, 150],
    [90, 190],
    [160, 190],
    [160, 123.36],
    [180, 123.36],
  ]);
  const b = { x: 180, y: 153.36 }; // the pump moved 30 down
  assert.deepEqual(P.adjustPinned(Z, null, b), [
    [60, 150],
    [60, 190],
    [160, 190],
    [160, 153.36],
    [180, 153.36],
  ]);
  const both = P.adjustPinned(Z, a, b);
  assert.deepEqual(both, [
    [90, 150],
    [90, 190],
    [160, 190],
    [160, 153.36],
    [180, 153.36],
  ]);
  assert.deepEqual(P.adjustPinned(Z, { x: 60, y: 150 }, { x: 180, y: 123.36 }), Z); // nothing moved
  assert.deepEqual(P.adjustPinned(Z, null, null), Z);
});

test('adjustPinned: always orthogonal and meeting both ports, also for short pipes (2 and 3 points)', () => {
  for (const pts of [
    [
      [0, 0],
      [100, 0],
    ],
    [
      [0, 0],
      [50, 0],
      [50, 40],
    ],
    [
      [0, 0],
      [0, 50],
      [80, 50],
      [80, 90],
    ],
    Z,
  ]) {
    for (const [dx, dy] of [
      [0, 20],
      [30, 0],
      [-40, 25],
      [15, -35],
      [0, 0],
    ]) {
      for (const [ex, ey] of [
        [0, 0],
        [10, 10],
        [-25, 5],
      ]) {
        const a = { x: pts[0][0] + dx, y: pts[0][1] + dy };
        const b = { x: pts.at(-1)[0] + ex, y: pts.at(-1)[1] + ey };
        const out = P.adjustPinned(pts, a, b);
        assert.ok(ortho(out), JSON.stringify(out));
        assert.deepEqual(out[0], [a.x, a.y]);
        assert.deepEqual(out.at(-1), [b.x, b.y]);
      }
    }
  }
});

const pipe = (extra = {}) => ({
  id: 'pipe',
  type: 'pipe',
  kind: 'pipe',
  pts: Z.map((p) => [...p]),
  from: ['tank', 'out'],
  to: ['pump', 'in'],
  ...extra,
});
const edit = (d, fn) => {
  const was = P.geometry(d.items);
  const next = structuredClone(d);
  fn(next);
  return { next, items: P.followMoves(next, was, manifests()) };
};

test('followMoves: an unpinned pipe is routed again in the same edit; the others stay', () => {
  const other = {
    id: 'solo',
    type: 'pipe',
    kind: 'pipe',
    pts: [
      [300, 10],
      [300, 50],
    ],
  };
  const d = diagram(pipe(), other);
  const { items } = edit(d, (g) => (g.items[1].y += 40)); // the pump moves down
  const p = items.find((i) => i.id === 'pipe');
  assert.notDeepEqual(p.pts, Z);
  assert.ok(ortho(p.pts));
  assert.ok(near(p.pts.at(-1)[1], 163.36) && near(p.pts.at(-1)[0], 180)); // meets the pump's inlet where it is now
  assert.deepEqual(
    items.find((i) => i.id === 'solo'),
    other,
  );
  assert.equal(items.find((i) => i.id === 'pipe').pin, undefined);
});

test('followMoves: resize, rotate and flip also move the ports', () => {
  const d = diagram(pipe());
  for (const fn of [(g) => (g.items[0].w = 120), (g) => (g.items[0].rot = 90), (g) => (g.items[0].flip = 'v')]) {
    const { items } = edit(d, fn);
    assert.notDeepEqual(items.find((i) => i.id === 'pipe').pts, Z);
  }
});

test('followMoves: a pinned pipe keeps its interior and the end stubs meet the ports again', () => {
  const d = diagram(pipe({ pin: true }));
  const { items } = edit(d, (g) => ((g.items[0].x += 30), (g.items[1].y += 30)));
  const p = items.find((i) => i.id === 'pipe');
  assert.equal(p.pin, true);
  assert.deepEqual(p.pts, [
    [90, 150],
    [90, 190],
    [160, 190],
    [160, 153.36],
    [180, 153.36],
  ]);
});

test('followMoves: nothing moved, nothing changes (same items, pinned or not)', () => {
  const d = diagram(pipe({ pin: true }), { ...pipe(), id: 'p2' });
  const { items, next } = edit(d, (g) => (g.items[2].bind = { flow: { tag: 't' } })); // an edit that moves no symbol
  assert.equal(items, next.items);
  const { items: moved } = edit(d, (g) =>
    g.items.push({ id: 'new', type: 'symbol', sym: 'core/tank', x: 0, y: 0, w: 10, h: 10 }),
  );
  assert.deepEqual(moved.find((i) => i.id === 'p2').pts, Z); // an added item moves nothing
});

test('unpin removes the pin and routes that pipe again; others keep their points', () => {
  const pinned = pipe({
    pin: true,
    pts: [
      [60, 150],
      [60, 220],
      [160, 220],
      [160, 123.36],
      [180, 123.36],
    ],
  });
  const keep = {
    ...pipe(),
    id: 'keep',
    pts: [
      [1, 1],
      [2, 1],
    ],
  };
  const items = P.unpin(diagram(pinned, keep), manifests(), 'pipe');
  const p = items.find((i) => i.id === 'pipe');
  assert.equal('pin' in p, false);
  assert.deepEqual(p.pts, P.routeBetween(diagram(), manifests(), ['tank', 'out'], ['pump', 'in']));
  assert.deepEqual(items.find((i) => i.id === 'keep').pts, [
    [1, 1],
    [2, 1],
  ]);
  const free = {
    id: 'free',
    type: 'pipe',
    kind: 'pipe',
    pin: true,
    pts: [
      [0, 0],
      [5, 0],
    ],
  }; // no from/to: just unpinned
  assert.deepEqual(
    P.unpin(diagram(free), manifests(), 'free').find((i) => i.id === 'free'),
    {
      id: 'free',
      type: 'pipe',
      kind: 'pipe',
      pts: [
        [0, 0],
        [5, 0],
      ],
    },
  );
});

test('flowSuggestion: the upstream (from) item is a pump-like symbol with a bound running tag', () => {
  const run = { bind: { running: { tag: 'P101_Run' } } };
  const items = [
    tank,
    { ...pump, ...run },
    { ...pump, id: 'dosing', sym: 'acme/dosing-pump', ...run },
    { ...pump, id: 'f', sym: 'core/fan', ...run },
    { ...pump, id: 'c', sym: 'core/compressor', ...run },
    { ...pump, id: 'bare' },
    { ...tank, id: 't2', ...run },
    { ...pump, id: 'fantasy', sym: 'acme/fantasy', ...run },
  ];
  const from = (id) => ({ type: 'pipe', from: [id, 'out'], to: ['tank', 'in'] });
  assert.equal(P.flowSuggestion(items, from('pump')), 'P101_Run');
  assert.equal(P.flowSuggestion(items, from('dosing')), 'P101_Run');
  assert.equal(P.flowSuggestion(items, from('f')), 'P101_Run');
  assert.equal(P.flowSuggestion(items, from('c')), 'P101_Run');
  assert.equal(P.flowSuggestion(items, from('bare')), null); // no running tag: nothing to suggest
  assert.equal(P.flowSuggestion(items, from('t2')), null); // not a pump
  assert.equal(P.flowSuggestion(items, from('fantasy')), null); // "fan" inside a word is not a fan
  assert.equal(P.flowSuggestion(items, { type: 'pipe', from: ['tank', 'out'], to: ['pump', 'in'] }), null); // the pump is downstream
  assert.equal(P.flowSuggestion(items, { type: 'pipe', to: ['pump', 'in'] }), null);
  assert.equal(P.flowSuggestion(items, { ...from('pump'), bind: { flow: { tag: 'other' } } }), null); // already bound
});
