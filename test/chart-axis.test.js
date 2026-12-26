'use strict';
// #449: the Y axis of a chart: a fixed range and limit lines (ui/src/lib/chart-axis.js), and the node's props.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cleanLimits, axisOf, axesOf, seriesList, yRange, placeLabels } = require('../nodes/lib/shared/chartAxis');

const pad = (a, b) => [a - 10, b + 10]; // stands for uPlot's automatic range
const range = (lo, hi, props) => yRange(lo, hi, axisOf(props), pad);

test('cleanLimits: a number or a numeric text; a row without one is dropped; an unknown colour is a warning', () => {
  assert.deepEqual(
    cleanLimits([
      { value: 80, label: 'High', color: 'danger' },
      { value: '20.5', color: 'pink' },
      { value: 0, label: 0 },
      { value: '' },
      { value: null },
      { value: true },
      { value: 'abc' },
      { value: Infinity },
      null,
      5,
    ]),
    [
      { value: 80, label: 'High', color: 'danger' },
      { value: 20.5, label: '', color: 'warning' },
      { value: 0, label: '0', color: 'warning' },
    ],
  );
  for (const bad of [undefined, null, 'x', {}, 5]) assert.deepEqual(cleanLimits(bad), []);
});

test('axisOf: empty is automatic, 0 is a number, and a range that is not in order is ignored', () => {
  assert.deepEqual(axisOf(), { min: null, max: null, limits: [] });
  assert.deepEqual(axisOf({ min: '', max: null }), { min: null, max: null, limits: [] });
  assert.deepEqual(axisOf({ min: 0, max: '100' }), { min: 0, max: 100, limits: [] });
  for (const [min, max] of [
    [10, 10],
    [20, 10],
  ])
    assert.deepEqual(axisOf({ min, max }), { min: null, max: null, limits: [] });
});

test('axesOf: the series named on the right get their own range and limits; none named, one axis', () => {
  assert.deepEqual(seriesList(' Pressure, PLC1/Flow ,,'), ['Pressure', 'PLC1/Flow']);
  assert.deepEqual(seriesList(['Pressure', '', null, 5]), ['Pressure', '5']);
  assert.deepEqual(seriesList(undefined), []);
  const limits = [{ value: 80 }, { value: 6, axis: 'right' }, { value: 1, axis: 'top' }];
  const one = axesOf({ min: 0, max: 100, limits, rightMax: 10 });
  assert.equal(one.right, null);
  assert.deepEqual([one.left.min, one.left.max, one.left.limits.map((l) => l.value)], [0, 100, [80, 1]]);
  const two = axesOf({ limits, rightSeries: 'Pressure', rightMin: 0, rightMax: '10' });
  assert.deepEqual(two.series, ['Pressure']);
  assert.deepEqual(
    [two.right.min, two.right.max, two.right.limits],
    [0, 10, [{ value: 6, label: '', color: 'warning', axis: 'right' }]],
  );
});

test('yRange: with nothing set it is the automatic range, and no data stays without one', () => {
  assert.deepEqual(range(3, 7, {}), [-7, 17]);
  assert.deepEqual(range(null, null, {}), [null, null]);
});

test('yRange: a fixed end is used as it is, whatever the data', () => {
  assert.deepEqual(range(3, 7, { min: 0, max: 100 }), [0, 100]);
  assert.deepEqual(range(-50, 700, { min: 0, max: 100 }), [0, 100]);
  assert.deepEqual(range(null, null, { min: 0, max: 100 }), [0, 100]);
  assert.deepEqual(range(3, 7, { min: 0 }), [0, 17]);
  assert.deepEqual(range(3, 7, { max: 100 }), [-7, 100]);
});

test('yRange: an automatic end makes room for the limits, a fixed one does not', () => {
  const limits = [{ value: 80 }, { value: -5 }];
  assert.deepEqual(range(3, 7, { limits }), [-15, 90]);
  assert.deepEqual(range(3, 7, { limits, min: 0, max: 50 }), [0, 50]);
  assert.deepEqual(range(null, null, { limits }), [-15, 90], 'limits show before the first value');
});

test('yRange: the ends are always in order, also with uPlot’s own range and all the data on the other side', () => {
  for (const p of [pad, (a, b) => [a, b], (a, b) => [Math.min(0, a), Math.max(100, b)]])
    for (const props of [{ min: 0 }, { max: 0 }, { min: 50 }, { max: -50 }, { min: -50 }])
      for (const [lo, hi] of [
        [-200, -100],
        [100, 200],
        [0, 0],
        [null, null],
      ]) {
        const [a, b] = yRange(lo, hi, axisOf(props), p);
        assert.ok(a < b, `${JSON.stringify(props)} ${lo}..${hi}: ${a} < ${b}`);
        if ('min' in props) assert.equal(a, props.min);
        if ('max' in props) assert.equal(b, props.max);
      }
});

test('placeLabels: above the line at the right; below near the top; to the left when two limits are close', () => {
  const box = { left: 0, top: 0, right: 200, bottom: 100 };
  assert.deepEqual(placeLabels([{ y: 50, w: 40 }], box, 16), [{ x: 160, y: 34 }]);
  assert.deepEqual(placeLabels([{ y: 5, w: 40 }], box, 16), [{ x: 160, y: 5 }]);
  assert.deepEqual(
    placeLabels(
      [
        { y: 50, w: 40 },
        { y: 52, w: 40 },
        { y: 54, w: 40 },
      ],
      box,
      16,
    ),
    [
      { x: 160, y: 34 },
      { x: 160, y: 52 },
      { x: 0, y: 38 },
    ],
  );
  assert.deepEqual(placeLabels([{ y: 50, w: 400 }], box, 16), [null], 'no room for the text');
});
