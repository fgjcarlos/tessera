'use strict';
// Builder preview with sample data (#110): the pure part (ui/src/lib/sample.js), what a widget shows in Sample mode.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let S, C;
test.before(async () => {
  S = await import('../ui/src/lib/sample.js');
  C = await import('../ui/src/lib/catalog.js');
});

const live = (type, state, extra = {}) => ({ id: 'w1', type, props: { label: 'L' }, state, ...extra });

test('sampleView: the widget shows its catalog sample; everything else, and the live widget, stay untouched', () => {
  const w = live('gauge', { value: 3 }, { width: 4 });
  const frozen = JSON.stringify(w);
  const v = S.sampleView(w, C.CATALOG.gauge);
  assert.deepEqual(v.state, C.CATALOG.gauge.sample());
  assert.deepEqual({ ...v, state: null }, { ...w, state: null });
  assert.equal(JSON.stringify(w), frozen, 'the live widget is not mutated');
});

test('sampleView: a null or absent sample keeps the live state (D4)', () => {
  const w = live('button', { value: 'live' });
  assert.equal(C.CATALOG.button.sample(), null);
  assert.equal(S.sampleView(w, C.CATALOG.button), w);
  assert.equal(S.sampleView(w, {}), w);
  assert.equal(S.sampleView(w, undefined), w);
});

test('sampleView: a chart gets its own series id, so the live points are never replaced (D2)', () => {
  const w = live('chart', null);
  const v = S.sampleView(w, C.CATALOG.chart);
  assert.notEqual(v.id, w.id);
  assert.equal(v.id, S.sampleId(w.id));
  assert.equal(w.id, 'w1');
});

test('sampleView: an extension widget uses its registered catalog.sample, or keeps the live state', () => {
  C.registerExtensions({
    'x-with': { url: 'x', catalog: { label: 'With', sample: { n: 7 } } },
    'x-without': { url: 'x', catalog: { label: 'Without' } },
  });
  try {
    const a = S.sampleView(live('x-with', { n: 1 }), C.CATALOG['x-with']);
    assert.deepEqual(a.state, { n: 7 });
    const w = live('x-without', { n: 1 });
    assert.equal(S.sampleView(w, C.CATALOG['x-without']), w);
  } finally {
    C.registerExtensions({});
  }
});
