// Visual layout editor state. Active when the dashboard is opened with
// `?edit` (the Node-RED editor's Tessera sidebar does that). Geometry and
// page-layout edits live in a local draft; "Apply" sends them to the editor
// window that opened us, where they become normal, undoable node edits.

import { ui } from './store.svelte.js';

const KEYS = ['width', 'height', 'order', 'region'];
const PAGE_KEYS = ['layout', 'regions', 'fit', 'fullWidth'];
const hasWindow = typeof window !== 'undefined';
const clone = (v) => JSON.parse(JSON.stringify(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export const layout = $state({
  active: hasWindow && new URLSearchParams(location.search).has('edit'),
  linked: false, // the Node-RED editor answered our hello
  baseline: {}, // widget id -> geometry as the editor currently has it
  draft: {}, // widget id -> geometry being edited
  pageBaseline: {}, // page id -> { layout, regions, fit, fullWidth }
  pageDraft: {},
  history: [], // previous { draft, pageDraft } snapshots, for undo
  dragging: null, // widget id or region id being moved or resized
  notice: '',
});

/** Geometry a widget should render with (draft in edit mode, deployed otherwise). */
export function geom(w) {
  const d = layout.active ? layout.draft[w.id] : null;
  return {
    width: d?.width ?? w.width,
    height: d?.height ?? w.height,
    order: d?.order ?? w.order,
    region: d?.region ?? w.region ?? 'main',
  };
}

/** Page layout settings to render with. */
export function pageGeom(p) {
  const d = layout.active ? layout.pageDraft[p.id] : null;
  return {
    layout: d?.layout ?? p.layout ?? 'grid',
    regions: d?.regions ?? p.regions ?? {},
    fit: d?.fit ?? p.fit ?? false,
    fullWidth: d?.fullWidth ?? p.fullWidth ?? false,
  };
}

const pick = (g) => ({ width: g.width, height: g.height, order: g.order, region: g.region ?? 'main' });
const pickPage = (p) => ({
  layout: p.layout ?? 'grid',
  regions: clone(p.regions ?? {}),
  fit: !!p.fit,
  fullWidth: !!p.fullWidth,
});
const snapshot = () => ({ draft: clone(layout.draft), pageDraft: clone(layout.pageDraft) });

/** Seed drafts from deployed widgets and pages (editor values win when linked). */
export function syncFromWidgets() {
  for (const w of Object.values(ui.widgets)) {
    if (!layout.baseline[w.id]) layout.baseline[w.id] = pick(w);
    if (!layout.draft[w.id]) layout.draft[w.id] = { ...layout.baseline[w.id] };
  }
  for (const p of ui.pages) {
    if (!layout.pageBaseline[p.id]) layout.pageBaseline[p.id] = pickPage(p);
    if (!layout.pageDraft[p.id]) layout.pageDraft[p.id] = clone(layout.pageBaseline[p.id]);
  }
}

/** Start a gesture: remember the drafts so it can be undone as one step. */
export function begin(id) {
  layout.history.push(snapshot());
  if (layout.history.length > 100) layout.history.shift();
  layout.dragging = id;
}

export function end() {
  layout.dragging = null;
  const last = layout.history.at(-1);
  if (last && same(last, snapshot())) layout.history.pop();
}

export function set(id, patch) {
  layout.draft[id] = { ...layout.draft[id], ...patch };
}

export function setPage(id, patch) {
  layout.pageDraft[id] = { ...layout.pageDraft[id], ...patch };
}

/** One-shot page change (template picker, toggles): its own undo step. */
export function changePage(id, patch) {
  begin(id);
  setPage(id, patch);
  end();
}

/** Set one region's size or minRows (undefined removes the key). */
export function setRegion(pageId, region, patch) {
  const regions = clone(layout.pageDraft[pageId]?.regions ?? {});
  const r = { ...regions[region], ...patch };
  for (const k of Object.keys(r)) if (r[k] === undefined || r[k] === 0) delete r[k];
  if (Object.keys(r).length) regions[region] = r;
  else delete regions[region];
  setPage(pageId, { regions });
}

/** Rewrite `order` so it follows `ids` (all regions, in display order). */
export function reorder(ids) {
  ids.forEach((id, i) => {
    if (layout.draft[id].order !== i) layout.draft[id].order = i;
  });
}

export function undo() {
  const prev = layout.history.pop();
  if (!prev) return;
  layout.draft = prev.draft;
  layout.pageDraft = prev.pageDraft;
}

export function revert() {
  layout.history.push(snapshot());
  layout.draft = clone(layout.baseline);
  layout.pageDraft = clone(layout.pageBaseline);
}

/** What differs from the editor: { widgets: {id: diff}, pages: {id: diff} }. */
export function changes() {
  const widgets = {};
  for (const [id, d] of Object.entries(layout.draft)) {
    const b = layout.baseline[id];
    if (!b) continue;
    const diff = {};
    for (const k of KEYS) if (d[k] !== b[k]) diff[k] = d[k];
    if (Object.keys(diff).length) widgets[id] = diff;
  }
  const pages = {};
  for (const [id, d] of Object.entries(layout.pageDraft)) {
    const b = layout.pageBaseline[id];
    if (!b) continue;
    const diff = {};
    for (const k of PAGE_KEYS) if (!same(d[k], b[k])) diff[k] = clone(d[k]);
    if (Object.keys(diff).length) pages[id] = diff;
  }
  return { widgets, pages };
}

export function changeCount() {
  const c = changes();
  return Object.keys(c.widgets).length + Object.keys(c.pages).length;
}

// ------------------------------------------------------------ editor link
const editor = hasWindow ? window.opener : null;

function post(msg) {
  try {
    editor?.postMessage({ source: 'tessera', ...msg }, location.origin);
  } catch {
    layout.linked = false;
  }
}

export function apply(deploy = false) {
  const c = changes();
  if (!layout.linked || !(Object.keys(c.widgets).length || Object.keys(c.pages).length)) return;
  post({ type: 'apply', changes: c.widgets, pages: c.pages, deploy });
}

if (layout.active && hasWindow) {
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || m.source !== 'tessera' || e.origin !== location.origin || e.source !== editor) return;
    if (m.type === 'state') {
      // The editor may hold undeployed edits: start from those.
      layout.linked = true;
      for (const [id, g] of Object.entries(m.widgets ?? {})) {
        layout.baseline[id] = pick(g);
        layout.draft[id] = pick(g);
      }
      for (const [id, p] of Object.entries(m.pages ?? {})) {
        layout.pageBaseline[id] = pickPage(p);
        layout.pageDraft[id] = pickPage(p);
      }
      layout.history = [];
    }
    if (m.type === 'applied') {
      layout.baseline = clone(layout.draft);
      layout.pageBaseline = clone(layout.pageDraft);
      layout.notice = m.deployed
        ? 'Applied and deploying…'
        : `Applied to Node-RED (${m.count} change${m.count === 1 ? '' : 's'}). Deploy to publish.`;
      setTimeout(() => (layout.notice = ''), 4000);
    }
  });
  post({ type: 'hello' });

  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo();
    }
  });
}
