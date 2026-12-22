// Copy / paste style (#103), pure: the style of a widget is the props its catalog entry lists in `style`.
import { CATALOG, FIELDS } from './catalog.js';

/** Style keys of a widget type (none for unknown types and extensions that declare none). */
export const styleKeys = (type) => CATALOG[type]?.style ?? [];

// Not set (a node saved before #386) is a look too, the dashboard's: pasted, it takes the other widget's card off.
const CARD_KEYS = ['card', 'cardColor'];

/**
 * The style of a widget of `type`: its style keys with the value `read(key)` gives (unset ones are skipped).
 * The editor stores numbers as text: numeric fields are copied as numbers, which previews of new widgets need.
 */
export function copyStyle(type, read) {
  const numeric = new Set((FIELDS[type] ?? []).filter((f) => f.type === 'number').map((f) => f.key));
  const out = {};
  for (const k of styleKeys(type)) {
    let v = read(k);
    if (v === undefined && CARD_KEYS.includes(k)) v = '';
    if (v === undefined) continue;
    if (numeric.has(k) && typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v)) v = +v;
    out[k] = JSON.parse(JSON.stringify(v));
  }
  return out;
}

/** The part of a copied style that a widget of `type` has (Pasting onto another type applies only its keys). */
export const pasteStyle = (type, style) =>
  Object.fromEntries(Object.entries(style).filter(([k]) => styleKeys(type).includes(k)));
