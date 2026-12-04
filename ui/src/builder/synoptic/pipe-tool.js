// The synoptic editor's pipe tool (#114 U5b): port hit testing, pipe creation, dragging a segment (which pins the pipe), pinned
// pipes whose equipment moved, re-route on move and the flow suggestion. Pure (no DOM, no Svelte), so the tests run it as is.
// Ports and routes are the router's (lib/synoptic-route.js); a port is named as the schema stores it: `[item id, port id]`.
// Builder chunk only.
import { itemBox, portPoint, reroute, route } from '../../lib/synoptic-route.js';
import { uniqueId } from './palette.js';

const MIN_STUB = 10; // a dragged segment stays at least this far from the port it leaves, on the side it was
const PUMP_LIKE = /(^|-)(pump|compressor|fan|blower)(-|$)/; // the name part of `<pack>/<name>`

/** `symbols/index.json` → `{ '<pack>/<name>': manifest }`; what is not a manifest is skipped. */
export function manifestMap(json) {
  const out = {};
  for (const m of Array.isArray(json?.symbols) ? json.symbols : []) if (typeof m?.id === 'string') out[m.id] = m;
  return out;
}

const symbolPort = (items, manifests, [id, port] = []) => {
  const it = items.find((i) => i.id === id);
  return it?.type === 'symbol' ? portPoint(it, manifests?.[it.sym], port) : null;
};
const obstacles = (items) =>
  items
    .filter((i) => i.type === 'symbol' || i.type === 'image')
    .map(itemBox)
    .filter(Boolean);

/** Every port of every symbol as drawn: `{ key: 'tank.out', ref: ['tank', 'out'], x, y, dir }`. */
export function portsOf(items, manifests) {
  const out = [];
  for (const it of items)
    if (it.type === 'symbol')
      for (const p of manifests?.[it.sym]?.ports ?? []) {
        const at = portPoint(it, manifests[it.sym], p.id);
        if (at) out.push({ key: `${it.id}.${p.id}`, ref: [it.id, p.id], ...at });
      }
  return out;
}

/** The port closest to (x, y) within `r`, not on item `skip`; null when none. */
export function nearestPort(ports, x, y, r, skip) {
  let best = null;
  let near = r;
  for (const p of ports) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (p.ref[0] !== skip && d <= near) [best, near] = [p, d];
  }
  return best;
}

/** `Set` of `'<item>.<port>'` every pipe is attached to. */
export const usedPorts = (items) =>
  new Set(items.flatMap((i) => (i.type === 'pipe' ? [i.from, i.to].filter(Boolean).map((r) => r.join('.')) : [])));

/** `pts` of the auto-routed pipe from port `from` to port `to`, or null when either port does not exist. */
export function routeBetween(diagram, manifests, from, to) {
  const items = diagram.items ?? [];
  const [a, b] = [symbolPort(items, manifests, from), symbolPort(items, manifests, to)];
  return a && b ? route(a, b, obstacles(items), { grid: diagram.canvas?.grid }) : null;
}

/** `pts` of the rubber band from port `from` to the free point (x, y), which faces the way the pipe comes from. */
export function previewTo(diagram, manifests, from, x, y) {
  const items = diagram.items ?? [];
  const a = symbolPort(items, manifests, from);
  if (!a) return null;
  const [dx, dy] = [a.x - x, a.y - y];
  const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'e' : 'w') : dy > 0 ? 's' : 'n';
  return route(a, { x, y, dir }, obstacles(items), { grid: diagram.canvas?.grid });
}

/** The new `pipe` item (process kind, id `pipe`, `pipe-2`…) between two ports of two different items; null when it can't be. */
export function createPipe(diagram, manifests, from, to) {
  if (from[0] === to[0]) return null;
  const pts = routeBetween(diagram, manifests, from, to);
  return (
    pts && { id: uniqueId(diagram.items ?? [], 'pipe'), type: 'pipe', kind: 'pipe', pts, from: [...from], to: [...to] }
  );
}

// Drops repeated points and the middle point of three on one line.
function tidy(pts) {
  const out = pts.filter((p, i) => !i || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);
  for (let i = out.length - 2; i > 0; i--) {
    const [a, b, c] = [out[i - 1], out[i], out[i + 1]];
    if ((a[0] === b[0] && b[0] === c[0]) || (a[1] === b[1] && b[1] === c[1])) out.splice(i, 1);
  }
  return out;
}

/** The segments of `pts` a hand can drag: the interior ones that are axis-aligned (the two at the ends keep the port stubs). */
export function segments(pts) {
  const out = [];
  for (let j = 1; j <= pts.length - 3; j++) {
    const [a, b] = [pts[j], pts[j + 1]];
    if ((a[1] === b[1]) !== (a[0] === b[0])) out.push({ j, horizontal: a[1] === b[1] });
  }
  return out;
}

/**
 * `pts` with segment `j` moved by the pointer's (dx, dy) across its own direction only (a horizontal segment moves in y), to
 * the grid (`grid` 0: whole units). The path stays orthogonal; the stubs at the ports keep their side and at least MIN_STUB.
 * An end segment or one that is not draggable returns `pts` as it is.
 */
export function dragSegment(pts, j, dx, dy, grid = 0) {
  const seg = segments(pts).find((s) => s.j === j);
  if (!seg) return pts;
  const axis = seg.horizontal ? 1 : 0;
  const last = pts.length - 1;
  const away = (c, anchor, cur) => {
    const s = Math.sign(cur - anchor) || 1;
    return anchor + s * Math.max(MIN_STUB, s * (c - anchor));
  };
  let c = pts[j][axis] + (axis ? dy : dx);
  c = grid ? Math.round(c / grid) * grid : Math.round(c);
  if (j === 1) c = away(c, pts[0][axis], pts[1][axis]);
  if (j === last - 2) c = away(c, pts[last][axis], pts[last - 1][axis]);
  return tidy(pts.map((p, i) => (i === j || i === j + 1 ? (axis ? [p[0], c] : [c, p[1]]) : p)));
}

// `pts` with its first point moved to `q`, keeping the direction of its first segment: one elbow, the interior stays.
function head(pts, q) {
  const [p0, p1] = pts;
  const horizontal = p0[1] === p1[1] && p0[0] !== p1[0];
  return tidy([[q.x, q.y], horizontal ? [p1[0], q.y] : [q.x, p1[1]], ...pts.slice(1)]);
}

/**
 * A pinned pipe whose ends are now at ports `a` (start) and `b` (end) (`{ x, y }`, null = unchanged): the interior keeps its
 * drawn shape and only the stubs at the ends move to meet the ports. Always orthogonal.
 * shortcut: if the equipment moved past the pinned segment the stub may point back into it, until the pipe is unpinned.
 */
export function adjustPinned(pts, a, b) {
  let out = pts.map((p) => [...p]);
  if (a && (a.x !== out[0][0] || a.y !== out[0][1])) out = head(out, a);
  if (b && (b.x !== out.at(-1)[0] || b.y !== out.at(-1)[1])) out = head(out.reverse(), b).reverse();
  return out;
}

/** What a gesture can change in the symbols' geometry, by id: take it before and give it to `followMoves` after. */
export const geometry = (items) =>
  Object.fromEntries(
    items.filter((i) => i.type === 'symbol').map((i) => [i.id, [i.x, i.y, i.w, i.h, i.rot || 0, i.flip || ''].join()]),
  );

/**
 * The diagram's items after an edit: pipes touching a symbol whose geometry differs from `was` (see `geometry`) follow it.
 * Unpinned pipes are routed again; pinned ones keep their interior and meet the ports (`adjustPinned`). The same array
 * when nothing moved. The caller assigns the result inside the edit, so it is the same undo step.
 */
export function followMoves(diagram, was, manifests) {
  const items = diagram.items ?? [];
  const now = geometry(items);
  const moved = new Set(Object.keys(now).filter((id) => id in was && was[id] !== now[id]));
  if (!moved.size) return items;
  const out = reroute(diagram, manifests, [...moved]).items;
  return out.map((it) =>
    it.type === 'pipe' && it.pin && (moved.has(it.from?.[0]) || moved.has(it.to?.[0]))
      ? { ...it, pts: adjustPinned(it.pts, symbolPort(out, manifests, it.from), symbolPort(out, manifests, it.to)) }
      : it,
  );
}

/** The items with pipe `id` unpinned and routed again between its ports (a pipe without both ports just loses the pin). */
export function unpin(diagram, manifests, id) {
  return (diagram.items ?? []).map((it) => {
    if (it.id !== id) return it;
    const { pin, ...rest } = it;
    const pts = it.from && it.to && routeBetween(diagram, manifests, it.from, it.to);
    return pts ? { ...rest, pts } : rest;
  });
}

/** The tag a new pipe's flow could follow: the `running` tag of its `from` item when that is a pump, compressor or fan. */
export function flowSuggestion(items, pipe) {
  if (pipe.bind?.flow) return null;
  const it = items.find((i) => i.id === pipe.from?.[0]);
  const tag = it?.type === 'symbol' && PUMP_LIKE.test(it.sym.split('/')[1]) ? it.bind?.running?.tag : null;
  return typeof tag === 'string' && tag ? tag : null;
}
