'use strict';
// #114 U2: the pure maths of the synoptic editor's canvas (hit testing, marquee, snapping and guides, resize, rotate, flip).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/builder/synoptic/geometry.js');
const sym = (id, x, y, w, h, more = {}) => ({ id, type: 'symbol', sym: 'core/tank', x, y, w, h, ...more });
const pipe = (id, pts) => ({ id, type: 'pipe', kind: 'pipe', pts });
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-3, `${msg ?? ''} ${a} ≈ ${b}`);

test('boxes: symbols and images are their box, text, value and command are estimated, pipes are their points', async () => {
  const { itemBox, bounds } = await load();
  assert.deepEqual(itemBox(sym('a', 10, 20, 80, 120)), { x: 10, y: 20, w: 80, h: 120 });
  assert.deepEqual(
    itemBox(
      pipe('p', [
        [10, 50],
        [90, 50],
        [90, 10],
      ]),
    ),
    { x: 10, y: 10, w: 80, h: 40 },
  );
  assert.deepEqual(itemBox({ id: 'c', type: 'command', x: 5, y: 5, label: 'Start' }), { x: 5, y: 5, w: 64, h: 28 }); // as the viewer sizes it
  assert.deepEqual(itemBox({ id: 'c', type: 'command', x: 5, y: 5 }), { x: 5, y: 5, w: 60, h: 28 });
  const t = itemBox({ id: 't', type: 'text', x: 0, y: 0, text: 'Tank' });
  assert.ok(t.w > 0 && t.h > 0);
  // a box rotated 90° about its centre: the same centre, the sides swapped
  assert.deepEqual(bounds(sym('r', 100, 100, 40, 20, { rot: 90 })), { x: 110, y: 90, w: 20, h: 40 });
  assert.deepEqual(bounds(sym('r', 100, 100, 40, 20)), { x: 100, y: 100, w: 40, h: 20 });
});

test('transform: rotation and flip about the centre, the one string the viewer draws too', async () => {
  const { itemTransform } = await load();
  assert.equal(itemTransform(sym('a', 0, 0, 10, 10)), undefined);
  assert.equal(
    itemTransform(sym('a', 100, 100, 40, 20, { rot: 90 })),
    'translate(120 110) rotate(90) scale(1 1) translate(-120 -110)',
  );
  assert.equal(
    itemTransform(sym('a', 100, 100, 40, 20, { flip: 'hv' })),
    'translate(120 110) rotate(0) scale(-1 -1) translate(-120 -110)',
  );
});

test('hit: the topmost item under the point, rotated boxes by their real shape, pipes by distance', async () => {
  const { hit } = await load();
  const items = [
    pipe('p', [
      [0, 50],
      [200, 50],
    ]),
    sym('a', 10, 10, 50, 50),
    sym('b', 40, 40, 50, 50), // over a
    sym('r', 100, 100, 100, 20, { rot: 90 }), // an upright bar once turned: x 140–160, y 60–160
  ];
  assert.equal(hit(items, 20, 20), 'a');
  assert.equal(hit(items, 50, 50), 'b', 'the last drawn is on top');
  assert.equal(hit(items, 150, 70), 'r', 'inside the turned bar');
  assert.equal(hit(items, 110, 110), null, 'inside its unturned box but outside the turned bar');
  assert.equal(hit(items, 120, 52), 'p', 'a pipe is hit within the tolerance');
  assert.equal(hit(items, 120, 70), null);
  assert.equal(hit(items, 50, 52), 'b', 'equipment wins over the pipe under it');
  assert.equal(hit(items, 120, 70, 30), 'p', 'the tolerance is the caller’s (it depends on the zoom)');
  assert.equal(hit([], 0, 0), null);
});

test('marquee: items whose drawn box meets the rectangle; a pipe only when a segment crosses it', async () => {
  const { inRect } = await load();
  const items = [
    sym('a', 10, 10, 20, 20),
    sym('b', 100, 100, 20, 20),
    pipe('l', [
      [0, 200],
      [0, 300],
      [300, 300],
    ]), // an L: its box is big, its line is not
    sym('t', 100, 100, 40, 20, { rot: 90 }),
  ];
  assert.deepEqual(inRect(items, { x: 0, y: 0, w: 40, h: 40 }), ['a']);
  assert.deepEqual(inRect(items, { x: 105, y: 95, w: 10, h: 5 }).sort(), ['b', 't']);
  assert.deepEqual(inRect(items, { x: 100, y: 220, w: 50, h: 50 }), [], 'inside the L’s box, away from its line');
  assert.deepEqual(inRect(items, { x: 100, y: 290, w: 50, h: 20 }), ['l']);
  assert.deepEqual(inRect(items, { x: -10, y: 190, w: 20, h: 20 }), ['l'], 'an end point inside');
});

test('snapMove: to the grid by the top-left corner, no grid no snap', async () => {
  const { snapMove } = await load();
  const box = { x: 13, y: 27, w: 40, h: 40 };
  const r = snapMove(box, 8, 4, [], { grid: 10 });
  assert.deepEqual([r.dx, r.dy], [7, 3]); // 21 → 20, 31 → 30
  assert.deepEqual(r.lines, []);
  const free = snapMove(box, 8, 4, [], { grid: 0 });
  assert.deepEqual([free.dx, free.dy], [8, 4]);
});

test('snapMove: guides to the edges and centres of the others win over the grid, within the tolerance', async () => {
  const { snapMove } = await load();
  const other = { x: 200, y: 100, w: 60, h: 60 }; // edges x 200 / 260, centre 230; y 100 / 160, centre 130
  const box = { x: 100, y: 300, w: 40, h: 40 };
  // moving right by 112: left edge 212, right 252, centre 232 → the centre meets 230 (2 away), not the grid's 210
  const r = snapMove(box, 112, 0, [other], { grid: 10, tol: 4 });
  assert.equal(r.dx, 110);
  assert.equal(r.dy, 0, 'the y axis fell back to the grid (300 is on it)');
  const v = r.lines.find((l) => l.x1 === l.x2);
  assert.equal(v.x1, 230);
  assert.deepEqual([v.y1, v.y2], [100, 340], 'the guide spans both boxes');
  // out of tolerance: the grid
  assert.equal(snapMove(box, 112, 0, [other], { grid: 0, tol: 1 }).dx, 112, 'the centre is 2 away, the tolerance 1');
  // guides off: the grid only
  const off = snapMove(box, 112, 0, [other], { grid: 10, guides: false });
  assert.equal(off.dx, 110);
  assert.deepEqual(off.lines, []);
  // the nearest of several candidates, not the first found
  const b = { x: 202, y: 500, w: 100, h: 5 };
  assert.equal(snapMove({ x: 0, y: 0, w: 10, h: 10 }, 199, 0, [b, other], { grid: 0, tol: 4 }).dx, 200);
});

test('snapMove: a horizontal guide when the tops line up', async () => {
  const { snapMove } = await load();
  const r = snapMove({ x: 0, y: 0, w: 20, h: 20 }, 0, 98, [{ x: 100, y: 100, w: 20, h: 20 }], { grid: 0, tol: 5 });
  assert.equal(r.dy, 100);
  const h = r.lines.find((l) => l.y1 === l.y2);
  assert.deepEqual([h.y1, h.x1, h.x2], [100, 0, 120]);
});

test('moveItem shifts boxes and every point of a pipe, never mutating', async () => {
  const { moveItem } = await load();
  const a = sym('a', 10, 10, 5, 5);
  assert.deepEqual(moveItem(a, 3, -4), { ...a, x: 13, y: 6 });
  assert.equal(a.x, 10);
  const p = pipe('p', [
    [0, 0],
    [10, 0],
  ]);
  assert.deepEqual(moveItem(p, 5, 5).pts, [
    [5, 5],
    [15, 5],
  ]);
  assert.deepEqual(p.pts, [
    [0, 0],
    [10, 0],
  ]);
});

test('resize: every handle moves its own edges and keeps the opposite ones', async () => {
  const { resize } = await load();
  const it = sym('a', 10, 10, 50, 40);
  const box = (r) => [r.x, r.y, r.w, r.h];
  assert.deepEqual(box(resize(it, 'se', 20, 10)), [10, 10, 70, 50]);
  assert.deepEqual(box(resize(it, 'nw', -10, -10)), [0, 0, 60, 50]);
  assert.deepEqual(box(resize(it, 'ne', 5, -5)), [10, 5, 55, 45]);
  assert.deepEqual(box(resize(it, 'sw', -5, 5)), [5, 10, 55, 45]);
  assert.deepEqual(box(resize(it, 'e', 20, 99)), [10, 10, 70, 40], 'an edge handle ignores the other axis');
  assert.deepEqual(box(resize(it, 'w', 5, 99)), [15, 10, 45, 40]);
  assert.deepEqual(box(resize(it, 'n', 99, -10)), [10, 0, 50, 50]);
  assert.deepEqual(box(resize(it, 's', 99, 10)), [10, 10, 50, 50]);
  assert.deepEqual(it, sym('a', 10, 10, 50, 40), 'the item is untouched');
});

test('resize: a minimum size, the ratio with keep, the grid on the dragged edge', async () => {
  const { resize, MIN } = await load();
  const it = sym('a', 10, 10, 50, 40);
  const box = (r) => [r.x, r.y, r.w, r.h];
  assert.deepEqual(box(resize(it, 'e', -100, 0)), [10, 10, MIN, 40]);
  assert.deepEqual(box(resize(it, 'nw', 100, 100)), [50, 40, MIN, MIN], 'the opposite corner (60, 50) stays');
  const k = resize(it, 'se', 20, 0, { keep: true }); // 50 × 40 → ratio 1.25
  near(k.w / k.h, 1.25, 'ratio');
  assert.deepEqual([k.x, k.y, k.w], [10, 10, 70]);
  const kn = resize(it, 'nw', -10, 0, { keep: true });
  near(kn.w / kn.h, 1.25, 'ratio');
  near(kn.x + kn.w, 60, 'the opposite corner stays');
  near(kn.y + kn.h, 50, 'the opposite corner stays');
  assert.deepEqual(box(resize(it, 'se', 18, 13, { grid: 10 })), [10, 10, 70, 50], 'edges 78 → 80 and 63 → 60');
});

test('resize of a turned item keeps the opposite edge where it is on screen', async () => {
  const { resize } = await load();
  const it = sym('a', 100, 100, 40, 20, { rot: 90 }); // centre (120, 110); its west edge is at (120, 90)
  const r = resize(it, 'e', 0, 10);
  assert.deepEqual([r.x, r.y, r.w, r.h], [95, 105, 50, 20]);
  // 180°: the east handle follows the pointer to the left
  const r2 = resize(sym('a', 100, 100, 40, 20, { rot: 180 }), 'e', -10, 0);
  assert.deepEqual([r2.x, r2.y, r2.w, r2.h], [90, 100, 50, 20]); // the screen-east edge (140) stays, the centre moves 5 left
});

test('rotate: the angle of the pointer around the centre (the handle sits above), snapped by 15° on request; 90° turns wrap', async () => {
  const { angleTo, turn } = await load();
  const it = sym('a', 0, 0, 100, 100);
  assert.equal(angleTo(it, 50, -50), 0);
  assert.equal(angleTo(it, 150, 50), 90);
  assert.equal(angleTo(it, 50, 150), 180);
  assert.equal(angleTo(it, -50, 50), 270);
  assert.equal(angleTo(it, 150, 60), 96);
  assert.equal(angleTo(it, 150, 60, true), 90);
  assert.equal(angleTo(it, 150, 80, true), 105, 'snapped by 15 (atan 16.7° + 90 = 106.7)');
  assert.equal(turn(it, 1), 90);
  assert.equal(turn({ ...it, rot: 270 }, 1), 0);
  assert.equal(turn(it, -1), 270);
  assert.equal(turn({ ...it, rot: 37.5 }, 1), 127.5);
});

test('flip toggles one axis at a time and drops the flag when none is left', async () => {
  const { toggleFlip } = await load();
  assert.equal(toggleFlip(undefined, 'h'), 'h');
  assert.equal(toggleFlip('h', 'h'), undefined);
  assert.equal(toggleFlip('h', 'v'), 'hv');
  assert.equal(toggleFlip('v', 'h'), 'hv');
  assert.equal(toggleFlip('hv', 'h'), 'v');
  assert.equal(toggleFlip('hv', 'v'), 'h');
  assert.equal(toggleFlip('v', 'v'), undefined);
});

test('the drawn transform and the router’s port geometry agree: flip inside the box, then turn about its centre', async () => {
  const { itemTransform } = await load();
  const { portPoint } = await import('../ui/src/lib/synoptic-route.js');
  const manifest = { ports: [{ id: 'in', x: 0.25, y: 0.9, dir: 's' }] };
  for (const flip of [undefined, 'h', 'v', 'hv'])
    for (const rot of [0, 90, 180, 270, 30]) {
      const it = sym('a', 100, 50, 40, 20, { rot, flip });
      // the SVG transform list applied to the port's place in the unturned box
      if (!itemTransform(it)) continue; // nothing to compose
      const m = /translate\(([-\d.]+) ([-\d.]+)\) rotate\(([-\d.]+)\) scale\(([-\d.]+) ([-\d.]+)\) translate/.exec(
        itemTransform(it),
      );
      const [tx, ty, deg, sx, sy] = m.slice(1).map(Number);
      const [px, py] = [100 + 0.25 * 40, 50 + 0.9 * 20];
      const [lx, ly] = [(px - 120) * sx, (py - 60) * sy];
      const a = (deg * Math.PI) / 180;
      const [x, y] = [tx + lx * Math.cos(a) - ly * Math.sin(a), ty + lx * Math.sin(a) + ly * Math.cos(a)];
      const p = portPoint(it, manifest, 'in');
      near(x, p.x, `x of ${flip}/${rot}`);
      near(y, p.y, `y of ${flip}/${rot}`);
    }
});
