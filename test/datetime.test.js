'use strict';
// Date / time picker (#35): the browser (ui/src/lib/datetime.js) and the
// server (nodes/inputs.js) check values the same way.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const server = require('../nodes/inputs.js').datetime;
const load = () => import('../ui/src/lib/datetime.js');

test('checkValue: same verdicts in the browser and on the server', async () => {
  const { checkValue } = await load();
  const cases = [
    ['date', '2026-12-01', {}],
    ['date', '2026-02-30', {}],
    ['date', '2026-12-01', { min: '2026-12-02' }],
    ['date', '2026-12-03', { max: '2026-12-02' }],
    ['date', '', { required: true }],
    ['date', '', {}],
    ['time', '14:30', { min: '08:00', max: '18:00' }],
    ['time', '07:59', { min: '08:00' }],
    ['time', '24:00', {}],
    ['datetime', '2026-12-01T14:30', { max: '2026-12-01' }],
    ['datetime', '2026-12-02T00:00', { max: '2026-12-01' }],
    ['datetime', '2026-12-01T14:30', { min: '2026-12-01T15:00' }],
    ['datetime', '2026-12-01', {}],
    ['range', { from: '2026-12-01', to: '2026-12-07' }, {}],
    ['range', { from: '2026-12-07', to: '2026-12-01' }, {}],
    ['range', { from: '2026-12-01', to: '' }, {}],
    ['range', { from: '', to: '' }, { required: true }],
    ['range', { from: '2026-11-30', to: '2026-12-02' }, { min: '2026-12-01' }],
  ];
  const verdicts = cases.map(([m, v, p]) => checkValue(m, v, p));
  cases.forEach(([m, v, p], i) =>
    assert.deepEqual(verdicts[i], server.checkValue(m, v, p), `${m} ${JSON.stringify(v)}`),
  );
  assert.deepEqual(
    verdicts.map((r) => r.error ?? 'ok'),
    [
      'ok',
      'Invalid date',
      'From 2026-12-02',
      'Until 2026-12-02',
      'Required',
      'ok',
      'ok',
      'From 08:00',
      'Invalid time',
      'ok',
      'Until 2026-12-01',
      'From 2026-12-01T15:00',
      'Invalid date',
      'ok',
      'End before start',
      'Pick an end date',
      'Required',
      'From 2026-12-01',
    ],
  );
});

test('toInput: what the flow sends → what the inputs show (local time)', async () => {
  const { toInput } = await load();
  const t = new Date(2026, 11, 1, 14, 30).getTime(); // local
  assert.equal(toInput('date', '2026-12-01'), '2026-12-01');
  assert.equal(toInput('date', t), '2026-12-01');
  assert.equal(toInput('time', '14:30:59'), '14:30');
  assert.equal(toInput('time', t), '14:30');
  assert.equal(toInput('datetime', new Date(t).toISOString()), '2026-12-01T14:30');
  assert.equal(toInput('datetime', '2026-12-01'), '2026-12-01T00:00');
  assert.deepEqual(toInput('range', ['2026-12-01', t]), { from: '2026-12-01', to: '2026-12-01' });
  assert.deepEqual(toInput('range', null), { from: '', to: '' });
  for (const bad of [null, '', 'nope', NaN, {}]) assert.equal(toInput('date', bad), '');
});

test('timestampOf: local midnight, the minute, or the whole range', async () => {
  const { timestampOf } = await load();
  assert.equal(timestampOf('date', '2026-12-01'), new Date(2026, 11, 1).getTime());
  assert.equal(timestampOf('datetime', '2026-12-01T14:30'), new Date(2026, 11, 1, 14, 30).getTime());
  assert.equal(timestampOf('time', '14:30'), null);
  assert.deepEqual(timestampOf('range', { from: '2026-12-01', to: '2026-12-07' }), {
    from: new Date(2026, 11, 1).getTime(),
    to: new Date(2026, 11, 7, 23, 59, 59, 999).getTime(),
  });
});
