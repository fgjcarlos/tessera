// Dropdown options: normalize what the editor or msg.options/msg.ui send.
// Pure functions: shared by the widget, the inspector, the docs and tests.
// Keep in sync with normalizeOptions in nodes/tessera.js.

function typed(value, type) {
  if (type === 'num') return Number(value);
  if (type === 'bool') return value === true || value === 'true';
  return value;
}

/** Strings/numbers or `{ label, value, type? }` → `[{ label, value }]`, dropping invalid entries. */
export function normalizeOptions(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((o) => {
      if (o === null || o === undefined) return null;
      if (typeof o !== 'object') return { label: String(o), value: o };
      if (o.value === undefined || o.value === null || o.value === '') return null;
      const value = typed(o.value, o.type);
      if (typeof value === 'number' && !Number.isFinite(value)) return null;
      return { label: o.label === undefined || o.label === '' ? String(value) : String(o.label), value };
    })
    .filter(Boolean);
}

/** Loose equality for option values: 2 matches '2', true matches 'true'. */
export const sameValue = (a, b) =>
  a === b || (a !== null && a !== undefined && b !== null && b !== undefined && String(a) === String(b));

/** Case-insensitive search on labels (and values), all words must match. */
export function filterOptions(options, query) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return options;
  return options.filter((o) => {
    const hay = `${o.label} ${o.value}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
