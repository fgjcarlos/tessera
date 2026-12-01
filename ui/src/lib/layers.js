// The layers panel's tree (#107), builder only: page → region → (section →) widgets in the canvas's reading order,
// the search filter, the rows that are visible and the keyboard navigation over them. Pure: Layers.svelte reads the
// page, passes the items and renders the rows.
// Items: { id, type, label, region, col, row, w, h, order }, `region` as rendered (see `regionFor`).

import { REGIONS, regionsOf } from './regions.js';
import { membersOf } from './members.js';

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
      label: REGIONS[region].label,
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
