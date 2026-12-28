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

test('password: no default and no pre-fill, the value is kept as typed, and it can be taken out of a set of values', async () => {
  const ui = await load();
  const raw = [
    { key: 'user', type: 'text' },
    { key: 'pin', type: 'password', required: true, value: 'hunter2' },
  ];
  const fields = ui.cleanFields(raw);
  assert.deepEqual(fields, server.cleanFields(raw));
  assert.deepEqual([fields[1].type, fields[1].value], ['password', '']);
  assert.deepEqual(ui.initialValues(fields, { user: 'ana', pin: 'hunter2' }), { user: 'ana', pin: '' });
  assert.deepEqual(ui.validateForm(fields, { user: '', pin: '' }).errors, { pin: 'Required' });
  assert.equal(ui.validateForm(fields, { pin: ' a b ' }).value.pin, ' a b ', 'spaces are part of a password');
  assert.deepEqual(ui.withoutPasswords(fields, { user: 'ana', pin: 'x' }), { user: 'ana' });
  const same = { user: 'ana' };
  assert.equal(ui.withoutPasswords(fields, same), same);
  assert.equal(ui.withoutPasswords(fields, null), null);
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

test('number fields: only decimal numbers, a decimal comma is a point (#335)', async () => {
  const ui = await load();
  const [f] = ui.cleanFields([{ key: 'n', type: 'number' }]);
  const cases = [
    ['12', { ok: true, value: 12 }],
    ['-1.5', { ok: true, value: -1.5 }],
    ['+.5', { ok: true, value: 0.5 }],
    ['2.', { ok: true, value: 2 }],
    ['1e3', { ok: true, value: 1000 }],
    ['1.5E-2', { ok: true, value: 0.015 }],
    [' 7 ', { ok: true, value: 7 }],
    ['2,5', { ok: true, value: 2.5 }],
    ['1,000', { ok: true, value: 1 }],
    [3, { ok: true, value: 3 }],
    ['0x10', { ok: false, error: 'Not a number' }],
    ['0b11', { ok: false, error: 'Not a number' }],
    ['0o7', { ok: false, error: 'Not a number' }],
    ['1,000,000', { ok: false, error: 'Not a number' }],
    ['1.000,5', { ok: false, error: 'Not a number' }],
    ['1 000', { ok: false, error: 'Not a number' }],
    ['Infinity', { ok: false, error: 'Not a number' }],
    ['.', { ok: false, error: 'Not a number' }],
    ['e5', { ok: false, error: 'Not a number' }],
    ['1e400', { ok: false, error: 'Not a number' }],
  ];
  for (const [raw, want] of cases) {
    assert.deepEqual(ui.checkField(f, raw), want, `browser ${JSON.stringify(raw)}`);
    assert.deepEqual(server.validateForm([f], { n: raw }), ui.validateForm([f], { n: raw }), `server ${raw}`);
  }
  // defaults and pre-fills follow the same rule: a hex string is no number
  assert.equal(ui.cleanFields([{ key: 'n', type: 'number', value: '0x10' }])[0].value, null);
  assert.equal(server.cleanFields([{ key: 'n', type: 'number', value: '0x10' }])[0].value, null);
  assert.deepEqual(ui.initialValues([f], { n: '0b11' }), { n: null });
  assert.deepEqual(ui.initialValues([f], { n: '2,5' }), { n: 2.5 });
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

test('select with several, and long text (#457): same verdicts in the browser and on the server', async () => {
  const ui = await load();
  const raw = [
    {
      key: 'lines',
      type: 'select',
      multiple: true,
      required: true,
      options: ['a', 'b, c', { value: '3', type: 'num' }],
    },
    { key: 'note', type: 'multiline', rows: '40' },
    { key: 'one', type: 'select', options: 'x, y' },
  ];
  const fields = ui.cleanFields(raw);
  assert.deepEqual(fields, server.cleanFields(raw));
  assert.deepEqual([fields[0].multiple, fields[0].value, fields[1].rows], [true, [], 20]);
  assert.ok(!('multiple' in fields[2]) && !('rows' in fields[2]), 'the others are what they were');
  assert.equal(ui.cleanFields([{ key: 'n', type: 'multiline' }])[0].rows, 3);

  const lines = (v) => ui.checkField(fields[0], v);
  for (const [v, want] of [
    [['3', 'a'], { ok: true, value: ['a', 3] }],
    ['b, c', { ok: true, value: ['b, c'] }],
    [[], { ok: false, error: 'Required' }],
    [null, { ok: false, error: 'Required' }],
    [['a', 'z'], { ok: false, error: 'Not an option' }],
  ]) {
    assert.deepEqual(lines(v), want, JSON.stringify(v));
    assert.deepEqual(server.validateForm([fields[0]], { lines: v }), ui.validateForm([fields[0]], { lines: v }));
  }
  assert.deepEqual(ui.checkField({ ...fields[0], required: false }, null), { ok: true, value: [] });
  // the dialog writes a default as text; a pre-fill can be one value; what is not an option is left out
  const start = (v) => ui.initialValues(fields, { lines: v }).lines;
  assert.deepEqual(
    [start('3, a'), start('b, c'), start(3), start(['z', 'a']), start(null)],
    [['a', 3], ['b, c'], [3], ['a'], []],
  );
});
