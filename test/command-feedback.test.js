'use strict';
// Command feedback (#479): a control with `waitFor` keeps the real value and says an order is on its way until the value
// comes back, or tells the flow on its second output that it did not. Real node sets on a fake RED, real WebSocket browsers.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');

const types = {};
const sockets = new Set();
const stores = new Map(); // node id -> its context, kept across a redeploy
let nodeSeq = 0;
let server;
let port;
let hub;
const settings = { httpNodeRoot: '/' };

const contextOf = (id) => {
  if (!stores.has(id)) stores.set(id, new Map());
  return stores.get(id);
};

function fakeRED() {
  const app = express();
  server = http.createServer(app);
  return {
    settings,
    server,
    httpNode: app,
    httpAdmin: { get() {}, post() {} },
    auth: { needsPermission: () => (_req, _res, next) => next() },
    log: { warn() {} },
    util: {
      cloneMessage: (m) => structuredClone(m),
      evaluateNodeProperty: (v, _t, _n, _m, cb) => cb(null, v),
    },
    nodes: {
      registerType: (name, ctor) => (types[name] = ctor),
      getNode: () => undefined,
      createNode(node, config) {
        EventEmitter.call(node);
        for (const k of ['on', 'emit', 'once', 'removeAllListeners', 'listeners']) node[k] = EventEmitter.prototype[k];
        node.id = config.id;
        node.sent = [];
        node.send = (m) => node.sent.push(m);
        node.status = () => {};
        node.warnings = [];
        node.warn = (m) => node.warnings.push(m);
        node.error = (e) => {
          throw e;
        };
        const store = contextOf(config.id);
        node.context = () => ({
          get: (k) => store.get(k),
          set: (k, v, done) => {
            store.set(k, structuredClone(v));
            done?.();
          },
          keys: () => [...store.keys()],
        });
      },
    },
  };
}

const create = (type, config) =>
  new types[type]({ id: `${type}-${++nodeSeq}`, page: 'p1', topic: 'plant/x', ...config });
const input = (node, msg) =>
  new Promise((resolve, reject) => node.emit('input', msg, node.send, (err) => (err ? reject(err) : resolve())));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (cond, ms = 1500) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout waiting for a condition');
    await sleep(5);
  }
};
const close = (node, removed = true) => new Promise((r) => node.emit('close', removed, r));

function connect({ headers = {}, page } = {}) {
  return new Promise((resolve) => {
    const query = `?v=2${page === undefined ? '' : `&page=${encodeURIComponent(page)}`}`;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/tessera/ws${query}`, { headers });
    sockets.add(ws);
    ws.inbox = [];
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      ws.inbox.push(m);
      if (m.t === 'init' && m.clientId && !ws.clientId) {
        ws.clientId = m.clientId;
        ws.first = m;
        resolve(ws);
      }
    });
    ws.sendEvent = (id, value, event = 'change') => ws.send(JSON.stringify({ t: 'event', id, event, value }));
  });
}

/** The states a browser got for a widget, in order. */
const states = (ws, id) => ws.inbox.filter((m) => m.t === 'state' && m.id === id).map((m) => m.state);
const last = (ws, id) => states(ws, id).at(-1);
const shows = (ws, id, state) => waitFor(() => JSON.stringify(last(ws, id)) === JSON.stringify(state));
const waiting = (value, order) => ({ value, order: { value: order, state: 'waiting' } });
const unconfirmed = (value, order) => ({ value, order: { value: order, state: 'unconfirmed' } });
const initState = async (id, page) => (await connect({ page })).first.widgets.find((w) => w.id === id).state;

const outputs = (node) => node.sent.filter((m) => !Array.isArray(m));
const notices = (node) =>
  node.sent
    .filter(Array.isArray)
    .map(([first, second, ...rest]) => (assert.deepEqual([first, rest], [null, []]), second));

/** A browser sends `value`; resolves once the node has sent it on. */
async function order(ws, node, value) {
  const n = outputs(node).length;
  ws.sendEvent(node.id, value);
  await waitFor(() => outputs(node).length > n);
}

before(async () => {
  const RED = fakeRED();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  settings.tessera = { auth: (req) => (req.headers['x-test-user'] ? JSON.parse(req.headers['x-test-user']) : null) };
  for (const set of ['tessera', 'controls', 'inputs']) require(`../nodes/${set}.js`)(RED);
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  create('tessera-base', { id: 'base', path: 'tessera' });
  create('tessera-page', { id: 'p1', base: 'base', name: 'One', path: 'one' });
  create('tessera-page', {
    id: 'tank',
    base: 'base',
    name: 'Tanks',
    path: 'tank',
    instances: [
      { id: 'a', name: 'A', prefix: 'Plant/A' },
      { id: 'b', name: 'B', prefix: 'Plant/B' },
    ],
  });
});
after(() => {
  for (const ws of sockets) ws.terminate();
  clearTimeout(hub.initTimer);
  server.closeAllConnections();
  server.close();
});

const OPTIONS = ['a', 'b', 'c'];
const FIVE = [
  ['tessera-switch', {}, true, true],
  ['tessera-slider', { min: 0, max: 100 }, 40, 40],
  ['tessera-segmented', { options: OPTIONS }, 'b', 'b'],
  ['tessera-dropdown', { options: OPTIONS }, 'b', 'b'],
  ['tessera-input', { mode: 'number' }, '7', 7],
];

test('without waitFor the five controls do as before: state, output and messages', async () => {
  const ws = await connect();
  for (const [type, config, sent, value] of FIVE) {
    for (const off of [{}, { waitFor: '' }]) {
      const node = create(type, { ...config, ...off, stateTag: 'never', tolerance: '5' });
      await order(ws, node, sent);
      await waitFor(() => states(ws, node.id).length);
      assert.deepEqual(node.sent, [{ payload: value, topic: 'plant/x', _client: { id: ws.clientId } }], type);
      assert.equal(JSON.stringify(states(ws, node.id)), JSON.stringify([{ value }]), type);
      assert.deepEqual(node.warnings, [], type);
      assert.equal(hub.tagWatchers.has('never'), false, type);
      await close(node);
    }
  }
});

test('an order waits beside the real value, on output 1 as always, and a payload equal to it confirms', async () => {
  const ws = await connect();
  for (const [type, config, sent, value] of FIVE) {
    const node = create(type, { ...config, waitFor: '5' });
    const before = hub.widgets.get(node.id).state.value;
    await order(ws, node, sent);
    await shows(ws, node.id, waiting(before, value));
    assert.deepEqual(node.sent, [{ payload: value, topic: 'plant/x', _client: { id: ws.clientId } }], type);
    await input(node, { payload: value });
    await shows(ws, node.id, { value });
    assert.equal(states(ws, node.id).length, 2, type);
    await close(node);
  }
});

test('with no tag an empty payload does not confirm that a switch is off', async () => {
  const ws = await connect();
  const node = create('tessera-switch', { waitFor: '5' });
  const pending = () => hub.widgets.get(node.id).state.order;
  await input(node, { payload: true });
  await order(ws, node, false);
  for (const payload of [null, '', undefined, 'ON?']) {
    await input(node, { payload });
    assert.deepEqual(pending(), { value: false, state: 'waiting' }, String(payload));
  }
  await input(node, { payload: 'off' });
  assert.equal(pending(), undefined);
  await close(node);
});

test('a different value meanwhile updates the value and the order goes on waiting', async () => {
  const ws = await connect();
  const node = create('tessera-slider', { waitFor: '5' });
  await order(ws, node, 40);
  await input(node, { payload: 20 });
  await shows(ws, node.id, waiting(20, 40));
  await input(node, { payload: 40 });
  await shows(ws, node.id, { value: 40 });
  await close(node);
});

test('a per-client message neither confirms nor removes the order', async () => {
  const [ws, other] = [await connect(), await connect()];
  const node = create('tessera-slider', { waitFor: '5' });
  await order(ws, node, 40);
  await shows(other, node.id, waiting(0, 40));
  await input(node, { payload: 40, _client: { id: ws.clientId } });
  await shows(ws, node.id, waiting(40, 40));
  assert.deepEqual(last(other, node.id), waiting(0, 40));
  assert.deepEqual(hub.widgets.get(node.id).state, waiting(0, 40));
  await close(node);
});

test('the own tag confirms: a browser never sees the old value without the order', async () => {
  const ws = await connect();
  const node = create('tessera-switch', { tag: 'own/pump', waitFor: '5' });
  hub.setTag('own/pump', false);
  await order(ws, node, true);
  await shows(ws, node.id, waiting(false, true));
  const n = states(ws, node.id).length;
  await input(node, { payload: true }); // with a tag, the flow's payload does not confirm
  await shows(ws, node.id, waiting(true, true));
  await input(node, { payload: false });
  await shows(ws, node.id, waiting(false, true));
  hub.setTag('own/pump', true);
  await shows(ws, node.id, { value: true });
  assert.deepEqual(states(ws, node.id).slice(n), [waiting(true, true), waiting(false, true), { value: true }]);
  await close(node);
});

test('a state tag confirms in place of the tag, and the tag still says what is shown', async () => {
  const ws = await connect();
  const node = create('tessera-slider', { tag: 'st/sp', stateTag: 'st/pv', waitFor: '5' });
  hub.setTag('st/sp', 12);
  hub.setTag('st/pv', 12);
  await order(ws, node, 40);
  hub.setTag('st/sp', 40);
  await shows(ws, node.id, waiting(40, 40));
  await input(node, { payload: 40 });
  assert.deepEqual(hub.widgets.get(node.id).state, waiting(40, 40));
  hub.setTag('st/pv', 40);
  await shows(ws, node.id, { value: 40 });
  await close(node);
});

test('a state tag with no tag: confirmed, the control shows what was sent', async () => {
  const ws = await connect();
  const node = create('tessera-switch', { stateTag: 'st/run', waitFor: '5' });
  hub.setTag('st/run', false);
  await order(ws, node, true);
  await input(node, { payload: true });
  assert.deepEqual(hub.widgets.get(node.id).state, waiting(true, true));
  await input(node, { payload: false });
  hub.setTag('st/run', true);
  await shows(ws, node.id, { value: true });
  await close(node);
});

test('a number is confirmed within half a step, or the tolerance of the node', async () => {
  const ws = await connect();
  const cases = [
    // type, config, sent, the tag says, confirmed
    ['tessera-slider', { step: 1 }, 40, 39.98, true],
    ['tessera-slider', { step: 1 }, 40, 40.5, true],
    ['tessera-slider', { step: 1 }, 40, 39.49, false],
    ['tessera-slider', { min: 0.5, step: 1 }, 40.5, 40.9, true],
    ['tessera-slider', { step: 0.1 }, 0.3, 0.34, true],
    ['tessera-input', { mode: 'number', step: 1 }, 0.3, 0, false],
    ['tessera-input', { mode: 'number', step: 1 }, 0.3, 0.1 + 0.2, true],
    ['tessera-input', { mode: 'number', step: 1 }, 22.35, Math.fround(22.35), true], // a PLC's 32 bits
    ['tessera-input', { mode: 'number', step: 1 }, 22.35, 22.3501, false],
    ['tessera-input', { mode: 'number', step: 0 }, 20000000, 20000001, false], // the same in 32 bits, but a count
    ['tessera-input', { mode: 'number', step: 0 }, 40, 40.01, false],
    ['tessera-input', { mode: 'number', step: 1, tolerance: '2' }, 0.3, 2.3, true],
    ['tessera-slider', { step: 1, tolerance: '0' }, 40, 40.2, false],
    ['tessera-slider', { step: 1, tolerance: '2' }, 40, 42, true],
    ['tessera-slider', { step: 1, tolerance: 'x' }, 40, 40.4, true],
    ['tessera-slider', { step: 1 }, 40, '40', true],
    ['tessera-slider', { step: 1 }, 0, null, false],
  ];
  for (const [i, [type, config, sent, real, ok]] of cases.entries()) {
    const tag = `num/${i}`;
    hub.setTag(tag, 1000);
    const node = create(type, { ...config, stateTag: tag, waitFor: '5' });
    await order(ws, node, sent);
    hub.setTag(tag, real);
    assert.equal(!hub.widgets.get(node.id).state.order, ok, `case ${i}: ${sent} vs ${real}`);
    await close(node);
  }
});

test('the other controls compare their own way', async () => {
  const ws = await connect();
  const multi = { options: OPTIONS, multiple: true };
  const cases = [
    ['tessera-switch', {}, true, 1, true],
    ['tessera-switch', {}, false, 'off', true],
    ['tessera-switch', {}, false, null, false],
    ['tessera-switch', {}, false, '', false], // not an answer
    ['tessera-switch', {}, false, 'ON', false],
    ['tessera-segmented', { options: [1, 2] }, 2, '2', true],
    ['tessera-dropdown', multi, ['a', 'b'], ['b', 'a'], true],
    ['tessera-dropdown', multi, ['a', 'b'], ['a'], false],
    ['tessera-dropdown', multi, ['a'], ['a', 'c'], false],
    ['tessera-dropdown', multi, [], null, true],
    ['tessera-input', {}, 'abc', 'ABC', false],
    ['tessera-input', {}, 'abc', 'abc', true],
    ['tessera-input', {}, '12', 12, true],
    ['tessera-input', {}, '', null, true],
    ['tessera-input', { mode: 'number' }, '', '', true],
    ['tessera-input', { mode: 'number' }, '', 0, false],
  ];
  for (const [i, [type, config, sent, real, ok]] of cases.entries()) {
    const tag = `cmp/${i}`;
    hub.setTag(tag, type === 'tessera-switch' ? !sent : 'start'); // not the order yet
    const node = create(type, { ...config, stateTag: tag, waitFor: '5' });
    await order(ws, node, sent);
    hub.setTag(tag, real);
    assert.equal(!hub.widgets.get(node.id).state.order, ok, `case ${i}: ${type} ${sent} vs ${real}`);
    await close(node);
  }
});

test('a tag that is bad, stale or has no value yet never confirms', async () => {
  const ws = await connect();
  hub.declareTags('q', [{ name: 'none' }]);
  const none = create('tessera-switch', { stateTag: 'q/none', waitFor: '5' });
  await order(ws, none, false);
  assert.deepEqual(hub.widgets.get(none.id).state, waiting(false, false));

  hub.setTag('q/pump', false);
  const node = create('tessera-switch', { tag: 'q/pump', waitFor: '5' });
  await order(ws, node, true);
  hub.setTag('q/pump', true, 'bad');
  assert.equal(hub.widgets.get(node.id).state.order.state, 'waiting');
  hub.setTag('q/pump', true); // only the quality changes
  await shows(ws, node.id, { value: true });

  hub.markStale('q/pump', hub.tags.get('q/pump'));
  await order(ws, node, true); // already equal, but stale
  assert.deepEqual(hub.widgets.get(node.id).state, waiting(true, true));
  hub.setTag('q/pump', true); // back, with the same value
  await shows(ws, node.id, { value: true });
  await close(none);
  await close(node);
});

test('an order equal to what the tag or, with no tag, the control already says is confirmed at once', async () => {
  const ws = await connect();
  hub.setTag('eq/pump', true);
  const tagged = create('tessera-switch', { tag: 'eq/pump', waitFor: '0.05' });
  await order(ws, tagged, true);
  await shows(ws, tagged.id, { value: true });
  const plain = create('tessera-switch', { waitFor: '0.05' });
  await order(ws, plain, false);
  await shows(ws, plain.id, { value: false });
  await sleep(80);
  for (const n of [tagged, plain]) {
    assert.deepEqual(notices(n), []);
    assert.equal(states(ws, n.id).length, 1);
    await close(n);
  }
});

test('when the time ends: the real value, unconfirmed, and one notice on output 2 only', async () => {
  const ws = await connect();
  hub.setTag('to/sp', 12);
  const node = create('tessera-slider', { tag: 'to/sp', waitFor: '0.05' });
  await order(ws, node, 40);
  await waitFor(() => node.sent.length > 1);
  await shows(ws, node.id, unconfirmed(12, 40));
  assert.deepEqual(notices(node), [
    { payload: { state: 'unconfirmed', sent: 40, value: 12 }, topic: 'plant/x', _client: { id: ws.clientId } },
  ]);
  assert.equal(outputs(node).length, 1);
  assert.equal('instance' in notices(node)[0], false);

  // a late browser sees it too
  assert.deepEqual(await initState(node.id), unconfirmed(12, 40));
  // a different value leaves it, the right one arriving late takes it away
  hub.setTag('to/sp', 13);
  await shows(ws, node.id, unconfirmed(13, 40));
  hub.setTag('to/sp', 40);
  await shows(ws, node.id, { value: 40 });
  await sleep(80);
  assert.equal(node.sent.length, 2);
  await close(node);
});

test('unconfirmed goes with the late payload, and with the next order', async () => {
  const ws = await connect();
  const node = create('tessera-switch', { waitFor: '0.05' });
  await order(ws, node, true);
  await shows(ws, node.id, unconfirmed(false, true));
  await input(node, { payload: true });
  await shows(ws, node.id, { value: true });
  await order(ws, node, false);
  await shows(ws, node.id, unconfirmed(true, false));
  await order(ws, node, false);
  await shows(ws, node.id, waiting(true, false));
  await close(node);
});

test('a late browser sees the order it is waiting for', async () => {
  const ws = await connect();
  const node = create('tessera-switch', { waitFor: '5' });
  await order(ws, node, true);
  assert.deepEqual(await initState(node.id), waiting(false, true));
  assert.deepEqual(await initState(node.id, 'one'), waiting(false, true));
  await close(node);
});

test('a new order replaces the one waiting: its time starts again and the old one sends no notice', async () => {
  const ws = await connect();
  const node = create('tessera-slider', { waitFor: '0.3' });
  await order(ws, node, 40);
  await sleep(200);
  await order(ws, node, 50);
  await sleep(200);
  assert.deepEqual(notices(node), []);
  assert.deepEqual(hub.widgets.get(node.id).state, waiting(0, 50));
  await waitFor(() => notices(node).length);
  await sleep(50);
  assert.deepEqual(
    notices(node).map((m) => m.payload),
    [{ state: 'unconfirmed', sent: 50, value: 0 }],
  );
  await close(node);
});

test('the time is counted on the server: the browser that sent it may be gone', async () => {
  const ws = await connect({ headers: { 'x-test-user': JSON.stringify({ name: 'ana', roles: [] }) } });
  const node = create('tessera-switch', { waitFor: '0.1' });
  await order(ws, node, true);
  const who = outputs(node)[0]._client;
  assert.equal(who.user.name, 'ana');
  ws.terminate();
  await waitFor(() => !hub.clients.has(ws.clientId));
  await waitFor(() => notices(node).length);
  assert.deepEqual(notices(node)[0]._client, who);
  await close(node);
});

test('the stored state never carries the order, and a restored one starts without it', async () => {
  const ws = await connect();
  const node = create('tessera-slider', { id: 'kept', waitFor: '5' });
  await input(node, { payload: 12 });
  await order(ws, node, 40);
  await close(node, false);
  assert.deepEqual(contextOf('kept').get('state'), { value: 12 });

  contextOf('kept').set('state', waiting(13, 40)); // whoever writes the store
  const again = create('tessera-slider', { id: 'kept', waitFor: '5' });
  assert.deepEqual(await initState('kept'), { value: 13 });
  await close(again);
});

test('close drops the wait: no notice, no watcher, and a redeploy shows the real value', async () => {
  const ws = await connect();
  hub.setTag('cl/run', false);
  const node = create('tessera-switch', { id: 'redeployed', stateTag: 'cl/run', waitFor: '0.05' });
  await order(ws, node, true);
  assert.equal(hub.tagWatchers.get('cl/run').size, 1);
  await close(node, false);
  assert.equal(hub.tagWatchers.has('cl/run'), false);
  const again = create('tessera-switch', { id: 'redeployed', stateTag: 'cl/run', waitFor: '0.05' });
  await sleep(100);
  assert.equal(node.sent.length, 1);
  assert.deepEqual(again.sent, []);
  assert.deepEqual(await initState('redeployed'), { value: false });
  await close(again);
  assert.equal(hub.tagWatchers.has('cl/run'), false);
});

test('a password input never waits', async () => {
  const ws = await connect();
  const node = create('tessera-input', { mode: 'password', waitFor: '0.05' });
  await order(ws, node, 'secret');
  await sleep(80);
  assert.deepEqual(node.sent, [{ payload: 'secret', topic: 'plant/x', _client: { id: ws.clientId } }]);
  assert.deepEqual(states(ws, node.id), []);
  assert.deepEqual(hub.widgets.get(node.id).state, { value: null });
  await close(node);
});

test('pages with instances: each one waits for its own tag and says which it is', async () => {
  const a = await connect({ page: 'tank/a' });
  hub.setTag('Plant/A/Run', false);
  hub.setTag('Plant/B/Run', false);
  const node = create('tessera-switch', { page: 'tank', stateTag: '~/Run', waitFor: '0.3' });
  const b = await connect({ page: 'tank/b' });
  await waitFor(() => a.inbox.some((m) => m.t === 'init' && m.widgets.some((w) => w.id === `${node.id}~a`)));
  a.sendEvent(`${node.id}~a`, true);
  b.sendEvent(`${node.id}~b`, true);
  await waitFor(() => outputs(node).length === 2);
  hub.setTag('Plant/A/Run', true);
  await shows(a, `${node.id}~a`, { value: true });
  await waitFor(() => notices(node).length);
  await sleep(50);
  assert.deepEqual(notices(node), [
    {
      payload: { state: 'unconfirmed', sent: true, value: false },
      topic: 'plant/x',
      instance: 'b',
      _client: { id: b.clientId },
    },
  ]);
  await close(node);
  assert.equal(hub.tagWatchers.has('Plant/A/Run') || hub.tagWatchers.has('Plant/B/Run'), false);
});

test('roles (#478): a refused event makes no order', async () => {
  const ws = await connect();
  const node = create('tessera-switch', { roles: 'supervisor', waitFor: '0.05' });
  const mark = create('tessera-switch', {});
  ws.sendEvent(node.id, true);
  await order(ws, mark, true); // events of a socket are handled in order
  await sleep(80);
  assert.deepEqual(node.sent, []);
  assert.deepEqual(hub.widgets.get(node.id).state, { value: false });
  await close(node);
  await close(mark);
});

test('a waitFor that is not a time warns and is off', async () => {
  const ws = await connect();
  for (const bad of ['abc', '0', '-1', '3601']) {
    const node = create('tessera-switch', { waitFor: bad });
    assert.equal(node.warnings.length, 1, bad);
    assert.match(node.warnings[0], /waitFor/);
    await order(ws, node, true);
    await shows(ws, node.id, { value: true });
    await close(node);
  }
  for (const good of ['', '  ', '0.5', '3600']) {
    const node = create('tessera-switch', { waitFor: good });
    assert.deepEqual(node.warnings, [], good);
    await close(node);
  }
});

test('in the browser only a control that can wait has an order: the state of another widget may have its own', async () => {
  const { orderOf, WAITERS } = await import('../ui/src/lib/order.js');
  const order = { value: 40, state: 'waiting' };
  for (const type of WAITERS) assert.equal(orderOf({ type, state: { value: 1, order } }), order);
  assert.equal(orderOf({ type: 'batch', state: { value: 3, order: 'WO-17' } }), undefined);
  assert.equal(orderOf({ type: 'switch', state: null }), undefined);
});

test('a tolerance that is not a number warns: half a step is used', async () => {
  for (const [tolerance, warnings] of [
    ['2,5', 1],
    [-1, 1],
    ['', 0],
    [2.5, 0],
    ['2.5', 0],
  ]) {
    const node = create('tessera-slider', { waitFor: '5', tolerance });
    assert.equal(node.warnings.length, warnings, String(tolerance));
    await close(node);
  }
});

test('with no tag, an order back to the shown value waits for the one it replaces: a late answer to that is not hidden', async () => {
  const ws = await connect();
  const node = create('tessera-slider', { waitFor: '0.1' });
  await order(ws, node, 40);
  await order(ws, node, 0); // what it shows
  assert.deepEqual(hub.widgets.get(node.id).state, { value: 0, order: { value: 0, state: 'waiting' } });
  await input(node, { payload: 40 });
  await waitFor(() => hub.widgets.get(node.id).state.order?.state === 'unconfirmed');
  assert.deepEqual(node.sent.at(-1)[1].payload, { state: 'unconfirmed', sent: 0, value: 40 });
  await order(ws, node, 40);
  await order(ws, node, 40);
  await sleep(150);
  assert.deepEqual(hub.widgets.get(node.id).state, { value: 40 });
  await close(node);
});
