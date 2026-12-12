// Inline cell editing of the table (#289): the rules a value must pass before the browser sends it, and the pending
// edits laid over the rows. Pure functions, loaded on demand (its own chunk): the Table widget stays small.
// The server applies the same rules again (checkCell in nodes/data.js): keep the two the same, test/table-edit.test.js
// checks them against each other.
import { checkField } from './form.js';

const TEXT_MAX = 1000;

/** `{ ok: true, value }` (typed) or `{ ok: false, error }` for `raw` in an editable column (as the server cleans it). */
export function checkCell(col, raw) {
  if (raw !== null && typeof raw === 'object') return { ok: false, error: 'Not a valid value' };
  const r = checkField(
    { type: col.editType, options: col.options || [], min: col.min ?? null, max: col.max ?? null, required: false },
    raw,
  );
  if (!r.ok || col.editType !== 'text') return r;
  if (r.value.length > TEXT_MAX) return { ok: false, error: 'Too long' };
  if (col.pattern && !new RegExp(`^(?:${col.pattern})$`).test(r.value)) {
    return { ok: false, error: 'Does not match the format' };
  }
  return r;
}

/** The key of a cell in the browser's edit state: the server row id and the column. */
export const cellKey = (id, column) => `${id}:${column}`;

const BAD_KEY = new Set(['__proto__', 'constructor', 'prototype']);
// a column key "motor.temp" writes row.motor.temp (like cell() in table.js reads it)
function setCell(row, key, value) {
  if (Object.prototype.hasOwnProperty.call(row, key)) return void (row[key] = value);
  const path = key.split('.');
  if (path.some((k) => BAD_KEY.has(k))) return;
  const last = path.pop();
  path.reduce((o, k) => (o[k] && typeof o[k] === 'object' ? o[k] : (o[k] = {})), row)[last] = value;
}

/**
 * The rows with the pending edits (`cells[key] = { state: 'pending', value }`) laid over copies: what the CSV exports,
 * so it matches what the table shows (S4 of #289: pending edits are included). Rows without one are the same objects.
 * A JSON copy, not structuredClone: the rows of the store are reactive proxies.
 */
export function withPending(rows, ids, cells) {
  const pending = Object.entries(cells).filter(([, c]) => c.state === 'pending');
  if (!pending.length) return rows;
  return rows.map((row, i) => {
    const mine = pending.filter(([key]) => key.startsWith(`${ids[i]}:`));
    if (!mine.length) return row;
    const out = JSON.parse(JSON.stringify(row));
    for (const [key, c] of mine) setCell(out, key.slice(`${ids[i]}:`.length), c.value);
    return out;
  });
}
