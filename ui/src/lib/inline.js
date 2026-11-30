// Inline editing in the builder (#100), pure: which key of a widget is edited in place and what gets saved.
import { CATALOG } from './catalog.js';

/** The props a widget type edits in place, from `inline` in its catalog entry (none for unknown types). */
export const inlineKeys = (type) => CATALOG[type]?.inline ?? [];

/** The key to edit: `hit` (the one under the pointer) if the type lists it, else its first one; null if it has none. */
export function inlineKey(type, hit) {
  const keys = inlineKeys(type);
  return keys.includes(hit) ? hit : (keys[0] ?? null);
}

/** Pasted text as one plain line: line breaks become a space, control characters go (it is text, never markup). */
export const cleanText = (s) =>
  String(s)
    .replace(/\s*[\r\n\u2028\u2029]+\s*/g, ' ')
    .replace(/\u00a0/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');

/**
 * The value to save after editing `key` of a widget of `type` (`raw` is what the editor holds, `current` what the
 * widget has), or undefined to leave it as it is: nothing changed, or an empty caption for a button, which would
 * leave nothing to click. An empty title or text is fine (no header; the text shows the value).
 */
export function inlineValue(type, key, raw, current) {
  const value = String(raw)
    .replace(/\u00a0/g, ' ')
    .trim();
  if (type === 'button' && key === 'label' && !value) return undefined;
  return value === String(current ?? '') ? undefined : value;
}
