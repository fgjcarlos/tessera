'use strict';
// Table helpers: columns, formatting, badges, sorting and search.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/lib/table.js');

const rows = [
  { batch: 'B-10', qty: 1200, status: 'done', motor: { temp: 41.5 }, _internal: 1 },
  { batch: 'B-9', qty: 85.25, status: 'Fault' },
  { batch: 'B-100', qty: null, status: 'idle' },
];

test('automatic columns: keys of the rows, numbers right, status as badge, _private hidden', async () => {
  const { columnsFor } = await load();
  assert.deepEqual(
    columnsFor([], rows).map((c) => [c.key, c.title, c.format, c.align]),
    [
      ['batch', 'Batch', 'text', 'left'],
      ['qty', 'Qty', 'number', 'right'],
      ['status', 'Status', 'badge', 'left'],
      ['motor', 'Motor', 'text', 'left'],
    ],
  );
  assert.equal(columnsFor([{ key: 'motor.temp' }], rows)[0].title, 'Motor.temp');
});

test('cells, display and badges', async () => {
  const { cell, display, badgeTone, title } = await load();
  assert.equal(cell(rows[0], 'motor.temp'), 41.5);
  assert.equal(display(85.25, { format: 'number', decimals: 1 }, 'en-US'), '85.3');
  assert.equal(display(1200, { format: 'number' }, 'en-US'), '1,200');
  assert.equal(display({ a: 1 }, { format: 'text' }), '{"a":1}');
  assert.equal(display('nope', { format: 'date' }), 'nope');
  assert.ok(display(0, { format: 'date' }, 'en-US').length > 5);
  assert.deepEqual(['Running', 'idle', 'FAULT', 'whatever'].map(badgeTone), ['ok', 'warn', 'alarm', 'neutral']);
  assert.equal(title('batchId'), 'Batch id');
  assert.equal(title('start_time'), 'Start time');
});

test('view: search on displayed text, natural and numeric sort, empty values last', async () => {
  const { columnsFor, view } = await load();
  const cols = columnsFor([], rows);
  assert.deepEqual(view(rows, cols, { sort: 'batch' }), [1, 0, 2], 'B-9 < B-10 < B-100');
  assert.deepEqual(view(rows, cols, { sort: 'qty', dir: 1 }), [1, 0, 2]);
  assert.deepEqual(view(rows, cols, { sort: 'qty', dir: -1 }), [0, 1, 2], 'null stays last');
  assert.deepEqual(view(rows, cols, { query: 'fault' }), [1]);
  assert.deepEqual(view(rows, cols, { query: 'b-1 idle' }), [2]);
});

test('tableCsv: the columns and rows as shown — filtered, sorted, display strings (#250)', async () => {
  const { tableCsv } = await load();
  const { serialize } = await import('../ui/src/lib/csv-export.js');
  const data = [
    { batch: 'B-2', qty: 1200, note: 'plain', status: 'done' },
    { batch: 'B-10', qty: 85.25, note: 'a,b', status: 'fault' },
    { batch: 'B-1', qty: null, note: 'say "hi"', status: 'idle' },
    { batch: 'B-3', qty: 7, note: 'two\nlines', status: 'done' },
  ];
  const props = {
    columns: [{ key: 'batch', title: 'Batch' }, { key: 'qty', format: 'number', align: 'right' }, { key: 'note' }],
  };
  const shown = tableCsv(props, data, { sort: 'batch', locale: 'en-US' });
  assert.deepEqual(shown.columns, ['Batch', 'Qty', 'Note'], 'the configured columns, in order, with their titles');
  assert.deepEqual(
    shown.rows.map((r) => r[0]),
    ['B-1', 'B-2', 'B-3', 'B-10'],
    'the active sort (natural order), not the arrival order',
  );
  assert.deepEqual(shown.rows[1], ['B-2', '1,200', 'plain'], 'numbers as the table displays them, locale-formatted');
  assert.deepEqual(shown.rows[0][1], '', 'a null cell is empty, as on screen');
  assert.equal(
    serialize(shown.columns, shown.rows),
    'Batch,Qty,Note\r\nB-1,,"say ""hi"""\r\nB-2,"1,200",plain\r\nB-3,7,"two\nlines"\r\nB-10,85.25,"a,b"',
    'the CSV carries exactly those cells, RFC 4180 quoted',
  );

  // the search filters the export too: what you see is what you get
  const filtered = tableCsv(props, data, { query: 'lines', locale: 'en-US' });
  assert.deepEqual(filtered.rows, [['B-3', '7', 'two\nlines']]);
});
