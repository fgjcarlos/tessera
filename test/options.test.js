'use strict';
// Dropdown option helpers, and parity with the runtime's copy.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/lib/options.js');

test('normalizeOptions: strings, numbers, typed objects; invalid entries dropped', async () => {
  const { normalizeOptions } = await load();
  assert.deepEqual(normalizeOptions(['a', 2]), [
    { label: 'a', value: 'a' },
    { label: '2', value: 2 },
  ]);
  assert.deepEqual(
    normalizeOptions([
      { label: 'Two', value: '2', type: 'num' },
      { value: 'false', type: 'bool' },
      { label: 'Bad', value: 'x', type: 'num' },
      { label: 'Empty', value: '' },
      null,
    ]),
    [
      { label: 'Two', value: 2 },
      { label: 'false', value: false },
    ],
  );
  assert.deepEqual(normalizeOptions('nope'), []);
});

test('sameValue and filterOptions', async () => {
  const { sameValue, filterOptions } = await load();
  assert.ok(sameValue(2, '2'));
  assert.ok(sameValue(true, 'true'));
  assert.ok(!sameValue(null, 'null'));
  assert.ok(!sameValue(undefined, ''));
  const opts = [
    { label: 'Olive oil 1 L', value: 'olive-1' },
    { label: 'Sunflower 5 L', value: 'sun-5' },
  ];
  assert.deepEqual(
    filterOptions(opts, 'oil 1').map((o) => o.value),
    ['olive-1'],
  );
  assert.deepEqual(
    filterOptions(opts, 'SUN').map((o) => o.value),
    ['sun-5'],
  );
  assert.equal(filterOptions(opts, '  ').length, 2);
});
