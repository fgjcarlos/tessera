// Synoptic pipes (#114, U5a): where a symbol's ports are on the canvas and the orthogonal route between two of them.
// Pure: no DOM, no Svelte. Only the builder's synoptic editor chunk imports it; the viewer draws the stored `pts`.
//
// Ports: manifest `ports` are `{ id, x, y, dir }` with x/y as 0–1 fractions of the symbol box. An item is drawn as: the
// box (x, y, w, h), mirrored inside the box by `flip`, then rotated `rot` degrees clockwise about the box center (SVG).

import { LIMITS } from './synoptic-schema.js';

const DIRS = [
  [0, -1], // n
  [1, 0], // e
  [0, 1], // s
  [-1, 0], // w
];
const NAMES = ['n', 'e', 's', 'w'];
const BEND = 60; // canvas units an elbow is worth: fewer elbows beat a slightly shorter path
const ACTIVE_MAX = 64; // obstacles the search sees at once (the rest are added only if the path hits them)
const r3 = (v) => Math.round(v * 1000) / 1000;

/** `{ x, y, dir }` of port `portId` of a symbol item in canvas coordinates, or null when the port does not exist. */
export function portPoint(item, manifest, portId) {
  const p = manifest?.ports?.find((q) => q.id === portId);
  const base = NAMES.indexOf(p?.dir);
  if (!p || base < 0) return null;
  let fx = p.x;
  let fy = p.y;
  let d = base;
  if (item.flip === 'h' || item.flip === 'hv') {
    fx = 1 - fx;
    if (d === 1 || d === 3) d = 4 - d; // e <-> w
  }
  if (item.flip === 'v' || item.flip === 'hv') {
    fy = 1 - fy;
    if (d === 0 || d === 2) d = 2 - d; // n <-> s
  }
  const cx = item.x + item.w / 2;
  const cy = item.y + item.h / 2;
  const dx = item.x + fx * item.w - cx;
  const dy = item.y + fy * item.h - cy;
  const a = ((item.rot || 0) * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return {
    x: r3(cx + dx * cos - dy * sin),
    y: r3(cy + dx * sin + dy * cos),
    dir: NAMES[(((d + Math.round((item.rot || 0) / 90)) % 4) + 4) % 4], // rot 45 snaps clockwise, -45 to 0: shortcut, ports on 45° symbols are approximate
  };
}

/** The axis-aligned box of a symbol or image item as drawn (rotation included), for use as an obstacle. */
export function itemBox(it) {
  if (!(it.w > 0 && it.h > 0)) return null;
  const a = ((it.rot || 0) * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  const w = r3(it.w * c + it.h * s);
  const h = r3(it.w * s + it.h * c);
  return { x: it.x + (it.w - w) / 2, y: it.y + (it.h - h) / 2, w, h };
}

class Heap {
  constructor() {
    this.a = [];
    this.n = 0; // insertion order breaks ties, so the search is deterministic
  }
  less(i, j) {
    const p = this.a[i];
    const q = this.a[j];
    return p[0] < q[0] || (p[0] === q[0] && p[2] < q[2]);
  }
  push(cost, v) {
    const a = this.a;
    a.push([cost, v, this.n++]);
    let i = a.length - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (!this.less(i, up)) break;
      [a[i], a[up]] = [a[up], a[i]];
      i = up;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        let m = i;
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < a.length && this.less(c, m)) m = c;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
  get size() {
    return this.a.length;
  }
}

// Drops repeated points and the middle point of three on one line.
function simplify(pts) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && q[0] === p[0] && q[1] === p[1]) continue;
    out.push(p);
  }
  for (let i = out.length - 2; i > 0; i--) {
    const [a, b, c] = [out[i - 1], out[i], out[i + 1]];
    if ((a[0] === b[0] && b[0] === c[0]) || (a[1] === b[1] && b[1] === c[1])) out.splice(i, 1);
  }
  return out;
}

// Does the axis-aligned segment a→b cross the inside of the rectangle (touching its edge is fine)?
const hits = (a, b, r) =>
  a[1] === b[1]
    ? a[1] > r.y1 && a[1] < r.y2 && Math.min(a[0], b[0]) < r.x2 && Math.max(a[0], b[0]) > r.x1
    : a[0] > r.x1 && a[0] < r.x2 && Math.min(a[1], b[1]) < r.y2 && Math.max(a[1], b[1]) > r.y1;

// Cheapest orthogonal path P0 → Q0 over the lines through the active rectangles (a sparse Hanan grid), leaving P0 along
// `d0` and reaching Q0 so that the last step toward the port needs no reverse. Returns points or null.
function search(P0, Q0, d0, dEnd, rects, mid, lane) {
  // lanes beside both stub ends let a path turn back (same-side ports) or go around the far port
  const xv = new Set([P0[0], Q0[0], mid[0], P0[0] - lane, P0[0] + lane, Q0[0] - lane, Q0[0] + lane]);
  const yv = new Set([P0[1], Q0[1], mid[1], P0[1] - lane, P0[1] + lane, Q0[1] - lane, Q0[1] + lane]);
  for (const r of rects) {
    xv.add(r.x1).add(r.x2);
    yv.add(r.y1).add(r.y2);
  }
  const xs = [...xv].sort((a, b) => a - b);
  const ys = [...yv].sort((a, b) => a - b);
  const xi = new Map(xs.map((v, i) => [v, i]));
  const yi = new Map(ys.map((v, i) => [v, i]));
  const nx = xs.length;
  const ny = ys.length;
  const hb = new Uint8Array(Math.max(1, (nx - 1) * ny)); // edge xi → xi+1 on line yi
  const vb = new Uint8Array(Math.max(1, nx * (ny - 1))); // edge yi → yi+1 on line xi
  for (const r of rects) {
    const [a, b, c, d] = [xi.get(r.x1), xi.get(r.x2), yi.get(r.y1), yi.get(r.y2)];
    for (let y = c + 1; y < d; y++) for (let x = a; x < b; x++) hb[y * (nx - 1) + x] = 1;
    for (let x = a + 1; x < b; x++) for (let y = c; y < d; y++) vb[x * (ny - 1) + y] = 1;
  }
  const goal = yi.get(Q0[1]) * nx + xi.get(Q0[0]);
  const tail = (d) => (d === dEnd ? Infinity : d === (dEnd + 2) % 4 ? 0 : BEND); // arriving along the port's inward axis is free
  const key = (x, y, d) => (y * nx + x) * 4 + d;
  const cost = new Float64Array(nx * ny * 4).fill(Infinity);
  const prev = new Int32Array(nx * ny * 4).fill(-1);
  const heap = new Heap();
  const s = key(xi.get(P0[0]), yi.get(P0[1]), d0);
  cost[s] = 0;
  heap.push(0, s);
  while (heap.size) {
    const [c, k] = heap.pop();
    if (c > cost[k]) continue;
    const d = k % 4;
    const cell = (k - d) / 4;
    const x = cell % nx;
    const y = (cell - x) / nx;
    if (cell === goal && tail(d) !== Infinity) {
      const out = [];
      for (let q = k; q >= 0; q = prev[q]) {
        const qd = q % 4;
        const qc = (q - qd) / 4;
        out.push([xs[qc % nx], ys[Math.floor(qc / nx)]]);
      }
      return out.reverse();
    }
    for (let nd = 0; nd < 4; nd++) {
      if (nd === (d + 2) % 4) continue; // no U-turn
      const [dx, dy] = DIRS[nd];
      const tx = x + dx;
      const ty = y + dy;
      if (tx < 0 || ty < 0 || tx >= nx || ty >= ny) continue;
      const blocked = dx ? hb[ty * (nx - 1) + Math.min(x, tx)] : vb[tx * (ny - 1) + Math.min(y, ty)];
      if (blocked) continue;
      const len = Math.abs(xs[tx] - xs[x]) + Math.abs(ys[ty] - ys[y]);
      const nk = key(tx, ty, nd);
      const nc = c + len + (nd === d ? 0 : BEND) + (ty * nx + tx === goal ? tail(nd) : 0);
      if (nc < cost[nk]) {
        cost[nk] = nc;
        prev[nk] = k;
        heap.push(nc, nk);
      }
    }
  }
  return null;
}

/**
 * Orthogonal polyline `pts` ([x, y] pairs) from port `from` to port `to` (`{ x, y, dir }`, see `portPoint`).
 * Leaves and enters along each port's dir with a stub, has few elbows, and keeps clear of `obstacles` (`{ x, y, w, h }`,
 * inflated by `opts.margin`). With no clear path, or one that needs more than `opts.maxPoints` points, it falls back to a
 * plain L/Z (and, only if even that is over the cap, to the straight segment). Never throws; same input, same output.
 * opts: `grid` (snap elbows, default none), `margin` (default 10), `stub` (default 20), `maxPoints` (default the schema's).
 */
export function route(from, to, obstacles = [], opts = {}) {
  const g = opts.grid > 0 ? opts.grid : 0;
  const margin = opts.margin ?? 10;
  const stub = Math.max(opts.stub ?? 20, margin + 1); // beyond the inflated box of the item the port belongs to
  const cap = Math.min(opts.maxPoints ?? LIMITS.points, LIMITS.points);
  const S = [from.x, from.y];
  const E = [to.x, to.y];
  const out = (pts) => {
    const p = simplify(pts);
    return p.length <= cap ? p : [S, E];
  };
  const d0 = NAMES.indexOf(from.dir);
  const dEnd = NAMES.indexOf(to.dir);
  const snap = (v, f) => (g ? f(v / g) * g : v);
  const step = (P, d) => {
    const [dx, dy] = DIRS[d];
    const q = [P[0] + dx * stub, P[1] + dy * stub];
    if (dx) q[0] = snap(q[0], dx > 0 ? Math.ceil : Math.floor);
    else q[1] = snap(q[1], dy > 0 ? Math.ceil : Math.floor);
    return q;
  };
  const mx = snap((S[0] + E[0]) / 2, Math.round);
  const my = snap((S[1] + E[1]) / 2, Math.round);
  const zig = () => out(d0 === 1 || d0 === 3 ? [S, [mx, S[1]], [mx, E[1]], E] : [S, [S[0], my], [E[0], my], E]);
  if (d0 < 0 || dEnd < 0 || ![...S, ...E].every(Number.isFinite)) return zig();

  const P0 = step(S, d0);
  const Q0 = step(E, dEnd);
  const all = obstacles
    .filter((o) => o && o.w > 0 && o.h > 0)
    .map((o) => ({
      x1: snap(o.x - margin, Math.floor),
      y1: snap(o.y - margin, Math.floor),
      x2: snap(o.x + o.w + margin, Math.ceil),
      y2: snap(o.y + o.h + margin, Math.ceil),
    }));
  // Lazy obstacles: route among the few already hit, check the result against all, add what it hits and repeat.
  const active = new Set();
  const mid = [snap((P0[0] + Q0[0]) / 2, Math.round), snap((P0[1] + Q0[1]) / 2, Math.round)];
  for (;;) {
    const path = search(
      P0,
      Q0,
      d0,
      dEnd,
      [...active].map((i) => all[i]),
      mid,
      g ? Math.ceil(stub / g) * g : stub,
    );
    if (!path) break;
    const hit = [];
    all.forEach((r, i) => {
      if (!active.has(i) && path.some((p, j) => j && hits(path[j - 1], p, r))) hit.push(i);
    });
    if (!hit.length) return out([S, ...path, E]);
    if (active.size + hit.length > ACTIVE_MAX) break;
    for (const i of hit) active.add(i);
  }
  return zig();
}

/**
 * New diagram with every unpinned pipe that has `from` and `to` and touches an item of `movedIds` routed again.
 * `manifests` maps `<pack>/<name>` to its manifest. Pinned pipes, pipes without `from`/`to` and pipes whose ports are
 * unknown keep their `pts`. Does not mutate `diagram`.
 */
export function reroute(diagram, manifests, movedIds) {
  const moved = new Set(movedIds);
  const items = diagram.items || [];
  const byId = new Map(items.map((it) => [it.id, it]));
  const port = ([id, pid]) => {
    const it = byId.get(id);
    return it?.type === 'symbol' ? portPoint(it, manifests?.[it.sym], pid) : null;
  };
  let obstacles;
  return {
    ...diagram,
    items: items.map((it) => {
      if (it.type !== 'pipe' || it.pin || !it.from || !it.to) return it;
      if (!moved.has(it.from[0]) && !moved.has(it.to[0])) return it;
      const a = port(it.from);
      const b = port(it.to);
      if (!a || !b) return it;
      obstacles ||= items
        .filter((o) => o.type === 'symbol' || o.type === 'image')
        .map(itemBox)
        .filter(Boolean);
      return { ...it, pts: route(a, b, obstacles, { grid: diagram.canvas?.grid }) };
    }),
  };
}
