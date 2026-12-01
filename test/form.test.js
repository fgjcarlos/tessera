'use strict';
// Form widget: the browser (ui/src/lib/form.js) and the server (its generated copy, nodes/lib/shared/form.js)
// must agree on fields, defaults and validation.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const server = require('../nodes/inputs.js').form;
const load = () => import('../ui/src/lib/form.js');

const FIELDS = [
  { key: 'name', label: 'Name', type: 'text', required: true },
  { key: 'qty', type: 'number', min: 1, max: 10, value: '5' },
  { key: 'mode', type: 'select', options: ['auto', { label: 'Manual', value: 'man' }, { value: 2, type: 'num' }] },
  { key: 'on', type: 'toggle', value: 'true' },
  { key: 'day', type: 'date', value: 1767225600000 },
  { key: 'weird', type: 'nope', value: 3 },
  { key: '' },
  null,
];

test('cleanFields: defaults, types and options match on both sides', async () => {
  const ui = await load();
  const a = ui.cleanFields(FIELDS);
  assert.deepEqual(a, server.cleanFields(FIELDS));
  assert.deepEqual(
    a.map((f) => [f.key, f.type, f.value]),
    [
      ['name', 'text', ''],
      ['qty', 'number', 5],
      ['mode', 'select', null],
      ['on', 'toggle', true],
      ['day', 'date', '2026-01-01'],
      ['weird', 'text', '3'],
    ],
  );
  assert.deepEqual(
    a[2].options.map((o) => o.value),
    ['auto', 'man', 2],
  );
  assert.deepEqual(ui.cleanFields(a), a, 'cleaning twice changes nothing (builder previews)');
});

test('validateForm: same verdicts in the browser and on the server', async () => {
  const ui = await load();
  const fields = ui.cleanFields(FIELDS);
  const cases = [
    {},
    { name: '  ' },
    { name: 'Ann', qty: '0' },
    { name: 'Ann', qty: '11' },
    { name: 'Ann', qty: 'x' },
    { name: 'Ann', qty: '2,5', mode: '2', on: 'on', day: '2026-02-30' },
    { name: 'Ann', qty: '', mode: 'nope', day: '01/02/2026' },
    { name: 'Ann', qty: 3, mode: 'man', on: false, day: '2026-02-28' },
  ];
  for (const c of cases)
    assert.deepEqual(ui.validateForm(fields, c), server.validateForm(fields, c), JSON.stringify(c));
  assert.deepEqual(ui.validateForm(fields, cases[0]).errors, { name: 'Required' });
  assert.deepEqual(ui.validateForm(fields, cases.at(-1)), {
    ok: true,
    value: { name: 'Ann', qty: 3, mode: 'man', on: false, day: '2026-02-28', weird: '' },
    errors: {},
  });
  assert.deepEqual(ui.validateForm(fields, cases[5]).errors, { day: 'Invalid date' });
});

test('initialValues: pre-fill only the fields it names, coerced', async () => {
  const ui = await load();
  const fields = ui.cleanFields(FIELDS);
  assert.deepEqual(ui.initialValues(fields, { qty: '7', mode: 2, on: 0, other: 1 }), {
    name: '',
    qty: 7,
    mode: 2,
    on: false,
    day: '2026-01-01',
    weird: '3',
  });
  assert.deepEqual(ui.initialValues(fields, null).qty, 5);
});
