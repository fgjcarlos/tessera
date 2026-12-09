// #89: the state timeline's bound (ui/src/lib/timeline.js), shared by the runtime and the browser.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { trimChanges } = require('../nodes/lib/shared/timeline.js');

const P = (ts, s) => [ts, s, 'run'];

test('trimChanges: under the bound nothing changes', () => {
  const pts = [P(1, 'a'), P(2, 'b')];
  assert.equal(trimChanges(pts, 2), pts);
});

test("trimChanges: the oldest go first, but never a series' last change", () => {
  const pts = [P(1, 'quiet'), P(2, 'busy'), P(3, 'busy'), P(4, 'busy')];
  assert.deepEqual(trimChanges(pts, 2), [P(1, 'quiet'), P(4, 'busy')]);
});

test('trimChanges: one series is a plain oldest-first trim', () => {
  const pts = [P(1, 'a'), P(2, 'a'), P(3, 'a')];
  assert.deepEqual(trimChanges(pts, 2), [P(2, 'a'), P(3, 'a')]);
});

test('trimChanges: more series than the bound keeps one change each', () => {
  const pts = [P(1, 'a'), P(2, 'b'), P(3, 'c'), P(4, 'a')];
  assert.deepEqual(trimChanges(pts, 2), [P(2, 'b'), P(3, 'c'), P(4, 'a')]);
});
