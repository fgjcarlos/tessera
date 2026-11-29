// Input widget validation: shared by the widget and the tests.
// Keep in sync with validateInput in nodes/tessera.js (the server re-checks).

/** Full-match regex from a pattern (like the HTML pattern attribute); null if invalid. */
export function patternRe(pattern) {
  if (!pattern) return null;
  try {
    return new RegExp(`^(?:${pattern})$`, 'u');
  } catch {
    return null;
  }
}

const isSet = (v) => v !== null && v !== undefined && v !== '';

/**
 * Check a raw value against the widget props.
 * Returns `{ ok: true, value }` (number mode: a number, or null when empty) or `{ ok: false, error }`.
 */
export function validate(raw, p = {}) {
  const s = raw === null || raw === undefined ? '' : String(raw);
  if (p.mode === 'number') {
    const t = s.trim();
    if (!t) return p.required ? { ok: false, error: 'Required' } : { ok: true, value: null };
    const n = Number(t.replace(',', '.')); // 21,5 works too
    if (!Number.isFinite(n)) return { ok: false, error: 'Not a number' };
    if (isSet(p.min) && n < Number(p.min)) return { ok: false, error: `Min ${p.min}` };
    if (isSet(p.max) && n > Number(p.max)) return { ok: false, error: `Max ${p.max}` };
    return { ok: true, value: n };
  }
  if (p.required && !s.trim()) return { ok: false, error: 'Required' };
  const re = patternRe(p.pattern);
  if (re && s && !re.test(s)) return { ok: false, error: p.patternMessage || 'Invalid format' };
  return { ok: true, value: s };
}

/** Decimal places of a step (0.25 → 2), to round stepper results. */
export const stepDecimals = (step) => (String(step).split('.')[1] ?? '').length;
