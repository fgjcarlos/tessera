// Copy and paste of synoptic items (#114 U4), also between synoptics. Pure (no DOM, no Svelte). Builder chunk only.
// The payload is JSON under a custom MIME type (and as text), checked through the shared schema when it comes back, so what
// is pasted is as valid as what is saved. Tags are global: bindings travel as they are.
import { t } from '../../lib/i18n.js';
import { cleanDiagram, LIMITS } from '../../lib/synoptic-schema.js';
import { moveItem } from './geometry.js';
import { uniqueId } from './palette.js';

export const MIME = 'application/x-tessera-synoptic';
const KIND = 'tessera-synoptic-items';

/** The text to put on the clipboard: the selected items in z-order. */
export const serialize = (items, ids) =>
  JSON.stringify({ kind: KIND, v: 1, items: items.filter((it) => ids.includes(it.id)) });

/** Clipboard text → `{ items }` (clean), `{ error }` (ours but not valid: the schema says why) or null (not ours). */
export function parse(text) {
  let o;
  try {
    o = JSON.parse(text);
  } catch {
    return null;
  }
  if (o?.kind !== KIND || !Array.isArray(o.items) || !o.items.length) return null;
  const r = cleanDiagram({ v: 1, items: o.items });
  return r.error ? { error: r.error } : { items: r.diagram.items };
}

/**
 * `copied` added to the top of `items`, each moved by `offset` canvas units on both axes. An id that clashes is regenerated
 * (`pump` → `pump-2`, `pump-2` → `pump-3`), never one that does not; a pipe's `from`/`to` follow the renamed items of the set
 * and are dropped when their item is not in it (the points stay). → `{ items, ids }` (`ids`: the pasted ones) or `{ error }`
 * when the result would pass the limit (nothing is pasted then).
 */
export function paste(items, copied, offset) {
  const total = items.length + copied.length;
  if (total > LIMITS.items)
    return {
      error: t('Pasting {n} items would make {total}, over the limit of {max}.', {
        n: copied.length,
        total,
        max: LIMITS.items,
      }),
    };
  const used = new Set(items.map((it) => it.id));
  const reserved = copied.map((it) => ({ id: it.id })); // an id of the set is never handed to another item of it
  const named = new Map();
  for (const it of copied) {
    let id = it.id;
    if (used.has(id))
      id = uniqueId([...[...used].map((u) => ({ id: u })), ...reserved], it.id.replace(/-\d+$/, '') || it.id);
    used.add(id);
    named.set(it.id, id);
  }
  const out = copied.map((it) => {
    const o = { ...moveItem(it, offset, offset), id: named.get(it.id) };
    for (const k of ['from', 'to'])
      if (o[k]) {
        if (named.has(o[k][0])) o[k] = [named.get(o[k][0]), o[k][1]];
        else delete o[k];
      }
    return o;
  });
  return { items: [...items, ...out], ids: out.map((it) => it.id) };
}

// The last copy, for when the system clipboard is not there (an insecure page, a denied permission) or holds something else.
let last = null;
export const remember = (text) => (last = text);
export const recall = () => last;
