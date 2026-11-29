'use strict';
// Status widget helpers: matching a value to a configured state.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/lib/status.js');

test('resolve: exact, case-insensitive and on/off aliases', async () => {
  const { resolve, DEFAULT_STATES } = await load();
  assert.equal(resolve(true, DEFAULT_STATES).label, 'On');
  assert.equal(resolve('TRUE', DEFAULT_STATES).label, 'On');
  assert.equal(resolve('on', DEFAULT_STATES).label, 'On');
  assert.equal(resolve(1, DEFAULT_STATES).label, 'On');
  assert.equal(resolve('off', DEFAULT_STATES).label, 'Off');
  assert.equal(resolve(0, DEFAULT_STATES).color, 'neutral');
  const states = [
    { value: 'on', label: 'Running', color: 'success' },
    { value: 'Fault', label: 'Fault', color: 'danger', blink: true },
  ];
  assert.equal(resolve(true, states).label, 'Running', 'true finds a state named on');
  assert.equal(resolve(' fault ', states).blink, true);
});

test('resolve: unknown and empty values', async () => {
  const { resolve } = await load();
  const u = resolve('maintenance', [{ value: 'run', label: 'Run', color: 'success' }]);
  assert.equal(u.unknown, true);
  assert.equal(u.label, 'maintenance');
  const e = resolve(null);
  assert.equal(e.unknown, true);
  assert.equal(e.empty, true);
  assert.equal(resolve('x', [{ value: 'x' }]).label, 'x', 'label falls back to the value');
});

test('cleanStates keeps valid entries and normalizes them', async () => {
  const { cleanStates, DEFAULT_STATES } = await load();
  assert.deepEqual(cleanStates(undefined), DEFAULT_STATES);
  assert.deepEqual(cleanStates([{ value: 2, color: 'pink', blink: 'true' }, { label: 'x' }, null]), [
    { value: '2', label: '', color: 'neutral', icon: '', blink: true },
  ]);
});
