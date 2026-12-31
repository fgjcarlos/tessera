'use strict';
// Roles on each command (#478): who may send a control's value, a Start or Stop and a synoptic command. The server drops
// the event of anybody else, and `init` tells each browser what is locked for it (`locks`). Real node sets on a fake RED,
// real WebSocket browsers.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');

const types = {};
const sockets = new Set();
let nodeSeq = 0;
let server;
let port;
let hub;
// The settings.js of the fake runtime: the hub reads `tessera` and `httpNodeAuth` per connection, so a test sets them.
const settings = { httpNodeRoot: '/' };

function fakeRED() {
  const app = express();
  // Node-RED applies httpNodeAuth to every httpNode route; the hub only has to do it itself for a WS upgrade
  app.use((req, res, next) => {
    const mw = settings.httpNodeAuth;
    return typeof mw === 'function' ? mw(req, res, next) : next();
  });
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
      evaluateNodeProperty: (v, t, _n, _m, cb) => cb(null, t === 'num' ? Number(v) : v),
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
      },
    },
  };
}

const create = (type, config) => new types[type]({ id: `${type}-${++nodeSeq}`, ...config });
const input = (node, msg) =>
  new Promise((resolve, reject) => node.emit('input', msg, node.send, (err) => (err ? reject(err) : resolve())));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (cond, ms = 1500) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout waiting for a condition');
    await sleep(10);
  }
};

/** Connect a v2 client to the dashboard at `dash`. `headers` go on the upgrade request; `page` is the route for `page=`. A refused upgrade resolves { refused: status }. */
function connect({ headers = {}, page, dash = 'tessera' } = {}) {
  return new Promise((resolve) => {
    const query = `?v=2${page === undefined ? '' : `&page=${encodeURIComponent(page)}`}`;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/${dash}/ws${query}`, { headers });
    sockets.add(ws);
    const inbox = [];
    ws.inbox = inbox;
    ws.on('error', () => {}); // an upgrade the hub refuses ends here
    ws.on('unexpected-response', (_req, res) => {
      res.resume();
      resolve({ refused: res.statusCode });
    });
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      inbox.push(m);
      if (m.t === 'init' && m.clientId && !ws.clientId) {
        ws.clientId = m.clientId;
        ws.first = m;
        resolve(ws);
      }
    });
    ws.sendEvent = (id, event, value) => ws.send(JSON.stringify({ t: 'event', id, event, value }));
    ws.page = (p) => ws.send(JSON.stringify({ t: 'page', path: p }));
    ws.next = (match, ms = 1500) => waitFor(() => inbox.some(match), ms).then(() => inbox.find(match));
  });
}

const as = (user) => ({ headers: user ? { 'x-test-user': JSON.stringify(user) } : {} });
const op = { name: 'ana', roles: ['operator'] };
const boss = { name: 'eva', roles: ['operator', 'supervisor'] };

before(async () => {
  const RED = fakeRED();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  settings.tessera = { auth: (req) => (req.headers['x-test-user'] ? JSON.parse(req.headers['x-test-user']) : null) };
  for (const set of ['tessera', 'controls', 'inputs', 'hmi', 'indicators']) require(`../nodes/${set}.js`)(RED);
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  create('tessera-base', { id: 'base', path: 'tessera' });
  create('tessera-page', { id: 'p1', base: 'base', name: 'One', path: 'one' });
  create('tessera-page', { id: 'p2', base: 'base', name: 'Two', path: 'two', roles: 'supervisor' });
});
after(() => {
  for (const ws of sockets) ws.terminate();
  clearTimeout(hub.initTimer);
  server.closeAllConnections();
  server.close();
});

const drop = async (...nodes) => {
  for (const n of nodes)
    await new Promise((r) =>
      n.listeners('close')[0].length > 1 ? n.emit('close', true, r) : (n.emit('close', true), r()),
    );
};
// every event of a browser sent before this is handled once its own marker switch answered
const settled = async (ws, mark) => {
  const n = mark.sent.length;
  ws.sendEvent(mark.id, 'change', true);
  await waitFor(() => mark.sent.length > n);
};

const DAY = { value: '2026-05-04', timestamp: 1777852800000 };
const CONTROLS = [
  ['tessera-button', { payload: 'go' }, 'click', undefined, 'go'],
  ['tessera-switch', {}, 'change', true, true],
  ['tessera-slider', { min: 0, max: 100 }, 'change', 40, 40],
  ['tessera-segmented', { options: [{ value: 'a' }, { value: 'b' }] }, 'change', 'b', 'b'],
  ['tessera-dropdown', { options: [{ value: 'a' }, { value: 'b' }] }, 'change', 'b', 'b'],
  ['tessera-input', {}, 'change', 'x', 'x'],
  ['tessera-datetime', { mode: 'date' }, 'change', DAY, '2026-05-04'],
  ['tessera-color', {}, 'change', '#ef4444', '#ef4444'],
  ['tessera-form', { fields: [{ key: 'a', label: 'A', type: 'text' }] }, 'submit', { a: 'x' }, { a: 'x' }],
];

for (const [type, config, event, value, payload] of CONTROLS)
  test(`${type}: only a user with one of its roles sends it; for anybody else nothing changes`, async () => {
    const n = create(type, { page: 'p1', roles: ' supervisor , admin ', ...config });
    const open = create(type, { page: 'p1', roles: '', ...config });
    const mark = create('tessera-switch', { page: 'p1' });
    const [anon, ana, eva] = [await connect(), await connect(as(op)), await connect({ ...as(boss), page: 'one' })];
    const before = structuredClone(hub.widgets.get(n.id).state);
    for (const ws of [anon, ana]) {
      ws.sendEvent(n.id, event, value);
      ws.sendEvent(open.id, event, value);
      await settled(ws, mark);
      assert.deepEqual(ws.first.locks, { [n.id]: ['supervisor', 'admin'] });
    }
    assert.equal(n.sent.length, 0);
    assert.deepEqual(hub.widgets.get(n.id).state, before);
    assert.ok(!anon.inbox.some((m) => m.t === 'state' && m.id === n.id));
    assert.equal(open.sent.length, 2, 'empty roles: everyone who sees the page');
    eva.sendEvent(n.id, event, value);
    await waitFor(() => n.sent.length);
    assert.deepEqual(n.sent[0].payload, payload);
    assert.equal(n.sent[0]._client.user.name, 'eva');
    assert.ok(!('locks' in eva.first), 'nothing is locked for her: no key');
    // not a prop: neither told to the browsers nor changed by a message
    assert.ok(!('roles' in ana.first.widgets.find((w) => w.id === n.id).props));
    await input(n, { ui: { roles: '', disabled: false } });
    ana.sendEvent(n.id, event, value);
    await settled(ana, mark);
    assert.equal(n.sent.length, 1);
    await drop(n, open, mark);
  });

test('a value that names no role locks the control for everyone', async () => {
  for (const roles of [', ,', 5, {}]) {
    const n = create('tessera-switch', { page: 'p1', roles });
    const mark = create('tessera-switch', { page: 'p1' });
    const eva = await connect(as(boss));
    assert.deepEqual(eva.first.locks, { [n.id]: [] });
    eva.sendEvent(n.id, 'change', true);
    await settled(eva, mark);
    assert.equal(n.sent.length, 0);
    await drop(n, mark);
  }
});

test('page roles go first: a role on a control neither shows the page nor tells of it', async () => {
  const n = create('tessera-switch', { page: 'p2', roles: 'operator' });
  const both = create('tessera-switch', { page: 'p2', roles: 'admin' });
  const mark = create('tessera-switch', { page: 'p1' });
  const ana = await connect({ ...as(op), page: 'one' });
  assert.ok(!('locks' in ana.first));
  assert.deepEqual(
    ana.first.pages.map((p) => p.id),
    ['p1'],
  );
  ana.sendEvent(n.id, 'change', true);
  await settled(ana, mark);
  assert.equal(n.sent.length, 0);
  // a browser on another page knows its locks too: the reply to a page switch has none
  const eva = await connect({ ...as(boss), page: 'one' });
  assert.deepEqual(eva.first.locks, { [both.id]: ['admin'] });
  await drop(n, both, mark);
});

test('a deploy sends each browser its own locks, whatever the others lack', async () => {
  const [ana, eva] = [await connect({ ...as(op), page: 'one' }), await connect({ ...as(boss), page: 'one' })];
  const n = create('tessera-switch', { page: 'p1', roles: 'supervisor' });
  const has = (ws) => ws.inbox.findLast((m) => m.t === 'init' && m.widgets.some((w) => w.id === n.id));
  await waitFor(() => has(ana) && has(eva));
  assert.deepEqual(has(ana).locks, { [n.id]: ['supervisor'] });
  assert.ok(!('locks' in has(eva)));
  await drop(n);
});

test('a page with instances: every instance is locked, and the builder gets the id of the node', async () => {
  create('tessera-page', {
    id: 'pi',
    base: 'base',
    name: 'Tank',
    path: 'tank',
    instances: [
      { id: 'tank-1', title: 'T1', prefix: 'T1' },
      { id: 'tank-2', title: 'T2', prefix: 'T2' },
    ],
  });
  const n = create('tessera-switch', { page: 'pi', roles: 'supervisor' });
  const ids = [...hub.widgets.values()].filter((w) => w.node === n).map((w) => w.def.id);
  assert.equal(ids.length, 2);
  const [screen, builder] = [await connect({ ...as(op), page: 'tank' }), await connect(as(op))];
  assert.deepEqual(screen.first.locks, Object.fromEntries(ids.map((id) => [id, ['supervisor']])));
  assert.deepEqual(builder.first.locks, { [n.id]: ['supervisor'] });
  await drop(n);
});

test('equipment: Start and Stop need the role; the card itself is not locked', async () => {
  const n = create('tessera-equipment', { page: 'p1', kind: 'pump', prefix: 'P101', roles: 'operator' });
  const tank = create('tessera-equipment', { page: 'p1', kind: 'tank', prefix: 'T1', roles: 'operator' }); // no command
  const mark = create('tessera-switch', { page: 'p1' });
  const [anon, ana] = [await connect(), await connect(as(op))];
  assert.deepEqual(anon.first.locks, { [n.id]: { command: ['operator'] } });
  anon.sendEvent(n.id, 'command', { action: 'start' });
  await settled(anon, mark);
  assert.equal(n.sent.length, 0);
  assert.match(n.warnings.at(-1), /command refused \(.*role/);
  ana.sendEvent(n.id, 'command', { action: 'start' });
  await waitFor(() => n.sent.length);
  assert.equal(n.sent[0].payload.value, true);
  assert.ok(!('locks' in ana.first));
  await drop(n, tank, mark);
});

test('synoptic: each command has its own roles, the one of a part of an image too; a goto has none', async () => {
  const at = { x: 10, y: 10 };
  const diagram = {
    v: 1,
    canvas: { w: 400, h: 300 },
    items: [
      { id: 'free', type: 'command', ...at, label: 'A', cmd: { action: 'set', tag: 'S/a', value: 1 } },
      {
        id: 'boss',
        type: 'command',
        ...at,
        label: 'B',
        cmd: { action: 'set', tag: 'S/b', value: 2, roles: ['supervisor'] },
      },
      { id: 'none', type: 'command', ...at, label: 'C', cmd: { action: 'pulse', tag: 'S/c', roles: [' '] } },
      { id: 'go', type: 'command', ...at, label: 'D', cmd: { action: 'goto', page: 'two', roles: ['supervisor'] } },
    ],
  };
  const n = create('tessera-synoptic', { page: 'p1', diagram });
  // a part of an SVG image: the file is in the media library, which this runtime has not
  const cmd = { action: 'set', value: 3, roles: ['supervisor'] };
  hub.widgets.get(n.id).synoptic.items.set('img', { id: 'img', type: 'image', parts: { v1: { cmd } } });
  const mark = create('tessera-switch', { page: 'p1' });
  const [ana, eva] = [await connect(as(op)), await connect(as(boss))];
  assert.deepEqual(ana.first.locks, { [n.id]: { boss: ['supervisor'], none: [], 'img/v1': ['supervisor'] } });
  assert.deepEqual(eva.first.locks, { [n.id]: { none: [] } });
  for (const item of ['boss', 'none', 'img/v1', 'free']) ana.sendEvent(n.id, 'command', { item });
  await settled(ana, mark);
  assert.deepEqual(
    n.sent.map((m) => m.payload.item),
    ['free'],
  );
  assert.equal(n.warnings.filter((m) => /refused \(.*role.*\): (boss|none|img\/v1)/.test(m)).length, 3);
  for (const item of ['none', 'boss']) eva.sendEvent(n.id, 'command', { item });
  await settled(eva, mark);
  assert.deepEqual(
    n.sent.map((m) => m.payload.item),
    ['free', 'boss'],
  );
  await drop(n, mark);
});

test('the doctor lists the diagrams with roles on a command', () => {
  const cmd = { action: 'set', tag: 'S/a', value: 1 };
  const item = (id, c) => ({ id, type: 'command', x: 1, y: 1, label: id, cmd: c });
  const diagram = (...items) => ({ v: 1, canvas: { w: 400, h: 300 }, items });
  const n = create('tessera-synoptic', {
    page: 'p1',
    diagram: diagram(item('a', { ...cmd, roles: ['x'] }), item('b', { ...cmd, roles: ['y'] }), item('c', cmd)),
  });
  create('tessera-synoptic', { page: 'p1', diagram: diagram(item('a', cmd)) });
  const found = require('../nodes/lib/doctor')
    .findings(hub)
    .filter((f) => f.check === 'command-roles');
  assert.equal(found.length, 1);
  assert.equal(found[0].widget, n.id);
  assert.match(found[0].message, /^Commands with roles in this diagram: 2\. /);
});
