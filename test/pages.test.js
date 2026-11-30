'use strict';
// Duplicate page (#92): the copy's path (-copy, -copy-2…) and its place in the navigation.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let P;
test.before(async () => {
  P = await import('../ui/src/lib/pages.js');
});

test('copyPath: <path>-copy, then -copy-2, -copy-3… when taken', () => {
  assert.equal(P.copyPath('sales', ['sales']), 'sales-copy');
  assert.equal(P.copyPath('sales', ['sales', 'sales-copy']), 'sales-copy-2');
  assert.equal(P.copyPath('sales', ['sales', 'sales-copy', 'sales-copy-2']), 'sales-copy-3');
  // a gap is filled; unrelated paths don't matter
  assert.equal(P.copyPath('sales', ['sales-copy', 'sales-copy-3', 'other']), 'sales-copy-2');
});

test('copyPath: copying a copy appends again, and an empty path falls back to page', () => {
  assert.equal(P.copyPath('sales-copy', ['sales', 'sales-copy']), 'sales-copy-copy');
  assert.equal(P.copyPath('', []), 'page-copy');
});

test('orderAfter: the copy goes right after the original and every page is renumbered', () => {
  assert.deepEqual(P.orderAfter(['a', 'b', 'c'], 'a', 'a2'), { a: 0, a2: 1, b: 2, c: 3 });
  assert.deepEqual(P.orderAfter(['a', 'b', 'c'], 'b', 'b2'), { a: 0, b: 1, b2: 2, c: 3 });
  assert.deepEqual(P.orderAfter(['a', 'b', 'c'], 'c', 'c2'), { a: 0, b: 1, c: 2, c2: 3 });
});

test('orderAfter: an unknown original goes last; the input is not changed', () => {
  const ids = ['a', 'b'];
  assert.deepEqual(P.orderAfter(ids, 'zzz', 'n'), { a: 0, b: 1, n: 2 });
  assert.deepEqual(ids, ['a', 'b']);
});
