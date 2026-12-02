'use strict';
// Builder undo/redo stacks (#99): plain functions over { history, future }.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let H;
test.before(async () => {
  H = await import('../ui/src/lib/history.js');
});

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fresh = () => ({ history: [], future: [] });
/** A gesture: snapshot before, then the state changes to `after`. */
const gesture = (h, before, after) => {
  H.begin(h, before);
  H.end(h, after, same);
};

test('undo → redo restores the state', () => {
  const h = fresh();
  gesture(h, { n: 0 }, { n: 1 });
  assert.deepEqual(H.undo(h, { n: 1 }), { n: 0 });
  assert.deepEqual(H.redo(h, { n: 0 }), { n: 1 });
  assert.deepEqual(h.history, [{ n: 0 }]);
  assert.deepEqual(h.future, []);
});

test('several undo/redo steps walk the stack in order', () => {
  const h = fresh();
  gesture(h, { n: 0 }, { n: 1 });
  gesture(h, { n: 1 }, { n: 2 });
  gesture(h, { n: 2 }, { n: 3 });
  assert.deepEqual(H.undo(h, { n: 3 }), { n: 2 });
  assert.deepEqual(H.undo(h, { n: 2 }), { n: 1 });
  assert.deepEqual(H.redo(h, { n: 1 }), { n: 2 });
  assert.deepEqual(H.redo(h, { n: 2 }), { n: 3 });
  assert.equal(H.redo(h, { n: 3 }), null);
  assert.deepEqual(H.undo(h, { n: 3 }), { n: 2 });
});

test('redo with nothing to redo is a no-op', () => {
  const h = fresh();
  assert.equal(H.redo(h, { n: 0 }), null);
  gesture(h, { n: 0 }, { n: 1 });
  assert.equal(H.redo(h, { n: 1 }), null);
  assert.deepEqual(h, { history: [{ n: 0 }], future: [] });
});

test('undo with nothing to undo is a no-op', () => {
  const h = fresh();
  assert.equal(H.undo(h, { n: 0 }), null);
  assert.deepEqual(h, fresh());
});

test('a new gesture after undo clears the redo stack', () => {
  const h = fresh();
  gesture(h, { n: 0 }, { n: 1 });
  H.undo(h, { n: 1 });
  assert.equal(h.future.length, 1);
  gesture(h, { n: 0 }, { n: 5 });
  assert.deepEqual(h.future, []);
  assert.equal(H.redo(h, { n: 5 }), null);
});

test('a gesture that changed nothing keeps the redo stack and adds no step', () => {
  const h = fresh();
  gesture(h, { n: 0 }, { n: 1 });
  H.undo(h, { n: 1 });
  gesture(h, { n: 0 }, { n: 0 }); // e.g. a click on a widget, no movement
  assert.deepEqual(h.history, []);
  assert.deepEqual(H.redo(h, { n: 0 }), { n: 1 });
});

test('history is capped at 100 steps, also when redo refills it', () => {
  const h = fresh();
  for (let i = 0; i < 120; i++) gesture(h, { n: i }, { n: i + 1 });
  assert.equal(h.history.length, 100);
  assert.deepEqual(h.history[0], { n: 20 });
  H.undo(h, { n: 120 });
  assert.equal(H.redo(h, { n: 119 }) !== null, true);
  assert.equal(h.history.length, 100);
});

test('reset clears both stacks', () => {
  const h = fresh();
  gesture(h, { n: 0 }, { n: 1 });
  gesture(h, { n: 1 }, { n: 2 });
  H.undo(h, { n: 2 });
  H.reset(h);
  assert.deepEqual(h, fresh());
});

test('snapshots are stored as given (not copied or mutated)', () => {
  const h = fresh();
  const cur = { n: 1 };
  gesture(h, { n: 0 }, cur);
  H.undo(h, cur);
  assert.equal(h.future[0], cur);
});

test('abort drops the open step and gives back the oldest entry begin evicted at the cap', () => {
  const h = fresh();
  for (let n = 0; n < 100; n++) gesture(h, { n }, { n: n + 1 });
  assert.equal(h.history.length, 100);
  const first = h.history[0];
  const evicted = H.begin(h, { n: 100 });
  assert.equal(h.history.length, 100); // the oldest step was shifted out
  assert.notEqual(h.history[0], first);
  assert.deepEqual(H.abort(h, evicted), { n: 100 });
  assert.equal(h.history.length, 100);
  assert.equal(h.history[0], first);
  assert.deepEqual(h.history.at(-1), { n: 99 });
});

test('abort below the cap just drops the open step and keeps redo', () => {
  const h = fresh();
  gesture(h, { n: 0 }, { n: 1 });
  H.undo(h, { n: 1 });
  assert.deepEqual(h.future, [{ n: 1 }]);
  const evicted = H.begin(h, { n: 0 });
  assert.equal(evicted, undefined);
  assert.deepEqual(H.abort(h, evicted), { n: 0 });
  assert.deepEqual(h, { history: [], future: [{ n: 1 }] });
});
