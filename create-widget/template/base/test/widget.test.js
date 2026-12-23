'use strict';
// The runtime of the widget without Node-RED: `defineWidget` is replaced to take what the widget defines.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

let spec;
const tessera = () => ({
  defineWidget: (type, s) => (spec = s),
  num: (v, fallback) => (v === '' || v === undefined || Number.isNaN(Number(v)) ? fallback : Number(v)),
});
const load = Module._load;
Module._load = (id, ...rest) => (id === '@fgjcarlos/node-red-tessera' ? tessera : load(id, ...rest));
require('../__name__.js')({});
Module._load = load;

function widget(config = {}) {
  const w = { def: { props: spec.props(config) }, state: spec.initial(config), sent: [] };
  w.setState = (state) => (w.state = state);
  w.emit = (payload, clientId) => w.sent.push([payload, clientId]);
  return w;
}

test('msg.payload is the value; what is not a number is ignored', () => {
  const w = widget();
  spec.input({ payload: '42' }, w);
  assert.deepEqual(w.state, { value: 42 });
  spec.input({ payload: 'hello' }, w);
  assert.deepEqual(w.state, { value: 42 });
});

test('a button changes the value by one step, inside the range, and sends it', () => {
  const w = widget({ min: 0, max: 10, step: 4 });
  spec.input({ payload: 5 }, w);
  spec.event('step', 1, w, 'browser-1');
  spec.event('step', 1, w, 'browser-1');
  assert.deepEqual(w.state, { value: 10 });
  assert.deepEqual(w.sent, [
    [9, 'browser-1'],
    [10, 'browser-1'],
  ]);
});

test('anything else a browser sends is ignored', () => {
  const w = widget();
  for (const value of [2, '1', null, {}]) spec.event('step', value, w);
  spec.event('other', 1, w);
  assert.equal(w.state, null);
  assert.deepEqual(w.sent, []);
});
