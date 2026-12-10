'use strict';
// Users and roles (#84): who a browser is (read on the WebSocket upgrade), what `_client` carries, and the server-side
// filtering of pages that list `roles`. Same fake RED and real WebSocket setup as per-page.test.js; the HTTP routes run
// on a real express app so the synoptic diagram route sees what Node-RED's httpNodeAuth would set. `npm test`.

const { test, before, after, beforeEach } = require('node:test');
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
        node.warn = () => {};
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

/** Connect a v2 client. `headers` go on the upgrade request; `page` is the route for `page=`. A refused upgrade resolves { refused: status }. */
function connect({ headers = {}, page } = {}) {
  return new Promise((resolve) => {
    const query = `?v=2${page === undefined ? '' : `&page=${encodeURIComponent(page)}`}`;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/tessera/ws${query}`, { headers });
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

const alice = { name: 'alice', roles: ['ops'] };
const root = { name: 'root', roles: ['admin'] };
// a hook that trusts a test header: { name, roles } as JSON
const asHook = (req) => (req.headers['x-test-user'] ? JSON.parse(req.headers['x-test-user']) : null);
const as = (user) => ({ headers: { 'x-test-user': JSON.stringify(user) } });

let pub, ops, adm, pubText, pubSwitch, opsSwitch, opsStat, opsTable, admSwitch;

before(async () => {
  const RED = fakeRED();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(RED);
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  create('tessera-base', { title: 'Test', path: 'tessera' });
  pub = create('tessera-page', { title: 'Public', path: 'pub', order: 0 });
  ops = create('tessera-page', { title: 'Ops', path: 'ops', order: 1, roles: 'ops, admin' }); // the editor's text field
  adm = create('tessera-page', { title: 'Admin', path: 'admin', order: 2, roles: ['admin'] }); // a hand-written flow
  pubText = create('tessera-text', { page: pub.id, label: 'T' });
  pubSwitch = create('tessera-switch', { page: pub.id, label: 'PS', topic: 'pub' });
  opsSwitch = create('tessera-switch', { page: ops.id, label: 'OS', topic: 'ops' });
  opsStat = create('tessera-stat', { page: ops.id, label: 'OT' });
  opsTable = create('tessera-table', { page: ops.id, label: 'OB', mode: 'append', columns: [{ key: 'id' }] });
  admSwitch = create('tessera-switch', { page: adm.id, label: 'AS', topic: 'adm' });
  await sleep(300); // the debounced init
});

after(() => {
  for (const ws of sockets) ws.terminate();
  server.closeAllConnections();
  server.close();
});

// every test starts without auth; a test sets what it needs
beforeEach(() => {
  delete settings.tessera;
  delete settings.httpNodeAuth;
});

const pageIds = (init) => init.pages.map((p) => p.id);
const widgetIds = (init) => init.widgets.map((w) => w.id);
// An update that is global (props) and sent last: once it arrived, every earlier message of the socket has too.
const barrier = async (...wss) => {
  const label = `barrier ${++nodeSeq}`;
  await input(pubText, { ui: { label } });
  for (const ws of wss) await ws.next((m) => m.t === 'props' && m.props.label === label);
};
const sentTo = (ws, ...ids) => ws.inbox.filter((m) => ids.includes(m.id)).map((m) => m.t);
const opsIds = () => [opsSwitch.id, opsStat.id, opsTable.id];

// ------------------------------------------------------------------ identity (S15)

test('no authentication: every client is anonymous, `_client` is exactly { id }, and the pages without roles are shown', async () => {
  const ws = await connect();
  assert.deepEqual(pageIds(ws.first), [pub.id]);
  ws.sendEvent(pubSwitch.id, 'change', true);
  await waitFor(() => pubSwitch.sent.length === 1);
  assert.deepEqual(pubSwitch.sent.at(-1)._client, { id: ws.clientId });
  assert.deepEqual(Object.keys(pubSwitch.sent.at(-1)._client), ['id']);
});

test('the tessera.auth hook: a user goes into `_client` of the outputs, a copy each time', async () => {
  let seen;
  settings.tessera = {
    auth: (req) => {
      seen = req;
      return asHook(req);
    },
  };
  const ws = await connect(as(alice));
  assert.equal(seen.headers['x-test-user'], JSON.stringify(alice), 'the hook gets the upgrade request');
  assert.match(seen.url, /^\/tessera\/ws/);
  const n0 = pubSwitch.sent.length;
  ws.sendEvent(pubSwitch.id, 'change', true);
  ws.sendEvent(pubSwitch.id, 'change', false);
  await waitFor(() => pubSwitch.sent.length === n0 + 2);
  const [a, b] = pubSwitch.sent.slice(n0);
  assert.deepEqual(a._client, { id: ws.clientId, user: { name: 'alice', roles: ['ops'] } });
  assert.notEqual(a._client.user, b._client.user, 'a node that edits msg._client.user cannot change the next one');
  a._client.user.roles.push('admin');
  assert.deepEqual(b._client.user.roles, ['ops']);
  assert.deepEqual(hubUserRoles(ws.clientId), ['ops'], 'nor the identity the hub keeps');
});

const hubUserRoles = (clientId) => hub.clients.get(clientId).user.roles;

test('the hook may be async, and a null answer is an anonymous client', async () => {
  settings.tessera = { auth: async (req) => asHook(req) };
  const a = await connect(as(root));
  const anon = await connect();
  assert.deepEqual(pageIds(a.first), [pub.id, ops.id, adm.id]);
  assert.deepEqual(pageIds(anon.first), [pub.id]);
  const before = pubSwitch.sent.length;
  anon.sendEvent(pubSwitch.id, 'change', true);
  await waitFor(() => pubSwitch.sent.length === before + 1);
  assert.deepEqual(pubSwitch.sent.at(-1)._client, { id: anon.clientId });
});

test('a hook that throws, rejects or answers something that is not a user refuses the connection (401)', async () => {
  const before = hub.clients.size;
  for (const auth of [
    () => {
      throw new Error('ldap down');
    },
    async () => {
      throw new Error('ldap down');
    },
    () => 'alice',
    () => ({ roles: ['ops'] }), // no name
    () => ({ name: '' }),
  ]) {
    settings.tessera = { auth };
    assert.deepEqual(await connect(), { refused: 401 }, String(auth));
  }
  assert.equal(hub.clients.size, before, 'no client was registered');
});

test('user shape: roles that are not a list of strings are dropped; a name may be a number', async () => {
  settings.tessera = { auth: () => ({ name: 7, roles: ['ops', 3, '', null, 'admin'] }) };
  const ws = await connect();
  ws.sendEvent(pubSwitch.id, 'change', true);
  await waitFor(() => pubSwitch.sent.length && pubSwitch.sent.at(-1)._client.id === ws.clientId);
  assert.deepEqual(pubSwitch.sent.at(-1)._client.user, { name: '7', roles: ['ops', 'admin'] });
  settings.tessera = { auth: () => ({ name: 'x', roles: 'ops' }) };
  const w2 = await connect();
  assert.deepEqual(hub.clients.get(w2.clientId).user, { name: 'x', roles: [] });
});

test('httpNodeAuth runs on the upgrade and req.user is the identity (username, name or id; roles or groups)', async () => {
  let runs = 0;
  settings.httpNodeAuth = (req, res, next) => {
    runs++;
    const h = req.headers['x-mw'];
    if (h === 'deny') return res.sendStatus(401);
    if (h === 'boom') return next(new Error('boom'));
    if (h) req.user = JSON.parse(h);
    next();
  };
  const a = await connect({ headers: { 'x-mw': JSON.stringify({ username: 'bob', name: 'Bob B', roles: ['ops'] }) } });
  assert.equal(runs, 1, 'once per upgrade');
  assert.deepEqual(hub.clients.get(a.clientId).user, { name: 'bob', roles: ['ops'] });
  const b = await connect({ headers: { 'x-mw': JSON.stringify({ name: 'Bob B', groups: ['admin'] }) } });
  assert.deepEqual(hub.clients.get(b.clientId).user, { name: 'Bob B', roles: ['admin'] });
  const c = await connect({ headers: { 'x-mw': JSON.stringify({ id: 'u-9' }) } });
  assert.deepEqual(hub.clients.get(c.clientId).user, { name: 'u-9', roles: [] });
  const none = await connect(); // the middleware lets it through without a user: anonymous
  assert.equal(hub.clients.get(none.clientId).user, undefined);
  assert.deepEqual(pageIds(a.first), [pub.id, ops.id]);
});

test('httpNodeAuth that answers (401) or fails refuses the connection; an array runs in order', async () => {
  settings.httpNodeAuth = (req, res, next) => {
    if (req.headers['x-mw'] === 'deny') return res.status(401).send('no');
    if (req.headers['x-mw'] === 'boom') return next(new Error('boom'));
    next();
  };
  assert.deepEqual(await connect({ headers: { 'x-mw': 'deny' } }), { refused: 401 });
  assert.deepEqual(await connect({ headers: { 'x-mw': 'boom' } }), { refused: 401 });
  const order = [];
  settings.httpNodeAuth = [
    (req, res, next) => (order.push(1), (req.user = { username: 'first' }), next()),
    (req, res, next) => (order.push(2), (req.user.roles = ['ops']), next()),
  ];
  const ws = await connect();
  assert.deepEqual(order, [1, 2]);
  assert.deepEqual(hub.clients.get(ws.clientId).user, { name: 'first', roles: ['ops'] });
});

test('httpNodeMiddleware is not run on the upgrade: Node-RED applies it to http-in nodes, not to the dashboard', async () => {
  let runs = 0;
  settings.httpNodeMiddleware = (req, res) => {
    runs++;
    res.sendStatus(401); // an API-key check for http-in endpoints, say
  };
  const ws = await connect();
  assert.equal(runs, 0);
  assert.equal(typeof ws.clientId, 'string', 'the dashboard still opens');
  delete settings.httpNodeMiddleware;
});

test('an identity that never answers refuses the connection after hub.authMs', async () => {
  const before = hub.authMs;
  hub.authMs = 80;
  try {
    settings.tessera = { auth: () => new Promise(() => {}) };
    assert.deepEqual(await connect(), { refused: 401 });
    settings.httpNodeAuth = () => {}; // never calls next nor answers
    delete settings.tessera;
    assert.deepEqual(await connect(), { refused: 401 });
  } finally {
    hub.authMs = before;
  }
});

test('proxy headers are ignored unless trustProxyHeaders is true', async () => {
  const headers = { 'x-forwarded-user': 'carol', 'x-forwarded-groups': 'ops' };
  for (const tessera of [undefined, {}, { trustProxyHeaders: 'yes' }, { trustProxyHeaders: false }]) {
    if (tessera) settings.tessera = tessera;
    else delete settings.tessera;
    const ws = await connect({ headers });
    assert.equal(hub.clients.get(ws.clientId).user, undefined, JSON.stringify(tessera));
    assert.deepEqual(pageIds(ws.first), [pub.id]);
  }
  settings.tessera = { trustProxyHeaders: true };
  const ws = await connect({ headers: { 'x-forwarded-user': 'carol', 'x-forwarded-groups': ' ops , admin,,' } });
  assert.deepEqual(hub.clients.get(ws.clientId).user, { name: 'carol', roles: ['ops', 'admin'] });
  const pref = await connect({ headers: { 'x-forwarded-preferred-username': 'dave' } });
  assert.deepEqual(hub.clients.get(pref.clientId).user, { name: 'dave', roles: [] });
  const bare = await connect({ headers: { 'x-forwarded-groups': 'ops' } }); // groups without a user: nobody
  assert.equal(hub.clients.get(bare.clientId).user, undefined);
});

test('sources in order: the hook, then httpNodeAuth (req.user), then trusted proxy headers', async () => {
  const headers = { 'x-forwarded-user': 'proxy', ...as(alice) };
  settings.tessera = { trustProxyHeaders: true, auth: (req) => (req.headers['x-hook'] ? { name: 'hook' } : null) };
  settings.httpNodeAuth = (req, _res, next) => {
    if (req.headers['x-mw']) req.user = { username: 'mw' };
    next();
  };
  const all = await connect({ headers: { ...headers, 'x-hook': '1', 'x-mw': '1' } });
  assert.equal(hub.clients.get(all.clientId).user.name, 'hook');
  const mw = await connect({ headers: { ...headers, 'x-mw': '1' } }); // the hook answers null: the next source
  assert.equal(hub.clients.get(mw.clientId).user.name, 'mw');
  const proxy = await connect({ headers });
  assert.equal(hub.clients.get(proxy.clientId).user.name, 'proxy');
});

// ------------------------------------------------------------------ roles on pages (S16)

test('init (full): a page with roles, and its widgets, are for the users that have one of them', async () => {
  settings.tessera = { auth: asHook };
  const anon = await connect();
  const a = await connect(as(alice));
  const r = await connect(as(root));
  const nobody = await connect(as({ name: 'zed', roles: ['other'] }));
  assert.deepEqual(pageIds(anon.first), [pub.id], 'with no user a page with roles is hidden: fail closed');
  assert.deepEqual(pageIds(nobody.first), [pub.id]);
  assert.deepEqual(pageIds(a.first), [pub.id, ops.id]);
  assert.deepEqual(pageIds(r.first), [pub.id, ops.id, adm.id], 'a role of the list is enough: "ops, admin"');
  const on = (init, page) => init.widgets.filter((w) => w.page === page.id).map((w) => w.id);
  assert.deepEqual(widgetIds(anon.first).sort(), [pubText.id, pubSwitch.id].sort());
  assert.deepEqual(on(a.first, ops).sort(), opsIds().sort());
  assert.deepEqual(on(a.first, adm), []);
  assert.deepEqual(on(r.first, adm), [admSwitch.id]);
  // the page keeps its other fields; roles come as a clean list
  assert.deepEqual(a.first.pages.find((p) => p.id === ops.id).roles, ['ops', 'admin']);
  assert.equal('roles' in a.first.pages.find((p) => p.id === pub.id), false, 'a page without roles has no key');
});

test('init (paged): a hidden page cannot be the shown one, the page falls back to the first visible', async () => {
  settings.tessera = { auth: asHook };
  const anon = await connect({ page: 'ops' });
  assert.equal(anon.first.page, pub.id, 'asking for a hidden route is asking for an unknown one');
  assert.deepEqual(pageIds(anon.first), [pub.id]);
  assert.deepEqual(widgetIds(anon.first).sort(), [pubText.id, pubSwitch.id].sort());
  const a = await connect({ ...as(alice), page: 'ops' });
  assert.equal(a.first.page, ops.id);
  assert.deepEqual(
    a.first.widgets
      .filter((w) => 'state' in w && w.page === ops.id)
      .map((w) => w.id)
      .sort(),
    opsIds().sort(),
  );
  const noAdmin = await connect({ ...as(alice), page: 'admin' });
  assert.equal(noAdmin.first.page, pub.id);
  assert.deepEqual(widgetIds(noAdmin.first).includes(admSwitch.id), false);
});

test('a page reply is for visible pages only: a hidden route answers with the first visible page', async () => {
  settings.tessera = { auth: asHook };
  const anon = await connect({ page: 'pub' });
  anon.page('ops');
  const reply = await anon.next((m) => m.t === 'page');
  assert.equal(reply.page, pub.id);
  assert.deepEqual(Object.keys(reply.states).sort(), [pubText.id, pubSwitch.id].sort());
  const a = await connect({ ...as(alice), page: 'pub' });
  a.page('ops');
  const ok = await a.next((m) => m.t === 'page' && m.page === ops.id);
  assert.deepEqual(Object.keys(ok.states).sort(), opsIds().sort());
  a.page('admin');
  await a.next((m) => m.t === 'page' && m.page === pub.id); // not the admin page
  assert.equal(
    a.inbox.filter((m) => m.t === 'page').some((m) => m.page === adm.id),
    false,
  );
});

test('state, props and append of a hidden page are not delivered to a client that cannot see it', async () => {
  settings.tessera = { auth: asHook };
  const anon = await connect();
  const a = await connect(as(alice));
  const r = await connect(as(root));
  await input(opsStat, { payload: 21 });
  await input(opsStat, { ui: { label: 'Hot' } });
  await input(opsTable, { payload: { id: 1 } });
  await input(admSwitch, { payload: true });
  // a message for one browser, addressed to a hidden widget, is not delivered either
  await input(opsStat, { payload: 22, _client: { id: anon.clientId } }); // a stat (deliverStat)
  await input(opsSwitch, { payload: true, _client: { id: anon.clientId } }); // anything else (hub.send)
  await barrier(anon, a, r);
  assert.deepEqual(sentTo(anon, ...opsIds(), admSwitch.id), []);
  assert.deepEqual(sentTo(a, admSwitch.id), []);
  assert.deepEqual([...new Set(sentTo(a, opsStat.id))].sort(), ['props', 'sample']); // a stat sends samples (#203)
  assert.ok(sentTo(a, opsTable.id).length, 'the table append reached the user who has the role');
  assert.ok(sentTo(r, admSwitch.id).length);
});

test('a deploy that changes the roles of a page moves the clients off it (init is sent again)', async () => {
  settings.tessera = { auth: asHook };
  const a = await connect({ ...as(alice), page: 'ops' });
  const anon = await connect({ page: 'pub' });
  const redeploy = (roles) => {
    ops.emit('close');
    ops = create('tessera-page', { id: ops.id, title: 'Ops', path: 'ops', order: 1, roles });
  };
  try {
    redeploy('admin');
    const init = await a.next((m) => m.t === 'init' && m !== a.first);
    assert.equal(
      init.pages.some((p) => p.id === ops.id),
      false,
      'alice lost the role of the page',
    );
    assert.equal(init.page, pub.id, 'her paged socket is moved off it');
    assert.equal(
      init.widgets.some((w) => opsIds().includes(w.id)),
      false,
    );
    assert.deepEqual(pageIds(await anon.next((m) => m.t === 'init' && m !== anon.first)), [pub.id]);
  } finally {
    redeploy('ops, admin');
  }
});

// ------------------------------------------------------------------ events (S16: rejected on the server)

test('an event for a widget of a hidden page is dropped: no output, no state change', async () => {
  settings.tessera = { auth: asHook };
  const anon = await connect();
  const a = await connect(as(alice));
  const stateBefore = structuredClone(hub.widgets.get(opsSwitch.id).state);
  const admBefore = structuredClone(hub.widgets.get(admSwitch.id).state);
  const sentBefore = [opsSwitch.sent.length, admSwitch.sent.length];
  anon.sendEvent(opsSwitch.id, 'change', true);
  a.sendEvent(admSwitch.id, 'change', true); // has a role, but not that page's
  anon.sendEvent(admSwitch.id, 'change', true);
  // events of one socket are handled in order: once this one has its output, the earlier ones were handled
  const marks = pubSwitch.sent.length;
  anon.sendEvent(pubSwitch.id, 'change', true);
  await waitFor(() => pubSwitch.sent.length === marks + 1);
  a.sendEvent(opsSwitch.id, 'change', true);
  await waitFor(() => opsSwitch.sent.length === sentBefore[0] + 1);
  assert.deepEqual([opsSwitch.sent.length - 1, admSwitch.sent.length], [sentBefore[0], sentBefore[1]]);
  assert.deepEqual(opsSwitch.sent.at(-1)._client, { id: a.clientId, user: { name: 'alice', roles: ['ops'] } });
  assert.notDeepEqual(hub.widgets.get(opsSwitch.id).state, stateBefore, 'the user with the role did change it');
  assert.deepEqual(hub.widgets.get(admSwitch.id).state, admBefore, 'and nobody changed the admin one');
});

test('a notification answer carries the user too (notifications have no page: not filtered)', async () => {
  settings.tessera = { auth: asHook };
  const dlg = create('tessera-notification', { kind: 'dialog', title: 'Stop?', topic: 'confirm' });
  const a = await connect(as(alice));
  await input(dlg, { payload: 'sure' });
  const note = await a.next((m) => m.t === 'notify' && m.id === dlg.id);
  a.sendEvent(dlg.id, 'action', { key: note.key, action: 'ok' });
  await waitFor(() => dlg.sent.length === 1);
  assert.deepEqual(dlg.sent[0]._client, { id: a.clientId, user: { name: 'alice', roles: ['ops'] } });
  assert.equal(dlg.sent[0].payload, 'ok');
  const anon = await connect();
  await input(dlg, { payload: 'again' });
  const n2 = await anon.next((m) => m.t === 'notify' && m.id === dlg.id);
  anon.sendEvent(dlg.id, 'action', { key: n2.key, action: 'cancel' });
  await waitFor(() => dlg.sent.length === 2);
  assert.deepEqual(dlg.sent[1]._client, { id: anon.clientId });
  dlg.emit('close');
});

test('an alarm acknowledgement carries the user of the browser that acknowledged it', async () => {
  settings.tessera = { auth: asHook };
  const n = create('tessera-alarm-rules', { rules: [{ tag: 'UR/Level', when: '>', limit: 1, priority: 2 }] });
  const a = await connect(as(alice));
  hub.setTag('UR/Level', 5, 'good', 0, 'test');
  hub.alarmRules.get(n.id).ack('UR/Level:>1', a.clientId);
  const ack = n.sent.find((m) => m.payload.state === 'acknowledged');
  assert.deepEqual(ack._client, { id: a.clientId, user: { name: 'alice', roles: ['ops'] } });
  n.emit('close', true, () => {});
});

// ------------------------------------------------------------------ the synoptic diagram route (S16)

test('the diagram of a widget on a hidden page is a 404 for a client that cannot see the page', async () => {
  const w = hub.widgets.get(opsStat.id);
  w.synoptic = { hash: 'h1', json: '{"v":1}' };
  const url = `http://127.0.0.1:${port}/tessera/synoptic/${opsStat.id}.json`;
  try {
    // no auth at all and no roles on the page it is on: unchanged is covered by the tests of the synoptic
    assert.equal((await fetch(url)).status, 404, 'anonymous: the page has roles');
    settings.tessera = { auth: asHook };
    assert.equal((await fetch(url)).status, 404, 'the hook says nobody');
    assert.equal((await fetch(url, as({ name: 'zed', roles: ['other'] }))).status, 404);
    const ok = await fetch(url + '?v=h1', as(alice));
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), '{"v":1}');
    assert.equal(
      ok.headers.get('cache-control'),
      'private, no-store',
      'never in a shared cache, even with the right hash',
    );
    delete settings.tessera;
    settings.httpNodeAuth = (req, _res, next) => {
      if (req.headers['x-mw']) req.user = JSON.parse(req.headers['x-mw']); // what Node-RED's middleware did already
      next();
    };
    assert.equal((await fetch(url, { headers: { 'x-mw': JSON.stringify(alice) } })).status, 200);
    assert.equal((await fetch(url, { headers: { 'x-mw': JSON.stringify({ name: 'x', roles: [] }) } })).status, 404);
    settings.tessera = { trustProxyHeaders: true };
    delete settings.httpNodeAuth;
    assert.equal(
      (await fetch(url, { headers: { 'x-forwarded-user': 'p', 'x-forwarded-groups': 'admin' } })).status,
      200,
    );
    // a hook that throws: refused (401), as on the socket
    settings.tessera = {
      auth: () => {
        throw new Error('down');
      },
    };
    assert.equal((await fetch(url)).status, 401);
  } finally {
    delete w.synoptic;
  }
});

test('the diagram of a widget on a page without roles is served as before', async () => {
  const w = hub.widgets.get(pubText.id);
  w.synoptic = { hash: 'h2', json: '{"v":2}' };
  try {
    const r = await fetch(`http://127.0.0.1:${port}/tessera/synoptic/${pubText.id}.json`);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), '{"v":2}');
  } finally {
    delete w.synoptic;
  }
});

test('page roles: empty means everyone; a value that is set but names no role is for nobody (fails closed)', () => {
  const { pageRoles, canSee } = require('../nodes/lib/access');
  const alice = { name: 'alice', roles: ['operator'] };
  for (const empty of [undefined, null, '', '   ', []]) {
    assert.equal(canSee(null, pageRoles(empty)), true, JSON.stringify(empty));
  }
  for (const typo of [5, true, {}, ', ,', ',', [' '], [5]]) {
    const roles = pageRoles(typo);
    assert.equal(canSee(null, roles), false, `anonymous, ${JSON.stringify(typo)}`);
    assert.equal(canSee(alice, roles), false, `a user, ${JSON.stringify(typo)}`);
  }
  assert.equal(canSee(alice, pageRoles(' operator ,, admin')), true);
});

test('a page whose roles name no role (a typo) is hidden from everyone, through the page node and the hub', async () => {
  settings.tessera = { auth: asHook };
  const typo = create('tessera-page', { title: 'Typo', path: 'typo', order: 3, roles: ', ,' });
  const odd = create('tessera-page', { title: 'Odd', path: 'odd', order: 4, roles: 5 });
  try {
    await new Promise((r) => setTimeout(r, 250)); // the debounced init
    const anon = await connect();
    const a = await connect(as(alice));
    const r = await connect(as(root));
    for (const c of [anon, a, r]) {
      assert.equal(pageIds(c.first).includes(typo.id), false, 'typo page hidden');
      assert.equal(pageIds(c.first).includes(odd.id), false, 'non-text roles hidden');
    }
  } finally {
    typo.emit('close');
    odd.emit('close');
  }
});
