'use strict';
// Command feedback for the equipment card and the synoptic (#479, D13–D17): with `waitFor` each order waits, by its ref,
// for the tag that says it was obeyed, or the second output of the node hears that it was not. Real node sets on a fake
// RED, real WebSocket browsers.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const path = require('node:path');
const express = require('express');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');

const types = {};
const sockets = new Set();
const stores = new Map(); // node id -> its context, kept across a redeploy
const admin = {}; // admin POST routes: path -> handler
let nodeSeq = 0;
let server;
let port;
let hub;
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-orders-'));
const settings = { httpNodeRoot: '/', userDir };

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
    httpAdmin: { get() {}, post: (route, ...handlers) => (admin[route] = handlers.at(-1)) },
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
    ws.command = (id, value) => ws.send(JSON.stringify({ t: 'event', id, event: 'command', value }));
  });
}

const states = (ws, id) => ws.inbox.filter((m) => m.t === 'state' && m.id === id).map((m) => m.state);
const orders = (node) => hub.widgets.get(node.id).state.orders;
const initState = async (id, page) => (await connect({ page })).first.widgets.find((w) => w.id === id).state;

const outputs = (node) => node.sent.filter((m) => !Array.isArray(m));
const notices = (node) =>
  node.sent
    .filter(Array.isArray)
    .map(([first, second, ...rest]) => (assert.deepEqual([first, rest], [null, []]), second));

/** A browser orders `value` ({ item, value? } or { action }); resolves once the node has sent it on. */
async function order(ws, node, value, id = node.id) {
  const n = outputs(node).length;
  ws.command(id, value);
  await waitFor(() => outputs(node).length > n);
}

const cmdItem = (id, cmd) => ({ id, type: 'command', x: 0, y: 0, cmd });
const synoptic = (items, config) =>
  create('tessera-synoptic', { diagram: { v: 1, items }, topic: 'plant/x', ...config });
const card = (prefix, config) => create('tessera-equipment', { kind: 'pump', prefix, ...config });

const waiting = (value) => ({ value, state: 'waiting' });
const unconfirmed = (value) => ({ value, state: 'unconfirmed' });

before(async () => {
  const RED = fakeRED();
  fs.mkdirSync(path.join(userDir, 'tessera-media'));
  fs.writeFileSync(
    path.join(userDir, 'tessera-media', 'pid.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect id="valve" width="5" height="5"/></svg>',
  );
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  settings.tessera = { auth: (req) => (req.headers['x-test-user'] ? JSON.parse(req.headers['x-test-user']) : null) };
  for (const set of ['tessera', 'controls', 'hmi']) require(`../nodes/${set}.js`)(RED);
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
  fs.rmSync(userDir, { recursive: true, force: true });
});

test('without waitFor the synoptic and the card do as before: output, no state message, no orders', async () => {
  const ws = await connect();
  hub.setTag('off/run', false);
  for (const off of [{}, { waitFor: '' }]) {
    const node = synoptic(
      [
        cmdItem('a', { action: 'toggle', tag: 'off/run', stateTag: 'off/never', tolerance: 1 }),
        cmdItem('b', { action: 'set', value: 3, stateTag: 'off/never' }),
      ],
      off,
    );
    const pump = card('off', off);
    await waitFor(() => ws.inbox.some((m) => m.t === 'init' && m.widgets.some((w) => w.id === pump.id)));
    const seen = ws.inbox.length;
    await order(ws, node, { item: 'a' });
    await order(ws, node, { item: 'b' });
    await order(ws, pump, { action: 'start' });
    const _client = { id: ws.clientId };
    assert.deepEqual(node.sent, [
      { payload: { item: 'a', action: 'toggle', value: true }, topic: 'plant/x', _client },
      { payload: { item: 'b', action: 'set', value: 3 }, topic: 'plant/x', _client },
    ]);
    assert.deepEqual(pump.sent, [
      { payload: { item: 'off', action: 'start', value: true }, topic: 'plant/x', _client },
    ]);
    assert.deepEqual(
      ws.inbox.slice(seen).filter((m) => m.t === 'state'),
      [],
    );
    assert.equal(orders(node), undefined);
    assert.equal(orders(pump), undefined);
    assert.equal(hub.tagWatchers.has('off/never'), false);
    assert.deepEqual([...node.warnings, ...pump.warnings], []);
    await close(node);
    await close(pump);
  }
});

test('card: Start and Stop are confirmed by the run tag; the order never goes beside the old value', async () => {
  const ws = await connect();
  hub.setTag('c1/Run', false);
  const pump = card('c1', { waitFor: '5', topic: '' });
  for (const [action, value] of [
    ['start', true],
    ['stop', false],
  ]) {
    const n = states(ws, pump.id).length;
    await order(ws, pump, { action });
    await waitFor(() => states(ws, pump.id).length > n);
    assert.deepEqual(states(ws, pump.id).at(-1), {
      tags: { 'c1/Run': { v: !value } },
      orders: { command: waiting(value) },
    });
    hub.setTag('c1/Run', value);
    await waitFor(() => states(ws, pump.id).length > n + 1);
    assert.deepEqual(states(ws, pump.id).slice(n + 1), [{ tags: { 'c1/Run': { v: value } } }]);
  }
  assert.deepEqual(outputs(pump)[0], {
    payload: { item: 'c1', action: 'start', value: true },
    topic: 'c1/Run',
    _client: { id: ws.clientId },
  });
  assert.deepEqual(notices(pump), []);
  await close(pump);
  assert.equal(hub.tagWatchers.has('c1/Run'), false);
});

test('card: not answered, one notice on output 2 only, and a late answer takes the mark away', async () => {
  const ws = await connect();
  hub.setTag('c2/Run', false);
  const pump = card('c2', { waitFor: '0.05' });
  await order(ws, pump, { action: 'start' });
  await waitFor(() => notices(pump).length);
  await waitFor(() => states(ws, pump.id).length > 1);
  const state = { tags: { 'c2/Run': { v: false } }, orders: { command: unconfirmed(true) } };
  assert.deepEqual(states(ws, pump.id).at(-1), state);
  assert.deepEqual(notices(pump), [
    {
      payload: { state: 'unconfirmed', item: 'c2', action: 'start', sent: true, value: false },
      topic: 'plant/x',
      _client: { id: ws.clientId },
    },
  ]);
  assert.equal('instance' in notices(pump)[0], false);
  assert.equal(outputs(pump).length, 1);
  assert.deepEqual(await initState(pump.id), state);
  assert.deepEqual(await initState(pump.id, 'one'), state);
  hub.setTag('c2/Run', true);
  await waitFor(() => !orders(pump));
  await waitFor(() => JSON.stringify(states(ws, pump.id).at(-1)) === '{"tags":{"c2/Run":{"v":true}}}');
  await sleep(80);
  assert.equal(pump.sent.length, 2);

  // Stop, the other order of the same ref, takes the place of the one not answered
  hub.setTag('c2/Run', false);
  await order(ws, pump, { action: 'start' });
  await waitFor(() => orders(pump)?.command.state === 'unconfirmed');
  await order(ws, pump, { action: 'stop' }); // it is stopped already
  assert.equal(orders(pump), undefined);
  await close(pump);
});

test('card: an order already true is confirmed at once', async () => {
  const ws = await connect();
  hub.setTag('c3/Run', 1);
  const pump = card('c3', { waitFor: '0.05' });
  await order(ws, pump, { action: 'start' });
  assert.equal(orders(pump), undefined);
  await sleep(80);
  assert.equal(pump.sent.length, 1);
  await close(pump);
});

test('synoptic set with a state tag: it waits for that tag, which is not sent to the browsers', async () => {
  const ws = await connect();
  hub.setTag('s1/pv', 10);
  const node = synoptic([cmdItem('a', { action: 'set', value: 40, tag: 's1/sp', stateTag: 's1/pv' })], {
    waitFor: '5',
  });
  await order(ws, node, { item: 'a' });
  await waitFor(() => states(ws, node.id).length);
  assert.deepEqual(states(ws, node.id).at(-1), { tags: {}, orders: { a: waiting(40) } });
  hub.setTag('s1/sp', 40); // cmd.tag is what the screen shows, not the confirmation of a set
  await waitFor(() => states(ws, node.id).some((s) => s.tags['s1/sp']));
  assert.deepEqual(orders(node), { a: waiting(40) });
  hub.setTag('s1/pv', 40);
  await waitFor(() => !orders(node));
  await waitFor(() => !states(ws, node.id).at(-1).orders);
  assert.deepEqual(states(ws, node.id).at(-1), { tags: { 's1/sp': { v: 40 } } });
  assert.equal(hub.tagBindings.has('s1/pv'), false);
  assert.equal(JSON.stringify(ws.inbox).includes('"s1/pv"'), false);
  assert.deepEqual(notices(node), []);
  await close(node);
  assert.equal(hub.tagWatchers.has('s1/pv'), false);
});

test('synoptic set without a state tag does not wait, though it has a tag', async () => {
  const ws = await connect();
  hub.setTag('s2/sp', 10);
  const node = synoptic([cmdItem('a', { action: 'set', value: 40, tag: 's2/sp' })], { waitFor: '0.05' });
  await order(ws, node, { item: 'a' });
  await sleep(80);
  assert.equal(orders(node), undefined);
  assert.deepEqual(states(ws, node.id), []);
  assert.equal(node.sent.length, 1);
  await close(node);
});

test('synoptic toggle: confirmed by its own tag, or by the state tag when it has one', async () => {
  const ws = await connect();
  hub.setTag('s3/valve', false);
  hub.setTag('s3/cmd', false);
  hub.setTag('s3/limit', false);
  const node = synoptic(
    [
      cmdItem('own', { action: 'toggle', tag: 's3/valve' }),
      cmdItem('other', { action: 'toggle', tag: 's3/cmd', stateTag: 's3/limit' }),
    ],
    { waitFor: '5' },
  );
  await order(ws, node, { item: 'own' });
  await order(ws, node, { item: 'other' });
  assert.deepEqual(orders(node), { own: waiting(true), other: waiting(true) });
  hub.setTag('s3/cmd', true); // not the state
  assert.deepEqual(orders(node), { own: waiting(true), other: waiting(true) });
  hub.setTag('s3/valve', true);
  assert.deepEqual(orders(node), { other: waiting(true) });
  hub.setTag('s3/limit', 1);
  assert.equal(orders(node), undefined);
  await close(node);
});

test('synoptic numbers: exact, or within cmd.tolerance, and a PLC keeps them in 32 bits', async () => {
  const ws = await connect();
  const cases = [
    // sent, tolerance, the tag says, confirmed
    [40, undefined, 40.01, false],
    [40, undefined, '40', true],
    [22.35, undefined, Math.fround(22.35), true],
    [22.35, undefined, 22.3501, false],
    [40, 2, 42, true],
    [40, 2, 42.01, false],
    [40, 0, 40.2, false],
    [0, undefined, null, false],
    [1, undefined, true, false],
  ];
  for (const [i, [sent, tolerance, real, ok]] of cases.entries()) {
    const tag = `num/${i}`;
    hub.setTag(tag, -1000);
    const node = synoptic(
      [cmdItem('a', { action: 'set', ask: 'number', min: 0, max: 100, stateTag: tag, tolerance })],
      { waitFor: '5' },
    );
    await order(ws, node, { item: 'a', value: sent });
    hub.setTag(tag, real);
    assert.equal(!orders(node), ok, `case ${i}: ${sent} vs ${real}`);
    await close(node);
  }
});

test('synoptic booleans and texts compare their own way', async () => {
  const ws = await connect();
  const cases = [
    // sent, the tag says, confirmed
    [true, 'on', true],
    [false, 0, true],
    [false, '', false],
    [false, null, false],
    ['Auto', 'auto', false],
    ['Auto', 'Auto', true],
    ['12', 12, false],
  ];
  for (const [i, [sent, real, ok]] of cases.entries()) {
    const tag = `cmp/${i}`;
    hub.setTag(tag, 'start');
    const node = synoptic([cmdItem('a', { action: 'set', value: sent, stateTag: tag })], { waitFor: '5' });
    await order(ws, node, { item: 'a' });
    hub.setTag(tag, real);
    assert.equal(!orders(node), ok, `case ${i}: ${sent} vs ${real}`);
    await close(node);
  }
});

test('an element of an SVG image waits by <image>/<element>, and its notice names the part', async () => {
  const ws = await connect();
  hub.setTag('svg/open', false);
  const image = {
    id: 'img',
    type: 'image',
    src: 'media/pid.svg',
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    parts: { valve: { cmd: { action: 'toggle', tag: 'svg/open' } } },
  };
  const node = synoptic([image], { waitFor: '0.05' });
  await order(ws, node, { item: 'img/valve' });
  assert.deepEqual(orders(node), { 'img/valve': waiting(true) });
  await waitFor(() => notices(node).length);
  assert.deepEqual(orders(node), { 'img/valve': unconfirmed(true) });
  assert.deepEqual(notices(node)[0].payload, {
    state: 'unconfirmed',
    item: 'img',
    part: 'valve',
    action: 'toggle',
    sent: true,
    value: false,
  });
  await close(node);
});

test('several items wait at once, each on its own time', async () => {
  const ws = await connect();
  hub.setTag('two/a', false);
  hub.setTag('two/b', false);
  const node = synoptic(
    [cmdItem('a', { action: 'toggle', tag: 'two/a' }), cmdItem('b', { action: 'toggle', tag: 'two/b' })],
    { waitFor: '0.2', topic: '' },
  );
  await order(ws, node, { item: 'a' });
  await order(ws, node, { item: 'b' });
  hub.setTag('two/a', true);
  await waitFor(() => notices(node).length);
  await sleep(50);
  assert.deepEqual(orders(node), { b: unconfirmed(true) });
  assert.deepEqual(notices(node), [
    {
      payload: { state: 'unconfirmed', item: 'b', action: 'toggle', sent: true, value: false },
      topic: undefined,
      _client: { id: ws.clientId },
    },
  ]);
  await close(node);
});

test('a new order on the same item replaces the one waiting: the old one sends no notice', async () => {
  const ws = await connect();
  hub.setTag('new/pv', 0);
  const node = synoptic([cmdItem('a', { action: 'set', ask: 'number', min: 0, max: 100, stateTag: 'new/pv' })], {
    waitFor: '0.3',
  });
  await order(ws, node, { item: 'a', value: 40 });
  await sleep(200);
  await order(ws, node, { item: 'a', value: 50 });
  await sleep(200);
  assert.deepEqual(notices(node), []);
  assert.deepEqual(orders(node), { a: waiting(50) });
  assert.equal(hub.tagWatchers.get('new/pv').size, 1);
  await waitFor(() => notices(node).length);
  await sleep(50);
  assert.deepEqual(
    notices(node).map((m) => m.payload.sent),
    [50],
  );
  await close(node);
});

test('pulse and goto never wait', async () => {
  const ws = await connect();
  const node = synoptic(
    [
      cmdItem('p', { action: 'pulse', tag: 'pg/a', stateTag: 'pg/b', ms: 10 }),
      cmdItem('g', { action: 'goto', page: 'p1', stateTag: 'pg/b' }),
    ],
    { waitFor: '0.05' },
  );
  ws.command(node.id, { item: 'g' });
  await order(ws, node, { item: 'p' });
  await waitFor(() => outputs(node).length === 2);
  await sleep(80);
  assert.equal(orders(node), undefined);
  assert.equal(node.sent.length, 2);
  assert.equal(hub.tagWatchers.has('pg/b'), false);
  await close(node);
});

test('a confirming tag that is bad, stale or has no value never confirms; the notice says what it has', async () => {
  const ws = await connect();
  hub.declareTags('q', [{ name: 'none' }]);
  hub.setTag('q/bad', true, 'bad');
  hub.setTag('q/stale', true);
  hub.markStale('q/stale', hub.tags.get('q/stale'));
  const node = synoptic(
    ['none', 'bad', 'stale'].map((id) => cmdItem(id, { action: 'set', value: true, stateTag: `q/${id}` })),
    { waitFor: '0.1' },
  );
  for (const item of ['none', 'bad', 'stale']) await order(ws, node, { item });
  assert.deepEqual(orders(node), { none: waiting(true), bad: waiting(true), stale: waiting(true) });
  await waitFor(() => notices(node).length === 3);
  assert.deepEqual(
    notices(node).map((m) => [m.payload.item, m.payload.value]),
    [
      ['none', null],
      ['bad', true],
      ['stale', true],
    ],
  );
  hub.setTag('q/bad', true); // only the quality changes
  hub.setTag('q/stale', true); // back, with the same value
  assert.deepEqual(orders(node), { none: unconfirmed(true) });
  await close(node);
});

test('tag values, quality and the alarm state leave the orders as they are', async () => {
  const ws = await connect();
  hub.setTag('keep/run', false);
  const node = synoptic(
    [
      { id: 't', type: 'value', x: 0, y: 0, bind: { value: { tag: 'keep/level' } } },
      cmdItem('a', { action: 'toggle', tag: 'keep/run' }),
    ],
    { waitFor: '5' },
  );
  await order(ws, node, { item: 'a' });
  hub.setTag('keep/level', 3);
  hub.setTag('keep/level', 3, 'bad');
  hub.widgets.get(node.id).sync();
  assert.deepEqual(hub.widgets.get(node.id).state, {
    tags: { 'keep/run': { v: false }, 'keep/level': { v: 3, q: 'bad' } },
    orders: { a: waiting(true) },
  });
  await close(node);
});

test('the stored state never carries orders, and a restored one starts without them', async () => {
  const ws = await connect();
  hub.setTag('per/run', false);
  hub.setTag('per/Run', false);
  const items = [cmdItem('a', { action: 'toggle', tag: 'per/run' })];
  const node = synoptic(items, { id: 'kept', waitFor: '5' });
  const pump = card('per', { id: 'kept-card', waitFor: '5' });
  await order(ws, node, { item: 'a' });
  await order(ws, pump, { action: 'stop' });
  await order(ws, pump, { action: 'start' });
  await close(node, false);
  await close(pump, false);
  const tags = { 'per/run': { v: false } };
  assert.deepEqual(contextOf('kept').get('state'), { tags });
  assert.deepEqual(contextOf('kept-card').get('state'), { tags: { 'per/Run': { v: false } } });

  contextOf('kept').set('state', { tags, orders: { a: waiting(true) } }); // whoever writes the store
  const again = synoptic(items, { id: 'kept', waitFor: '5' });
  assert.deepEqual(await initState('kept'), { tags });
  await close(again);
});

test('close drops every wait: no notice, no watcher, and a redeploy shows no order', async () => {
  const ws = await connect();
  hub.setTag('cl/a', false);
  hub.setTag('cl/b', false);
  const items = [
    cmdItem('a', { action: 'toggle', tag: 'cl/a' }),
    cmdItem('b', { action: 'set', value: 1, stateTag: 'cl/b' }),
  ];
  const node = synoptic(items, { id: 'redeployed', waitFor: '0.05' });
  await order(ws, node, { item: 'a' });
  await order(ws, node, { item: 'b' });
  await close(node, false);
  assert.equal(hub.tagWatchers.has('cl/a') || hub.tagWatchers.has('cl/b'), false);
  const again = synoptic(items, { id: 'redeployed', waitFor: '0.05' });
  await sleep(100);
  assert.equal(node.sent.length, 2);
  assert.deepEqual(again.sent, []);
  assert.equal(orders(again), undefined);
  await close(again);
});

test('pages with instances: ~/ in cmd.stateTag, each instance waits for its own tag and says which it is', async () => {
  const a = await connect({ page: 'tank/a' });
  const b = await connect({ page: 'tank/b' });
  for (const i of ['A', 'B']) {
    hub.setTag(`Plant/${i}/Valve`, false);
    hub.setTag(`Plant/${i}/Run`, false);
  }
  const node = synoptic([cmdItem('v', { action: 'set', value: true, stateTag: '~/Valve' })], {
    page: 'tank',
    waitFor: '0.3',
  });
  const pump = card('~/', { page: 'tank', waitFor: '0.3' });
  await waitFor(() => a.inbox.some((m) => m.t === 'init' && m.widgets.some((w) => w.id === `${pump.id}~a`)));
  await order(a, node, { item: 'v' }, `${node.id}~a`);
  await order(b, node, { item: 'v' }, `${node.id}~b`);
  await order(a, pump, { action: 'start' }, `${pump.id}~a`);
  await order(b, pump, { action: 'start' }, `${pump.id}~b`);
  hub.setTag('Plant/A/Valve', true);
  hub.setTag('Plant/A/Run', true);
  await waitFor(() => notices(node).length && notices(pump).length);
  await sleep(50);
  const _client = { id: b.clientId };
  assert.deepEqual(notices(node), [
    {
      payload: { state: 'unconfirmed', item: 'v', action: 'set', sent: true, value: false },
      topic: 'plant/x',
      instance: 'b',
      _client,
    },
  ]);
  assert.deepEqual(notices(pump), [
    {
      payload: { state: 'unconfirmed', item: 'Plant/B', action: 'start', sent: true, value: false },
      topic: 'plant/x',
      instance: 'b',
      _client,
    },
  ]);
  await close(node);
  await close(pump);
});

test('bindTags completes ~/ in cmd.stateTag, also in the parts of an image, and keeps a part called so', async () => {
  const { bindTags } = await import('../ui/src/lib/instances.js');
  const cmd = { action: 'set', value: 1, tag: '~/sp', stateTag: '~/pv' };
  const diagram = { items: [{ cmd }, { parts: { stateTag: { cmd } } }] };
  const full = { action: 'set', value: 1, tag: 'P/sp', stateTag: 'P/pv' };
  const want = { items: [{ cmd: full }, { parts: { stateTag: { cmd: full } } }] };
  assert.deepEqual(bindTags({ diagram }, 'P').diagram, want);
  assert.deepEqual(require('../nodes/lib/shared/instances').bindTags({ diagram }, 'P').diagram, want);
});

test('every check of a command comes first: a refused one makes no order (#478 roles, range, item, data)', async () => {
  const ws = await connect();
  hub.setTag('no/run', false);
  const node = synoptic(
    [
      cmdItem('locked', { action: 'toggle', tag: 'no/run', roles: ['supervisor'] }),
      cmdItem('range', { action: 'set', ask: 'number', min: 0, max: 10, stateTag: 'no/pv' }),
      cmdItem('blind', { action: 'toggle', tag: 'no/never' }),
      cmdItem('mark', { action: 'set', value: 1 }),
    ],
    { waitFor: '0.05' },
  );
  const pump = card('no', { roles: 'supervisor', waitFor: '0.05' });
  ws.command(pump.id, { action: 'start' });
  ws.command(node.id, { item: 'locked' });
  ws.command(node.id, { item: 'range', value: 11 });
  ws.command(node.id, { item: 'blind' });
  ws.command(node.id, { item: 'nothing' });
  await order(ws, node, { item: 'mark' }); // events of a socket are handled in order
  await sleep(80);
  assert.equal(node.sent.length, 1);
  assert.deepEqual(pump.sent, []);
  assert.equal(orders(node), undefined);
  assert.equal(orders(pump), undefined);
  assert.equal(node.warnings.length, 4);
  assert.equal(pump.warnings.length, 1);
  await close(node);
  await close(pump);
});

test('a waitFor that is not a time warns and is off; no tolerance warning on these nodes', async () => {
  const ws = await connect();
  hub.setTag('bad/Run', false);
  for (const make of [
    (c) => card('bad', c),
    (c) => synoptic([cmdItem('a', { action: 'toggle', tag: 'bad/Run' })], c),
  ]) {
    for (const bad of ['abc', '0', '3601']) {
      const node = make({ waitFor: bad });
      assert.equal(node.warnings.length, 1, bad);
      assert.match(node.warnings[0], /waitFor/);
      await close(node);
    }
    const node = make({ waitFor: '5', tolerance: 'x' });
    assert.deepEqual(node.warnings, []);
    await close(node);
  }
  const node = card('bad', { waitFor: 'abc' });
  await order(ws, node, { action: 'start' });
  assert.equal(orders(node), undefined);
  await close(node);
});

test('the check of the editor dialog counts a state tag as a tag', () => {
  let answer;
  const diagram = { v: 1, items: [cmdItem('a', { action: 'toggle', tag: 'e/a', stateTag: 'e/b' })] };
  admin['/tessera/synoptic/check']({ body: { diagram } }, { json: (r) => (answer = r) });
  assert.equal(answer.tags, 2);
});

test('Stop right after Start: not done at once, because the Start may still be obeyed', async () => {
  const ws = await connect();
  hub.setTag('ss/Run', false);
  const pump = card('ss', { waitFor: '0.1' });
  const both = async () => {
    await order(ws, pump, { action: 'start' });
    await order(ws, pump, { action: 'stop' });
    assert.deepEqual(orders(pump), { command: { value: false, state: 'waiting' } });
  };
  // the equipment did the Start only
  await both();
  hub.setTag('ss/Run', true);
  await waitFor(() => orders(pump)?.command.state === 'unconfirmed');
  assert.deepEqual(pump.sent.at(-1)[1].payload, {
    state: 'unconfirmed',
    item: 'ss',
    action: 'stop',
    sent: false,
    value: true,
  });
  hub.setTag('ss/Run', false);
  await waitFor(() => !orders(pump));
  // it did neither: at the end it is stopped, as asked
  const n = pump.sent.length;
  await both();
  await sleep(150);
  assert.equal(orders(pump), undefined);
  assert.equal(pump.sent.length, n + 2, 'no notice');
  // both, in order
  await both();
  hub.setTag('ss/Run', true);
  assert.deepEqual(orders(pump), { command: { value: false, state: 'waiting' } });
  hub.setTag('ss/Run', false);
  assert.equal(orders(pump), undefined);
  await close(pump);
});

test('an answer that comes inside node.send of the order confirms it', async () => {
  const ws = await connect();
  hub.setTag('in/Run', false);
  const pump = card('in', { waitFor: '0.05' });
  const send = pump.send;
  pump.send = (m) => {
    send(m);
    if (!Array.isArray(m)) hub.setTag('in/Run', m.payload.value);
  };
  await order(ws, pump, { action: 'start' });
  await sleep(80);
  assert.equal(orders(pump), undefined);
  assert.equal(pump.sent.length, 1);
  await waitFor(() => states(ws, pump.id).at(-1)?.tags['in/Run'].v === true);
  assert.equal(states(ws, pump.id).at(-1).orders, undefined);
  await close(pump);
});
