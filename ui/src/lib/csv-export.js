// CSV export (#250, design note on #90): the one dialect every export surface uses — the table now,
// charts, bars, pies and alarms in the next slices. Loaded on demand (`await import('../lib/csv-export.js')`):
// never a static import from the core or from a widget module, so it is its own chunk and touches neither
// the core nor the per-widget size budget.
//
// Comma-only RFC 4180, matching the tags import parser (nodes/lib/hub.js), so a file the dashboard exports
// can be read back by the repo's only CSV reader. `serialize()` has no BOM so it round-trips byte for byte;
// `download()` adds it, so Excel decodes UTF-8 accents.

/** RFC 4180: a field needs quotes only for a comma, a quote or a line break. */
const NEEDS_QUOTES = /[",\r\n]/;

const field = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return NEEDS_QUOTES.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * columns + rows → CSV text: fields joined by `,`, rows by `\r\n`, no trailing break, no BOM.
 * @param {string[]} columns header cells
 * @param {string[][]} rows body cells, already formatted as shown
 */
export function serialize(columns, rows) {
  return [columns, ...rows].map((row) => row.map(field).join(',')).join('\r\n');
}

const pad = (n) => String(n).padStart(2, '0');

/**
 * `tessera-<type>-<YYYYMMDD-HHmmss>.csv` from the browser's local wall clock (zero-padded, sortable, no
 * filesystem-unsafe characters). Two exports in the same second collide and the browser appends `(1)`.
 * `now` is an argument so the shape is testable; in the app it is omitted.
 */
export function filename(w, now = Date.now()) {
  const d = new Date(now);
  const date = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const time = `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `tessera-${(w && w.type) || 'table'}-${date}-${time}.csv`;
}

/** Save `text` as `name`: UTF-8 with a BOM (`EF BB BF`) so Excel opens accents correctly. */
export function download(name, text) {
  const blob = new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.click();
  // Safari (iPad included) can cancel the download if the blob URL is revoked synchronously
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
