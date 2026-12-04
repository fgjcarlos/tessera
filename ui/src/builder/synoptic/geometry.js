// The synoptic editor's canvas maths (#114 U2): boxes, hit testing, marquee, snapping and guides, resize, rotate and flip.
// Pure (no DOM, no Svelte), so the tests run it as is. Canvas units throughout; a rotation is in degrees, clockwise as in SVG,
// about the centre of the item's box. Builder chunk only.

export const MIN = 10; // the smallest a resized item gets
const r1 = (v) => Math.round(v * 10) / 10;
const r3 = (v) => Math.round(v * 1000) / 1000;
const rad = (deg) => (deg * Math.PI) / 180;
// a point turned by `deg` about (cx, cy)
const turnPt = (x, y, cx, cy, deg) => {
  const [c, s] = [Math.cos(rad(deg)), Math.sin(rad(deg))];
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
};

/** The box of an item before rotation. Text, value and command are estimated (the viewer sizes commands the same way). */
export function itemBox(it) {
  if (it.type === 'pipe') {
    const xs = it.pts.map((p) => p[0]);
    const ys = it.pts.map((p) => p[1]);
    const [x, y] = [Math.min(...xs), Math.min(...ys)];
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }
  if (it.type === 'text') return { x: it.x, y: it.y, w: Math.max(12, (it.text?.length ?? 0) * 8), h: 18 };
  if (it.type === 'value') return { x: it.x, y: it.y, w: 70, h: 24 };
  if (it.type === 'command') return { x: it.x, y: it.y, w: Math.max(60, (it.label?.length ?? 0) * 8 + 24), h: 28 };
  return { x: it.x, y: it.y, w: it.w, h: it.h };
}

/** The box of an item as drawn: the one that contains it once rotated. */
export function bounds(it) {
  const b = itemBox(it);
  if (!it.rot) return b;
  const [c, s] = [Math.abs(Math.cos(rad(it.rot))), Math.abs(Math.sin(rad(it.rot)))];
  const [w, h] = [b.w * c + b.h * s, b.w * s + b.h * c].map(r3); // cos(90°) is not exactly 0
  return { x: r3(b.x + (b.w - w) / 2), y: r3(b.y + (b.h - h) / 2), w, h };
}

/** The box that holds all `boxes` (null for none). */
export function union(boxes) {
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x,
    y,
    w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
    h: Math.max(...boxes.map((b) => b.y + b.h)) - y,
  };
}

/** The SVG transform of a symbol: rotation and flip about its centre (the viewer draws the same string). */
export function itemTransform(it) {
  if (!it.rot && !it.flip) return undefined;
  const [cx, cy] = [it.x + it.w / 2, it.y + it.h / 2];
  const f = it.flip ?? '';
  return `translate(${cx} ${cy}) rotate(${it.rot || 0}) scale(${f.includes('h') ? -1 : 1} ${f.includes('v') ? -1 : 1}) translate(${-cx} ${-cy})`;
}

function segDist(px, py, [ax, ay], [bx, by]) {
  const [dx, dy] = [bx - ax, by - ay];
  const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** The id of the item under (x, y): what is drawn last first, pipes (drawn below) after the rest; `tol` is a pipe's reach. */
export function hit(items, x, y, tol = 6) {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.type === 'pipe') continue;
    const b = itemBox(it);
    const [px, py] = it.rot ? turnPt(x, y, b.x + b.w / 2, b.y + b.h / 2, -it.rot) : [x, y];
    if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) return it.id;
  }
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.type === 'pipe' && it.pts.some((p, j) => j && segDist(x, y, it.pts[j - 1], p) <= tol)) return it.id;
  }
  return null;
}

// Liang–Barsky: does the segment a→b meet the rectangle?
function crosses(a, b, r) {
  let [t0, t1] = [0, 1];
  const d = [b[0] - a[0], b[1] - a[1]];
  const edges = [
    [-d[0], a[0] - r.x],
    [d[0], r.x + r.w - a[0]],
    [-d[1], a[1] - r.y],
    [d[1], r.y + r.h - a[1]],
  ];
  for (const [p, q] of edges) {
    if (!p) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
    }
  }
  return t0 <= t1;
}

/** Marquee: the ids of the items whose drawn box meets `r`; a pipe when one of its segments does. */
export function inRect(items, r) {
  return items
    .filter((it) => {
      if (it.type === 'pipe') return it.pts.some((p, j) => (j ? crosses(it.pts[j - 1], p, r) : false));
      const b = bounds(it);
      return b.x <= r.x + r.w && b.x + b.w >= r.x && b.y <= r.y + r.h && b.y + b.h >= r.y;
    })
    .map((it) => it.id);
}

// One axis of a move: the nearest edge or centre of the moving box that is within `tol` of one of the targets, else the grid.
function snapAxis(lo, size, d, targets, grid, tol) {
  let best;
  for (const t of targets)
    for (const m of [lo + d, lo + d + size / 2, lo + d + size]) {
      const delta = t - m;
      if (Math.abs(delta) <= tol && (best === undefined || Math.abs(delta) < Math.abs(best.delta)))
        best = { delta, at: t };
    }
  if (best) return { d: d + best.delta, at: best.at };
  return { d: grid ? d + Math.round((lo + d) / grid) * grid - (lo + d) : d };
}

/**
 * Where a drag lands: `box` (the moved items' box at the start) moved by (dx, dy) snaps to the edges and centres of `others`
 * (smart guides, within `tol`), else to the grid by its top-left corner. → `{ dx, dy, lines }`, the guides to draw.
 */
export function snapMove(box, dx, dy, others, { grid = 0, guides = true, tol = 5 } = {}) {
  const list = guides ? others : [];
  const sx = snapAxis(
    box.x,
    box.w,
    dx,
    list.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w]),
    grid,
    tol,
  );
  const sy = snapAxis(
    box.y,
    box.h,
    dy,
    list.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h]),
    grid,
    tol,
  );
  const moved = { ...box, x: box.x + sx.d, y: box.y + sy.d };
  const lines = [];
  const same = (a, v) => Math.abs(a - v) < 1e-6;
  if (sx.at !== undefined) {
    const on = list.filter((o) => [o.x, o.x + o.w / 2, o.x + o.w].some((v) => same(v, sx.at)));
    const y = union([moved, ...on]);
    lines.push({ x1: sx.at, y1: y.y, x2: sx.at, y2: y.y + y.h });
  }
  if (sy.at !== undefined) {
    const on = list.filter((o) => [o.y, o.y + o.h / 2, o.y + o.h].some((v) => same(v, sy.at)));
    const x = union([moved, ...on]);
    lines.push({ x1: x.x, y1: sy.at, x2: x.x + x.w, y2: sy.at });
  }
  return { dx: sx.d, dy: sy.d, lines };
}

/** A copy of the item moved by (dx, dy): its box or every point of a pipe. */
export const moveItem = (it, dx, dy) =>
  it.type === 'pipe' ? { ...it, pts: it.pts.map(([x, y]) => [x + dx, y + dy]) } : { ...it, x: it.x + dx, y: it.y + dy };

const HANDLES = { nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0] };
export const handleNames = Object.keys(HANDLES);

/**
 * A copy of `it` (symbol or image) with the handle dragged by the pointer's (dx, dy) on the canvas. The opposite edge stays
 * where it is on screen, also when the item is turned. `keep` keeps the ratio (corner handles); `grid` snaps the dragged edge
 * of an unturned item.
 */
export function resize(it, handle, dx, dy, { keep = false, grid = 0 } = {}) {
  const [hx, hy] = HANDLES[handle];
  const rot = it.rot || 0;
  const [c, s] = [Math.cos(rad(rot)), Math.sin(rad(rot))];
  let [lx, ly] = [dx * c + dy * s, -dx * s + dy * c]; // the pointer's move in the item's own axes
  if (grid && !rot) {
    if (hx) lx += Math.round((it.x + (hx > 0 ? it.w : 0) + lx) / grid) * grid - (it.x + (hx > 0 ? it.w : 0) + lx);
    if (hy) ly += Math.round((it.y + (hy > 0 ? it.h : 0) + ly) / grid) * grid - (it.y + (hy > 0 ? it.h : 0) + ly);
  }
  let [w, h] = [Math.max(MIN, it.w + hx * lx), Math.max(MIN, it.h + hy * ly)];
  if (keep && hx && hy) {
    const k = Math.max(w / it.w, h / it.h);
    [w, h] = [it.w * k, it.h * k];
  }
  // the anchor (the middle of the opposite edge, or its corner) keeps its place: the centre follows
  const [cx, cy] = [it.x + it.w / 2, it.y + it.h / 2];
  const [ax, ay] = turnPt(cx - (hx * it.w) / 2, cy - (hy * it.h) / 2, cx, cy, rot);
  const [nx, ny] = turnPt(ax + (hx * w) / 2, ay + (hy * h) / 2, ax, ay, rot);
  return { ...it, x: r1(nx - w / 2), y: r1(ny - h / 2), w: r1(w), h: r1(h) };
}

/** The rotation a free-rotate handle (above the item) drags to when the pointer is at (x, y); `snap` rounds to 15°. */
export function angleTo(it, x, y, snap = false) {
  const deg = (Math.atan2(y - (it.y + it.h / 2), x - (it.x + it.w / 2)) * 180) / Math.PI + 90;
  const a = snap ? Math.round(deg / 15) * 15 : Math.round(deg);
  return ((a % 360) + 360) % 360;
}

/** The rotation after a quarter turn: `dir` 1 clockwise, -1 counter-clockwise. */
export const turn = (it, dir) => ((((it.rot || 0) + 90 * dir) % 360) + 360) % 360;

/** The `flip` value after mirroring on `axis` ('h' or 'v'); undefined when none is left. */
export function toggleFlip(flip = '', axis) {
  const on = { h: flip.includes('h'), v: flip.includes('v') };
  on[axis] = !on[axis];
  return (on.h ? 'h' : '') + (on.v ? 'v' : '') || undefined;
}
