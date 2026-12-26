'use strict';
// #449: the zoom of a chart's time axis (ui/src/lib/chart-zoom.js) and the labels of that axis.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../ui/src/lib/chart-zoom.js');
const near = (a, b) => assert.ok(Math.abs(a.from - b.from) < 1e-6 && Math.abs(a.to - b.to) < 1e-6, JSON.stringify(a));

test('clampRange: inside what there is, never shorter than the minimum, null with no room', async () => {
  const { clampRange, MIN_SPAN } = await load();
  const ext = { from: 0, to: 100 };
  assert.deepEqual(clampRange({ from: 20, to: 60 }, ext), { from: 20, to: 60 });
  assert.deepEqual(clampRange({ from: -30, to: 10 }, ext), { from: 0, to: 40 }, 'moved, not squeezed');
  assert.deepEqual(clampRange({ from: 90, to: 130 }, ext), { from: 60, to: 100 });
  assert.deepEqual(clampRange({ from: -500, to: 500 }, ext), ext);
  const tiny = clampRange({ from: 50, to: 50.1 }, ext);
  assert.equal(tiny.to - tiny.from, MIN_SPAN);
  assert.equal(clampRange({ from: 0, to: 1 }, { from: 0, to: 1 }), null);
  assert.equal(clampRange({ from: 0, to: 1 }, { from: NaN, to: 1 }), null);
});

test('zoomAround and pan: the moment under the pointer stays; a move keeps the length', async () => {
  const { zoomAround, pan } = await load();
  near(zoomAround({ from: 0, to: 100 }, 0.5, 0.5), { from: 25, to: 75 });
  near(zoomAround({ from: 0, to: 100 }, 0, 2), { from: 0, to: 200 });
  near(zoomAround({ from: 0, to: 100 }, 1, 0.1), { from: 90, to: 100 });
  near(pan({ from: 100, to: 200 }, -0.2), { from: 80, to: 180 });
});

test('pinch: what was under each finger stays under it, in any order, and two fingers together do not break it', async () => {
  const { pinch } = await load();
  const r = { from: 0, to: 100 };
  near(pinch(r, [0.4, 0.6], [0.2, 0.8]), { from: 100 / 3, to: 200 / 3 });
  near(pinch(r, [0.6, 0.4], [0.8, 0.2]), { from: 100 / 3, to: 200 / 3 });
  near(pinch(r, [0.2, 0.4], [0.5, 0.7]), { from: -30, to: 70 }); // moved together: a pan
  const odd = pinch(r, [0.5, 0.5], [0.5, 0.5]);
  assert.ok(Number.isFinite(odd.from) && odd.to > odd.from);
});

test('sameRange, the steps of the axis and the texts that fit', async () => {
  const { sameRange, TIME_STEPS, fits } = await load();
  assert.equal(sameRange({ from: 0.1, to: 99.9 }, { from: 0, to: 100 }), true);
  assert.equal(sameRange({ from: 5, to: 100 }, { from: 0, to: 100 }), false);
  assert.deepEqual(
    [...TIME_STEPS].sort((a, b) => a - b),
    TIME_STEPS,
    'in order',
  );
  assert.ok(TIME_STEPS[0] === 1 && TIME_STEPS.includes(120), 'no parts of a second; 2 minutes for a narrow chart');
  assert.equal(fits('05:16:00 PM', 300, -46, 304), false, 'cut by the edge');
  assert.equal(fits('05:16:00 PM', 250, -46, 304), true);
});
