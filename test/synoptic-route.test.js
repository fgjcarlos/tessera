'use strict';
// #114 (U5a): port positions (w/h, rot, flip) and the orthogonal router of synoptic pipes. Pure logic, no DOM.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let R;
let LIMITS;
test.before(async () => {
  R = await import('../ui/src/lib/synoptic-route.js');
  ({ LIMITS } = await import('../ui/src/lib/synoptic-schema.js'));
});

const tank = {
  size: [80, 120],
  ports: [
    { id: 'in', x: 0.5, y: 0, dir: 'n' },
    { id: 'out', x: 0.5, y: 1, dir: 's' },
    { id: 'side', x: 1, y: 0.25, dir: 'e' },
  ],
};
const sym = (id, x, y, extra = {}) => ({ id, type: 'symbol', sym: 'core/tank', x, y, w: 80, h: 120, ...extra });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-3, `${a} ≈ ${b}`);
const at = (p, x, y, dir) => {
  near(p.x, x);
  near(p.y, y);
  assert.equal(p.dir, dir);
};

const ortho = (pts) => pts.every((p, i) => !i || p[0] === pts[i - 1][0] || p[1] === pts[i - 1][1]);
const elbows = (pts) => pts.length - 2;
const crosses = (pts, o, m = 0) =>
  pts.some((b, i) => {
    if (!i) return false;
    const a = pts[i - 1];
    const [x1, y1, x2, y2] = [o.x - m, o.y - m, o.x + o.w + m, o.y + o.h + m];
    return Math.min(a[0], b[0]) < x2 &&
      Math.max(a[0], b[0]) > x1 &&
      Math.min(a[1], b[1]) < y2 &&
      Math.max(a[1], b[1]) > y1
      ? a[1] === b[1]
        ? a[1] > y1 && a[1] < y2
        : a[0] > x1 && a[0] < x2
      : false;
  });

test('portPoint: scales with w/h and keeps the manifest dir', () => {
  at(R.portPoint(sym('a', 100, 50), tank, 'in'), 140, 50, 'n');
  at(R.portPoint(sym('a', 100, 50), tank, 'out'), 140, 170, 's');
  at(R.portPoint(sym('a', 100, 50, { w: 160, h: 60 }), tank, 'side'), 260, 65, 'e');
  assert.equal(R.portPoint(sym('a', 0, 0), tank, 'nope'), null);
});

test('portPoint: rotation about the center, dir rotated and snapped', () => {
  // 90° clockwise: the top port goes to the right side; box 80×120 centered at (140, 110)
  at(R.portPoint(sym('a', 100, 50, { rot: 90 }), tank, 'in'), 200, 110, 'e');
  at(R.portPoint(sym('a', 100, 50, { rot: 180 }), tank, 'in'), 140, 170, 's');
  at(R.portPoint(sym('a', 100, 50, { rot: 270 }), tank, 'in'), 80, 110, 'w');
  at(R.portPoint(sym('a', 100, 50, { rot: -90 }), tank, 'in'), 80, 110, 'w');
  at(R.portPoint(sym('a', 100, 50, { rot: 450 }), tank, 'in'), 200, 110, 'e');
  // any angle: the point rotates exactly, the dir snaps to the nearest axis
  const p = R.portPoint(sym('a', 100, 50, { rot: 80 }), tank, 'in');
  assert.equal(p.dir, 'e');
  near(p.x, 140 + 60 * Math.cos((10 * Math.PI) / 180));
});

test('portPoint: flip h mirrors x and swaps e/w, v mirrors y and swaps n/s, hv both; flip happens before rot', () => {
  at(R.portPoint(sym('a', 100, 50, { flip: 'h' }), tank, 'side'), 100, 80, 'w');
  at(R.portPoint(sym('a', 100, 50, { flip: 'h' }), tank, 'in'), 140, 50, 'n');
  at(R.portPoint(sym('a', 100, 50, { flip: 'v' }), tank, 'in'), 140, 170, 's');
  at(R.portPoint(sym('a', 100, 50, { flip: 'v' }), tank, 'side'), 180, 140, 'e');
  at(R.portPoint(sym('a', 100, 50, { flip: 'hv' }), tank, 'side'), 100, 140, 'w');
  // flipped v then rotated 90°: 'in' is at the bottom, which 90° clockwise sends to the left
  at(R.portPoint(sym('a', 100, 50, { flip: 'v', rot: 90 }), tank, 'in'), 80, 110, 'w');
});

// Ports as the router takes them
const P = (x, y, dir) => ({ x, y, dir });

test('route: every pair of dirs gives an orthogonal path that leaves and enters along the ports', () => {
  const dirs = ['n', 'e', 's', 'w'];
  const vec = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] };
  for (const d1 of dirs)
    for (const d2 of dirs)
      for (const [tx, ty] of [
        [300, 200],
        [-300, 200],
        [300, -200],
        [0, 250],
        [250, 0],
      ]) {
        const a = P(0, 0, d1);
        const b = P(tx, ty, d2);
        const pts = R.route(a, b, []);
        const at = `${d1}→${d2} to ${tx},${ty}`;
        assert.deepEqual(pts[0], [0, 0], at);
        assert.deepEqual(pts[pts.length - 1], [tx, ty], at);
        assert.ok(ortho(pts), `orthogonal ${at}: ${JSON.stringify(pts)}`);
        assert.ok(pts.length <= 8, `short ${at}: ${JSON.stringify(pts)}`);
        const [ox, oy] = vec[d1];
        const f = pts[1];
        assert.ok(Math.sign(f[0]) === ox && Math.sign(f[1]) === oy, `leaves along dir ${at}: ${JSON.stringify(pts)}`);
        const l = pts[pts.length - 2];
        const [ex, ey] = vec[d2];
        assert.ok(
          Math.sign(l[0] - tx) === ex && Math.sign(l[1] - ty) === ey,
          `enters along dir ${at}: ${JSON.stringify(pts)}`,
        );
      }
});

test('route: as few elbows as practical', () => {
  assert.deepEqual(R.route(P(0, 0, 's'), P(0, 200, 'n'), []), [
    [0, 0],
    [0, 200],
  ]); // straight
  assert.equal(elbows(R.route(P(0, 0, 'e'), P(200, 100, 'n'), [])), 1); // L
  assert.equal(elbows(R.route(P(0, 0, 'e'), P(200, 100, 'w'), [])), 2); // Z
  assert.equal(elbows(R.route(P(0, 0, 'e'), P(200, 100, 'e'), [])), 2); // C
  assert.equal(elbows(R.route(P(0, 0, 'n'), P(100, 0, 'n'), [])), 2); // ∩
});

test('route: a straight path blocked by equipment detours around it', () => {
  const a = P(0, 100, 'e');
  const b = P(400, 100, 'w');
  const wall = { x: 150, y: 50, w: 100, h: 100 };
  const straight = R.route(a, b, []);
  assert.deepEqual(straight, [
    [0, 100],
    [400, 100],
  ]);
  const pts = R.route(a, b, [wall]);
  assert.ok(ortho(pts));
  assert.deepEqual(pts[0], [0, 100]);
  assert.deepEqual(pts[pts.length - 1], [400, 100]);
  assert.ok(pts.length > 2);
  assert.ok(!crosses(pts, wall, 10), `clear of the inflated box: ${JSON.stringify(pts)}`);
  assert.equal(elbows(pts), 4);
});

test('route: obstacles that are not in the way change nothing; margin is respected', () => {
  const a = P(0, 100, 'e');
  const b = P(400, 100, 'w');
  const far = { x: 150, y: 300, w: 100, h: 100 };
  assert.deepEqual(R.route(a, b, [far]), R.route(a, b, []));
  // a box 15 above the line: clear with margin 10, blocked with margin 20
  const near15 = { x: 150, y: 45, w: 100, h: 40 };
  assert.equal(R.route(a, b, [near15], { margin: 10 }).length, 2);
  assert.ok(R.route(a, b, [near15], { margin: 20 }).length > 2);
});

test('route: threads a maze of equipment and stays clear of every box', () => {
  const obs = [
    { x: 100, y: 0, w: 40, h: 200 },
    { x: 200, y: -100, w: 40, h: 200 },
    { x: 300, y: 0, w: 40, h: 200 },
  ];
  const pts = R.route(P(0, 100, 'e'), P(450, 100, 'e'), obs);
  assert.ok(ortho(pts));
  for (const o of obs) assert.ok(!crosses(pts, o, 10), `clear of ${JSON.stringify(o)}: ${JSON.stringify(pts)}`);
});

test('route: with grid, elbows are on the grid', () => {
  const pts = R.route(P(0, 0, 'e'), P(400, 200, 'w'), [{ x: 130, y: -37, w: 91, h: 133 }], { grid: 10 });
  assert.ok(ortho(pts));
  for (const p of pts) assert.ok(p[0] % 10 === 0 && p[1] % 10 === 0, JSON.stringify(pts));
  assert.ok(!crosses(pts, { x: 130, y: -37, w: 91, h: 133 }, 10));
  // ports off the grid keep their exact position; the stub keeps the elbows square
  const q = R.route(P(3, 7, 'e'), P(400, 203, 'w'), [], { grid: 10 });
  assert.deepEqual(q[0], [3, 7]);
  assert.deepEqual(q[q.length - 1], [400, 203]);
  assert.ok(ortho(q));
});

test('route: no clear path degrades to a plain L/Z, never throws', () => {
  const a = P(0, 0, 'e');
  const b = P(300, 200, 'w');
  const box = { x: 5, y: -5000, w: 20000, h: 10000 }; // the first step out of the port is already inside it
  const pts = R.route(a, b, [box]);
  assert.ok(ortho(pts));
  assert.deepEqual(pts[0], [0, 0]);
  assert.deepEqual(pts[pts.length - 1], [300, 200]);
  assert.ok(pts.length <= 4);
  assert.deepEqual(R.route(a, b, [box]), pts);
  // aligned ports: the fallback is the straight segment
  assert.deepEqual(R.route(P(0, 0, 'e'), P(300, 0, 'w'), [box]), [
    [0, 0],
    [300, 0],
  ]);
  // bad input does not throw either
  assert.ok(Array.isArray(R.route(P(0, 0, 'x'), P(1, 1, 'w'), [null, {}])));
  assert.ok(Array.isArray(R.route(P(NaN, 0, 'e'), P(1, 1, 'w'))));
});

test('route: never exceeds the points cap (schema limit, or opts.maxPoints)', () => {
  const wall = { x: 150, y: 50, w: 100, h: 100 };
  const a = P(0, 100, 'e');
  const b = P(400, 100, 'w');
  assert.ok(R.route(a, b, [wall], { maxPoints: 4 }).length <= 4);
  assert.ok(R.route(a, b, [wall], { maxPoints: 2 }).length <= 2);
  assert.ok(R.route(a, b, [wall], { maxPoints: 1e6 }).length <= LIMITS.points);
  // a staircase that needs more points than the limit: the cap wins
  const steps = Array.from({ length: 40 }, (_, i) => ({ x: 100 + i * 60, y: i % 2 ? -400 : 0, w: 20, h: 420 }));
  const pts = R.route(P(0, 10, 'e'), P(2600, 10, 'w'), steps);
  assert.ok(pts.length <= LIMITS.points, `${pts.length} points`);
});

test('route: deterministic, and does not mutate its input', () => {
  const obs = [
    { x: 150, y: 50, w: 100, h: 100 },
    { x: 150, y: 170, w: 100, h: 100 },
  ];
  const copy = JSON.stringify(obs);
  const a = P(0, 100, 'e');
  const b = P(400, 230, 'w');
  const one = R.route(a, b, obs, { grid: 10 });
  assert.deepEqual(R.route(a, b, obs, { grid: 10 }), one);
  assert.equal(JSON.stringify(obs), copy);
  assert.deepEqual(a, P(0, 100, 'e'));
});

test('route: 500 items, one route under 50 ms', () => {
  const obs = [];
  for (let r = 0; r < 20; r++) for (let c = 0; c < 25; c++) obs.push({ x: c * 120, y: r * 120, w: 60, h: 60 });
  const a = P(60, 30, 'e'); // right of the first box
  const b = P(24 * 120, 19 * 120 + 30, 'w'); // left of the last box
  R.route(a, b, obs, { grid: 10 }); // warm up
  const t = process.hrtime.bigint();
  const pts = R.route(a, b, obs, { grid: 10 });
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.ok(ms < 50, `${ms} ms`);
  assert.ok(ortho(pts));
  for (const o of obs) assert.ok(!crosses(pts.slice(1, -1), o, 10), `clear of ${JSON.stringify(o)}`); // the stubs start inside their own box's margin
});

// reroute
const manifests = { 'core/tank': tank };
const pipe = (id, from, to, extra = {}) => ({
  id,
  type: 'pipe',
  kind: 'pipe',
  pts: [
    [0, 0],
    [1, 1],
  ],
  from,
  to,
  ...extra,
});
const diagram = () => ({
  v: 1,
  canvas: { w: 1200, h: 700, grid: 10 },
  items: [
    sym('t1', 100, 0),
    sym('t2', 100, 300),
    sym('t3', 500, 0),
    pipe('p1', ['t1', 'out'], ['t2', 'in']),
    pipe('p2', ['t1', 'side'], ['t3', 'in']),
    pipe('pinned', ['t1', 'out'], ['t2', 'in'], { pin: true }),
    pipe('free', undefined, undefined),
    pipe('half', ['t1', 'out'], undefined),
    { id: 'tx', type: 'text', x: 1, y: 1, text: 'hi' },
  ],
});
const by = (d, id) => d.items.find((i) => i.id === id);

test('reroute: unpinned pipes touching a moved item are routed port to port; the others keep their pts', () => {
  const d = diagram();
  const out = R.reroute(d, manifests, ['t2']);
  const p1 = by(out, 'p1');
  assert.deepEqual(p1.pts[0], [140, 120]);
  assert.deepEqual(p1.pts[p1.pts.length - 1], [140, 300]);
  assert.ok(ortho(p1.pts));
  assert.deepEqual(by(out, 'p2').pts, by(d, 'p2').pts); // t1 and t3 did not move
  assert.deepEqual(by(out, 'pinned').pts, [
    [0, 0],
    [1, 1],
  ]);
  assert.deepEqual(by(out, 'free').pts, by(d, 'free').pts);
  assert.deepEqual(by(out, 'half').pts, by(d, 'half').pts);
  assert.equal(by(out, 'p1').from[0], 't1'); // the rest of the pipe is kept
  assert.equal(out.canvas, d.canvas);
});

test('reroute: pins win even when both ends moved; routes avoid the other equipment; unknown ports keep pts', () => {
  const d = diagram();
  d.items.push(sym('wall', 100, 160, { w: 200, h: 100 })); // between t1 and t2
  const out = R.reroute(d, manifests, ['t1', 't2']);
  assert.deepEqual(by(out, 'pinned').pts, by(d, 'pinned').pts);
  const p1 = by(out, 'p1');
  assert.ok(ortho(p1.pts));
  assert.ok(!crosses(p1.pts, { x: 100, y: 160, w: 200, h: 100 }, 10), JSON.stringify(p1.pts));
  assert.ok(p1.pts.length > 2);
  const bad = diagram();
  bad.items.push(pipe('ghost', ['t1', 'nope'], ['t2', 'in']), pipe('gone', ['zz', 'in'], ['t2', 'in']));
  const o2 = R.reroute(bad, manifests, ['t2']);
  assert.deepEqual(by(o2, 'ghost').pts, by(bad, 'ghost').pts);
  assert.deepEqual(by(o2, 'gone').pts, by(bad, 'gone').pts);
  assert.equal(
    R.reroute(d, manifests, []).items.every((it, i) => it === d.items[i]),
    true,
  ); // nothing moved, nothing changes
});

test('reroute: does not mutate the diagram, and is deterministic', () => {
  const d = diagram();
  const copy = JSON.stringify(d);
  const out = R.reroute(d, manifests, ['t2', 't3']);
  assert.equal(JSON.stringify(d), copy);
  assert.notEqual(out, d);
  assert.notEqual(out.items, d.items);
  assert.deepEqual(R.reroute(d, manifests, ['t2', 't3']), out);
  assert.ok(by(out, 'p2').pts.length >= 2 && by(out, 'p2').pts !== by(d, 'p2').pts);
});
