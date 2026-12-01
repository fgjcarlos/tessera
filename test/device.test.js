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

// ---- editing on the phone preview (#105, T3): ordering and rows are pure, the builder only applies them

const reading = (...ids) => ids.map((id) => ({ id, phoneOrder: null }));

test('movePhone: moving a widget writes the phoneOrder of those whose place changed, nothing else', () => {
  const items = reading('a', 'b', 'c', 'd');
  // c to the top: c 0, a 1, b 2; d keeps its reading position (3) so it stays automatic
  assert.deepEqual(D.movePhone(items, 'c', 0), { a: 1, b: 2, c: 0, d: null });
  // a to the end
  assert.deepEqual(D.movePhone(items, 'a', 3), { a: 3, b: 0, c: 1, d: 2 });
  // the result is the order the author sees: applying it gives the dragged order
  for (const [id, to, want] of [
    ['c', 0, 'c,a,b,d'],
    ['a', 3, 'b,c,d,a'],
    ['b', 2, 'a,c,b,d'],
    ['d', 1, 'a,d,b,c'],
  ]) {
    const out = D.movePhone(items, id, to);
    assert.equal(D.phoneIds(items.map((it) => ({ ...it, phoneOrder: out[it.id] }))).join(), want);
  }
});

test('movePhone: no change (or back to reading order) leaves every widget automatic', () => {
  const items = reading('a', 'b', 'c');
  assert.deepEqual(D.movePhone(items, 'b', 1), { a: null, b: null, c: null });
  const moved = reading('a', 'b', 'c').map((it, i) => ({ ...it, phoneOrder: [1, 2, 0][i] })); // c, a, b
  assert.deepEqual(D.movePhone(moved, 'c', 2), { a: null, b: null, c: null }); // c back to the end: clears them
});

test('movePhone: starts from the order shown now (explicit phoneOrder, ties and automatic widgets)', () => {
  const items = [
    { id: 'a', phoneOrder: null },
    { id: 'b', phoneOrder: 0 },
    { id: 'c', phoneOrder: null },
  ]; // shown: b, a, c
  assert.equal(D.phoneIds(items).join(), 'b,a,c');
  const out = D.movePhone(items, 'c', 0); // c first: c, b, a
  assert.equal(D.phoneIds(items.map((it) => ({ ...it, phoneOrder: out[it.id] }))).join(), 'c,b,a');
  assert.deepEqual(Object.keys(out).sort(), ['a', 'b', 'c']); // only phone order: nothing about col, row, width, height
  assert.ok(Object.values(out).every((v) => v === null || Number.isInteger(v)));
});

test('movePhone: the target is clamped; an unknown id changes nothing', () => {
  const items = reading('a', 'b');
  assert.deepEqual(D.movePhone(items, 'a', 99), { a: 1, b: 0 });
  assert.deepEqual(D.movePhone(items, 'a', -5), { a: null, b: null });
  assert.deepEqual(D.movePhone(items, 'zz', 0), { a: null, b: null });
});

test('phoneRows: whole rows from the drag distance, at least 1, at most 99', () => {
  assert.equal(D.phoneRows(2, 0, 120), 2);
  assert.equal(D.phoneRows(2, 130, 120), 3);
  assert.equal(D.phoneRows(2, 59, 120), 2); // rounds to the nearest row
  assert.equal(D.phoneRows(2, -400, 120), 1);
  assert.equal(D.phoneRows(98, 400, 120), 99);
});
