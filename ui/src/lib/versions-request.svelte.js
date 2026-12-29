// The Versions panel's state and its calls (#109, T3). Like the media library (media-request.svelte.js) the builder
// has no admin token: each request is a `versions` message to the editor window that opened it (nodes/tessera.html),
// which makes the authenticated call and answers with the same id. Builder chunk only.

import { ui, seedSeries } from './store.svelte.js';
import { layout } from './edit-state.svelte.js';
import { CATALOG, propsFromConfig } from './catalog.js';
import { TEMPLATES } from './regions.js';
import { t, locale } from './i18n.js';

/** The open dialog: the list, and the version being previewed (`{ id, time, name, model }`) if any. */
export const versions = $state({ open: false, preview: null });

let seq = 0;
const pending = new Map();
const TIMEOUT = 15000;
const NO_EDITOR = () => t('Open the builder from the Node-RED editor (Tessera tab → Edit layout) to see its versions.');
const STALE = () =>
  t('The Node-RED editor is running an older version of Tessera. Reload the editor tab (F5) and reopen the builder.');

export const openVersions = () => Object.assign(versions, { open: true, preview: null });
export const closeVersions = () => Object.assign(versions, { open: false, preview: null });

function send(msg) {
  const editor = typeof window === 'undefined' ? null : window.opener;
  if (!editor || !layout.linked) return Promise.reject(new Error(NO_EDITOR()));
  if (layout.stale) return Promise.reject(new Error(STALE()));
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(t('The Node-RED editor did not answer. Reload it and try again.')));
    }, TIMEOUT);
    pending.set(id, { resolve, reject, timer });
    // appId: the editor only serves a window its own hello pinned to this dashboard (the guard `apply` uses)
    editor.postMessage({ source: 'tessera', type: 'versions', id, appId: ui.app?.id, ...msg }, location.origin);
  });
}

/** The editor's answer to one request. */
export function onVersionsReply(m) {
  const p = pending.get(m.id);
  if (!p) return; // a reply to a request from before a reload, or not ours
  pending.delete(m.id);
  clearTimeout(p.timer);
  if (m.ok) return p.resolve(m.data);
  const err = new Error(m.rejected || m.error || t('The editor refused the request ({status}).', { status: m.status }));
  err.status = Number(m.status) || 0;
  p.reject(err);
}

if (layout.active && typeof window !== 'undefined') {
  // This module is only loaded in the builder, so it listens for its own messages (layout.svelte.js owns the others).
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (m?.source === 'tessera' && m.type === 'versions' && e.origin === location.origin && e.source === window.opener)
      onVersionsReply(m);
  });
}

export const listVersions = () => send({ op: 'list' }); // newest first: [{ id, time, name, counts: { pages, widgets } }]
export const getVersion = (versionId) => send({ op: 'get', versionId }); // + `nodes`
export const nameVersion = (versionId, name) => send({ op: 'name', versionId, name });
/** The editor restores it as one undoable edit and deploys: { changed, recreated, removed, moved, deployed }. */
export const restoreVersion = (versionId) => send({ op: 'restore', versionId });

/** The editor deployed or changed the dashboard: ask for its state again (the reply resets the drafts, as after Apply). */
export function reloadState() {
  if (ui.app?.id) window.opener?.postMessage({ source: 'tessera', type: 'hello', appId: ui.app.id }, location.origin);
}

/** A version's time as the author reads it: local date and time. */
export function formatTime(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString(locale());
}

// ------------------------------------------------------------ preview
// The preview feeds the live renderer (PageView) with the snapshot. Ids get a prefix so that no builder draft of the
// live dashboard (keyed by the real ids) can move or hide anything in it, and the dashboard's events never reach a
// node of the flow; the panel renders it `inert` besides.
const PREFIX = 'version:';
const num = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const bool = (v) => v === true || v === 'true';
const object = (v) => {
  if (typeof v === 'string')
    try {
      v = JSON.parse(v);
    } catch {
      return {};
    }
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
};

/**
 * The pages and widgets of a snapshot (`nodes` of a version) as the renderer takes them, with each widget's catalog
 * sample as its state (a snapshot holds config, not values). `skipped`: widgets of a type this builder cannot draw
 * (an extension that is not loaded). `app`: the base's settings (grid, theme) without its id.
 */
export function previewModel(nodes) {
  const list = Array.isArray(nodes) ? nodes.filter((n) => n && typeof n === 'object') : [];
  const base = list.find((n) => n.type === 'tessera-base');
  const pages = list
    .filter((n) => n.type === 'tessera-page')
    .map((p) => ({
      id: PREFIX + p.id,
      title: p.title || 'Page',
      path: String(p.path || p.id).replace(/^\/+/, ''),
      order: Number(p.order) || 0,
      layout: TEMPLATES[p.layout] ? p.layout : 'grid',
      regions: object(p.regions),
      fit: bool(p.fit),
      fullWidth: bool(p.fullWidth),
      replay: bool(p.replay),
      startHidden: bool(p.startHidden),
      icon: p.uiIcon || '',
    }))
    .sort((a, b) => a.order - b.order);
  const ids = new Set(pages.map((p) => p.id));
  const widgets = [];
  let skipped = 0;
  for (const n of list) {
    if (n.type === 'tessera-base' || n.type === 'tessera-page' || !ids.has(PREFIX + n.page)) continue;
    const type = n.type.replace(/^tessera-/, ''); // the dashboard's widget type (an extension's is its node type)
    const entry = CATALOG[type];
    if (!entry) {
      skipped++;
      continue;
    }
    const id = PREFIX + n.id;
    if (typeof entry.series === 'function') seedSeries(id, entry.series());
    widgets.push({
      id,
      type,
      page: PREFIX + n.page,
      props: propsFromConfig(type, n),
      state: entry.sample?.() ?? null,
      width: num(n.width) ?? 1,
      height: num(n.height) ?? 1,
      order: num(n.order) ?? 0,
      col: num(n.col),
      row: num(n.row),
      region: n.region || 'main',
      hideOn: Array.isArray(n.hideOn) ? n.hideOn : [],
      phoneOrder: num(n.phoneOrder),
      phoneHeight: num(n.phoneHeight),
    });
  }
  return { app: { ...base, id: undefined }, pages, widgets, skipped };
}
