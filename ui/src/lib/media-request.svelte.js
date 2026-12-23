// The media library's state and its admin calls (#108, T3). The builder runs on the dashboard's origin, without the
// Node-RED editor's admin token, so every request is a message to the editor window that opened it (`media` in
// nodes/tessera.html, which makes the authenticated call) and the answer arrives as a `media` message, handed to
// onMediaReply by the builder's message listener (layout.svelte.js). Builder chunk only.

import { ui } from './store.svelte.js';
import { layout } from './edit-state.svelte.js';
import { t } from './i18n.js';

/** The open library dialog: what it shows and which inspector field it fills. */
export const media = $state({
  open: false,
  loading: false,
  entries: [], // [{ name, size, type, modified, url }] from the store
  error: '',
  onpick: null, // (url) => void: the value to store
});

let seq = 0;
const pending = new Map();
const TIMEOUT = 15000;
const NO_EDITOR = () =>
  t('Open the builder from the Node-RED editor (Tessera tab → Edit layout) to manage its images.');

/** Open the library; `onpick` gets the value to store for the entry picked. */
export function openMedia({ onpick = null } = {}) {
  Object.assign(media, { open: true, onpick, entries: [], error: '' });
  loadMedia();
}

export function closeMedia() {
  Object.assign(media, { open: false, entries: [], error: '', onpick: null, loading: false });
}

function send(msg, transfer = []) {
  const editor = window.opener;
  if (!editor || !layout.linked) return Promise.reject(new Error(NO_EDITOR()));
  if (layout.stale)
    return Promise.reject(
      new Error(
        t(
          'The Node-RED editor is running an older version of Tessera. Reload the editor tab (F5) and reopen the builder.',
        ),
      ),
    );
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(t('The Node-RED editor did not answer. Reload it and try again.')));
    }, TIMEOUT);
    pending.set(id, { resolve, reject, timer });
    // appId: the editor serves media only to a window its own hello pinned to this dashboard (the guard `apply` uses)
    editor.postMessage({ source: 'tessera', type: 'media', id, appId: ui.app?.id, ...msg }, location.origin, transfer);
  });
}

/** The editor's answer to one request (layout.svelte.js routes `media` messages here). */
export function onMediaReply(m) {
  const p = pending.get(m.id);
  if (!p) return; // a reply to a request from before a reload, or not ours
  pending.delete(m.id);
  clearTimeout(p.timer);
  if (m.ok) return p.resolve(m.data);
  const err = new Error(m.error || t('The editor refused the request ({status}).', { status: m.status }));
  err.status = Number(m.status) || 0;
  p.reject(err);
}

/** Read the library again (the error of a failed upload stays until the next attempt). */
export async function loadMedia() {
  media.loading = true;
  try {
    const list = await send({ op: 'list' });
    if (media.open) media.entries = Array.isArray(list) ? list : [];
  } catch (err) {
    if (media.open) media.error = err.message;
  } finally {
    if (media.open) media.loading = false;
  }
}

/** Store one file's bytes as `name` (the ArrayBuffer is transferred, not copied). */
export const uploadMedia = (name, body) => send({ op: 'upload', name, body }, [body]);
export const renameMedia = (name, to) => send({ op: 'rename', name, to });
export const removeMedia = (name) => send({ op: 'delete', name });
