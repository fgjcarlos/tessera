// The layers panel's tree (#107), builder only: page → region → (section →) widgets in the canvas's reading order,
// the search filter, the rows that are visible and the keyboard navigation over them. Pure: Layers.svelte reads the
// page, passes the items and renders the rows.
// Items: { id, type, label, region, col, row, w, h, order }, `region` as rendered (see `regionFor`).

import { REGIONS, regionsOf } from './regions.js';
import { membersOf } from './members.js';
import { bottom } from './placement.js';
import { t } from './i18n.js';

const placed = (it) => it.col != null && it.row != null;
// the page view's order: placed widgets by row and column, the others by `order`
const byPlace = (a, b) =>
  placed(a) && placed(b) ? a.row - b.row || a.col - b.col || a.order - b.order : a.order - b.order;

const leaf = (it) => ({
  key: it.id,
  id: it.id,
  kind: 'widget',
  type: it.type,
  label: it.label || it.type,
  children: [],
});

/**
 * The page's tree. Regions without widgets are left out (an empty page is only its root), in the template's order.
 * A section lists the widgets inside it (`membersOf`, the builder's rule), listed once; the sections come first,
 * then the loose widgets.
 */
export function buildTree(page, items, templateId) {
  const children = [];
  for (const region of regionsOf(templateId)) {
    const list = items
      .filter((it) => it.region === region)
      .map((it) => ({ ...it, section: it.type === 'section' })) // the flag `membersOf` reads
      .sort(byPlace);
    if (!list.length) continue;
    const claimed = new Set();
    const sections = list
      .filter((it) => it.section)
      .map((s) => {
        const kids = placed(s) ? membersOf(list, s).filter((m) => !claimed.has(m.id)) : [];
        for (const m of kids) claimed.add(m.id);
        return { ...leaf(s), kind: 'section', children: kids.map(leaf) };
      });
    const loose = list.filter((it) => !it.section && !claimed.has(it.id)).map(leaf);
    children.push({
      key: `region:${region}`,
      kind: 'region',
      label: t(REGIONS[region].label),
      children: [...sections, ...loose],
    });
  }
  return { key: `page:${page.id}`, kind: 'page', label: page.title, children };
}

/** The tree with only the widgets whose label or type has every word of `query` (any case), and their ancestors. */
export function filterTree(root, query) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return root;
  const keep = (node) => {
    const children = node.children.map(keep).filter(Boolean);
    const hay = `${node.label} ${node.type}`.toLowerCase();
    const hit = node.id !== undefined && words.every((w) => hay.includes(w));
    return hit || children.length ? { ...node, children } : null;
  };
  return { ...root, children: root.children.map(keep).filter(Boolean) };
}

/**
 * The visible rows, in order: { node, level (1 = the page), parent (key), open (null for a leaf) }.
 * `isOpen(key)` says whether a node with children shows them.
 */
export function flatten(root, isOpen) {
  const rows = [];
  const walk = (node, level, parent) => {
    const open = node.children.length ? isOpen(node.key) : null;
    rows.push({ node, level, parent, open });
    if (open) for (const c of node.children) walk(c, level + 1, node.key);
  };
  walk(root, 1, null);
  return rows;
}

/** The keys of the nodes that hold widget `id`, outermost first (what to open to show it). */
export function ancestorsOf(root, id) {
  const path = (node, trail) => {
    if (node.id === id) return trail;
    for (const c of node.children) {
      const found = path(c, [...trail, node.key]);
      if (found) return found;
    }
    return null;
  };
  return path(root, []) ?? [];
}

/**
 * Keyboard (ARIA tree): where the focus goes from row `key` for `k`, as { focus, open? }; `open` says to open (true)
 * or close (false) the row `key`. Null when `k` is not a navigation key or the row is not listed.
 */
export function navigate(rows, key, k) {
  const i = rows.findIndex((r) => r.node.key === key);
  if (i < 0) return null;
  const row = rows[i];
  const to = (j) => ({ focus: rows[Math.max(0, Math.min(rows.length - 1, j))].node.key });
  switch (k) {
    case 'ArrowDown':
      return to(i + 1);
    case 'ArrowUp':
      return to(i - 1);
    case 'Home':
      return to(0);
    case 'End':
      return to(rows.length - 1);
    case 'ArrowRight':
      if (row.open === false) return { focus: key, open: true };
      return row.open ? to(i + 1) : { focus: key };
    case 'ArrowLeft':
      if (row.open) return { focus: key, open: false };
      return { focus: row.parent ?? key };
    default:
      return null;
  }
}

// ------------------------------------------------------------ drag and reorder (#107)
// A drop is a plan { region, section, before }: the widget goes to `region`, inside the frame of `section` (null: loose),
// right before the sibling `before` of its own kind (null: at the end). Layout does the rest (`dropLayer`).

// node key -> { node, parent, region }
function index(root) {
  const m = new Map();
  const walk = (node, parent, region) => {
    const r = node.kind === 'region' ? node.key.slice('region:'.length) : region;
    m.set(node.key, { node, parent, region: r });
    for (const c of node.children) walk(c, node, r);
  };
  walk(root, null, null);
  return m;
}
const container = (parent) => (parent.kind === 'section' ? parent.id : null);
// the siblings a widget is ordered among: sections with sections, widgets with widgets (the tree lists sections first)
const kindOf = (parent, section) => parent.children.filter((c) => (c.kind === 'section') === section);

/**
 * Where dropping widget `id` on the row `key` would put it (`frac`: 0 top … 1 bottom of the row), or null when that
 * is no place: the page, the widget itself, where it already is, a section's own members, widgets over sections.
 * Returns the plan plus `mode` ('before' | 'after' | 'into') and the row it marks (`key`).
 * A widget over a section row goes into the frame; over a member row, among the members (the caller checks it fits).
 * A section goes before or after another section, or to the end of a region.
 */
export function dropPlan(root, id, key, frac) {
  const idx = index(root);
  const me = idx.get(id);
  const hit = idx.get(key);
  if (!me || !hit || me.node.id === undefined || hit.node.kind === 'page' || key === id) return null;
  const section = me.node.kind === 'section';
  const n = hit.node;
  let plan;
  if (n.kind === 'region') plan = { region: hit.region, section: null, before: null, mode: 'into' };
  else if (!section && n.kind === 'section') {
    if (me.parent === n) return null; // in it already
    plan = { region: hit.region, section: n.id, before: null, mode: 'into' };
  } else {
    if (section && (n.kind !== 'section' || hit.parent.kind !== 'region')) return null; // only among the sections
    const sibs = kindOf(hit.parent, section).filter((c) => c.id !== id);
    const i = sibs.indexOf(n);
    const after = frac >= 0.5;
    plan = {
      region: hit.region,
      section: container(hit.parent),
      before: sibs[after ? i + 1 : i]?.id ?? null,
      mode: after ? 'after' : 'before',
    };
  }
  // already there: the same container, right before the same sibling
  const mine = kindOf(me.parent, section);
  const next = mine[mine.indexOf(me.node) + 1]?.id ?? null;
  if (plan.region === me.region && plan.section === container(me.parent) && plan.before === next) return null;
  return { ...plan, key };
}

/** Alt+Up (-1) / Alt+Down (1): the plan that moves widget `id` one place among its siblings of its kind, or null at the ends. */
export function shiftPlan(root, id, dir) {
  const me = index(root).get(id);
  if (!me || me.node.id === undefined) return null;
  const mine = kindOf(me.parent, me.node.kind === 'section');
  const i = mine.indexOf(me.node);
  const to = dir < 0 ? mine[i - 1] : mine[i + 1];
  if (!to) return null;
  const before = dir < 0 ? to.id : (mine[i + 2]?.id ?? null);
  return { region: me.region, section: container(me.parent), before };
}

const overlaps = (a, b) => a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h;

/** The first free cell inside the frame `sec` for a w×h widget (scanning rows, then columns), or null. Placement items { id, col, row, w, h, section? }. */
export function slotIn(items, sec, w, h) {
  const others = items.filter((it) => it.id !== sec.id && !it.section);
  for (let row = sec.row; row + h <= sec.row + sec.h; row++)
    for (let col = sec.col; col + w <= sec.col + sec.w; col++)
      if (!others.some((it) => overlaps(it, { col, row, w, h }))) return { col, row };
  return null;
}

/**
 * The cell widget `x` takes for a plan, in a grid of `cols`: the cell of the sibling it goes before (that one is pushed
 * down by the page's usual overlap rules), else below everything in the region (or the first free slot in the frame).
 * `skip`: ids that travel with it (a section's members). Null when it does not fit the frame.
 */
export function cellFor(items, x, plan, cols, skip = []) {
  const rest = items.filter((it) => it.id !== x.id && !skip.includes(it.id));
  const at = (c) => Math.max(0, Math.min(cols - x.w, c ?? 0));
  const ref = plan.before && rest.find((it) => it.id === plan.before);
  if (ref) return { col: at(ref.col), row: ref.row ?? 0 };
  if (plan.section) {
    const sec = rest.find((it) => it.id === plan.section);
    return sec ? slotIn(rest, sec, x.w, x.h) : null;
  }
  return { col: at(x.col), row: bottom(rest) };
}
