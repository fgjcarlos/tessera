// The known tags for the Tags panel and the inspector's Tag picker (#158). The builder has no Node-RED admin token, so
// it asks the editor window that opened it (`tags` in nodes/tessera.html, which calls GET tessera/tags?value=1) and the
// answer comes back as a `tags` message, handed to onTagsReply by the builder's message listener (layout.svelte.js).
// The dashboard's WebSocket is not involved. Builder chunk only.

import { ui } from '../lib/store.svelte.js';
import { layout } from '../lib/edit-state.svelte.js';
import { shortTag } from '../lib/instances.js';
import { instanceOf, pageShown } from './instance.svelte.js';
import { t } from '../lib/i18n.js';

let seq = 0;
const pending = new Map();
const TIMEOUT = 8000;

/** Tags whose name contains `q`: a promise of { total, tags: [{ name, quality, type, value, meta? }] }. Without `offset`
 * the first 100 (the Tags panel); with it a page of 50 from that position (the inspector's Tag picker, #158 S16).
 * On a page with instances (#461) the tags of the one shown come first and as `~/Oxygen`, with the whole name in `full`;
 * `q` can start with `~/` too. */
export function fetchTags(q = '', offset) {
  const editor = window.opener;
  if (!editor || !layout.linked)
    return Promise.reject(
      new Error(t('Open the builder from the Node-RED editor (Tessera tab → Edit layout) to see tags.')),
    );
  if (layout.stale)
    return Promise.reject(
      new Error(t('The Node-RED editor runs an older version of Tessera. Reload the editor tab (F5).')),
    );
  const prefix = instanceOf(pageShown())?.prefix;
  const wanted = prefix && q.startsWith('~') ? `${prefix}/${q.replace(/^~\/?/, '')}` : q;
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(t('The Node-RED editor did not answer.')));
    }, TIMEOUT);
    pending.set(id, { resolve, reject, timer, prefix });
    const msg = { source: 'tessera', type: 'tags', id, appId: ui.app?.id, q: wanted.slice(0, 200) };
    if (prefix) msg.first = `${prefix}/`;
    if (offset !== undefined) msg.offset = offset;
    editor.postMessage(msg, location.origin);
  });
}

/** The editor's answer to one request. */
export function onTagsReply(m) {
  const p = pending.get(m.id);
  if (!p) return; // not ours, or from before a reload
  pending.delete(m.id);
  clearTimeout(p.timer);
  if (m.ok && m.data && Array.isArray(m.data.tags))
    return p.resolve({
      ...m.data,
      tags: m.data.tags.map((tag) => {
        const name = shortTag(tag.name, p.prefix);
        return name === tag.name ? tag : { ...tag, name, full: tag.name };
      }),
    });
  p.reject(new Error(m.error || t('The editor refused the request ({status}).', { status: m.status })));
}
