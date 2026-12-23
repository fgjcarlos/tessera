// The edits the inspector's list fields share (columns, options, form fields, states).
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('patched, without and moved return a new list and leave the old one', async () => {
  const { patched, without, moved } = await import('../ui/src/shell/list-edit.js');
  const list = [{ k: 'a' }, { k: 'b', n: 1 }, { k: 'c' }];
  const keys = (l) => l.map((x) => x.k).join('');
  assert.deepEqual(patched(list, 1, { n: 2 })[1], { k: 'b', n: 2 });
  assert.equal(keys(without(list, 0)), 'bc');
  assert.equal(keys(moved(list, 0, 1)), 'bac');
  assert.equal(keys(moved(list, 2, -1)), 'acb');
  assert.equal(moved(list, 0, -1), null);
  assert.equal(moved(list, 2, 1), null);
  assert.deepEqual(list, [{ k: 'a' }, { k: 'b', n: 1 }, { k: 'c' }]);
});
