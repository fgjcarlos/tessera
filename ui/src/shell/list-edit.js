// Edits of a list in the inspector (columns, options, form fields, states): each returns a new list.

/** The entry at `i` with `change` over it. */
export const patched = (list, i, change) => list.map((x, k) => (k === i ? { ...x, ...change } : x));
export const without = (list, i) => list.filter((_, k) => k !== i);

/** The entry at `i` moved one place up (-1) or down (1); null when there is nowhere to go. */
export function moved(list, i, d) {
  const j = i + d;
  if (j < 0 || j >= list.length) return null;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}
