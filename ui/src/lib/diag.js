// Panel doctor (#305, D5): the pure parts of what a browser reports to the hub in `diag`.

/** Integer 95th percentile of `xs` (ms); null when empty. */
export function p95(xs) {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? Math.round(s[Math.ceil(s.length * 0.95) - 1]) : null;
}

/** The `assets/<name>.js` of the module script the page runs (what the hub compares with `init.server.entry`); null in dev. */
export function entryOf(doc) {
  const src = doc.querySelector?.('script[type="module"][src]')?.src;
  return /assets\/[^/?#]+\.js/.exec(src ?? '')?.[0] ?? null;
}
