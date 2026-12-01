'use strict';
// Per-device layout (#105): the phone order of a region's widgets.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let D;
test.before(async () => {
  D = await import('../ui/src/lib/device.js');
});

const ids = (items) => items.map((x) => x.id).join();
const rank = (items) => ids([...items].sort((a, b) => D.phoneRanks(items)[a.id] - D.phoneRanks(items)[b.id]));

test('phoneRanks: no phoneOrder → reading order (0, 1, 2…)', () => {
  assert.deepEqual(D.phoneRanks([{ id: 'a' }, { id: 'b' }, { id: 'c' }]), { a: 0, b: 1, c: 2 });
  assert.deepEqual(D.phoneRanks([]), {});
});

test('phoneOrder is the position on phones; unset widgets keep their reading position', () => {
  const abc = (po) => ['a', 'b', 'c', 'd'].map((id, i) => ({ id, phoneOrder: po[i] ?? null }));
  assert.equal(rank(abc([0])), 'a,b,c,d');
  assert.equal(rank(abc([null, null, null, 0])), 'd,a,b,c'); // d to the top
  assert.equal(rank(abc([3])), 'b,c,a,d'); // a goes to position 3: ties with d (unset, index 3), set wins
  assert.equal(rank(abc([2, 1, 0, 3])), 'c,b,a,d'); // all set: sorted by it
});

test('phoneOrder ties: set before unset, then reading order; ranks are always 0..n-1', () => {
  const items = [{ id: 'a' }, { id: 'b', phoneOrder: 0 }, { id: 'c', phoneOrder: 0 }];
  assert.deepEqual(D.phoneRanks(items), { b: 0, c: 1, a: 2 });
  const r = D.phoneRanks([{ id: 'x', phoneOrder: 99 }, { id: 'y' }, { id: 'z', phoneOrder: 5 }]);
  assert.deepEqual(Object.values(r).sort(), [0, 1, 2]);
});

test('cleanHideOn: only phone and tablet, anything else dropped', () => {
  assert.deepEqual(D.cleanHideOn(['tablet', 'desktop', 'phone', 'phone', 3, null]), ['phone', 'tablet']);
  assert.deepEqual(D.cleanHideOn('phone'), []);
  assert.deepEqual(D.cleanHideOn(undefined), []);
});
