// Builder state the dashboard itself needs: whether edit mode is on, and the
// geometry (draft or deployed) that pages and widgets render with. Small on
// purpose: everything else about the builder (lib/layout.svelte.js, the
// catalog, the panels) is loaded on demand, only in edit mode (?edit).

import { cleanGrid, cleanGap } from './grid.js';

const hasWindow = typeof window !== 'undefined';

export const layout = $state({
  active: hasWindow && new URLSearchParams(location.search).has('edit'),
  linked: false, // the Node-RED editor answered our hello
  stale: false, // …but runs an older bridge: it must be reloaded before applying
  relinking: false, // reconnecting after the editor tab was reloaded: keep our drafts
  undeployed: false, // applied to the editor without deploying: the live view doesn't show it yet
  types: null, // widget types the editor can create (null: not known yet, all); see node sets
  baseline: {}, // widget id -> geometry as the editor currently has it
  draft: {}, // widget id -> geometry being edited
  pageBaseline: {}, // page id -> { layout, regions, fit, fullWidth, title, order }
  pageDraft: {},
  appBaseline: {}, // app (tessera-base) id -> { nav, kioskDefault }
  appDraft: {},
  cfgBaseline: {}, // widget id -> node config the editor has (inspector fields)
  cfgDraft: {}, // widget id -> { configKey: value } edited in the inspector
  // Widgets made in the builder: { id, type, page, props, state, applied, copyOf? }.
  // `applied: false` → only here (temp id); `true` → a node exists in the
  // editor but is not deployed yet. Removed once the deployed widget arrives.
  created: {},
  deleted: {}, // widget id -> 'pending' (to delete on apply) | 'applied' (deleted in the editor)
  // Pages made in the builder: { id, title, path, order, icon, layout, applied }.
  createdPages: {},
  deletedPages: {}, // page id -> 'pending' | 'applied'
  wired: {}, // widget id -> true when the node has wires in the editor
  selected: [], // selected widget ids
  confirm: null, // { ids, names, sections?, members? } when a delete needs confirmation (members: what a section frames)
  inline: null, // { id, key } of the widget prop being edited in place (#100)
  pendingDrag: null, // { id, x, y } handed from the palette to the page view
  dropPage: null, // page id under the pointer while dragging a widget
  history: [], // previous snapshots, for undo
  future: [], // undone snapshots, for redo (cleared by the next change)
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
    // free placement (#73): grid cell, or null (auto-flow by order)
    col: d && 'col' in d ? d.col : (w.col ?? null),
    row: d && 'row' in d ? d.row : (w.row ?? null),
    region: d?.region ?? w.region ?? 'main',
    page: d?.page ?? w.page,
    // per-device layout (#105): null / empty = same as desktop
    hideOn: d?.hideOn ?? w.hideOn ?? [],
    phoneOrder: d && 'phoneOrder' in d ? d.phoneOrder : (w.phoneOrder ?? null),
    phoneHeight: d && 'phoneHeight' in d ? d.phoneHeight : (w.phoneHeight ?? null),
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
    replay: d?.replay ?? p.replay ?? false,
    startHidden: d?.startHidden ?? p.startHidden ?? false,
    title: d?.title ?? p.title,
    order: d?.order ?? p.order ?? 0,
    icon: d?.icon ?? p.icon ?? '',
  };
}

/** App-level settings to render with (navigation style, kiosk by default). */
export function appGeom(app) {
  const d = layout.active && app?.id ? layout.appDraft[app.id] : null;
  const nav = d?.nav ?? app?.nav;
  return {
    nav: nav === 'tabs' || !nav ? 'topbar' : nav,
    kioskDefault: d?.kioskDefault ?? app?.kioskDefault ?? false,
    title: d?.title ?? app?.title ?? 'tessera',
    theme: d?.theme ?? app?.theme ?? 'dark',
    accent: d?.accent ?? app?.accent ?? 'teal',
    ...gridOf({
      gridCols: d?.gridCols ?? app?.gridCols,
      rowHeight: d?.rowHeight ?? app?.rowHeight,
      gap: d?.gap ?? app?.gap,
    }),
    // per-device columns (#148), cleaned by the runtime and the builder: 0 = the tablet follows the desktop grid
    tabletCols: d?.tabletCols ?? app?.tabletCols ?? 0,
    phoneCols: d?.phoneCols ?? app?.phoneCols ?? 4,
  };
}

/** The dashboard grid (#74, #148, #385) as { gridCols, rowHeight, gap }, cleaned. */
export function gridOf(a) {
  const g = cleanGrid(a?.gridCols, a?.rowHeight);
  return { gridCols: g.cols, rowHeight: g.rowHeight, gap: cleanGap(a?.gap) };
}
