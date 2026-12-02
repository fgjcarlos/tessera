'use strict';
// #169: the browser keeps chart points ordered by timestamp the same way the server does (nodes/charts.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('insertPoint: appends in order, inserts older points in place, equal timestamps keep arrival order', async () => {
  const { insertPoint } = await import('../ui/src/lib/points.js');
  const pts = [];
  for (const p of [
    [30, 'a', 1],
    [10, 'a', 2],
    [20, 'a', 3],
    [20, 'b', 4],
    [40, 'a', 5],
    [10, 'b', 6],
  ])
    insertPoint(pts, p);
  assert.deepEqual(
    pts.map((p) => [p[0], p[2]]),
    [
      [10, 2],
      [10, 6],
      [20, 3],
      [20, 4],
      [30, 1],
      [40, 5],
    ],
  );
});

test('seriesFor: the builder sample of a multi-series chart is ordered by timestamp', async () => {
  const { seriesFor } = await import('../ui/src/lib/catalog.js');
  const pts = seriesFor({ series: ['A', 'B'] });
  assert.equal(pts.length, 240);
  assert.deepEqual(
    pts.map((p) => p[0]),
    pts.map((p) => p[0]).sort((a, b) => a - b),
  );
});
