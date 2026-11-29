'use strict';
// Bar and pie data (#34): the browser (ui/src/lib/categorical.js) and the
// server (nodes/charts.js) apply messages the same way.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const server = require('../nodes/charts.js').applyData;
const load = () => import('../ui/src/lib/categorical.js');
const EMPTY = { labels: [], series: [], data: {} };

test('series per topic, label order, replace and clear: same on both sides', async () => {
  const { applyData } = await load();
  const steps = [
    [{ Mon: 3, Tue: '5', Bad: 'x', '': 1 }, { topic: '2025' }],
    [
      [{ label: 'Mon', value: 4 }, { label: 'Wed', value: 2 }, { label: 'Thu', value: 1, series: '2027' }, null, 'x'],
      { topic: '2026' },
    ],
    [{ Tue: 6 }, { topic: '2025' }], // replaces 2025: Mon is gone from it
    ['junk', { topic: '2025' }], // ignored
  ];
  let a = EMPTY;
  let b = EMPTY;
  for (const [payload, opts] of steps) {
    a = applyData(a, payload, opts);
    b = server(b, payload, opts);
    assert.deepEqual(a, b, JSON.stringify(payload));
  }
  assert.deepEqual(a, {
    labels: ['Mon', 'Tue', 'Wed', 'Thu'],
    series: ['2025', '2026', '2027'],
    data: { 2025: { Tue: 6 }, 2026: { Mon: 4, Wed: 2 }, 2027: { Thu: 1 } },
  });
  for (const clear of [null, [], {}]) assert.deepEqual(applyData(a, clear, {}), EMPTY);
});

test('pie (single): every message replaces all slices, item series ignored', async () => {
  const { applyData } = await load();
  let s = applyData(EMPTY, { A: 1, B: 2 }, { single: true, topic: 't' });
  s = applyData(s, [{ label: 'C', value: 3, series: 'x' }], { single: true });
  assert.deepEqual(s, { labels: ['C'], series: ['value'], data: { value: { C: 3 } } });
  assert.deepEqual(
    s,
    server(server(EMPTY, { A: 1, B: 2 }, { single: true }), [{ label: 'C', value: 3, series: 'x' }], { single: true }),
  );
});

test('niceTicks: round steps that cover the range', async () => {
  const { niceTicks } = await load();
  assert.deepEqual(niceTicks(0, 512, 5), [0, 200, 400, 600]);
  assert.deepEqual(niceTicks(0, 10, 5), [0, 2, 4, 6, 8, 10]);
  assert.deepEqual(niceTicks(-30, 45, 4), [-40, -20, 0, 20, 40, 60]);
  assert.deepEqual(niceTicks(0, 0.9, 4), [0, 0.25, 0.5, 0.75, 1]);
  assert.deepEqual(niceTicks(5, 5, 5), [5, 5.2, 5.4, 5.6, 5.8, 6]);
});
