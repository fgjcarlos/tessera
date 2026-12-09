// Table widget helpers: columns, cell formatting, sorting and search.
// Pure functions: shared by the widget, the docs and the tests.

/** Configured columns, or automatic ones from the keys of the first rows. */
export function columnsFor(columns, rows, limit = 12) {
  if (Array.isArray(columns) && columns.length) {
    return columns
      .filter((c) => c && c.key !== undefined && c.key !== '')
      .map((c) => ({
        ...c,
        key: String(c.key),
        title: c.title || title(String(c.key)),
        format: c.format || 'text',
        align: c.align || (c.format === 'number' ? 'right' : 'left'),
      }));
  }
  const keys = [];
  for (const r of rows.slice(0, 50)) {
    for (const k of Object.keys(r ?? {})) {
      if (!k.startsWith('_') && !keys.includes(k)) keys.push(k);
      if (keys.length >= limit) break;
    }
  }
  return keys.map((key) => {
    const sample = rows.find((r) => r?.[key] !== undefined && r?.[key] !== null)?.[key];
    // numbers right-aligned; "status"/"state" columns as colored badges
    const format = typeof sample === 'number' ? 'number' : /^(status|state)$/i.test(key) ? 'badge' : 'text';
    return { key, title: title(key), format, align: format === 'number' ? 'right' : 'left' };
  });
}

/** "batchId" / "batch_id" → "Batch id" */
export function title(key) {
  const s = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  return s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : key;
}

/** Nested values: column key "motor.temp" reads row.motor.temp. */
export function cell(row, key) {
  if (row == null) return undefined;
  if (key in row) return row[key];
  return key.split('.').reduce((v, k) => (v == null ? undefined : v[k]), row);
}

const nf = new Map();
const df = new Map();

/** Display text for a value in a column. */
export function display(v, col, locale) {
  if (v === null || v === undefined || v === '') return '';
  if (col.format === 'number') {
    const n = Number(v);
    if (!Number.isFinite(n)) return String(v);
    const d = col.decimals ?? null;
    const k = `${locale}|${d}`;
    if (!nf.has(k)) {
      nf.set(
        k,
        new Intl.NumberFormat(
          locale,
          d === null ? { maximumFractionDigits: 3 } : { minimumFractionDigits: d, maximumFractionDigits: d },
        ),
      );
    }
    return nf.get(k).format(n);
  }
  if (col.format === 'date') {
    const t = typeof v === 'number' ? v : Date.parse(v);
    if (!Number.isFinite(t)) return String(v);
    if (!df.has(locale)) df.set(locale, new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'medium' }));
    return df.get(locale).format(t);
  }
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

// Badge colors by meaning; anything else is neutral.
const BADGE = [
  ['ok', /^(ok|done|ready|running|run|on|active|online|pass(ed)?|success|completed?|true|yes|good)$/i],
  ['warn', /^(warn(ing)?|pending|waiting|idle|paused?|hold|maint(enance)?|low|high|degraded)$/i],
  ['alarm', /^(alarm|error|fault|failed?|stopped|stop|off(line)?|critical|trip(ped)?|blocked|false|no|bad)$/i],
];
export function badgeTone(v) {
  const s = String(v ?? '').trim();
  return BADGE.find(([, re]) => re.test(s))?.[0] ?? 'neutral';
}

/** Compare for sorting: numbers and dates numerically, text naturally; empty last. */
export function compare(a, b, col) {
  const empty = (x) => x === null || x === undefined || x === '';
  if (empty(a) || empty(b)) return empty(a) - empty(b);
  if (col.format === 'number') return Number(a) - Number(b);
  if (col.format === 'date') {
    const ta = typeof a === 'number' ? a : Date.parse(a);
    const tb = typeof b === 'number' ? b : Date.parse(b);
    return ta - tb;
  }
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

/** Row indices matching a search (all words, any visible column) and sorted. */
export function view(rows, cols, { query = '', sort = null, dir = 1, locale } = {}) {
  let idx = rows.map((_, i) => i);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    idx = idx.filter((i) => {
      const hay = cols
        .map((c) => display(cell(rows[i], c.key), c, locale))
        .join(' ')
        .toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }
  const col = sort && cols.find((c) => c.key === sort);
  if (col) {
    idx.sort((a, b) => {
      const va = cell(rows[a], col.key);
      const vb = cell(rows[b], col.key);
      const empty = (x) => x === null || x === undefined || x === '';
      if (empty(va) || empty(vb)) return empty(va) - empty(vb); // empty last in both directions
      return dir * compare(va, vb, col) || a - b;
    });
  }
  return idx;
}

/**
 * What the table exports (#250): the columns and the rows exactly as shown — the configured columns in
 * order with their headers, the active search and sort applied, each cell the display text on screen.
 * `columns`/`rows` feed straight into `serialize()` of csv-export.js.
 */
export function tableCsv(props, rows, { query = '', sort = null, dir = 1, locale } = {}) {
  const cols = columnsFor(props?.columns, rows);
  const shown = view(rows, cols, { query, sort, dir, locale });
  return {
    columns: cols.map((c) => c.title),
    rows: shown.map((i) => cols.map((c) => display(cell(rows[i], c.key), c, locale))),
  };
}
