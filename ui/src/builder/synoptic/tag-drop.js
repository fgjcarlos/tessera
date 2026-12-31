// Tag-first building (#114 U8): what dropping a tag on the canvas binds. Pure, so the node tests run it as is: the
// drop rules of design/synoptic-editor/04-interactions (by the tag's type and unit and the symbol's manifest), the item a
// tag makes on empty canvas, and where each tag is used. Bindings go through bind.js (`setTag`), as the binding panel's
// Tag field does. Builder chunk only.
import { bindable, setTag } from './bind.js';
import { groups, newItem, uniqueId } from './palette.js';

export const MIME = 'application/x-tessera-tag'; // the drag payload: JSON `{ name, type?, meta?: { unit } }`

const LAMPS = ['running', 'open', 'on', 'active']; // a boolean tag's usual targets, in this order
const FAULTY = /fault|alarm|trip/i; // a boolean tag named like this is a fault, not a run state
const VALUE_BOX = [70, 24]; // a `value` item, as geometry.js draws it

/** The drag payload → the tag `{ name, type?, meta? }`, or null when it is not one. */
export function parseDrag(text) {
  let o;
  try {
    o = JSON.parse(text);
  } catch {
    return null;
  }
  if (!o || typeof o.name !== 'string' || !o.name) return null;
  const out = { name: o.name };
  if (typeof o.type === 'string') out.type = o.type;
  if (typeof o.meta?.unit === 'string' && o.meta.unit) out.meta = { unit: o.meta.unit };
  return out;
}

/**
 * Which properties of `item` the tag binds → `{ bind, ask }`, each a list of `{ name, type }`. `bind` is what to bind now
 * (more than one only for the `%` rule: level AND value); `ask` is a set of equally fit properties for the user to choose
 * from; both empty when nothing fits. `manifest` is the symbol's (its declared props), unused for the other items.
 */
export function plan(item, manifest, tag) {
  const none = { bind: [], ask: [] };
  if (item.type !== 'symbol') return { bind: bindable(item).slice(0, 1), ask: [] }; // pipe flow, value item value, text item text
  const props = manifest?.props ?? []; // the declared ones: not manual/locked
  const get = (n) => props.filter((p) => p.name === n);
  // one fit binds, several ask, none fits nothing
  const pick = (list) => (list.length === 1 ? { bind: list, ask: [] } : { bind: [], ask: list });
  const { type } = tag;
  const unit = tag.meta?.unit ?? '';
  if (type === 'array') return none;
  if (type === 'string') return { bind: get('value'), ask: [] };
  if (type === 'boolean') {
    if (FAULTY.test(tag.name) && get('fault').length) return { bind: get('fault'), ask: [] };
    const lamp = LAMPS.find((n) => get(n).length);
    return lamp ? { bind: get(lamp), ask: [] } : props.length ? pick(props) : none;
  }
  // a number, or a tag whose type is not known yet
  if (unit === '%' && get('level').length) return { bind: [...get('level'), ...get('value')], ask: [] };
  if (unit && get('value').length) return { bind: get('value'), ask: [] };
  const numeric = props.filter((p) => p.type === 'number' || p.name === 'value');
  return numeric.length ? pick(numeric) : none;
}

/** Bind `tag` to each of `props` (from `plan`) on `item`, in place (one `edit` step for the caller). The tag's unit goes into
 * `fmt.unit`, replacing the one of the tag it takes over; a boolean tag gets a plain `{ tag }` binding, not a numeric span. */
export function bindProps(item, props, tag) {
  const unit = tag.meta?.unit ?? '';
  for (const p of props) {
    setTag(item, p.name, tag.type === 'boolean' ? 'boolean' : p.type, tag.name, unit);
    const b = item.bind[p.name]; // read back (see setTag)
    if (unit) b.fmt = { ...b.fmt, unit };
  }
}

/** The `value` item a tag makes on empty canvas: its top-left at (x, y), inside the canvas, bound to the tag with its unit. */
export function valueFromTag(items, tag, x, y, canvas = {}) {
  const at = (v, len, max) => Math.max(0, max ? Math.min(v, max - len) : v);
  const item = {
    id: uniqueId(items, 'value'),
    type: 'value',
    x: at(x, VALUE_BOX[0], canvas.w),
    y: at(y, VALUE_BOX[1], canvas.h),
  };
  bindProps(item, bindable(item), tag);
  return item;
}

/** `{ tag name: [ids of the items that bind or command it] }`, each item once, in diagram order. */
export function usage(items) {
  const out = {};
  for (const it of items) {
    const names = new Set([...Object.values(it.bind ?? {}).map((b) => b?.tag), it.cmd?.tag, it.cmd?.stateTag]);
    for (const n of names) if (typeof n === 'string' && n) (out[n] ??= []).push(it.id);
  }
  return out;
}

/**
 * The palette entries (`entries`, with `manifests` `{ id: manifest }`) whose props take `tag` the way a drop would bind it
 * (`plan` has something to bind, not just to ask), for the chooser of a drop on empty canvas: core before packs, the ones
 * that bind most first (a `%` tag: level AND value before level only), then the palette's own order. At most `limit`.
 */
export function fitting(entries, manifests, tag, limit = 6) {
  const fit = (e) => plan({ type: 'symbol' }, manifests?.[e.id], tag).bind.length;
  return groups(entries ?? [])
    .flatMap((g) => g.entries)
    .filter(fit)
    .sort((a, b) => (b.pack === 'core') - (a.pack === 'core') || fit(b) - fit(a))
    .slice(0, limit);
}

/** The symbol `entry` centred on (x, y) with `tag` bound by the drop rules (`plan`), or null when none of its props fit. */
export function symbolFromTag(entry, manifest, items, tag, x, y, canvas) {
  const item = newItem(entry, items, x, y, canvas);
  const { bind } = plan(item, manifest, tag);
  if (!bind.length) return null;
  bindProps(item, bind, tag);
  return item;
}
