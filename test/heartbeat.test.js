'use strict';
// #243 (hub side): `{t:'hb'}` to every socket (a socket on a quiet page included), `ws.ping()` + `terminate()` for a
// peer that went silent, `init.hb` for the client's watchdog, and no timer left behind. Same fake RED and real
// WebSocket setup as per-page.test.js. The clock is `Date.now`, moved by the test: no waiting for 30 s.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');

const types = {};
const sockets = new Set();
let server;
let port;
let hub;

function fakeRED() {
  return {
    settings: { httpNodeRoot: '/' },
    server,
    httpNode: { use() {}, get() {} },
    httpAdmin: { get() {}, post() {} },
    auth: { needsPermission: () => (_req, _res, next) => next() },
    log: { warn() {} },
    util: { cloneMessage: (m) => structuredClone(m), evaluateNodeProperty: (v, _t, _n, _m, cb) => cb(null, v) },
    nodes: {
      registerType: (name, ctor) => (types[name] = ctor),
      getNode: () => undefined,
      createNode(node, config) {
        EventEmitter.call(node);
        for (const k of ['on', 'emit', 'once', 'removeAllListeners', 'listeners']) node[k] = EventEmitter.prototype[k];
        node.id = config.id;
        node.send = () => {};
        node.status = () => {};
        node.warn = () => {};
        node.error = (e) => {
          throw e;
        };
      },
    },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A client. `page`: the route of a paged socket (#204). `autoPong: false`: a peer whose network stack never answers a ping. */
function client({ page, autoPong = true } = {}) {
  return new Promise((resolve) => {
    const query = `?v=2${page === undefined ? '' : `&page=${encodeURIComponent(page)}`}`;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/tessera/ws${query}`, { autoPong });
    sockets.add(ws);
    ws.inbox = [];
    ws.pings = 0;
    ws.closed = new Promise((r) => ws.on('close', r));
    ws.on('ping', () => ws.pings++);
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      ws.inbox.push(m);
      if (m.t === 'init' && !ws.first) {
        ws.first = m;
        resolve(ws);
      }
    });
  });
}
const hbs = (ws) => ws.inbox.filter((m) => m.t === 'hb').length;
const online = () => hub.clients.size;

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  new types['tessera-base']({ id: 'b1', title: 'T', path: 'tessera' });
  new types['tessera-page']({ id: 'pa', title: 'A', path: 'a', order: 0 });
  new types['tessera-page']({ id: 'pb', title: 'B', path: 'b', order: 1 });
  await sleep(300); // the debounced init
});

after(() => {
  for (const ws of sockets) ws.terminate();
  server.closeAllConnections();
  server.close();
});

test('init carries hb: the interval the client multiplies by 3 for its watchdog (full and paged init)', async () => {
  assert.equal(hub.snapshot().hb, 5000);
  const full = await client();
  const paged = await client({ page: 'a' });
  assert.equal(full.first.hb, 5000);
  assert.equal(paged.first.hb, 5000);
  full.close();
  paged.close();
  await sleep(50);
});

test('beat sends {t:"hb"} and a ping to every open socket, a socket on a quiet page included', async () => {
  const full = await client();
  const quiet = await client({ page: 'b' }); // nothing ever changes on page B: no state frames
  hub.beat();
  await sleep(80);
  for (const ws of [full, quiet]) {
    assert.equal(hbs(ws), 1, 'one hb');
    assert.equal(ws.pings, 1, 'one ping');
  }
  assert.deepEqual(
    quiet.inbox.filter((m) => m.t === 'hb'),
    [{ t: 'hb' }],
    'exactly the 10 bytes',
  );
  for (const ws of [full, quiet]) ws.close();
  await sleep(50);
});

test('a peer that never answers a ping is terminated after 30 s; a pong, or any message, keeps a socket', async (t) => {
  const real = Date.now;
  let offset = 0;
  t.mock.method(Date, 'now', () => real() + offset);
  const dead = await client({ autoPong: false }); // no pong, no message: a half-open connection
  const chatty = await client({ autoPong: false }); // no pong, but it talks
  const alive = await client(); // answers pings
  assert.equal(online(), 3);

  offset = 20_000;
  hub.beat(); // silent for 20 s: still within the limit
  chatty.send(JSON.stringify({ t: 'nothing' })); // any frame proves the peer is alive
  await sleep(80); // the pong of `alive` and the message of `chatty` arrive
  assert.equal(online(), 3, 'nobody is cut at 20 s');

  offset = 40_000;
  hub.beat();
  await dead.closed;
  assert.equal(dead.readyState, WebSocket.CLOSED);
  await sleep(20);
  assert.equal(online(), 2, 'the dead socket left hub.clients');
  assert.equal(chatty.readyState, WebSocket.OPEN);
  assert.equal(alive.readyState, WebSocket.OPEN);
  assert.equal(hbs(alive), 2);
  for (const ws of [chatty, alive]) ws.close();
  await sleep(50);
});

test('the timer beats by itself, is unref-ed, and is cleared when the last client leaves', async (t) => {
  assert.equal(hub.beatTimer ?? null, null, 'no client, no timer');
  t.after(() => (hub.hb = 5000));
  hub.hb = 40; // short interval for the test
  const ws = await client();
  assert.ok(hub.beatTimer, 'armed by the first client');
  assert.equal(hub.beatTimer.hasRef(), false, 'it never keeps Node-RED (or a test) alive');
  const second = await client();
  const timer = hub.beatTimer;
  await sleep(220);
  assert.ok(hbs(ws) >= 3, `hb arrives on its own (${hbs(ws)})`);
  assert.ok(ws.pings >= 3);
  second.close();
  await sleep(50);
  assert.equal(hub.beatTimer, timer, 'one timer for all clients');
  ws.close();
  await ws.closed;
  await sleep(50);
  assert.equal(online(), 0);
  assert.equal(hub.beatTimer, null, 'cleared with the last socket');
});

test('a socket that closes mid-beat does not break the others', async () => {
  const a = await client();
  const b = await client();
  a.terminate();
  assert.doesNotThrow(() => hub.beat());
  await sleep(80);
  assert.equal(hbs(b), 1);
  b.close();
  await sleep(50);
});
