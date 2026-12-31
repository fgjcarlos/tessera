// Visual builder state. Active when the dashboard is opened with `?edit`
// (the Node-RED editor's Tessera sidebar does that). Every edit lives in a
// local draft; "Apply" sends it to the editor window that opened us, where it
// becomes normal, undoable editor changes (node edits, new/deleted nodes and
// pages). The editor stays the source of truth.

import { ui, seedSeries } from './store.svelte.js';
import {
  CATALOG,
  FIELDS,
  registerExtensions,
  newWidget,
  propsFromConfig,
  configFromProps,
  configKey,
  propKey,
  seriesFor,
} from './catalog.js';
import { REGIONS, regionsOf, regionFor } from './regions.js';
import {
  autoPlace,
  resolve,
  readingOrder,
  bottom,
  firstFree,
  align,
  distribute,
  matchSize,
  keepers,
  membersOf,
  carry,
  clampSection,
  withLocks,
  hitsLocked,
} from './placement.js';
import { cellFor } from './layers.js';
import { cleanGrid } from './grid.js';
import { copyPath, orderAfter } from './pages.js';
import { convert, sizeIn, rowsIn } from './grid-convert.js';
import { pasteBlock } from './paste.js';
import { copyStyle as pickStyle, pasteStyle as styleFor } from './style.js';
import { inlineKey, inlineValue } from './inline.js';
import { DEVICES } from './rules.js';
import * as hist from './history.js';
import { BRAND_KEYS, DESIGN_KEYS, pickBrand, pickDesign, cleanAccent } from './brand-edit.js';
import { validateLibrary } from './user-template-library.js';
import { onMediaReply } from './media-request.svelte.js';
import { untrack } from 'svelte';
import { onTagsReply } from '../builder/tags-request.js';
import { instanceOf, pageOf, askAgain } from '../builder/instance.svelte.js';
import { BINDS, bindTags } from './instances.js';
import {
  capturePage,
  captureBlock,
  parseTemplate,
  serializeTemplate,
  validateTemplate,
  instantiateTemplate,
} from './user-templates.js';

/** The dashboard grid being edited (#74, #385): { cols, rowHeight, gap }. */
const grid = () => {
  const a = appGeom(ui.app);
  return { cols: a.gridCols, rowHeight: a.rowHeight, gap: a.gap };
};
import { layout, geom, pageGeom, appGeom, gridOf } from './edit-state.svelte.js';
import { t } from './i18n.js';

const KEYS = ['width', 'height', 'order', 'region', 'page', 'col', 'row', 'hideOn', 'phoneOrder', 'phoneHeight'];
const PAGE_KEYS = ['layout', 'regions', 'fit', 'fullWidth', 'replay', 'startHidden', 'title', 'order', 'icon'];
const APP_KEYS = [
  'nav',
  'kioskDefault',
  'title',
  'theme',
  'accent',
  'gridCols',
  'rowHeight',
  'tabletCols',
  'phoneCols',
  'gap', // between widgets (#385): drafted and applied with the grid, no brand rule
  'lang', // of the interface (#98)
  ...BRAND_KEYS, // branding (#93)
  ...DESIGN_KEYS, // font, density, corner radius (#165), card (#385)
  'userTemplates',
];
const hasWindow = typeof window !== 'undefined';
// Must match BRIDGE in nodes/tessera.html (see the note there).
export const BRIDGE = 50;
const clone = (v) => JSON.parse(JSON.stringify(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export { layout, geom, pageGeom, appGeom };

// ------------------------------------------------------------ reading
/** On a page with instances (#461) the drafts keep `~/Oxygen`, as the nodes do: here with the names of the one shown. */
const bound = (props, pageId) => {
  const inst = instanceOf(pageOf(pageId));
  return inst ? bindTags(props, inst.prefix) : props;
};
const drafted = (w, props) => {
  const d = layout.active ? layout.cfgDraft[w.id] : null;
  if (!d) return props;
  const out = { ...props };
  for (const [k, v] of Object.entries(d)) if (k !== 'locked') out[propKey(k)] = v; // editor-only, not a prop
  return out;
};

/** Props to render with: deployed props plus inspector edits (live preview). */
export const propsOf = (w) =>
  layout.active && layout.cfgDraft[w.id] ? bound(drafted(w, w.props), geom(w).page) : w.props;

/** The same as the node has them, for what is made from a widget (a copy, a template): the runtime sends the props of a
 * page with instances with the full names of one of them (#461). */
function ownProps(w) {
  const deployed = ui.widgets[w.id];
  const props = { ...(layout.created[w.id]?.props ?? deployed?.props ?? w.props) };
  const cfg = layout.cfgBaseline[w.id];
  if (cfg && pageOf(deployed?.page)?.instances) for (const k of BINDS) if (k in props && k in cfg) props[k] = cfg[k];
  return drafted(w, props);
}

/** Current value of an inspector field for a widget (prop key). */
export function fieldValue(w, key) {
  const c = layout.created[w.id];
  if (c && !c.applied) return c.props[key];
  const ck = configKey(key);
  const d = layout.cfgDraft[w.id];
  if (d && ck in d) return d[ck];
  const b = layout.cfgBaseline[w.id];
  if (b && ck in b) return b[ck];
  return w.props?.[key];
}

/** Inspector edit (prop key). Created widgets carry it to Apply; nodes get a config edit. */
export function setField(ids, key, value) {
  for (const id of ids) {
    const c = layout.created[id];
    if (c && !c.applied) {
      c.props = { ...c.props, [key]: value };
      c.edits = { ...(c.edits ?? {}), [key]: value };
    } else {
      const ck = configKey(key);
      const draft = { ...(layout.cfgDraft[id] ?? {}), [ck]: value };
      if (layout.cfgBaseline[id] && same(layout.cfgBaseline[id][ck], value)) delete draft[ck];
      if (Object.keys(draft).length) layout.cfgDraft[id] = draft;
      else delete layout.cfgDraft[id];
    }
  }
}

/** Pages to show: deployed (minus deleted) plus builder-made ones, with draft titles and order. */
export function pageList() {
  if (!layout.active) return ui.pages;
  const deployed = ui.pages.filter((p) => !layout.deletedPages[p.id]);
  const made = Object.values(layout.createdPages).filter((p) => !ui.pages.some((d) => d.id === p.id));
  return [...deployed, ...made]
    .map((p) => ({ ...p, title: pageGeom(p).title, order: pageGeom(p).order, icon: pageGeom(p).icon }))
    .sort((a, b) => a.order - b.order);
}

/** Widgets of a page in edit mode: deployed + created, minus deleted, following draft page moves. */
export function pageWidgets(pageId) {
  const deployed = Object.values(ui.widgets)
    .filter((w) => !layout.deleted[w.id] && geom(w).page === pageId)
    .map((w) => (layout.cfgDraft[w.id] ? { ...w, props: propsOf(w) } : w));
  const made = Object.values(layout.created)
    .filter((c) => !ui.widgets[c.id] && !layout.deleted[c.id] && geom(c).page === pageId)
    .map((c) => ({
      ...c,
      ...(layout.draft[c.id] ?? {}),
      props: bound(c.applied ? drafted(c, c.props) : c.props, pageId),
      pending: true,
    }));
  return [...deployed, ...made];
}

const pick = (g) => ({
  width: g.width,
  height: g.height,
  order: g.order,
  col: g.col ?? null,
  row: g.row ?? null,
  region: g.region ?? 'main',
  page: g.page,
  // per-device layout (#105)
  hideOn: [...(g.hideOn ?? [])],
  phoneOrder: g.phoneOrder ?? null,
  phoneHeight: g.phoneHeight ?? null,
});
const pickPage = (p) => ({
  layout: p.layout ?? 'grid',
  regions: clone(p.regions ?? {}),
  fit: !!p.fit,
  fullWidth: !!p.fullWidth,
  replay: !!p.replay,
  startHidden: !!p.startHidden,
  title: p.title ?? 'Page',
  order: Number(p.order) || 0,
  icon: p.icon ?? '',
});
const pickApp = (a) => ({
  nav: a.nav === 'tabs' || !a.nav ? 'topbar' : a.nav,
  kioskDefault: !!a.kioskDefault,
  title: a.title ?? 'tessera',
  theme: a.theme ?? 'dark',
  accent: cleanAccent(a.accent), // as the runtime serves it: a node may hold '#abc' or ' #ABC '
  ...pickBrand(a),
  ...pickDesign(a),
  ...gridOf(a),
  tabletCols: Number(a.tabletCols) || 0,
  phoneCols: Number(a.phoneCols) || 4,
  lang: a.lang ?? '',
});
const SNAP = ['draft', 'pageDraft', 'appDraft', 'cfgDraft', 'created', 'deleted', 'createdPages', 'deletedPages'];
const snapshot = () => Object.fromEntries(SNAP.map((k) => [k, clone(layout[k])]));

// ------------------------------------------------------------ sync with deployed state
/** Seed drafts from deployed widgets and pages; drop builder entries the deploy made real. */
let lastSnapshot = null;
export function syncFromWidgets() {
  registerExtensions(ui.ext);
  // a new snapshot from the runtime (after a deploy): what was applied is live now
  if (ui.widgets !== lastSnapshot) {
    if (lastSnapshot) layout.undeployed = false;
    lastSnapshot = ui.widgets;
  }
  for (const id of Object.keys(layout.created)) if (ui.widgets[id]) delete layout.created[id];
  for (const id of Object.keys(layout.createdPages))
    if (ui.pages.some((p) => p.id === id)) delete layout.createdPages[id];
  for (const [id, s] of Object.entries(layout.deleted))
    if (s === 'applied' && !ui.widgets[id]) delete layout.deleted[id];
  for (const [id, s] of Object.entries(layout.deletedPages))
    if (s === 'applied' && !ui.pages.some((p) => p.id === id)) delete layout.deletedPages[id];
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

// ------------------------------------------------------------ history
/** Start a gesture: remember the drafts so it can be undone as one step. */
export function begin(id) {
  const evicted = hist.begin(layout, snapshot());
  layout.dragging = id;
  return evicted;
}

export function end() {
  layout.dragging = null;
  hist.end(layout, snapshot(), same);
}

function step(id, fn) {
  const evicted = begin(id);
  try {
    fn();
  } catch (error) {
    layout.dragging = null; // a failed gesture leaves no half step: put the drafts back, drop its snapshot, keep the oldest undo
    restore(hist.abort(layout, evicted));
    throw error;
  }
  end();
}

/** Put a snapshot back, keeping what the editor already applied. */
function restore(snap) {
  const applied = Object.fromEntries(Object.entries(layout.created).filter(([, c]) => c.applied));
  const appliedPages = Object.fromEntries(Object.entries(layout.createdPages).filter(([, p]) => p.applied));
  for (const k of SNAP) layout[k] = snap[k];
  layout.created = { ...layout.created, ...applied };
  layout.createdPages = { ...layout.createdPages, ...appliedPages };
  layout.selected = layout.selected.filter((id) => layout.draft[id] && !layout.deleted[id]);
}

export function undo() {
  const prev = hist.undo(layout, snapshot());
  if (prev) restore(prev);
}

export function redo() {
  const next = hist.redo(layout, snapshot());
  if (next) restore(next);
}

export function revert() {
  hist.begin(layout, snapshot());
  layout.draft = clone(layout.baseline);
  layout.pageDraft = clone(layout.pageBaseline);
  layout.appDraft = clone(layout.appBaseline);
  layout.cfgDraft = {};
  for (const [id, c] of Object.entries(layout.created)) if (!c.applied) delete layout.created[id];
  for (const [id, p] of Object.entries(layout.createdPages)) if (!p.applied) delete layout.createdPages[id];
  for (const [id, s] of Object.entries(layout.deleted)) if (s === 'pending') delete layout.deleted[id];
  for (const [id, s] of Object.entries(layout.deletedPages)) if (s === 'pending') delete layout.deletedPages[id];
  layout.selected = [];
  hist.end(layout, snapshot(), same);
}

// ------------------------------------------------------------ geometry edits
export function set(id, patch) {
  layout.draft[id] = { ...layout.draft[id], ...patch };
}

export function setPage(id, patch) {
  layout.pageDraft[id] = { ...layout.pageDraft[id], ...patch };
}

/** One-shot page change (template picker, toggles, rename): its own undo step. */
export function changePage(id, patch) {
  step(id, () => {
    if (layout.createdPages[id] && !layout.pageDraft[id]) layout.pageDraft[id] = pickPage(layout.createdPages[id]);
    setPage(id, patch);
  });
}

/** One-shot app change (navigation picker): its own undo step. */
export function changeApp(id, patch) {
  step(`app:${id}`, () => (layout.appDraft[id] = { ...layout.appDraft[id], ...patch }));
}

/** Read the selected dashboard's persisted library; validation precedes every consumer. */
export function userTemplateLibrary() {
  return validateLibrary(layout.appDraft[ui.app?.id]?.userTemplates);
}

// Dashboards whose stored library the editor could not read (S11): kept untouched, never written.
const unreadableLibrary = $state({});

let registeredExt;

/** Why a saved entry cannot be used here ('' when it can): widget types this editor lacks or has disabled (`layout.types` null = not known yet), or content this version rejects. */
export function userTemplateIssue(entry) {
  // The panels' template effects run before App's $effect (syncFromWidgets), so an extension arriving late must be
  // registered here, where `ui.ext` is read inside the reactive derivation. Once per `ui.ext` value: registering clones every entry.
  if (registeredExt !== ui.ext) registerExtensions((registeredExt = ui.ext));
  const missing = new Set();
  for (const item of entry.template.items) {
    const type = item.type === 'template' ? 'text' : item.type; // inert Template source becomes a text marker
    if (!Object.hasOwn(CATALOG, type) || (layout.types != null && !layout.types.includes(type))) missing.add(type);
  }
  // An installed template (#312) says which package has each of its extension widgets
  const modules = new Set(
    [...missing].filter((type) => !Object.hasOwn(CATALOG, type)).map((type) => entry.requires?.[type]),
  );
  modules.delete(undefined);
  if (modules.size) return t('Install {modules} in Node-RED to use it', { modules: [...modules].join(', ') });
  if (missing.size) return t('Widget types unavailable in this editor: {types}', { types: [...missing].join(', ') });
  try {
    validateTemplate(entry.template);
    return '';
  } catch (error) {
    return error.message;
  }
}

export const userTemplateAvailable = (entry) => !userTemplateIssue(entry);

function requireAvailableTemplate(entry) {
  if (!userTemplateAvailable(entry))
    throw new TypeError(t('This template uses a widget unavailable in the current editor'));
}

/** Replace one dashboard's named library as a single undoable app-config edit. */
export function setUserTemplateLibrary(entries) {
  const userTemplates = validateLibrary(entries);
  const id = ui.app?.id;
  if (!id || !layout.appDraft[id]) return false;
  if (unreadableLibrary[id]) {
    notifyUnreadableLibrary();
    return false;
  }
  changeApp(id, { userTemplates });
  return true;
}

/** `setUserTemplateLibrary` that throws when nothing was saved, so callers keep the user's input and say why. */
function saveLibrary(entries) {
  if (!setUserTemplateLibrary(entries))
    throw new Error(
      unreadableLibrary[ui.app?.id] ? unreadableText() : t('The dashboard is not ready: nothing was saved'),
    );
}

/** Add a named template to the library; returns its id. */
export function addUserTemplate(name, template) {
  const id = `template-${Math.random().toString(36).slice(2, 10)}`;
  saveLibrary([...userTemplateLibrary(), { id, name, template }]);
  return id;
}

/** Capture the current page or selection in the portable format used by imports. */
export function captureUserTemplate(pageId, selectedIds = null) {
  const page = pageList().find((p) => p.id === pageId);
  if (!page) throw new TypeError('Unknown page');
  const widgets = pageWidgets(pageId).map((w) => {
    const { sparkline, ...current } = ownProps(w); // runtime samples are state, not portable static configuration
    // A tag binding is not portable, like `topic`. It is dropped twice because it has two sources: here (the widget's props,
    // which hold it when the builder created the widget or the inspector edited it) and in the loop below (the config copy).
    const props = Object.fromEntries(
      Object.entries(current).filter(([key, value]) => value != null && !['tag', 'tags', 'stateTag'].includes(key)),
    );
    const config = { ...(layout.cfgBaseline[w.id] ?? {}), ...(layout.cfgDraft[w.id] ?? {}) };
    const fields = FIELDS[w.type] ?? [];
    for (const field of fields) {
      if (
        !field.config ||
        field.key === 'topic' ||
        field.key === 'tag' ||
        field.key === 'tags' || // an equipment's signal tags are bindings too
        field.key === 'stateTag' ||
        (w.type === 'template' && field.key === 'template')
      )
        continue;
      const configKeyName = configKey(field.key);
      if (Object.prototype.hasOwnProperty.call(config, configKeyName))
        props[propKey(configKeyName)] = config[configKeyName];
      if (field.key === 'payload' && Object.prototype.hasOwnProperty.call(config, 'payloadType'))
        props.payloadType = config.payloadType;
    }
    return { ...w, ...geom(w), props };
  });
  return selectedIds !== null
    ? captureBlock(widgets, selectedIds, grid())
    : capturePage({ layout: layoutOf(pageId), widgets, grid: grid() });
}

/** Insert an already validated portable document with fresh builder ids. */
function insertPortable(doc, pageId, exact = false) {
  const source = instantiateTemplate(doc, () => tempId(), grid()); // converted from the template's grid, as paste does
  const targetLayout = layoutOf(pageId);
  const allowed = regionsOf(targetLayout);
  const mapped = source.map((item) => ({
    ...item,
    region: allowed.includes(item.region) ? item.region : (allowed.find(isGrid) ?? 'main'),
    page: pageId,
  }));
  const order = Math.max(-1, ...pageWidgets(pageId).map((w) => geom(w).order)) + 1;
  if (!exact) {
    for (const region of new Set(mapped.map((item) => item.region))) {
      const group = mapped.filter((item) => item.region === region);
      if (!isGrid(region)) {
        group.forEach((item) => {
          item.col = null;
          item.row = null;
        });
        continue;
      }
      const positions = pasteBlock(
        regionWidgets(pageId, region).map(itemOf),
        group.map((item) => ({ id: item.id, ...item, width: item.width, height: item.height })),
        grid(),
        grid(),
      );
      group.forEach((item) => Object.assign(item, positions[item.id]));
    }
  }
  for (const [i, item] of mapped.entries()) {
    const w = sized(newWidget(item.type, pageId, item.id, item.props));
    layout.created[item.id] = {
      id: item.id,
      type: item.type,
      page: pageId,
      props: item.props,
      state: w.state,
      applied: false,
      ...(item.placeholder ? { templatePlaceholder: true } : {}),
    };
    layout.draft[item.id] = {
      width: item.width,
      height: item.height,
      order: order + i,
      region: item.region,
      page: pageId,
      col: item.col,
      row: item.row,
      hideOn: [...item.hideOn],
      phoneOrder: item.phoneOrder,
      phoneHeight: item.phoneHeight,
    };
    seed(item.id, item.type);
  }
  const ids = mapped.map((item) => item.id);
  settle(pageId, ids);
  layout.selected = ids;
  if (mapped.some((item) => item.placeholder))
    hint(t('Custom template code was not included; replace the empty marker widget'));
  return ids;
}

/** Instantiate a saved page layout; block entries can also be inserted into the current page. */
export function newPageFromUserTemplate(entry) {
  requireAvailableTemplate(entry);
  const doc = parseTemplate(serializeTemplate(entry.template));
  if (doc.kind !== 'page') throw new TypeError('Only page templates create pages');
  let page;
  step(`user-template:${entry.id}`, () => {
    page = addPage(entry.name, '', doc.layout);
    insertPortable(doc, page.id, true);
  });
  return page;
}

export function insertUserTemplate(entry, pageId) {
  requireAvailableTemplate(entry);
  const doc = parseTemplate(serializeTemplate(entry.template));
  if (!pageId) return [];
  let ids;
  step(`user-template:${entry.id}`, () => {
    const takesLayout = doc.kind === 'page' && !pageWidgets(pageId).length; // an empty page also takes the layout (documented)
    if (takesLayout) setPage(pageId, { layout: doc.layout });
    ids = insertPortable(doc, pageId, takesLayout);
  });
  return ids ?? [];
}

export function renameUserTemplate(id, name) {
  const entries = userTemplateLibrary();
  const at = entries.findIndex((entry) => entry.id === id);
  if (at < 0) throw new Error('Unknown template');
  entries[at].name = String(name ?? '').trim();
  saveLibrary(entries);
}

export function deleteUserTemplate(id) {
  saveLibrary(userTemplateLibrary().filter((entry) => entry.id !== id));
}

export function importUserTemplate(json, name) {
  const template = parseTemplate(json);
  const cleanName = String(name ?? '').trim() || (template.kind === 'page' ? t('Imported page') : t('Imported block'));
  return addUserTemplate(cleanName, template);
}

// Structural only: a saved entry is already validated and sanitized, and an unavailable one must still be exportable.
export const exportUserTemplate = (entry) => serializeTemplate(entry.template, true);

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
    if (layout.draft[id] && layout.draft[id].order !== i) layout.draft[id].order = i;
  });
}

// ------------------------------------------------------------ free placement (#73)
const isGrid = (region) => REGIONS[region]?.kind !== 'stack';
const placeable = (w) => CATALOG[w.type]?.placement !== 'none';

/** The page's widgets of one region (as rendered: unknown regions fall back to main), by order. */
function regionWidgets(pageId, region) {
  const tplId = layoutOf(pageId);
  return pageWidgets(pageId)
    .filter((w) => placeable(w) && regionFor(geom(w).region, tplId) === region)
    .sort((a, b) => geom(a).order - geom(b).order);
}
const itemOf = (w) => {
  const g = geom(w);
  return {
    id: w.id,
    col: g.col,
    row: g.row,
    w: g.width,
    h: g.height,
    section: w.type === 'section',
    locked: ownLocked(w.id),
  };
};

// ------------------------------------------------------------ sections (#106)
// A section frames the widgets whose whole rectangle lies inside it (derived, see placement.js `membersOf`);
// the builder moves, copies, sends and deletes them with it. Sections live in grid regions only.
const isSection = (id) => (layout.created[id]?.type ?? ui.widgets[id]?.type) === 'section';

/** The items of the grid region that holds widget `id`, as the drafts have them (none in a stack region). */
function siblings(id) {
  const d = layout.draft[id];
  if (!d?.page) return [];
  const region = regionFor(d.region, layoutOf(d.page));
  return isGrid(region) ? withLocks(regionWidgets(d.page, region).map(itemOf)) : [];
}

// ------------------------------------------------------------ lock (#107)
// `locked` is editor-only node config (default false), edited like any inspector field (`setField`: cfgDraft →
// `changes().config`), so it never reaches the runtime or the browser. A locked widget can't be moved, resized or
// deleted from the canvas; the members of a locked section are locked too (derived, `withLocks`). A section that
// holds a locked widget is frozen as well: moving it would move that widget.
export function ownLocked(id) {
  const c = layout.created[id];
  const v = c && !c.applied ? c.props?.locked : (layout.cfgDraft[id]?.locked ?? layout.cfgBaseline[id]?.locked);
  return v === true;
}

// Which widgets are locked by their section, and which sections hold a locked widget: resolved once per change of
// the drafts (every tile asks), not once per call.
const lockMap = $derived.by(() => {
  const inFrame = new Set();
  const holding = new Set();
  for (const p of pageList())
    for (const region of regionsOf(layoutOf(p.id))) {
      if (!isGrid(region)) continue;
      const items = withLocks(regionWidgets(p.id, region).map(itemOf));
      for (const it of items) if (it.locked) inFrame.add(it.id);
      for (const sec of items)
        if (sec.section && !sec.locked && sec.col != null && sec.row != null)
          if (membersOf(items, sec).some((m) => m.locked)) holding.add(sec.id);
    }
  return { inFrame, holding };
});

/** Locked on its own or by the section that frames it. */
export const isLocked = (id) => ownLocked(id) || lockMap.inFrame.has(id);

/** Can't be moved or resized: locked, or a section that holds a locked widget. */
export const frozen = (id) => isLocked(id) || lockMap.holding.has(id);

/** Whether the node (or the type, for a widget the editor does not have yet) has the `locked` key: extension types may not. */
export function lockable(id) {
  const c = layout.created[id];
  if (c && !c.applied) return !CATALOG[c.type]?.extension;
  const cfg = layout.cfgBaseline[id]; // the editor's config: it has the key when the node type defines it
  return cfg ? 'locked' in cfg : !CATALOG[ui.widgets[id]?.type]?.extension;
}

/** Lock or unlock widgets: one undo step. */
export const setLocked = (ids, on) =>
  step('lock', () =>
    setField(
      ids.filter((id) => lockable(id)),
      'locked',
      on,
    ),
  );

/** A short word on what a gesture skipped, in the toolbar's notice. */
let hintTimer;
export function hint(text) {
  clearTimeout(hintTimer); // a repeated hint lasts 3.5 s from the last one
  layout.notice = text;
  // only its own text: a notice set meanwhile by something else (Apply) is left alone
  hintTimer = setTimeout(() => layout.notice === text && (layout.notice = ''), 3500);
}
export const lockedHint = () => t('Locked: unlock it to move, resize or delete it (right-click → Unlock)');

/** Whether the drafts put one of `ids` on a locked item (or into a locked section): that position is refused. */
export const landsOnLocked = (ids) => !!ids.length && hitsLocked(siblings(ids[0]), ids);

/** Run `fn` (it moves or resizes `ids` and settles the page); a result on a locked item is put back. Returns whether it stayed. */
function keepOff(pageId, ids, fn) {
  const before = Object.fromEntries(pageWidgets(pageId).map((w) => [w.id, { ...layout.draft[w.id] }]));
  fn();
  if (!landsOnLocked(ids)) return true;
  for (const [id, d] of Object.entries(before)) layout.draft[id] = d;
  hint(t('A locked widget is in the way'));
  return false;
}

/** Ids of the widgets inside section `id` (none for any other widget, or a section without a cell). */
export function membersIn(id) {
  if (!isSection(id)) return [];
  const items = siblings(id);
  const sec = items.find((it) => it.id === id);
  return sec && sec.col != null && sec.row != null ? membersOf(items, sec).map((m) => m.id) : [];
}

/** The width and height a section can take: never less than its members need (growing leaves them in place). */
export function keepMembers(id, size) {
  const kids = membersIn(id);
  if (!kids.length) return size;
  const items = siblings(id);
  const sec = items.find((it) => it.id === id);
  const r = clampSection(
    items.filter((it) => kids.includes(it.id)),
    { col: sec.col, row: sec.row, w: size.width ?? sec.w, h: size.height ?? sec.h },
  );
  return { width: r.w, height: r.h };
}

/**
 * Put a widget in a cell (and region): the members of a section follow it by the same offset.
 * `patch` has `col` and `row`. Returns the ids that moved with it, for settle's `first`.
 */
export function moveTo(id, patch) {
  const d = layout.draft[id];
  const kids = d.col == null || d.row == null ? [] : membersIn(id);
  const cells = Object.fromEntries(kids.map((k) => [k, layout.draft[k]]));
  const region = patch.region !== undefined && patch.region !== (d.region ?? 'main') ? patch.region : null;
  set(id, patch);
  for (const k of kids)
    set(k, {
      col: cells[k].col + patch.col - d.col,
      row: cells[k].row + patch.row - d.row,
      ...(region ? { region, phoneOrder: null } : {}),
    });
  return kids;
}
function place(id, col, row) {
  const d = layout.draft[id];
  if (d && (d.col !== col || d.row !== row)) layout.draft[id] = { ...d, col, row };
}

/**
 * Every grid widget of the page gets a cell: those without one (pages made
 * before #73) where auto-flow shows them now, so nothing moves. Overlaps are
 * pushed down; the `first` widgets keep their cells. Stack regions keep no
 * cells. Then `order` follows the reading order (phones, stacks, tools).
 */
export function settle(pageId, first = []) {
  if (!pageId) return;
  const ids = [];
  for (const region of regionsOf(layoutOf(pageId))) {
    const ws = regionWidgets(pageId, region);
    if (!isGrid(region)) {
      for (const w of ws) {
        place(w.id, null, null);
        ids.push(w.id);
      }
      continue;
    }
    const cols = grid().cols;
    const placed = resolve(withLocks(autoPlace(ws.map(itemOf), cols)), first, cols);
    for (const it of readingOrder(placed)) {
      place(it.id, it.col, it.row);
      ids.push(it.id);
    }
  }
  reorder(ids);
}

/** New widgets of a page (template, moved in): below everything in their region, keeping their own arrangement. */
export function append(pageId, newIds) {
  const tplId = layoutOf(pageId);
  for (const id of newIds) place(id, null, null);
  for (const region of regionsOf(tplId)) {
    if (!isGrid(region)) continue;
    const ws = regionWidgets(pageId, region);
    const fresh = ws.filter((w) => newIds.includes(w.id));
    if (!fresh.length) continue;
    const top = bottom(ws.filter((w) => !newIds.includes(w.id)).map(itemOf));
    for (const it of autoPlace(fresh.map(itemOf), grid().cols)) place(it.id, it.col, it.row + top);
  }
  settle(pageId);
}

/**
 * Change the dashboard grid (#74): every widget's size and cell, and every
 * region's minimum height, are converted so pages keep their look. One undo step.
 */
export function changeGrid(appId, next) {
  const from = grid();
  const to = { ...cleanGrid(next.gridCols ?? from.cols, next.rowHeight ?? from.rowHeight), gap: from.gap }; // a gap change needs no conversion: changeApp
  if (!appId || (to.cols === from.cols && to.rowHeight === from.rowHeight)) return;
  step(`grid:${appId}`, () => {
    const pages = pageList();
    for (const p of pages) settle(p.id); // cells in the old grid first (pages made before #73)
    for (const p of pages) {
      for (const w of pageWidgets(p.id)) {
        if (!placeable(w)) continue;
        const g = geom(w);
        const c = convert({ width: g.width, height: g.height, col: g.col, row: g.row }, from, to);
        set(w.id, {
          width: c.width,
          height: c.height,
          col: c.col,
          row: c.row,
          ...(g.phoneHeight ? { phoneHeight: rowsIn(g.phoneHeight, from, to) } : {}),
        });
      }
      for (const [region, r] of Object.entries(layout.pageDraft[p.id]?.regions ?? {}))
        if (r.minRows) setRegion(p.id, region, { minRows: rowsIn(r.minRows, from, to) });
    }
    layout.appDraft[appId] = { ...layout.appDraft[appId], gridCols: to.cols, rowHeight: to.rowHeight };
    for (const p of pages) settle(p.id); // rounding may make neighbours meet
  });
}

/** Arrow keys: move one grid widget by a cell (what it lands on is pushed down). */
export function nudge(id, dc, dr) {
  const d = layout.draft[id];
  if (!d?.page || !isGrid(regionFor(d.region, layoutOf(d.page)))) return;
  if (frozen(id)) return hint(lockedHint());
  step(`nudge:${id}`, () => {
    settle(d.page);
    const g = layout.draft[id];
    const col = Math.max(0, Math.min(grid().cols - g.width, g.col + dc));
    const row = Math.max(0, g.row + dr);
    keepOff(d.page, [id, ...membersIn(id)], () => settle(d.page, [id, ...moveTo(id, { col, row })]));
  });
}

/** Size or cell from the inspector: keep the widget inside the grid and push what it now covers. */
export function resizeTo(ids, patch) {
  if (ids.some(frozen)) hint(lockedHint());
  step('resize', () => {
    for (const id of ids.filter((id) => !frozen(id))) {
      const d = layout.draft[id];
      if (!d) continue;
      if (d.page) settle(d.page);
      const g = layout.draft[id];
      const next = { ...patch };
      const width = next.width ?? g.width;
      const col = next.col ?? g.col;
      if (col != null) next.col = Math.max(0, Math.min(col, grid().cols - width));
      if (next.row != null) next.row = Math.max(0, next.row);
      const go = () => {
        let kids = [];
        if (isSection(id)) {
          // a new cell moves the section with its members; a new size can't leave them out
          const { col, row, ...size } = next;
          if (col != null || row != null) kids = moveTo(id, { col: col ?? g.col, row: row ?? g.row });
          if (size.width != null || size.height != null) set(id, keepMembers(id, size));
        } else set(id, next);
        if (d.page) settle(d.page, [id, ...kids]);
      };
      if (d.page) keepOff(d.page, [id, ...membersIn(id)], go);
      else go();
    }
  });
}

// ------------------------------------------------------------ align, distribute, match size (#102)
/** The grid region that holds all of `ids` (2+ widgets of one page), or null: the multi-selection tools need it. */
export function arrangeRegion(ids) {
  const pageId = layout.draft[ids[0]]?.page;
  if (ids.length < 2 || !pageId) return null;
  const region = regionFor(layout.draft[ids[0]].region, layoutOf(pageId));
  if (!isGrid(region)) return null;
  const there = regionWidgets(pageId, region).map((w) => w.id);
  return ids.every((id) => there.includes(id)) ? region : null;
}

/** One undo step: `fn(items, cols)` returns the selection's new cells/sizes; overlaps are then pushed down, as usual. */
function arrange(name, ids, fn) {
  if (!arrangeRegion(ids)) return;
  const pageId = layout.draft[ids[0]].page;
  step(name, () => {
    settle(pageId); // cells for widgets without one (pages made before #73)
    const all = siblings(ids[0]);
    const picked = ids.map((id) => all.find((it) => it.id === id)).filter(Boolean); // ids of another region are not arranged
    if (picked.length < 2) return;
    // locked items stay where they are but still count (align to a locked widget, match its size)
    const out = fn(picked, grid().cols).filter((it) => !frozen(it.id));
    if (out.length < picked.length) hint(lockedHint());
    if (!out.length) return;
    // the members of the sections that move follow them; a section that shrinks (match size) keeps them inside
    const follow = carry(all, Object.fromEntries(out.map((it) => [it.id, { col: it.col, row: it.row }])));
    const now = new Map([...out, ...follow].map((it) => [it.id, it]));
    for (const k of follow) set(k.id, { col: k.col, row: k.row });
    for (const it of out) {
      const sec = all.find((a) => a.id === it.id);
      const members = sec.section ? membersOf(all, sec).map((m) => ({ ...m, ...now.get(m.id) })) : [];
      const r = clampSection(members, { col: it.col, row: it.row, w: it.w, h: it.h });
      set(it.id, { col: r.col, row: r.row, width: r.w, height: r.h });
    }
    keepOff(pageId, [...out.map((it) => it.id), ...follow.map((k) => k.id)], () =>
      settle(pageId, [...keepers(out), ...follow.map((k) => k.id)]),
    );
  });
}

/** how: 'left' | 'right' | 'hcenter' | 'top' | 'bottom' | 'vcenter' (to the selection's bounding box). */
export const alignTo = (ids, how) => arrange('align', ids, (items) => align(items, how));
/** axis: 'x' | 'y' (3+ widgets). */
export const distributeTo = (ids, axis) => arrange('distribute', ids, (items, cols) => distribute(items, axis, cols));
/** dim: 'width' | 'height' | 'both', to the first selected widget (`ids[0]`). */
export const matchTo = (ids, dim) => arrange('match', ids, (items, cols) => matchSize(items, dim, ids[0], cols));

/**
 * Move widgets to another page: below everything in that page's main grid. A section takes its members
 * along and keeps their arrangement. No undo step of its own (the caller's gesture is one).
 */
export function sendToPage(ids, pageId) {
  const blocks = ids.filter(isSection).map((id) => ({ id, kids: membersIn(id) }));
  const inBlock = new Set(blocks.flatMap((b) => [b.id, ...b.kids]));
  // every template has `main`, a grid region; the first grid region stands in should that ever change
  const tplRegions = regionsOf(layoutOf(pageId));
  const region = tplRegions.includes('main') && isGrid('main') ? 'main' : (tplRegions.find(isGrid) ?? 'main');
  const to = (id, order) => set(id, { page: pageId, region, order, phoneOrder: null });
  let last = Math.max(-1, ...pageWidgets(pageId).map((w) => geom(w).order));
  const loose = ids.filter((id) => !inBlock.has(id));
  loose.forEach((id) => to(id, ++last));
  append(pageId, loose);
  for (const { id, kids } of blocks) {
    const sec = layout.draft[id];
    const top = bottom(regionWidgets(pageId, region).map(itemOf));
    for (const k of kids) set(k, { row: top + layout.draft[k].row - sec.row });
    set(id, { row: top });
    for (const b of [id, ...kids]) to(b, ++last);
  }
  settle(pageId);
}

export function moveToPage(ids, pageId) {
  const free = ids.filter((id) => !frozen(id));
  if (free.length < ids.length) hint(lockedHint());
  if (!free.length) return;
  step(`move:${pageId}`, () => sendToPage(free, pageId));
  layout.selected = [];
}

// ------------------------------------------------------------ reorder from the layers tree (#107)
/**
 * Drop or Alt+arrow in the layers tree: widget `id` goes to `plan.region`, inside the frame of section `plan.section` (null:
 * loose), before the sibling `plan.before` (null: at the end); see `dropPlan` in layers.js. One undo step; a refusal leaves
 * the drafts as they were and says why.
 * - Grid region: the widget takes the cell of the sibling it goes before (below everything, or the first free slot of the
 *   frame, when it goes last) and settles like a canvas drag onto that cell: the others yield, a section carries its members
 *   (`moveTo`), free placement is kept (no cell is cleared).
 * - Stack region: `order` is rewritten (`reorder`), as the canvas does there; the cell goes with `settle`.
 */
export function dropLayer(id, plan) {
  const d = layout.draft[id];
  if (!d?.page) return;
  if (frozen(id)) return hint(lockedHint());
  if (isSection(id) && !isGrid(plan.region)) return hint(t('Sections go in grid regions'));
  const pageId = d.page;
  const tplId = layoutOf(pageId);
  step('layers', () => {
    settle(pageId); // cells for widgets without one (pages made before #73)
    const saved = Object.fromEntries(pageWidgets(pageId).map((w) => [w.id, { ...layout.draft[w.id] }]));
    const back = () => Object.entries(saved).forEach(([k, v]) => (layout.draft[k] = v));
    const moved = regionFor(layout.draft[id].region, tplId) !== plan.region;

    if (!isGrid(plan.region)) {
      const regions = regionsOf(tplId);
      const ids = regions.flatMap((r) => regionWidgets(pageId, r).map((w) => w.id)).filter((x) => x !== id);
      let at = plan.before ? ids.indexOf(plan.before) : -1;
      if (at < 0) {
        // the end of the region: after the last widget of it and of the regions before
        const upto = regions.slice(0, regions.indexOf(plan.region) + 1);
        at = upto.flatMap((r) => regionWidgets(pageId, r).map((w) => w.id)).filter((x) => x !== id).length;
      }
      ids.splice(at, 0, id);
      if (moved) set(id, { region: plan.region, phoneOrder: null }); // the phone position was in the old region
      reorder(ids);
      return settle(pageId);
    }

    const kids = membersIn(id);
    const me = itemOf(pageWidgets(pageId).find((w) => w.id === id));
    const cell = cellFor(regionWidgets(pageId, plan.region).map(itemOf), me, plan, grid().cols, kids);
    if (!cell) return hint(t('It does not fit inside that section'));
    const frame = plan.section ? membersIn(plan.section) : [];
    let carried = [];
    const stayed = keepOff(pageId, [id, ...kids], () => {
      carried = moveTo(id, { region: plan.region, ...cell, ...(moved ? { phoneOrder: null } : {}) });
      settle(pageId, [id, ...carried]);
    });
    // a position inside a locked section would lock the widget (landsOnLocked sees it as locked already): refused too
    if (stayed && isLocked(id)) {
      back();
      return hint(t('A locked widget is in the way'));
    }
    // into a frame: it has to end up inside, and what was inside has to stay there (the others yield to it)
    if (stayed && plan.section) {
      const now = membersIn(plan.section);
      if (!now.includes(id) || !frame.every((m) => now.includes(m))) {
        back();
        hint(t('It does not fit inside that section'));
      }
    }
  });
}

// ------------------------------------------------------------ selection
export function select(id, additive = false) {
  if (!additive) layout.selected = [id];
  else if (layout.selected.includes(id)) layout.selected = layout.selected.filter((x) => x !== id);
  else layout.selected = [...layout.selected, id];
}

export function clearSelection() {
  layout.selected = [];
}

// ------------------------------------------------------------ hide in editor (#107)
/** Widgets the author hid on the edit canvas to reach what is underneath. Builder-local view state: not in the drafts, undo
 * history or Apply, never sent to the editor or the runtime, and empty again after a reload. */
const hiddenIds = $state({}); // id -> true (a record, not a SvelteSet: that grew the core chunk by about 35 bytes)
export const isEditorHidden = (id) => hiddenIds[id] === true;

export function toggleHidden(id) {
  if (hiddenIds[id]) delete hiddenIds[id];
  else hiddenIds[id] = true;
}

// ------------------------------------------------------------ create / duplicate / delete widgets
const tempId = () => `new-${Math.random().toString(36).slice(2, 10)}`;

/** Sample chart data for previews (template series names when given). */
function seed(id, type, spec) {
  if (typeof CATALOG[type]?.series !== 'function') return; // the widgets that read their points by id
  seedSeries(id, type === 'chart' && spec?.series ? seriesFor(spec) : CATALOG[type].series());
}

/** A new widget's catalog size (written for the 12-column, 104 px grid) in the dashboard's grid. */
function sized(w) {
  const [width, height] = sizeIn([w.width, w.height], grid());
  return { ...w, width, height };
}

/** Palette drop: add a preview widget to a page (one undo step, started here). `props` override its defaults
 * (the Tags panel binds the widget to its tag this way). */
export function createWidget(type, pageId, props = {}) {
  const id = tempId();
  begin(id);
  // #461: on a page with instances an alarm list is of the machine shown; an empty field takes those of all of them
  const own = ['alarms', 'audio'].includes(type) && pageOf(pageId)?.instances?.length;
  const w = sized(newWidget(type, pageId, id, { props: own ? { prefix: '~/', ...props } : props }));
  layout.created[id] = { id, type, page: pageId, props: w.props, state: w.state, applied: false };
  // no cell yet: the palette drag places it under the pointer
  layout.draft[id] = {
    width: w.width,
    height: w.height,
    order: w.order,
    region: w.region,
    page: pageId,
    col: null,
    row: null,
  };
  seed(id, type);
  return id;
}

/** The palette from the keyboard (#97), where nothing is dragged: the widget goes below everything and is selected. */
export function addWidget(type, pageId, props) {
  const id = createWidget(type, pageId, props);
  append(pageId, [id]);
  end();
  layout.selected = [id];
  return id;
}

/** Page-less widgets (notifications): added from the palette with a click, listed under Feedback. */
export function createFeedback(type) {
  const id = tempId();
  step(id, () => {
    const props = structuredClone(CATALOG[type].props);
    layout.created[id] = { id, type, page: '', props, state: null, applied: false };
  });
  layout.selected = [id];
  return id;
}

/** Page-less widgets in the editor or the builder (not deleted), for the Feedback list and the inspector. */
export function feedbackWidgets() {
  return Object.values(layout.created)
    .filter((c) => CATALOG[c.type]?.placement === 'none' && !layout.deleted[c.id])
    .map((c) => ({ ...c, props: c.applied ? propsOf(c) : c.props, pending: !c.applied }));
}

/** Abort a palette drag that never reached the page. */
export function cancelCreate(id) {
  if (!layout.created[id] || layout.created[id].applied) return;
  delete layout.created[id];
  delete layout.draft[id];
  layout.history.pop();
  layout.dragging = null;
}

/** Discard a widget that only exists in the builder (× on its chip). */
export function discardCreated(id) {
  if (!layout.created[id] || layout.created[id].applied) return;
  if (isLocked(id)) return hint(lockedHint());
  step(id, () => {
    delete layout.created[id];
    delete layout.draft[id];
  });
  layout.selected = layout.selected.filter((x) => x !== id);
}

/** What a copy needs from widget `w`, frozen now (a node copy keeps payload/topic in the editor; a builder-only widget carries its props). */
function source(w) {
  const isNode = !layout.created[w.id] || layout.created[w.id].applied;
  return {
    type: w.type,
    props: { ...clone(ownProps(w)), ...(ownLocked(w.id) ? { locked: true } : {}) }, // a copy of a locked widget is locked
    state: typeof CATALOG[w.type]?.series === 'function' ? null : clone(w.state ?? null),
    copyOf: isNode ? w.id : null,
    // the node's config now: the editor falls back to it when the node is gone by the time of the paste
    snap: isNode ? clone(layout.cfgBaseline[w.id] ?? {}) : null,
    edits: isNode
      ? Object.fromEntries(Object.entries(layout.cfgDraft[w.id] ?? {}).map(([k, v]) => [propKey(k), v]))
      : {},
  };
}

/** A builder-only copy of `src` (see `source`) with geometry `g`. No wires. Returns the temp id. */
function addCopy(src, g) {
  const copy = tempId();
  layout.created[copy] = { id: copy, ...src, page: g.page, applied: false };
  layout.draft[copy] = g;
  seed(copy, src.type);
  return copy;
}

/** Copies right after their originals (Ctrl+D). Node copies keep payload/topic in the editor. */
export function duplicate(ids, widgetsById) {
  const made = [];
  step('duplicate', () => {
    for (const id of ids) if (widgetsById[id] && geom(widgetsById[id]).page) settle(geom(widgetsById[id]).page); // cells first
    const inSection = new Set(ids.flatMap(membersIn)); // copied with their section, not on their own
    for (const id of ids) {
      const w = widgetsById[id];
      if (!w || inSection.has(id)) continue;
      const g = geom(w);
      const copy = addCopy(source(w), { ...g, order: g.order + 0.5 });
      made.push(copy);
      // the first free spot after the original (grid regions); a section and its members go where nothing else is
      if (g.page && isGrid(regionFor(g.region, layoutOf(g.page)))) {
        const o = layout.draft[id];
        const kids = membersIn(id);
        const others = regionWidgets(g.page, regionFor(g.region, layoutOf(g.page)))
          .map(itemOf)
          .filter((x) => x.id !== copy && (w.type === 'section' || !x.section));
        const spot = firstFree(others, o.width, o.height, { row: o.row, col: o.col + o.width }, grid().cols);
        place(copy, spot.col, spot.row);
        for (const k of kids) {
          if (!widgetsById[k]) continue;
          const kg = layout.draft[k];
          made.push(
            addCopy(source(widgetsById[k]), {
              ...kg,
              order: kg.order + 0.5,
              col: kg.col + spot.col - o.col,
              row: kg.row + spot.row - o.row,
            }),
          );
        }
      }
    }
    // renumber each touched page so copies sit right after their originals
    for (const pageId of new Set(made.map((id) => layout.draft[id].page))) {
      const ids = pageWidgets(pageId)
        .sort((a, b) => geom(a).order - geom(b).order)
        .map((w) => w.id);
      reorder(ids);
      settle(pageId);
    }
  });
  layout.selected = made;
}

// ------------------------------------------------------------ copy / paste (#92)
// The builder's own clipboard (not the system one): a reload loses it. It holds frozen copies of the
// widgets, so it survives edits, deletes and Apply (temp ids change then) of the originals.
let clipboard = null; // { grid, items: [{ src, g }] }

/** Cells of the page's grid widgets as they are shown now (auto-flow for those without one), without touching the draft. */
function cellsOf(pageId) {
  const cells = {};
  for (const region of regionsOf(layoutOf(pageId)))
    if (isGrid(region))
      for (const it of autoPlace(regionWidgets(pageId, region).map(itemOf), grid().cols)) cells[it.id] = it;
  return cells;
}

/** Whether Ctrl+V has something to paste. */
export const canPaste = () => !!clipboard;

/** Ctrl+C: remember the selection (widgets of one page). Returns how many widgets were copied. */
export function copy(ids, widgetsById) {
  // a section is copied with the widgets inside it
  const ws = [...new Set(ids.flatMap((id) => [id, ...membersIn(id)]))]
    .map((id) => widgetsById[id])
    .filter((w) => w && placeable(w));
  if (!ws.length) return 0;
  const cells = cellsOf(geom(ws[0]).page);
  clipboard = {
    grid: grid(),
    items: ws.map((w) => {
      const g = geom(w);
      const c = cells[w.id];
      return { src: source(w), g: { ...g, col: c ? c.col : null, row: c ? c.row : null, width: c ? c.w : g.width } };
    }),
  };
  return ws.length;
}

/**
 * Ctrl+V: the copied block on `pageId`, in the same regions (main when the page's layout lacks one),
 * at the first free spot that fits it, converted when the dashboard's grid changed since the copy.
 * No wires. One undo step; the copies become the selection.
 */
export function paste(pageId) {
  if (!clipboard || !pageId) return [];
  const made = [];
  step('paste', () => {
    settle(pageId); // cells for what is already there, so nothing is placed over it
    const tplId = layoutOf(pageId);
    let order = Math.max(-1, ...pageWidgets(pageId).map((w) => geom(w).order)) + 1;
    const byRegion = {};
    for (const it of clipboard.items) (byRegion[regionFor(it.g.region, tplId)] ??= []).push(it);
    for (const [region, items] of Object.entries(byRegion)) {
      const there = regionWidgets(pageId, region).map(itemOf);
      const spots = pasteBlock(
        isGrid(region) ? there : [],
        items.map((it, i) => ({ id: i, ...it.g })),
        clipboard.grid,
        grid(),
      );
      items.forEach((it, i) => {
        const g = spots[i];
        made.push(
          addCopy(it.src, {
            width: g.width,
            height: g.height,
            order: order++,
            region,
            page: pageId,
            col: isGrid(region) ? g.col : null,
            row: isGrid(region) ? g.row : null,
            // per-device layout (#105): hidden devices and phone rows come along, the phone position (a place in the old page) does not
            hideOn: [...(it.g.hideOn ?? [])],
            phoneOrder: null,
            phoneHeight: rowsIn(it.g.phoneHeight ?? null, clipboard.grid, grid()),
          }),
        );
      });
    }
    settle(pageId, made);
  });
  layout.selected = made;
  return made;
}

// ------------------------------------------------------------ copy / paste style (#103)
let styleClip = null; // { style: { key: value } } of the last widget whose style was copied

/** Ctrl+Alt+C: remember the style (visual props, see `style` in the catalog) of widget `w`. Returns how many props it has. */
export function copyStyle(w) {
  if (!w) return 0;
  styleClip = { style: pickStyle(w.type, (k) => fieldValue(w, k)) };
  return Object.keys(styleClip.style).length;
}

/** Whether there is a copied style that some of `ids` can take (the context menu disables Paste style otherwise). */
export const canPasteStyle = (ids, widgetsById) =>
  !!styleClip &&
  ids.some((id) => widgetsById[id] && Object.keys(styleFor(widgetsById[id].type, styleClip.style)).length);

/** Ctrl+Alt+V: apply the copied style to widgets, each taking only the keys its type has. One undo step. */
export function pasteStyle(ids, widgetsById) {
  if (!styleClip) return;
  step('style', () => {
    for (const id of ids) {
      const w = widgetsById[id];
      if (!w) continue;
      for (const [k, v] of Object.entries(styleFor(w.type, styleClip.style))) setField([id], k, v);
    }
  });
}

/** Hide the widgets on a device (`'phone'` | `'tablet'`) or show them again (#105). One undo step. */
export function setHidden(ids, device, on) {
  step('hide', () => {
    for (const id of ids) {
      const hideOn = layout.draft[id]?.hideOn ?? [];
      if (layout.draft[id]) set(id, { hideOn: DEVICES.filter((d) => (d === device ? on : hideOn.includes(d))) });
    }
  });
}

// ------------------------------------------------------------ inline editing (#100)
/** Enter / double-click: edit in place `key` of widget `w` (its first inline key if it doesn't list `key`). */
export function startInline(w, key) {
  const k = inlineKey(w.type, key);
  if (k) layout.inline = { id: w.id, key: k };
}

/** Leave the editor without saving (Esc). */
export const stopInline = () => (layout.inline = null);

/** Enter / blur: save what the editor holds through `setField`, like the inspector. One undo step; none if nothing changes. */
export function commitInline(w, key, raw) {
  const value = inlineValue(w.type, key, raw, fieldValue(w, key));
  layout.inline = null;
  if (value !== undefined) step(w.id, () => setField([w.id], key, value));
}

/** Delete widgets (asks first when a node has wires in the editor, and always for a section). */
export function requestDelete(ids, names) {
  const free = ids.filter((id) => !isLocked(id));
  if (free.length < ids.length) hint(lockedHint());
  names = names?.filter((_, i) => !isLocked(ids[i]));
  ids = free;
  if (!ids.length) return;
  const sections = ids.filter(isSection);
  const wired = (list) => list.filter((id) => layout.wired[id] && !layout.created[id]).length;
  // a section always asks (#106): keep the widgets it frames (those not selected too) or delete them with it
  if (sections.length) {
    // a locked widget inside an unlocked section stays: it is not offered for deletion
    const members = [...new Set(sections.flatMap(membersIn))].filter((id) => !ids.includes(id) && !isLocked(id));
    layout.confirm = { ids, names, sections, members, wired: wired(ids), wiredMembers: wired(members) };
  } else if (wired(ids)) layout.confirm = { ids, names };
  else deleteWidgets(ids);
}

export function deleteWidgets(ids) {
  step('delete', () => {
    for (const id of ids) {
      if (layout.created[id] && !layout.created[id].applied) {
        delete layout.created[id];
        delete layout.draft[id];
      } else layout.deleted[id] = 'pending';
    }
  });
  layout.selected = [];
  layout.confirm = null;
}

// ------------------------------------------------------------ pages
const slug = (s) =>
  String(s)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'page';

function addPage(title, icon = '', pageLayout = 'grid') {
  const pages = pageList();
  let path = slug(title);
  for (let n = 2; pages.some((p) => p.path === path); n++) path = `${slug(title)}-${n}`;
  const id = tempId();
  const order = Math.max(-1, ...pages.map((p) => p.order)) + 1;
  layout.createdPages[id] = { id, title, path, order, icon, layout: pageLayout, regions: {}, applied: false };
  layout.pageDraft[id] = pickPage(layout.createdPages[id]);
  return layout.createdPages[id];
}

export function createPage(title) {
  let page;
  step('page', () => (page = addPage(title)));
  return page;
}

// ------------------------------------------------------------ page templates
function layoutOf(pageId) {
  return (
    layout.pageDraft[pageId]?.layout ??
    ui.pages.find((p) => p.id === pageId)?.layout ??
    layout.createdPages[pageId]?.layout ??
    'grid'
  );
}

function addTemplateWidgets(tpl, pageId) {
  const regions = regionsOf(layoutOf(pageId));
  let order = Math.max(-1, ...pageWidgets(pageId).map((w) => geom(w).order)) + 1;
  const ids = [];
  for (const spec of tpl.widgets) {
    const id = tempId();
    const w = sized(newWidget(spec.type, pageId, id, spec));
    const chart = spec.series ? { series: spec.series, bases: spec.bases } : null;
    layout.created[id] = {
      id,
      type: spec.type,
      page: pageId,
      props: w.props,
      state: w.state,
      applied: false,
      spec: chart,
    };
    layout.draft[id] = {
      width: w.width,
      height: w.height,
      order: order++,
      region: regions.includes(w.region) ? w.region : 'main',
      page: pageId,
    };
    seed(id, spec.type, chart);
    ids.push(id);
  }
  settle(pageId); // existing widgets first (pages made before free placement)
  append(pageId, ids);
  return ids;
}

/** Drop a template on a page: an empty page also takes the template's layout. */
export function applyTemplate(tpl, pageId) {
  const empty = !pageWidgets(pageId).length;
  step(`template:${tpl.id}`, () => {
    if (empty) {
      if (!layout.pageDraft[pageId])
        layout.pageDraft[pageId] = pickPage(layout.createdPages[pageId] ?? { title: 'Page' });
      setPage(pageId, { layout: tpl.layout });
    }
    layout.selected = addTemplateWidgets(tpl, pageId);
  });
}

/** A new page built from a template (one undo step). */
export function newPageFromTemplate(tpl) {
  let page;
  step(`template:${tpl.id}`, () => {
    page = addPage(tpl.label, tpl.icon, tpl.layout);
    addTemplateWidgets(tpl, page.id);
  });
  return page;
}

/**
 * Duplicate a page (#92): the page and all its widgets (deployed nodes and builder-only ones), path
 * `<path>-copy`, right after the original in the nav. Copies are unwired and keep their cells.
 * One undo step; returns the new page (null when `id` is unknown).
 */
export function duplicatePage(id) {
  const pages = pageList();
  const src = pages.find((p) => p.id === id);
  if (!src) return null;
  let page;
  step('page-copy', () => {
    const copyId = tempId();
    const g = pageGeom(src);
    page = {
      id: copyId,
      title: `${g.title} (copy)`,
      path: copyPath(
        src.path,
        pages.map((p) => p.path),
      ),
      order: 0,
      icon: g.icon,
      layout: g.layout,
      regions: clone(g.regions),
      // #84: a copy of a page with roles keeps them: it must not open to everyone
      ...(Array.isArray(src.roles) && src.roles.length && { roles: [...src.roles] }),
      ...(src.instances?.length && { instances: clone(src.instances) }), // #461: its widgets bind to `~/` tags
      applied: false,
    };
    layout.createdPages[copyId] = page;
    layout.pageDraft[copyId] = pickPage({
      ...page,
      fit: g.fit,
      fullWidth: g.fullWidth,
      replay: g.replay,
      startHidden: g.startHidden,
    });
    for (const [pid, order] of Object.entries(
      orderAfter(
        pages.map((p) => p.id),
        id,
        copyId,
      ),
    )) {
      if (!layout.pageDraft[pid]) layout.pageDraft[pid] = pickPage(layout.createdPages[pid] ?? { title: 'Page' });
      layout.pageDraft[pid].order = order;
    }
    page.order = layout.pageDraft[copyId].order;
    for (const w of pageWidgets(id)) addCopy(source(w), { ...geom(w), page: copyId });
  });
  return page;
}

/** Swap a page with its neighbour (dir = -1 up, +1 down). */
export function movePage(id, dir) {
  const pages = pageList();
  const i = pages.findIndex((p) => p.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= pages.length) return;
  step('pages', () => {
    const order = pages.map((p) => p.id);
    [order[i], order[j]] = [order[j], order[i]];
    order.forEach((pid, k) => {
      if (!layout.pageDraft[pid]) layout.pageDraft[pid] = pickPage(layout.createdPages[pid] ?? { title: 'Page' });
      layout.pageDraft[pid].order = k;
    });
  });
}

/** Only empty pages can be deleted. Returns false when the page still has widgets. */
export function deletePage(id) {
  if (pageWidgets(id).length) return false;
  step(`page:${id}`, () => {
    if (layout.createdPages[id] && !layout.createdPages[id].applied) {
      delete layout.createdPages[id];
      delete layout.pageDraft[id];
    } else layout.deletedPages[id] = 'pending';
  });
  return true;
}

// ------------------------------------------------------------ changes
/** Everything that differs from the editor. */
export function changes() {
  const widgets = {};
  for (const [id, d] of Object.entries(layout.draft)) {
    const b = layout.baseline[id];
    if (!b || layout.deleted[id]) continue;
    const diff = {};
    for (const k of KEYS) if (d[k] !== undefined && !same(d[k], b[k])) diff[k] = clone(d[k]); // hideOn is an array: postMessage can't clone a state proxy
    if (Object.keys(diff).length) widgets[id] = diff;
  }
  const pages = {};
  for (const [id, d] of Object.entries(layout.pageDraft)) {
    const b = layout.pageBaseline[id];
    if (!b || layout.deletedPages[id]) continue;
    const diff = {};
    for (const k of PAGE_KEYS) if (!same(d[k], b[k])) diff[k] = clone(d[k]);
    if (Object.keys(diff).length) pages[id] = diff;
  }
  const apps = {};
  for (const [id, d] of Object.entries(layout.appDraft)) {
    const b = layout.appBaseline[id];
    if (!b) continue;
    const diff = {};
    for (const k of APP_KEYS)
      if (d[k] !== undefined && !same(d[k], b[k])) diff[k] = k === 'userTemplates' ? clone(d[k]) : d[k];
    if (Object.keys(diff).length) apps[id] = diff;
  }
  const config = {};
  for (const [id, d] of Object.entries(layout.cfgDraft)) {
    if (layout.deleted[id] || !Object.keys(d).length) continue;
    config[id] = clone(d);
  }
  const create = Object.values(layout.created)
    .filter((c) => !c.applied && !layout.deleted[c.id])
    .map((c) => ({
      id: c.id,
      type: c.type,
      props: clone(c.props),
      edits: clone(c.edits ?? {}),
      copyOf: c.copyOf ?? undefined,
      snap: c.copyOf ? clone(c.snap ?? {}) : undefined,
      // page-less widgets (notifications) have no geometry
      ...(layout.draft[c.id] ? pick(layout.draft[c.id]) : { page: '' }),
    }));
  const createPages = Object.values(layout.createdPages)
    .filter((p) => !p.applied)
    .map((p) => ({
      ...clone(p),
      ...clone(layout.pageDraft[p.id] ?? {}),
    }));
  const deleteWidgets = Object.entries(layout.deleted)
    .filter(([, s]) => s === 'pending')
    .map(([id]) => id);
  const deletePages = Object.entries(layout.deletedPages)
    .filter(([, s]) => s === 'pending')
    .map(([id]) => id);
  return { widgets, pages, apps, config, create, createPages, deleteWidgets, deletePages };
}

export function changeCount() {
  const c = changes();
  return (
    Object.keys(c.widgets).length +
    Object.keys(c.pages).length +
    Object.keys(c.apps).length +
    Object.keys(c.config).length +
    c.create.length +
    c.createPages.length +
    c.deleteWidgets.length +
    c.deletePages.length
  );
}

/** Toolbar summary, e.g. "3 new · 1 deleted · 10 changed". */
export function changeSummary() {
  const c = changes();
  const parts = [];
  const made = c.create.length + c.createPages.length;
  const gone = c.deleteWidgets.length + c.deletePages.length;
  const other =
    new Set([...Object.keys(c.widgets), ...Object.keys(c.config)]).size +
    Object.keys(c.pages).length +
    Object.keys(c.apps).length;
  if (made) parts.push(t('{n} new', { n: made }));
  if (gone) parts.push(t('{n} deleted', { n: gone }));
  if (other) parts.push(t('{n} changed', { n: other }));
  return parts.join(' · ');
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
  if (!layout.linked || layout.stale || !changeCount()) return;
  const c = changes();
  post({
    type: 'apply',
    appId: ui.app?.id,
    changes: c.widgets,
    pages: c.pages,
    apps: c.apps,
    config: c.config,
    create: c.create,
    createPages: c.createPages,
    deleteWidgets: c.deleteWidgets,
    deletePages: c.deletePages,
    deploy,
  });
}

// ------------------------------------------------------------ schedules (#296)
// The `tessera-schedule` nodes as the editor has them (its `state.schedules`, sorted by name), and the answer to the
// last `schedules` message (`reply`, read by the dialog's store to clear what was applied). The edits themselves are
// drafts in builder/schedule-request.svelte.js: they leave only through applySchedules().
export const scheduleBase = $state({ items: [], reply: null });
let sentSchedules = [];
let schedulesReplies = 0;

/** Send the changed or new schedules ({ id, name, tag, tz, slots, exceptions }; `new:…` ids create nodes) as one edit. */
export function applySchedules(items, deploy = false) {
  if (!layout.linked || layout.stale || !items.length) return false;
  sentSchedules = clone(items);
  post({ type: 'schedules', appId: ui.app?.id, items: sentSchedules, deploy }); // the copy: a draft's proxies can't be cloned
  return true;
}

function onSchedulesApplied(m) {
  const sent = sentSchedules;
  sentSchedules = [];
  if (m.rejected || !m.count) {
    flash(
      m.rejected
        ? t('Node-RED rejected the schedules: {reason}. Your changes are kept.', {
            reason: String(m.rejected).slice(0, 200),
          })
        : t(
            'The Node-RED editor did not apply any schedule. Reload the editor (F5) and try again; your changes are kept.',
          ),
      8000,
    );
    return;
  }
  const created = m.created ?? {};
  // until the editor's fresh `state` arrives, show what was sent under its real ids
  const items = scheduleBase.items.filter((s) => !sent.some((x) => (created[x.id] ?? x.id) === s.id));
  for (const x of sent) items.push({ ...x, id: created[x.id] ?? x.id });
  scheduleBase.items = items.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  scheduleBase.reply = { n: ++schedulesReplies, created, sent };
  layout.undeployed = true;
  answered(m);
  if (hasBlocked(m)) flash(blockedText(m), 20000, true);
  else
    flash(
      m.deploying
        ? t('Schedules applied and deploying…')
        : t(
            m.count === 1
              ? 'Applied {n} schedule to Node-RED. Deploy to publish.'
              : 'Applied {n} schedules to Node-RED. Deploy to publish.',
            { n: m.count },
          ),
    );
}

/** Talk to the editor again (after it was reloaded) without losing unapplied edits. */
export function relink() {
  layout.relinking = true;
  hello();
}

// `ui.app.id` arrives with the socket's `init`; without it the editor can't pin this window to a dashboard.
let helloFor;
function hello() {
  const id = ui.app?.id;
  helloFor = id;
  if (!id) return;
  post({ type: 'hello', appId: id });
}

const unreadableText = () =>
  t(
    'The saved templates of this dashboard could not be read (a newer version, or edited by hand). They are left untouched in Node-RED and cannot be changed here.',
  );

function notifyUnreadableLibrary() {
  layout.notice = unreadableText();
  setTimeout(() => layout.notice === unreadableText() && (layout.notice = ''), 8000);
}

function onState(m) {
  let libraries;
  try {
    libraries = Object.fromEntries(
      Object.entries(m.apps ?? {}).map(([id, app]) => [id, validateLibrary(app.userTemplates)]),
    );
  } catch {
    layout.linked = false;
    layout.notice = t('Node-RED sent an invalid template library. Reload the editor and try again.');
    return;
  }
  layout.linked = true;
  for (const [id, app] of Object.entries(m.apps ?? {})) {
    if (app.userTemplatesUnreadable === true) unreadableLibrary[id] = true;
    else delete unreadableLibrary[id];
  }
  if (unreadableLibrary[ui.app?.id]) notifyUnreadableLibrary();
  if (Array.isArray(m.types)) layout.types = m.types;
  layout.stale = m.bridge !== BRIDGE;
  if (Array.isArray(m.schedules)) scheduleBase.items = m.schedules;
  if (layout.relinking) {
    // Only refresh what the editor has; the drafts keep the user's pending edits.
    layout.relinking = false;
    for (const [id, g] of Object.entries(m.widgets ?? {})) {
      layout.baseline[id] = pick(g);
      if (g.cfg) layout.cfgBaseline[id] = g.cfg;
      layout.wired[id] = !!g.wired;
    }
    for (const [id, p] of Object.entries(m.pages ?? {})) layout.pageBaseline[id] = pickPage(p);
    for (const [id, a] of Object.entries(m.apps ?? {})) {
      layout.appBaseline[id] = { ...pickApp(a), userTemplates: libraries[id] };
      layout.appDraft[id] ??= clone(layout.appBaseline[id]); // changes() compares draft with baseline key by key
      layout.appDraft[id].userTemplates ??= clone(libraries[id]);
    }
    return;
  }
  // The editor may hold undeployed edits: start from those.
  const inEditor = new Set(Object.keys(m.widgets ?? {}));
  for (const [id, g] of Object.entries(m.widgets ?? {})) {
    layout.baseline[id] = pick(g);
    layout.draft[id] = pick(g);
    if (g.wired) layout.wired[id] = true;
    if (g.cfg) layout.cfgBaseline[id] = g.cfg;
    // created in the editor (e.g. by an earlier builder session) but not deployed yet
    if (!ui.widgets[id] && g.type && CATALOG[g.type]) {
      layout.created[id] = {
        id,
        type: g.type,
        page: g.page,
        props: propsFromConfig(g.type, g.cfg),
        state: CATALOG[g.type].sample(),
        applied: true,
      };
      seed(id, g.type);
    }
  }
  // deployed widgets the editor no longer has: deleted but not deployed yet
  for (const id of Object.keys(ui.widgets)) if (!inEditor.has(id)) layout.deleted[id] = 'applied';
  const pagesInEditor = new Set(Object.keys(m.pages ?? {}));
  for (const [id, p] of Object.entries(m.pages ?? {})) {
    layout.pageBaseline[id] = pickPage(p);
    layout.pageDraft[id] = pickPage(p);
    if (!ui.pages.some((d) => d.id === id)) layout.createdPages[id] = { id, ...p, applied: true };
  }
  for (const p of ui.pages) if (!pagesInEditor.has(p.id)) layout.deletedPages[p.id] = 'applied';
  for (const [id, a] of Object.entries(m.apps ?? {})) {
    layout.appBaseline[id] = { ...pickApp(a), userTemplates: libraries[id] };
    layout.appDraft[id] = { ...pickApp(a), userTemplates: libraries[id] };
  }
  hist.reset(layout);
}

/** The notice that is a warning, not a confirmation: the toolbar shows it as an alert while `layout.notice` is it. */
export const noticeAlert = $state({ text: '' });

/** A notice that clears itself, unless something else replaced it meanwhile. */
let flashTimer; // of the last one: the same text shown again lasts its whole time
function flash(text, ms = 4000, alert = false) {
  clearTimeout(flashTimer);
  layout.notice = text;
  noticeAlert.text = alert ? text : '';
  flashTimer = setTimeout(() => layout.notice === text && (layout.notice = ''), ms);
}

/** What `blocked` nodes (from an `applied` or restore reply) mean: the editor did not deploy and says which nodes. */
export function blockedText(m) {
  const n = m.blockedTotal ?? m.blocked.length;
  const list = m.blocked.map((b) => `${String(b.label).slice(0, 60)} (${String(b.type).slice(0, 40)})`).join(', ');
  const more = n > m.blocked.length ? ` ${t('and {n} more', { n: n - m.blocked.length })}` : '';
  return t(
    n === 1
      ? 'Not deployed: {n} node in the Node-RED editor is not properly configured: {list}. Fix it in the editor (Search for invalid nodes) and deploy.'
      : 'Not deployed: {n} nodes in the Node-RED editor are not properly configured: {list}. Fix them in the editor (Search for invalid nodes) and deploy.',
    { n, list: list + more },
  );
}

// When the editor started a deploy: a confirmation right behind "deploying…" would flash by unread.
let deployingSince = 0;
let deployedTimer; // the confirmation, until it shows
/** The editor answered an apply: a confirmation still waiting is of the deploy before, and would cover this answer. */
function answered(m) {
  clearTimeout(deployedTimer);
  if (m.deploying) deployingSince = Date.now();
}
const hasBlocked = (m) => Array.isArray(m.blocked) && m.blocked.length > 0;

/** The editor's answer to a deploy it started: the builder says "Deployed" only here (or says it was not confirmed). */
function onDeployed(m) {
  if (m.ok) {
    layout.undeployed = false;
    const wait = Math.max(0, 1000 - (Date.now() - deployingSince));
    clearTimeout(deployedTimer);
    deployedTimer = setTimeout(() => flash(t('Deployed to Node-RED.')), wait);
    return;
  }
  layout.undeployed = true;
  flash(
    t(
      'Applied, but {reason}. Check the Node-RED editor tab (an error or a conflict dialog may be waiting) and deploy there.',
      { reason: String(m.reason ?? t('Node-RED did not confirm the deploy')).slice(0, 120) },
    ),
    20000,
    true,
  );
}

function onApplied(m) {
  // Nothing was applied (the editor refused the request, or had nothing to do): the drafts, baselines and undo
  // history are still the user's work. Resetting them here would erase it.
  if (m.rejected || !m.count) {
    // a no-op apply can still deploy the editor's other pending edits (onDeployed says when it did)
    answered(m);
    flash(
      m.rejected
        ? t('Node-RED rejected the changes: {reason}. Your changes are kept.', {
            reason: String(m.rejected).slice(0, 200),
          })
        : hasBlocked(m)
          ? blockedText(m)
          : m.deploying
            ? t(
                'Nothing to apply: the editor already had these changes. It is deploying its pending edits. Your changes are kept.',
              )
            : t(
                'The Node-RED editor did not apply anything. Reload the editor (F5) and try again; your changes are kept.',
              ),
      hasBlocked(m) ? 20000 : 8000,
      hasBlocked(m) && !m.rejected,
    );
    return;
  }
  // temp page ids → page config node ids
  for (const [temp, real] of Object.entries(m.createdPages ?? {})) {
    const p = layout.createdPages[temp];
    if (!p) continue;
    layout.createdPages[real] = { ...p, id: real, applied: true };
    layout.pageDraft[real] = layout.pageDraft[temp];
    delete layout.createdPages[temp];
    delete layout.pageDraft[temp];
    for (const d of Object.values(layout.draft)) if (d.page === temp) d.page = real;
    for (const c of Object.values(layout.created)) if (c.page === temp) c.page = real;
  }
  // temp widget ids → node ids the editor created
  for (const [temp, real] of Object.entries(m.created ?? {})) {
    const c = layout.created[temp];
    if (!c) continue;
    layout.created[real] = { ...c, id: real, applied: true, copyOf: null };
    // the node exists now: from here on its config is read from the baseline (inspector fields, `locked`), as for any node
    layout.cfgBaseline[real] = {
      ...configFromProps(c.props),
      ...(CATALOG[c.type]?.extension ? {} : { locked: c.props?.locked === true }),
    };
    layout.draft[real] = layout.draft[temp];
    if (hiddenIds[temp]) (delete hiddenIds[temp], (hiddenIds[real] = true)); // still hidden under its new id
    delete layout.created[temp];
    delete layout.draft[temp];
    seed(real, c.type, c.spec);
  }
  for (const [id, s] of Object.entries(layout.deleted)) if (s === 'pending') layout.deleted[id] = 'applied';
  for (const [id, s] of Object.entries(layout.deletedPages)) if (s === 'pending') layout.deletedPages[id] = 'applied';
  layout.baseline = clone(layout.draft);
  layout.pageBaseline = clone(layout.pageDraft);
  layout.appBaseline = clone(layout.appDraft);
  for (const [id, d] of Object.entries(layout.cfgDraft))
    layout.cfgBaseline[id] = { ...(layout.cfgBaseline[id] ?? {}), ...d };
  layout.cfgDraft = {};
  layout.selected = [];
  hist.reset(layout); // applied changes are undone from the Node-RED editor now
  layout.undeployed = true; // until the editor reports the deploy (onDeployed) or a snapshot of the live dashboard arrives
  answered(m);
  if (hasBlocked(m)) flash(blockedText(m), 20000, true);
  else
    flash(
      m.deploying
        ? t('Applied and deploying…')
        : t(
            m.count === 1
              ? 'Applied to Node-RED ({n} change). Deploy to publish.'
              : 'Applied to Node-RED ({n} changes). Deploy to publish.',
            { n: m.count },
          ),
    );
}

if (layout.active && hasWindow) {
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || m.source !== 'tessera' || e.origin !== location.origin || e.source !== editor) return;
    if (m.type === 'state') onState(m);
    if (m.type === 'applied') onApplied(m);
    if (m.type === 'schedules-applied') onSchedulesApplied(m);
    if (m.type === 'deployed') onDeployed(m);
    if (m.type === 'media') onMediaReply(m);
    if (m.type === 'tags') onTagsReply(m);
    if (m.type === 'types' && Array.isArray(m.types)) layout.types = m.types;
  });
  // #461: a new connection shows the first instance of each page again
  $effect.root(() => {
    $effect(() => {
      if (ui.clientId) untrack(askAgain);
    });
  });
  // the first hello waits for the app id (it comes with the socket's `init`); not re-sent for the same id
  $effect.root(() => {
    $effect(() => {
      if (ui.app?.id && ui.app.id !== helloFor) {
        // a new app id mid-session: the reply must only refresh baselines, not overwrite the drafts
        if (helloFor && changeCount()) layout.relinking = true;
        hello();
      }
    });
  });
}
