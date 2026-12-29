// Live editing of the synoptic editor (#114 U7, S8). Pure: tag values (the dashboard socket's state of the deployed
// synoptic, the editor's tag list, pinned preview values) and the DRAFT's bindings in, what each item shows out. The
// engine is the viewer's `evalItem`; nothing here is saved or sent. Builder chunk only.
import { evalItem, colorVar } from '../../lib/synoptic.js';
import { fullTag, shortTag } from '../../lib/instances.js';

/** A tag entry `{ v, q? }` that says something: a value, or a bad quality (a bad tag is drawn bad, not as a placeholder). */
export const hasData = (t) => !!t && ((t.v !== undefined && t.v !== null) || t.q === 'bad');

// the item's own bindings and those of the elements of an SVG image (#115)
const bindings = (it) =>
  [it, ...Object.values(it.parts ?? {})]
    .flatMap((o) => Object.values(o.bind ?? {}))
    .filter((b) => typeof b?.tag === 'string' && b.tag);

/** Every tag the draft binds (commands read nothing), once, in order. */
export const boundTags = (items) => [...new Set(items.flatMap((it) => bindings(it).map((b) => b.tag)))];

/** Rows of `GET tessera/tags?value=1` (what fetchTags returns) → the shape of the widget state: `{ name: { v, q } }`. */
export const fromList = (rows) =>
  Object.fromEntries(
    rows.map((t) => [t.name, { v: t.value, q: t.quality === 'bad' || t.quality === 'stale' ? t.quality : undefined }]),
  );

/** On a page with instances (#461) the draft may name a tag either way, `~/Level` or `RAS1/T101/Level`: a map by tag
 * name with both, for the instance with this prefix. The same map without one. */
export function bothNames(map, prefix) {
  if (!prefix) return map;
  const out = { ...map };
  for (const [name, v] of Object.entries(map)) {
    out[shortTag(name, prefix)] ??= v;
    out[fullTag(name, prefix)] ??= v;
  }
  return out;
}

/** The editor's list < the dashboard socket (fresher) < pinned values `{ name: value }`, which are good and current. */
export const merge = (polled, socket, pins) => ({
  ...polled,
  ...socket,
  ...Object.fromEntries(Object.entries(pins ?? {}).map(([name, v]) => [name, { v }])),
});

/** `{ id: evalItem result }` for the items that have data on at least one binding; the others are left out and keep the
 * design-time look (no tag, no tags node, an idle plant). A bound tag that is bad or stale is data: drawn like the viewer. */
export function evalLive(items, tags) {
  const out = {};
  for (const it of items) if (bindings(it).some((b) => hasData(tags[b.tag]))) out[it.id] = evalItem(it, tags);
  return out;
}

/** The `parts` of an SVG image that have data on at least one binding (the others keep the drawing's own look). */
export const liveParts = (it, tags) =>
  Object.fromEntries(
    Object.entries(it.parts ?? {}).filter(([, p]) => Object.values(p.bind ?? {}).some((b) => hasData(tags[b?.tag]))),
  );

/** `{ prop: raw value }` of an item's bindings that have one, for the binding panel ("matches now", the range bar marker). */
export function valuesOf(item, tags) {
  const out = {};
  for (const [name, b] of Object.entries(item.bind ?? {})) {
    const v = tags[b?.tag]?.v;
    if (v !== undefined && v !== null) out[name] = v;
  }
  return out;
}

/** The bound tags that neither `have` (names → anything) holds: the ones to ask the editor for by name. */
export const missing = (items, have) => boundTags(items).filter((name) => !(name in have));

/** A pin field → `true`, `false`, a number, else the text; empty means "no pin" (`undefined`). */
export function parsePin(text) {
  const s = String(text).trim();
  if (s === '') return undefined;
  if (s === 'true' || s === 'false') return s === 'true';
  const n = Number(s);
  return Number.isFinite(n) ? n : s; // shortcut: a text that reads as a number (a code "007") cannot be pinned as text
}

/** How the bound tags stand for the Live pill: `{ tags, good, stale, bad, none }` (a count each; `tags` is the total). */
export function status(items, tags) {
  const out = { tags: 0, good: 0, stale: 0, bad: 0, none: 0 };
  for (const name of boundTags(items)) {
    const t = tags[name];
    out.tags++;
    out[!hasData(t) ? 'none' : t.q === 'bad' ? 'bad' : t.q === 'stale' ? 'stale' : 'good']++;
  }
  return out;
}

// The two below are the viewer's `cls` and `style` for a resolved item (widgets/Synoptic.svelte), copied so the viewer
// chunk stays what it is: the editor chunk draws with them.

/** State classes of a resolved item: `is-<boolean prop>`, `is-blink`, `is-off`, `is-bad`, `is-stale`, `is-hide`. */
export function itemClass(r) {
  const c = [];
  for (const [k, v] of Object.entries(r.props)) if (v.on && k !== 'value') c.push(`is-${k}`); // `value` is text
  if (r.blink && !r.bad && !r.stale) c.push('is-blink'); // a stale value does not blink: it is not live
  if (r.off) c.push('is-off');
  if (r.bad) c.push('is-bad');
  if (r.stale) c.push('is-stale');
  if (r.hide) c.push('is-hide');
  return c.join(' ');
}

/** CSS variables of a resolved item: `--sym-state` (its colour, never on a bad one) and `--sym-<prop>` (0–1). */
export function itemStyle(r) {
  let s = r.color && !r.bad ? `--sym-state:${colorVar(r.color)};` : '';
  for (const [k, v] of Object.entries(r.props)) {
    const n = v.n ?? (typeof v.x === 'boolean' ? +v.x : undefined); // a boolean tag lights a numeric lamp (stack-light)
    if (n !== undefined && k !== 'value') s += `--sym-${k}:${n};`;
  }
  return s;
}
