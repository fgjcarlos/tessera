'use strict';
// Several dashboards in one Node-RED (#186): each tessera-base is its own dashboard at /<path>/ with its own
// WebSocket /<path>/ws, pages, widgets and clients. A real hub on a real HTTP server, real `ws` clients.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');

const types = {};
const routes = {}; // RED.httpNode.get handlers, by path
const sockets = new Set();
const contexts = new Map(); // node id -> { writes }: the fake context store (#83)
let server;
let port;
let hub;
let seq = 0;

function fakeRED() {
  return {
    settings: { httpNodeRoot: '/' },
    server,
    httpNode: { use() {}, get: (p, h) => (routes[p] = h) },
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
        node.sent = [];
        node.send = (m) => node.sent.push(m);
        node.statuses = [];
        node.status = (s) => node.statuses.push(s);
        node.warn = () => {};
        node.error = (e) => {
          throw e;
        };
        node.context = () => ({
          get: () => undefined,
          set: (_key, _value, cb) => {
            (contexts.get(config.id) || contexts.set(config.id, { writes: 0 }).get(config.id)).writes++;
            if (cb) setImmediate(cb);
          },
        });
      },
    },
  };
}

const create = (type, config) => new types[type]({ id: `${type}-${++seq}`, ...config });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const input = (node, msg) =>
  new Promise((resolve, reject) => node.emit('input', msg, node.send, (err) => (err ? reject(err) : resolve())));
// a handler that takes no `done` (the base's) never calls it
const close = (node) =>
  new Promise((resolve) => {
    node.emit('close', false, resolve);
    setImmediate(resolve);
  });

/** Connect to /<path>/ws; resolves with the socket once its `init` arrives. */
function client(path) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/${path}/ws?v=2`, { handshakeTimeout: 400 });
    sockets.add(ws);
    ws.inbox = [];
    ws.on('error', reject);
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      ws.inbox.push(m);
      if (m.t === 'init' && m.clientId && !ws.clientId) {
        ws.clientId = m.clientId;
        resolve(ws);
      }
    });
    ws.sendEvent = (id, event, value) => ws.send(JSON.stringify({ t: 'event', id, event, value }));
  });
}

const ids = (list) => list.map((x) => x.id).sort();
/** What a route handler answers: { next } when it passes the request on (a 404 in express), else the body. */
function route(path) {
  const res = {
    headers: {},
    set(h) {
      Object.assign(this.headers, h);
      return this;
    },
    send(b) {
      this.body = b;
    },
  };
  let next = false;
  routes[path]({ originalUrl: path, url: path }, res, () => (next = true));
  return { next, body: res.body };
}

let A, B, pageA, pageB, textA, textB, btnA;

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  A = create('tessera-base', { title: 'Plant', path: 'plant', persistDefault: false });
  B = create('tessera-base', { title: 'Lab', path: 'lab' });
  pageA = create('tessera-page', { base: A.id, title: 'Line', path: 'line' });
  pageB = create('tessera-page', { base: B.id, title: 'Bench', path: 'bench' });
  textA = create('tessera-text', { page: pageA.id, label: 'A' });
  textB = create('tessera-text', { page: pageB.id, label: 'B' });
  btnA = create('tessera-button', { page: pageA.id, label: 'Go', payload: '1', topic: 'go' });
  await sleep(300); // the debounced init
});

after(() => {
  for (const ws of sockets) ws.terminate();
  for (const n of [A, B, pageA, pageB, textA, textB, btnA]) n.emit('close', false, () => {});
  server.closeAllConnections();
  server.close();
});

test('each dashboard answers at its own path with its own app, pages and widgets', async () => {
  const a = await client('plant');
  const b = await client('lab');
  assert.equal(a.inbox[0].app.title, 'Plant');
  assert.equal(a.inbox[0].app.path, 'plant');
  assert.deepEqual(ids(a.inbox[0].pages), [pageA.id]);
  assert.deepEqual(ids(a.inbox[0].widgets), ids([textA, btnA]));
  assert.equal(b.inbox[0].app.title, 'Lab');
  assert.deepEqual(ids(b.inbox[0].pages), [pageB.id]);
  assert.deepEqual(ids(b.inbox[0].widgets), [textB.id]);
});

test('a state change reaches only the clients of its dashboard, a per-client message only that client', async () => {
  const a = await client('plant');
  const b = await client('lab');
  await input(textA, { payload: 'only A' });
  await sleep(100);
  assert.ok(
    a.inbox.some((m) => m.t === 'state' && m.id === textA.id),
    'A got it',
  );
  assert.equal(
    b.inbox.some((m) => m.id === textA.id),
    false,
    'B did not',
  );
  // a message addressed to a client of B for a widget of A is not delivered: the id belongs to another dashboard
  await input(textA, { payload: 'private', _client: { id: b.clientId } });
  await sleep(100);
  assert.equal(
    b.inbox.some((m) => m.id === textA.id),
    false,
  );
  await input(textB, { payload: 'only B' });
  await sleep(100);
  assert.equal(
    a.inbox.some((m) => m.id === textB.id),
    false,
  );
});

test('an event from a client of another dashboard is ignored, one from its own dashboard works', async () => {
  const a = await client('plant');
  const b = await client('lab');
  b.sendEvent(btnA.id, 'click');
  await sleep(150);
  assert.equal(btnA.sent.length, 0, 'B cannot press a button of A');
  a.sendEvent(btnA.id, 'click');
  await sleep(150);
  assert.equal(btnA.sent.length, 1);
});

test('a path no dashboard owns is not upgraded', async () => {
  await assert.rejects(client('nowhere'), /timed out|socket hang up|closed/i);
});

test('two bases on one path share one dashboard: both pages, the settings of the first, no red status', async () => {
  const first = create('tessera-base', { title: 'First', path: 'shared', accent: '#00aaff', persistDefault: false });
  const second = create('tessera-base', { title: 'Second', path: 'shared' });
  const p1 = create('tessera-page', { base: first.id, title: 'One', path: 'one' });
  const p2 = create('tessera-page', { base: second.id, title: 'Two', path: 'two', order: 1 });
  const w1 = create('tessera-text', { page: p1.id, label: 'w1' });
  const w2 = create('tessera-text', { page: p2.id, label: 'w2' });
  await sleep(300);
  const c = await client('shared');
  assert.equal(c.inbox[0].app.title, 'First');
  assert.equal(c.inbox[0].app.id, first.id);
  assert.deepEqual(ids(c.inbox[0].pages), ids([p1, p2]));
  assert.deepEqual(ids(c.inbox[0].widgets), ids([w1, w2]));
  assert.deepEqual([first.statuses, second.statuses], [[], []], 'nothing is lost: no status');
  assert.equal(JSON.parse(route('/shared/manifest.webmanifest').body).name, 'First');
  assert.notEqual(route('/shared/brand.css').body, '', "the first base's brand");
  // an update of the second base's widget reaches the browsers of the shared dashboard, and no other
  const other = await client('lab');
  await input(w2, { payload: 'x' });
  await sleep(100);
  assert.ok(c.inbox.some((m) => m.t === 'state' && m.id === w2.id));
  assert.equal(
    other.inbox.some((m) => m.id === w2.id),
    false,
  );
  // persistDefault of the first base applies to the widgets of both
  const kept = create('tessera-text', { page: p2.id, label: 'kept?' });
  await input(kept, { payload: 1 });
  await close(kept);
  assert.equal(contexts.get(kept.id)?.writes ?? 0, 0, "the first base's persistDefault (false) applies");

  // the first one goes (with its page): the next takes over the settings, the browsers follow, the other page stays
  await close(w1);
  await close(p1);
  await close(first);
  await sleep(450);
  const after = c.inbox.at(-1);
  assert.equal(after.t, 'init');
  assert.equal(after.app.title, 'Second');
  assert.deepEqual(ids(after.pages), [p2.id]);
  assert.equal(JSON.parse(route('/shared/manifest.webmanifest').body).name, 'Second');
  assert.equal(route('/shared/brand.css').body, '', 'the second base has no branding');
  for (const n of [w2, p2, second]) await close(n);
});

test('closing a base removes its dashboard: its path stops serving, its clients get nothing new, the others get a new init', async () => {
  const a = await client('plant');
  assert.equal(route('/lab/manifest.webmanifest').next, false);
  const spare = create('tessera-base', { title: 'Spare', path: 'spare' });
  const sp = await client('spare');
  await closeAs(spare, true); // deleted: a redeploy keeps the path a moment (#342)
  await sleep(450);
  assert.equal(route('/spare/manifest.webmanifest').next, true, 'a path nobody owns falls through (404)');
  assert.equal(route('/spare/brand.css').next, true);
  await assert.rejects(client('spare'), /timed out|socket hang up|closed/i);
  assert.ok(
    a.inbox.some((m) => m.t === 'init' && !m.clientId),
    'init rescheduled',
  );
  assert.equal(sp.inbox.filter((m) => m.t === 'init').length, 1, 'a client of the closed dashboard gets no new init');
});

test('persistDefault comes from the base of the widget page', async () => {
  const onA = create('tessera-text', { page: pageA.id, label: 'persist A' });
  const onB = create('tessera-text', { page: pageB.id, label: 'persist B' });
  await input(onA, { payload: 1 });
  await input(onB, { payload: 1 });
  await close(onA);
  await close(onB);
  assert.equal(contexts.get(onA.id)?.writes ?? 0, 0, 'A: persistDefault false');
  assert.equal(contexts.get(onB.id)?.writes, 1, 'B: default, kept');
});

test('a page whose base is not a dashboard is shown in the first one (as with a single base)', async () => {
  const orphan = create('tessera-page', { base: 'gone', title: 'Orphan', path: 'orphan' });
  await sleep(300);
  const a = await client('plant');
  const b = await client('lab');
  assert.ok(a.inbox[0].pages.some((p) => p.id === orphan.id));
  assert.equal(
    b.inbox[0].pages.some((p) => p.id === orphan.id),
    false,
  );
  await close(orphan);
});

test('a base replaced by another on the same path keeps its browsers: they get the new dashboard', async () => {
  const old = create('tessera-base', { title: 'Old', path: 'swap' });
  const c = await client('swap');
  assert.equal(c.inbox[0].app.title, 'Old');
  await close(old);
  const next = create('tessera-base', { title: 'New', path: 'swap' });
  await sleep(400);
  assert.equal(c.inbox.at(-1).t, 'init');
  assert.equal(c.inbox.at(-1).app.title, 'New');
  await close(next);
});

test('a synoptic diagram is served only on the path of its own dashboard', async () => {
  const syn = create('tessera-synoptic', { page: pageA.id, label: 'S', diagram: {} });
  const call = (p) => {
    let status = 200;
    const res = {
      set() {
        return this;
      },
      send() {},
      sendStatus: (s) => (status = s),
    };
    routes[`/${p}/synoptic/:id.json`]({ params: { id: syn.id }, query: {}, originalUrl: '/', url: '/' }, res, () => {
      status = 404;
    });
    return status;
  };
  assert.equal(call('plant'), 200);
  assert.equal(call('lab'), 404, "another dashboard's path does not serve it");
  await close(syn);
});

test('restarting the first base of a shared path (a modified-nodes deploy) keeps its settings', async () => {
  const f = create('tessera-base', { id: 'sh1', title: 'First', path: 'sh' });
  const s = create('tessera-base', { id: 'sh2', title: 'Second', path: 'sh' });
  assert.equal(hub.owned.get('sh').app.title, 'First');
  await close(f);
  assert.equal(hub.owned.get('sh').app.title, 'Second', 'the next base takes over while the first is stopped');
  const f2 = create('tessera-base', { id: 'sh1', title: 'First', path: 'sh' });
  assert.equal(hub.owned.get('sh').app.title, 'First');
  for (const n of [f2, s]) await close(n);
});

// closed as Node-RED does: `removed` true when the node was deleted, false on a redeploy
const closeAs = (node, removed) =>
  new Promise((resolve) => {
    node.emit('close', removed, resolve);
    setImmediate(resolve);
  });

test('#342: a redeploy keeps serving the path over HTTP between the base closing and coming back; a removal frees it at once', async () => {
  const b = create('tessera-base', { id: 'rd1', title: 'Before', path: 'rd' });
  // a full deploy: closed (removed false) and created again a moment later
  await closeAs(b, false);
  assert.equal(route('/rd/manifest.webmanifest').next, false, 'still served while Node-RED starts the flows: no 404');
  assert.equal(hub.served('rd')?.app.title, 'Before');
  assert.equal(hub.owned.has('rd'), false, 'sockets and inits see no live base');
  const b2 = create('tessera-base', { id: 'rd1', title: 'After', path: 'rd' });
  assert.equal(hub.served('rd').app.title, 'After', 'the new base takes over as soon as it registers');
  // removed (deleted, or its flow disabled): the path stops serving at once, as before
  await closeAs(b2, true);
  assert.equal(route('/rd/manifest.webmanifest').next, true);
  assert.equal(hub.served('rd'), undefined);
});

test('#342: a connected browser gets no empty init and no new socket is taken while its base is closed for a redeploy', async () => {
  const b = create('tessera-base', { id: 'z1b', title: 'Z', path: 'z1' });
  const pg = create('tessera-page', { id: 'z1p', base: 'z1b', title: 'Pg', path: 'pg' });
  await sleep(300);
  const c = await client('z1');
  c.inbox.length = 0;
  await closeAs(pg, false);
  await closeAs(b, false);
  await sleep(700); // longer than the init debounce
  assert.deepEqual(c.inbox, [], 'a redeploy gap sends nothing (as before)');
  assert.equal(route('/z1/manifest.webmanifest').next, false, 'the path is still served over HTTP');
  await assert.rejects(client('z1'), /timed out|socket hang up|closed/i, 'a new socket waits for the base, as before');
  const b2 = create('tessera-base', { id: 'z1b', title: 'Z', path: 'z1' });
  await closeAs(b2, true);
});

test('#342: the health report answers only while a base is live on the path', async () => {
  const b = create('tessera-base', { id: 'hl1', title: 'H', path: 'hl' });
  await closeAs(b, false);
  assert.equal(hub.served('hl')?.app.title, 'H');
  assert.equal(
    route('/hl/health').next,
    true,
    'a 404 during the gap, as before (no report of a base that is not there)',
  );
  const b2 = create('tessera-base', { id: 'hl1', title: 'H', path: 'hl' });
  await closeAs(b2, true);
});

test('#342: a base closed for a redeploy that never comes back stops serving after a grace time; it never hides a live base', async () => {
  const real = global.setTimeout;
  const timers = [];
  // only the grace timer is held back: the init debounce and the rest run as usual
  global.setTimeout = (fn, ms, ...args) => {
    if (!(ms >= 5000)) return real(fn, ms, ...args);
    timers.push({ fn, ms });
    return real(() => {}, 0);
  };
  let b;
  try {
    b = create('tessera-base', { id: 'gr1', title: 'Gone', path: 'gr' });
    await closeAs(b, false);
  } finally {
    global.setTimeout = real;
  }
  assert.equal(hub.served('gr')?.app.title, 'Gone');
  assert.equal(timers.length, 1, 'one grace timer is set');
  timers[0].fn();
  assert.equal(hub.served('gr'), undefined, 'after the grace time the path is free (a 404)');
  assert.equal(route('/gr/manifest.webmanifest').next, true);
  // two bases on one path: a closed one never hides the live one, and fills in when that one is removed
  const s1 = create('tessera-base', { id: 'gs1', title: 'First', path: 'gs' });
  const s2 = create('tessera-base', { id: 'gs2', title: 'Second', path: 'gs' });
  await closeAs(s1, false);
  assert.equal(hub.served('gs').app.title, 'Second');
  await closeAs(s2, true);
  assert.equal(hub.served('gs')?.app.title, 'First', 'the stopped one fills in until it is back or its time is up');
  assert.equal(hub.owned.has('gs'), false);
  const s1b = create('tessera-base', { id: 'gs1', title: 'First', path: 'gs' });
  await closeAs(s1b, true);
  assert.equal(hub.served('gs'), undefined);
});
