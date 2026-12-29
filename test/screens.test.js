'use strict';
// #454: the tessera-screens node tells the flow which screens are open: connect, page and leave, with the name of the
// screen (`?screen=`) and its user. Same fake RED and real WebSocket setup as per-page.test.js.
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');
const { cleanName } = require('../nodes/lib/screens');

const types = {};
const stores = {};
const sockets = new Set();
let nodeSeq = 0;
let server;
let port;
let hub;

const RED = () => ({
  settings: {
    httpNodeRoot: '/',
    tessera: {
      auth: (req) => {
        const name = new URL(req.url, 'http://h').searchParams.get('as');
        return name ? { name, roles: name === 'boss' ? ['ops'] : [] } : null;
      },
    },
  },
  server,
  httpNode: { use() {}, get() {} },
  httpAdmin: { get() {}, post() {} },
  auth: { needsPermission: () => (_req, _res, next) => next() },
  log: { warn() {} },
  util: { cloneMessage: (m) => structuredClone(m), evaluateNodeProperty: (v, _t, _n, _m, cb) => cb(null, v) },
  nodes: {
    registerType: (name, ctor) => (types[name] = ctor),
    getNode: () => undefined,
    eachNode() {},
    createNode(node, config) {
      EventEmitter.call(node);
      for (const k of ['on', 'emit', 'once', 'removeAllListeners', 'listeners']) node[k] = EventEmitter.prototype[k];
      node.id = config.id;
      const kept = (stores[config.id] ??= new Map()); // a node context outlives a deploy
      node.context = () => ({ get: (k) => kept.get(k), set: (k, v) => void kept.set(k, structuredClone(v)) });
      node.sent = [];
      node.send = (m) => node.sent.push(m);
      node.status = (s) => (node.shown = s.text);
      node.warn = () => {};
      node.error = (e) => {
        throw e;
      };
    },
  },
});
const create = (type, config) => new types[type]({ id: `${type}-${++nodeSeq}`, ...config });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(ok, what, ms = 2000) {
  for (const end = Date.now() + ms; !ok(); await sleep(5)) assert.ok(Date.now() < end, `timeout: ${what}`);
}

const KEY = (n) => `key-of-a-page-${String(n).padStart(4, '0')}`;
function open({ key, screen, page = '', as, path = 'tessera' } = {}) {
  return new Promise((resolve, reject) => {
    const q = new URLSearchParams({ v: 2 });
    if (page !== null) q.set('page', page);
    if (key) q.set('key', key);
    if (screen !== undefined) q.set('screen', screen);
    if (as) q.set('as', as);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/${path}/ws?${q}`);
    sockets.add(ws);
    ws.inbox = [];
    ws.gone = new Promise((r) => ws.on('close', r));
    ws.on('error', reject);
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      ws.inbox.push(m);
      if (m.clientId && !ws.clientId) resolve(Object.assign(ws, { clientId: m.clientId }));
    });
    ws.go = (p) => ws.send(JSON.stringify({ t: 'page', path: p }));
  });
}
const shut = async (ws) => {
  ws.close();
  await ws.gone;
};

let node;
let pageB;
let button;
const events = (n = node) =>
  n.sent.map((m) => [m.payload.event, m._client.screen ?? '', m.payload.page, m.payload.open]);
const listening = (n) => until(() => n.shown !== undefined, 'the node listens');

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(RED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  const base = create('tessera-base', { title: 'Test', path: 'tessera' });
  const other = create('tessera-base', { title: 'Other', path: 'office' });
  const pageA = create('tessera-page', { base: base.id, title: 'A', path: 'a', order: 0 });
  pageB = create('tessera-page', { base: base.id, title: 'B', path: 'b', order: 1 });
  create('tessera-page', { base: base.id, title: 'Ops', path: 'ops', order: 2, roles: 'ops' });
  create('tessera-page', { base: other.id, title: 'O', path: 'o', order: 0 });
  button = create('tessera-button', { page: pageA.id, label: 'Go' });
  await sleep(300); // the debounced init
});
after(() => {
  for (const ws of sockets) ws.terminate();
  server.closeAllConnections();
  server.close();
});
beforeEach(async () => {
  hub.screens.leaveMs = 60;
  node = create('tessera-screens', { topic: 'screens' });
  await listening(node);
});
afterEach(async () => {
  for (const ws of sockets) ws.terminate();
  sockets.clear();
  await until(() => hub.screens.size() === 0, 'every screen gone');
  node.emit('close', false, () => {});
});

test('a screen connects, changes page and leaves; the message says who, where and how many are left', async () => {
  const ws = await open({ key: KEY(1), screen: ' wall-1 ', page: 'b', as: 'ana' });
  await until(() => node.sent.length === 1, 'connect');
  assert.deepEqual(node.sent[0], {
    payload: { event: 'connect', page: 'b', dashboard: 'tessera', open: 1 },
    topic: 'screens',
    _client: { id: ws.clientId, screen: 'wall-1', user: { name: 'ana', roles: [] } },
  });
  assert.equal(node.shown, '1 open');
  ws.go('a');
  ws.go('a'); // the same page: nothing to say
  ws.go('ops'); // not for ana: the server shows her the first page, where she is
  await until(() => ws.inbox.filter((m) => m.t === 'page').length === 3, 'the three replies');
  await shut(ws);
  assert.equal(node.sent.length, 2, 'not gone yet');
  await until(() => node.sent.length === 3, 'leave');
  assert.deepEqual(events(), [
    ['connect', 'wall-1', 'b', 1],
    ['page', 'wall-1', 'a', 1],
    ['leave', 'wall-1', 'a', 0],
  ]);
  assert.deepEqual(node.sent[2]._client, node.sent[0]._client, 'the same id and user to the end');
  assert.equal(node.shown, '0 open');
});

test('a screen without a name is told by its id; the builder and the previews are not screens', async () => {
  const builder = await open({ page: null, key: KEY(1) });
  const preview = await open({ page: 'a' });
  const ws = await open({ key: KEY(2) });
  await until(() => node.sent.length === 1, 'connect');
  assert.deepEqual(node.sent[0]._client, { id: ws.clientId });
  await Promise.all([shut(builder), shut(preview), shut(ws)]);
  await until(() => node.sent.length === 2, 'leave');
  await sleep(30);
  assert.deepEqual(events(), [
    ['connect', '', 'a', 1],
    ['leave', '', 'a', 0],
  ]);
});

test('a short cut is not reported and the screen keeps its id, also while the old socket looks alive', async () => {
  hub.screens.leaveMs = 400;
  const one = await open({ key: KEY(1), screen: 'wall-1' });
  await shut(one);
  const two = await open({ key: KEY(1), screen: 'wall-1' });
  assert.equal(two.clientId, one.clientId);
  // half-open: the server has not seen the old socket close; it does now, and must not take the new one with it
  const three = await open({ key: KEY(1), screen: 'wall-1', page: 'b' });
  assert.equal(three.clientId, one.clientId);
  await two.gone;
  await sleep(500);
  assert.equal(hub.clients.get(one.clientId)?.readyState, 1);
  three.send(JSON.stringify({ t: 'event', id: button.id, event: 'click' }));
  hub.send(three.clientId, { t: 'hello' });
  await until(() => three.inbox.some((m) => m.t === 'hello'), 'messages for the id reach the new socket');
  assert.deepEqual(events(), [
    ['connect', 'wall-1', 'a', 1],
    ['page', 'wall-1', 'b', 1], // it came back on another page
  ]);
});

test('nobody takes the id of another: another key, name, user or dashboard is another screen', async () => {
  const one = await open({ key: KEY(1), screen: 'wall-1', as: 'ana' });
  const others = [
    await open({ key: KEY(2), screen: 'wall-1', as: 'ana' }),
    await open({ key: KEY(1), screen: 'wall-2', as: 'ana' }),
    await open({ key: KEY(1), screen: 'wall-1', as: 'boss' }),
    await open({ key: KEY(1), screen: 'wall-1' }),
    await open({ key: KEY(1), screen: 'wall-1', as: 'ana', path: 'office' }),
    await open({ key: 'short', screen: 'wall-1', as: 'ana' }),
  ];
  assert.equal(new Set([one, ...others].map((w) => w.clientId)).size, 7);
  assert.equal(one.readyState, WebSocket.OPEN);
  assert.equal(JSON.stringify(node.sent).includes('key-of'), false, 'the key never reaches the flow');
});

test('screens can share a name, in their own dashboard; `open` tells whether one is left', async () => {
  const one = await open({ key: KEY(1), screen: 'hall' });
  await open({ key: KEY(2), screen: 'hall' });
  await open({ key: KEY(3), screen: 'hall', path: 'office' });
  await shut(one);
  await until(() => node.sent.length === 4, 'leave');
  assert.deepEqual(
    node.sent.map((m) => [m.payload.event, m.payload.dashboard, m.payload.open]),
    [
      ['connect', 'tessera', 1],
      ['connect', 'tessera', 2],
      ['connect', 'office', 1],
      ['leave', 'tessera', 1],
    ],
  );
});

test('a reload of a named screen is leave and then connect, never the other way round', async () => {
  hub.screens.leaveMs = 5000;
  await shut(await open({ key: KEY(1), screen: 'wall-1' }));
  await open({ key: KEY(2), screen: 'wall-1', page: 'b' });
  await until(() => node.sent.length === 3, 'both');
  assert.deepEqual(events(), [
    ['connect', 'wall-1', 'a', 1],
    ['leave', 'wall-1', 'a', 0],
    ['connect', 'wall-1', 'b', 1],
  ]);
  hub.screens.leaveMs = 60;
});

test('a node that starts later hears of the screens already open, once', async () => {
  await open({ key: KEY(1), screen: 'wall-1', page: 'b' });
  await open({ key: KEY(2) });
  const late = create('tessera-screens', {});
  await open({ key: KEY(3), screen: 'wall-3' }); // while it starts
  await listening(late);
  assert.deepEqual(events(late).sort(), [
    ['connect', '', 'a', 1],
    ['connect', 'wall-1', 'b', 1],
    ['connect', 'wall-3', 'a', 1],
  ]);
  assert.equal(late.sent[0].topic, undefined);
  late.emit('close', false, () => {});
  const n = late.sent.length;
  await open({ key: KEY(4) });
  assert.equal(late.sent.length, n, 'a closed node hears nothing');
});

test('a page that is deleted, or gets another path, is a change of page', async () => {
  await open({ key: KEY(1), screen: 'wall-1', page: 'b' });
  const was = hub.pages.get(pageB.id);
  hub.pages.set(pageB.id, { ...was, path: 'b2' });
  hub.scheduleInit();
  await until(() => node.sent.length === 2, 'the new path');
  hub.pages.delete(pageB.id);
  hub.scheduleInit();
  await until(() => node.sent.length === 3, 'the first page');
  hub.pages.set(pageB.id, was);
  assert.deepEqual(
    events().map((e) => e[2]),
    ['b', 'b2', 'a'],
  );
});

test('every output of a named screen carries its name', async () => {
  const ws = await open({ key: KEY(1), screen: 'wall-1', as: 'ana' });
  const plain = await open({ key: KEY(2) });
  ws.send(JSON.stringify({ t: 'event', id: button.id, event: 'click' }));
  plain.send(JSON.stringify({ t: 'event', id: button.id, event: 'click' }));
  await until(() => button.sent.length >= 2, 'both clicks');
  const by = (id) => button.sent.find((m) => m._client.id === id)._client;
  assert.deepEqual(by(ws.clientId), { id: ws.clientId, screen: 'wall-1', user: { name: 'ana', roles: [] } });
  assert.deepEqual(by(plain.clientId), { id: plain.clientId });
});

const asked = (ws) => ws.inbox.filter((m) => m.t === 'goto').map((m) => m.path);
const ask = (msg, n = node) =>
  new Promise((resolve, reject) => n.emit('input', msg, n.send, (err) => (err ? reject(err) : resolve())));
// everything sent to a screen before now has arrived
const flushed = async (...wss) => {
  const t = `mark-${++nodeSeq}`;
  for (const ws of wss) hub.send(ws.clientId, { t });
  for (const ws of wss) await until(() => ws.inbox.some((m) => m.t === t), 'the mark');
};

test('a message opens a page on the screens with a name, on one browser or on all', async () => {
  const one = await open({ key: KEY(1), screen: 'hall' });
  const two = await open({ key: KEY(2), screen: 'hall', page: 'b' });
  const wall = await open({ key: KEY(3), screen: 'wall-1' });
  const plain = await open({ key: KEY(4) });
  const builder = await open({ page: null, key: KEY(5) });
  const all = [one, two, wall, plain];

  await ask({ payload: { page: 'b' }, screen: 'hall' });
  await flushed(...all, builder);
  assert.deepEqual(all.map(asked), [['b'], ['b'], [], []], 'also the one that shows it: it may hold an older notice');

  await ask({ payload: { page: '#/b' }, _client: { id: plain.clientId } });
  await flushed(...all, builder);
  assert.deepEqual(all.map(asked), [['b'], ['b'], [], ['b']]);

  // the button of the office moves the wall, not the office
  await ask({ payload: { page: 'b' }, screen: 'wall-1', _client: { id: plain.clientId } });
  await flushed(...all, builder);
  assert.deepEqual(all.map(asked), [['b'], ['b'], ['b'], ['b']]);

  await ask({ payload: { page: 'a' } });
  await flushed(...all, builder);
  assert.deepEqual(
    all.map((ws) => asked(ws).at(-1)),
    ['a', 'a', 'a', 'a'],
  );
  assert.deepEqual(asked(builder), [], 'never the builder');
});

test('a screen is not asked for a page its user may not see, nor for one of another dashboard', async () => {
  const warned = [];
  node.warn = (t) => warned.push(t);
  const ana = await open({ key: KEY(1), screen: 'hall', as: 'ana' });
  const boss = await open({ key: KEY(2), screen: 'hall', as: 'boss' });
  const office = await open({ key: KEY(3), screen: 'office', path: 'office' });
  await ask({ payload: { page: 'ops' }, screen: 'hall' });
  await ask({ payload: { page: 'b', dashboard: 'tessera' } });
  assert.deepEqual(warned, []);
  await ask({ payload: { page: 'b' }, screen: 'office' });
  await ask({ payload: { page: 'ops' }, _client: { id: ana.clientId } });
  await flushed(ana, boss, office);
  assert.deepEqual([ana, boss, office].map(asked), [['b'], ['ops', 'b'], []]);
  assert.equal(warned.length, 2, 'the flow is told when nobody could');
  await ask({ payload: { page: 'b' }, screen: 'nobody' }); // a screen that is off is not a mistake
  assert.equal(warned.length, 2);
});

test('a wrong message is an error and moves nothing', async () => {
  const ws = await open({ key: KEY(1), screen: 'hall' });
  for (const msg of [
    {},
    { payload: 'b' },
    { payload: { page: '' } },
    { payload: { page: 'nope' } },
    { payload: { page: 'o', dashboard: 'tessera' } },
    // a name the flow failed to work out must not mean every screen
    { payload: { page: 'b' }, screen: '' },
    { payload: { page: 'b' }, screen: undefined },
    { payload: { page: 'b' }, screen: { name: 'hall' } },
  ])
    await assert.rejects(ask(msg), /^Error: tessera-screens: /, JSON.stringify(msg));
  await flushed(ws);
  assert.deepEqual(asked(ws), []);
});

test('a page asked for during a short cut is not lost', async () => {
  hub.screens.leaveMs = 2000;
  const wall = (page) => open({ key: KEY(1), screen: 'wall-1', page });
  const one = await wall('a');
  await shut(one);
  await ask({ payload: { page: 'b' }, screen: 'wall-1' });
  const two = await wall('a');
  await flushed(two);
  assert.deepEqual(asked(two), ['b'], 'asked while it was away');
  // sent to a socket that only looked alive: the screen comes back on its old page
  const three = await wall('a');
  await flushed(three);
  assert.deepEqual(asked(three), ['b']);
  three.go('b');
  await until(() => events().length === 2, 'it went');
  await shut(three);
  const four = await wall('b');
  four.go('a'); // somebody goes back by hand: it is over
  await until(() => events().length === 3, 'back');
  await shut(four);
  const five = await wall('a');
  await flushed(five);
  assert.deepEqual([asked(four), asked(five)], [[], []]);
  hub.screens.leaveMs = 60;
});

test('cleanName: text only, trimmed and short', () => {
  assert.equal(cleanName(' wall 1\n\u0000 '), 'wall 1');
  assert.equal(cleanName(null), '');
  assert.equal(cleanName('x'.repeat(200)).length, 64);
  assert.equal(cleanName('Sala ñ/2'), 'Sala ñ/2');
});

// ------------------------------------------------------------ #463: show and hide a page
const lastInit = (ws) => ws.inbox.findLast((m) => m.t === 'init');
const listed = (ws) => lastInit(ws).pages.map((p) => (p.hidden ? `(${p.path})` : p.path));
const settled = () => sleep(300); // the debounced init

test('a message hides a page for every browser and shows it again; its user is still the first rule', async () => {
  const one = await open({ key: KEY(1), screen: 'hall' });
  const boss = await open({ key: KEY(2), as: 'boss' });
  const onB = await open({ key: KEY(3), page: 'b' });
  const builder = await open({ page: null });
  const all = [one, boss, onB, builder];
  assert.deepEqual(all.map(listed), [
    ['a', 'b'],
    ['a', 'b', 'ops'],
    ['a', 'b'],
    ['a', 'b'],
  ]);

  // a button sends its `_client` along: the page is hidden for everybody all the same
  await ask({ payload: { page: 'b', visible: false }, _client: { id: one.clientId } });
  await settled();
  assert.deepEqual(all.map(listed), [
    ['a'],
    ['a', 'ops'],
    ['a', '(b)'], // it decides when to leave: something may be typed there
    ['a', '(b)'],
  ]);
  assert.equal(lastInit(onB).page, pageB.id, 'and keeps its values meanwhile');
  assert.deepEqual(all.flatMap(asked), [], 'no page is opened');

  await ask({ payload: { page: 'ops', visible: false } });
  await settled();
  assert.deepEqual(listed(boss), ['a']);
  await ask({ payload: { page: 'ops', visible: true } });
  await ask({ payload: { page: '#/b', visible: true, dashboard: 'tessera' } });
  await settled();
  assert.deepEqual(all.map(listed), [
    ['a', 'b'],
    ['a', 'b', 'ops'],
    ['a', 'b'],
    ['a', 'b'],
  ]);
});

test('a hidden page is not opened by a message, nor is it the page of an unknown address', async () => {
  const warned = [];
  node.warn = (t) => warned.push(t);
  const ws = await open({ key: KEY(1) });
  await ask({ payload: { page: 'a', visible: false } });
  await ask({ payload: { page: 'a' } });
  await flushed(ws);
  assert.deepEqual([asked(ws), warned.length], [[], 1]);
  const other = await open({ key: KEY(2), page: 'nowhere' });
  assert.deepEqual([lastInit(other).page, listed(other)], [pageB.id, ['b']]);
  await ask({ payload: { page: 'a', visible: true } });
  await ask({ payload: { page: 'a' } }); // at once, before the new list of pages
  await flushed(ws);
  assert.deepEqual(asked(ws), ['a']);
});

test('what is wrong in the message changes nothing', async () => {
  const ws = await open({ key: KEY(1), screen: 'hall' });
  await assert.rejects(ask({ payload: { page: 'b', visible: 'false' } }), /visible has to be true or false/);
  await assert.rejects(ask({ payload: { page: 'b', visible: null } }), /visible has to be true or false/);
  await assert.rejects(ask({ payload: { page: 'b', visible: false }, screen: 'hall' }), /every screen/);
  await assert.rejects(ask({ payload: { page: 'x', visible: false } }), /there is no page "x"/);
  await assert.rejects(ask({ payload: { page: 'b', visible: false, dashboard: 'office' } }), /there is no page "b"/);
  await settled();
  assert.deepEqual([listed(ws), asked(ws)], [['a', 'b'], []]);
});

test('a page starts hidden; the last message wins after a deploy, until its option changes', async () => {
  const base = [...hub.apps.values()].find((e) => e.app.path === 'office').app.id;
  const config = { id: 'late', base, title: 'Late', path: 'late', order: 5 };
  const deploy = (more) => {
    hub.dropPage('late');
    create('tessera-page', { ...config, ...more });
    return hub.pages.get('late').hidden === true;
  };
  assert.equal(deploy({ startHidden: true }), true);
  await ask({ payload: { page: 'late', visible: true } });
  assert.equal(deploy({ startHidden: true }), false, 'the message');
  assert.equal(deploy({ startHidden: false }), false);
  assert.equal(deploy({ startHidden: true }), true, 'the option changed');
  await ask({ payload: { page: 'late', visible: true } });
  assert.equal(deploy({}), false);
  await ask({ payload: { page: 'late', visible: false } });
  assert.equal(deploy({}), true, 'the message');
  hub.dropPage('late');
});

test('one machine of a page with instances, or all of them', async () => {
  const base = [...hub.apps.values()].find((e) => e.app.path === 'office').app.id;
  const instances = ['t1', 't2'].map((id) => ({ id, name: id, prefix: id }));
  create('tessera-page', { id: 'tank', base, title: 'Tank', path: 'tank', order: 5, instances });
  const hidden = () => ['tank~t1', 'tank~t2'].map((id) => hub.pages.get(id).hidden === true);
  await ask({ payload: { page: 'tank/t1', visible: false } });
  assert.deepEqual(hidden(), [true, false]);
  await settled();
  const ws = await open({ key: KEY(1), page: 'tank', path: 'office' });
  assert.equal(lastInit(ws).page, 'tank~t2', 'the first that is not hidden');
  const builder = await open({ page: null, path: 'office' });
  assert.equal(lastInit(builder).pages.find((p) => p.id === 'tank').hidden, true, 'the machine it is shown');
  await ask({ payload: { page: 'tank', visible: false } });
  assert.deepEqual(hidden(), [true, true]);
  await ask({ payload: { page: 'tank', visible: true } });
  assert.deepEqual(hidden(), [false, false]);
  hub.dropPage('tank');
  await settled();
});
