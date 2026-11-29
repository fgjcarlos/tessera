// Visual layout editor state. Active when the dashboard is opened with
// `?edit` (the Node-RED editor's Tessera sidebar does that). Geometry and
// page-layout edits live in a local draft; "Apply" sends them to the editor
// window that opened us, where they become normal, undoable node edits.

import { ui } from './store.svelte.js';

const KEYS = ['width', 'height', 'order', 'region'];
const PAGE_KEYS = ['layout', 'regions', 'fit', 'fullWidth'];
const APP_KEYS = ['nav', 'kioskRotate'];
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
  appBaseline: {}, // app (tessera-base) id -> { nav, kioskRotate }
  appDraft: {},
  history: [], // previous { draft, pageDraft, appDraft } snapshots, for undo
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

/** App-level settings to render with (navigation style, kiosk rotation). */
export function appGeom(app) {
  const d = layout.active && app?.id ? layout.appDraft[app.id] : null;
  const nav = d?.nav ?? app?.nav;
  return {
    nav: nav === 'tabs' || !nav ? 'topbar' : nav,
    kioskRotate: d?.kioskRotate ?? app?.kioskRotate ?? 0,
  };
}

const pick = (g) => ({ width: g.width, height: g.height, order: g.order, region: g.region ?? 'main' });
const pickPage = (p) => ({
  layout: p.layout ?? 'grid',
  regions: clone(p.regions ?? {}),
  fit: !!p.fit,
  fullWidth: !!p.fullWidth,
});
const pickApp = (a) => ({
  nav: a.nav === 'tabs' || !a.nav ? 'topbar' : a.nav,
  kioskRotate: Number(a.kioskRotate) || 0,
});
const snapshot = () => ({
  draft: clone(layout.draft),
  pageDraft: clone(layout.pageDraft),
  appDraft: clone(layout.appDraft),
});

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
  const app = ui.app;
  if (app?.id) {
    if (!layout.appBaseline[app.id]) layout.appBaseline[app.id] = pickApp(app);
    if (!layout.appDraft[app.id]) layout.appDraft[app.id] = clone(layout.appBaseline[app.id]);
  }
}

/** One-shot app change (navigation picker): its own undo step. */
export function changeApp(id, patch) {
  begin(`app:${id}`);
  layout.appDraft[id] = { ...layout.appDraft[id], ...patch };
  end();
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
  layout.appDraft = prev.appDraft;
}

export function revert() {
  layout.history.push(snapshot());
  layout.draft = clone(layout.baseline);
  layout.pageDraft = clone(layout.pageBaseline);
  layout.appDraft = clone(layout.appBaseline);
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
  const apps = {};
  for (const [id, d] of Object.entries(layout.appDraft)) {
    const b = layout.appBaseline[id];
    if (!b) continue;
    const diff = {};
    for (const k of APP_KEYS) if (!same(d[k], b[k])) diff[k] = d[k];
    if (Object.keys(diff).length) apps[id] = diff;
  }
  return { widgets, pages, apps };
}

export function changeCount() {
  const c = changes();
  return Object.keys(c.widgets).length + Object.keys(c.pages).length + Object.keys(c.apps).length;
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
  if (!layout.linked || !changeCount()) return;
  post({ type: 'apply', changes: c.widgets, pages: c.pages, apps: c.apps, deploy });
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
      for (const [id, a] of Object.entries(m.apps ?? {})) {
        layout.appBaseline[id] = pickApp(a);
        layout.appDraft[id] = pickApp(a);
      }
      layout.history = [];
    }
    if (m.type === 'applied') {
      layout.baseline = clone(layout.draft);
      layout.pageBaseline = clone(layout.pageDraft);
      layout.appBaseline = clone(layout.appDraft);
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
