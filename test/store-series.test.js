'use strict';
// #200: the client store frees the chart series of widgets that are gone. The store is plain JS plus runes, so it
// loads here with a `$state` stand-in; everything goes through its public functions.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let S;
test.before(async () => {
  globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
  S = await import('../ui/src/lib/store.svelte.js');
});

const chart = (id, points = []) => ({ id, type: 'chart', props: {}, state: { points } });
const init = (...widgets) => S.dispatch({ t: 'init', app: {}, pages: [], widgets });
// points a new subscriber gets, then it leaves
const peek = (id) => {
  let got;
  S.subscribe(id, (pts) => (got = pts))();
  return got;
};

test('init without a chart frees its series', () => {
  init(chart('a', [[1, 't', 1]]));
  assert.equal(peek('a').length, 1);
  init();
  assert.equal(peek('a').length, 0);
});

test('a preview id with a live subscriber survives a new init', () => {
  init();
  S.seedSeries('sample:x', [[1, 't', 1]]);
  const unsub = S.subscribe('sample:x', () => {});
  init(chart('b'));
  assert.equal(peek('sample:x').length, 1);
  unsub();
});

test('the last unsubscribe frees a series that is not a widget, a widget keeps its points', () => {
  init(chart('c', [[1, 't', 1]]));
  S.subscribe('c', () => {})();
  assert.equal(peek('c').length, 1);

  S.seedSeries('new-1', [[1, 't', 1]]);
  const a = S.subscribe('new-1', () => {});
  const b = S.subscribe('new-1', () => {});
  a();
  assert.equal(peek('new-1').length, 1);
  b();
  assert.equal(peek('new-1').length, 0);
});

test('dropSeries frees a series and its listeners', () => {
  S.seedSeries('d', [[1, 't', 1]]);
  S.dropSeries('d');
  assert.equal(peek('d').length, 0);
});
