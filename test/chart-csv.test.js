'use strict';
// CSV export of chart, bar and pie (#251, design note on #90 §5): the pure builders behind the header buttons.
// Their columns and rows feed straight into `download()` of ui/src/lib/csv-export.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/lib/chart-csv.js');
const csv = () => import('../ui/src/lib/csv-export.js');

test('chartCsv: time (ISO 8601 UTC), series, raw value — only the points inside the x range, in order', async () => {
  const { chartCsv } = await load();
  const T = Date.UTC(2026, 11, 9, 10, 0, 0);
  const pts = [
    [T - 5000, 'Temp', 20.5],
    [T - 2000, 'Temp', 21],
    [T - 2000, 'Set', 22],
    [T, 'Temp', -3],
    [T + 1000, 'Temp', 99],
  ];
  // the range uPlot draws, in seconds: both ends are on screen
  const { serialize } = await csv();
  const out = chartCsv(pts, { min: (T - 2000) / 1000, max: T / 1000 });
  assert.deepEqual(out.columns, ['time', 'series', 'value']);
  assert.deepEqual(out.rows, [
    ['2026-12-09T09:59:58.000Z', 'Temp', 21],
    ['2026-12-09T09:59:58.000Z', 'Set', 22],
    ['2026-12-09T10:00:00.000Z', 'Temp', -3],
  ]);
  assert.equal(
    serialize(out.columns, out.rows),
    'time,series,value\r\n2026-12-09T09:59:58.000Z,Temp,21\r\n2026-12-09T09:59:58.000Z,Set,22\r\n2026-12-09T10:00:00.000Z,Temp,-3',
  );
});

test('chartCsv: a gap point is an empty value; no plot yet or no points is the header alone', async () => {
  const { chartCsv } = await load();
  const out = chartCsv([[1000, 'a', null]], { min: 0, max: 2 });
  assert.deepEqual(out.rows, [['1970-01-01T00:00:01.000Z', 'a', '']]);
  assert.deepEqual(chartCsv([[1000, 'a', 1]], {}).rows, [], 'no x range (the plot was never drawn): nothing to export');
  assert.deepEqual(chartCsv([], { min: 0, max: 1 }), { columns: ['time', 'series', 'value'], rows: [] });
  assert.deepEqual(chartCsv([[1000, 'a', 1]], { min: 5, max: 9 }).rows, [], 'outside the window: nothing');
});

test('chartCsv: a timestamp that is not a date does not throw (empty time)', async () => {
  const { chartCsv } = await load();
  assert.deepEqual(chartCsv([[1e20, 'a', 1]], { min: 0, max: 1e18 }).rows, [['', 'a', 1]]);
});

test('categoricalCsv: header = label + series names, one row per label, raw numbers, a missing value is empty', async () => {
  const { categoricalCsv } = await load();
  const state = {
    labels: ['Mon', 'Tue', 'Wed'],
    series: ['Line 1', 'Line 2'],
    data: { 'Line 1': { Mon: 420, Tue: 0, Wed: 398.5 }, 'Line 2': { Mon: 380 } },
  };
  const { serialize } = await csv();
  const out = categoricalCsv(state);
  assert.deepEqual(out.columns, ['label', 'Line 1', 'Line 2']);
  assert.deepEqual(out.rows, [
    ['Mon', 420, 380],
    ['Tue', 0, ''],
    ['Wed', 398.5, ''],
  ]);
  assert.equal(out.rows.length, state.labels.length, 'N labels, N data rows');
  assert.equal(serialize(out.columns, out.rows), 'label,Line 1,Line 2\r\nMon,420,380\r\nTue,0,\r\nWed,398.5,');
});

test('categoricalCsv: a pie is single — label and value; empty state is the header alone', async () => {
  const { categoricalCsv } = await load();
  const pie = {
    labels: ['Changeover', 'Breakdown'],
    series: ['value'],
    data: { value: { Changeover: 42, Breakdown: 27 } },
  };
  assert.deepEqual(categoricalCsv(pie, { single: true }), {
    columns: ['label', 'value'],
    rows: [
      ['Changeover', 42],
      ['Breakdown', 27],
    ],
  });
  assert.deepEqual(categoricalCsv(undefined, { single: true }), { columns: ['label', 'value'], rows: [] });
  assert.deepEqual(categoricalCsv({ labels: [], series: [], data: {} }), { columns: ['label'], rows: [] });
});
