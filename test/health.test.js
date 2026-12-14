'use strict';
// GET /<path>/health (#304, odd/tasks/health-endpoint.md S1-S4, D1-D3): what it reports and who may read it.
// Real node sets on a fake RED whose httpNode records the routes; a real WebSocket browser.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');

const types = {};
const routes = [];
const warnings = [];
let nodeSeq = 0;
let server, port, hub;
const settings = { httpNodeRoot: '/', tessera: {} };

function fakeRED() {
  return {
    settings,
    server,
    version: () => '5.0.10',
    httpNode: { use() {}, get: (p, ...handlers) => routes.push({ path: p, handlers }) },
    httpAdmin: { get() {}, post() {} },
    auth: { needsPermission: () => (_req, _res, next) => next() },
    log: { warn: (m) => warnings.push(m), error() {} },
    util: { cloneMessage: (m) => structuredClone(m) },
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

const create = (type, config) => new types[type]({ id: `n${++nodeSeq}`, ...config });
const input = (node, msg) =>
  new Promise((resolve, reject) => node.emit('input', msg, node.send, (err) => (err ? reject(err) : resolve())));

/** One GET /tessera/health from `remoteAddress` with `headers` -> { status, body, headers }. */
function get(remoteAddress = '127.0.0.1', headers = {}, path = '/tessera/health') {
  const route = routes.find((r) => r.path === path);
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      headers: {},
      set(k, v) {
        this.headers[k] = v;
        return this;
      },
      status(c) {
        this.statusCode = c;
        return this;
      },
      sendStatus(c) {
        resolve({ status: c, body: undefined, headers: this.headers });
      },
      json(b) {
        resolve({ status: this.statusCode, body: JSON.parse(JSON.stringify(b)), headers: this.headers });
      },
    };
    const next = () => resolve({ status: 404 });
    route.handlers[0]({ socket: { remoteAddress }, headers }, res, next);
  });
}

let tags, home, browser;

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  create('tessera-base', { title: 'Line 2', path: 'tessera' });
  home = create('tessera-page', { title: 'Home', path: 'home', order: 1 });
  create('tessera-page', { title: 'Boiler', path: 'boiler', order: 2 });
  tags = create('tessera-tags', { name: 'PLC1' });
  create('tessera-gauge', { page: home.id, tag: 'PLC1/Level' });
  create('tessera-gauge', { page: home.id, tag: 'PLC1/Temp' });
  await input(tags, { payload: { Level: 4.5 } });
  await new Promise((r) => setTimeout(r, 50)); // the deferred init mounts the routes
  browser = new WebSocket(`ws://127.0.0.1:${port}/tessera/ws?v=2&page=home`);
  await new Promise((r) => browser.once('message', r));
});

after(async () => {
  browser.close();
  await new Promise((r) => server.close(r));
});

test('S1/S3: the report has the version, build, uptime, pages, stale tags and each browser, schema 1', async () => {
  const before = Date.now();
  const { status, body, headers } = await get();
  assert.equal(status, 200);
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.equal(body.schema, 1);
  assert.equal(body.status, 'degraded', 'a bound tag never received');
  assert.deepEqual(body.dashboard, { title: 'Line 2', path: 'tessera' });
  assert.equal(body.version, require('../package.json').version);
  assert.ok(body.build === null || /^[0-9a-f]{8}$/.test(body.build));
  assert.equal(body.nodeRed, '5.0.10');
  assert.equal(body.node, process.version);
  assert.ok(Number.isInteger(body.uptime) && body.uptime >= 0);
  assert.ok(Date.parse(body.time) >= before - 1000);
  assert.deepEqual(
    body.pages.map((p) => [p.title, p.path]),
    [
      ['Home', 'home'],
      ['Boiler', 'boiler'],
    ],
  );
  assert.deepEqual(body.tags, { bound: 2, stale: 1, staleNames: ['PLC1/Temp'] });
  assert.equal(body.browsers.length, 1);
  const [b] = body.browsers;
  assert.deepEqual(Object.keys(b).sort(), ['connected', 'id', 'lastContact', 'page'], 'D2: no user, no IP');
  assert.equal(b.page, home.id);
  assert.ok(Date.parse(b.connected) <= Date.parse(b.lastContact));
});

test('S1: every bound tag alive is ok', async () => {
  await input(tags, { payload: { Temp: 20 } });
  const { body } = await get();
  assert.equal(body.status, 'ok');
  assert.deepEqual(body.tags, { bound: 2, stale: 0, staleNames: [] });
});

test('D3: without a token only this machine reads it; elsewhere 401', async () => {
  settings.tessera = {};
  for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) assert.equal((await get(ip)).status, 200, ip);
  const far = await get('10.0.0.5', { authorization: 'Bearer anything' });
  assert.equal(far.status, 401);
  assert.equal(far.headers['WWW-Authenticate'], 'Bearer');
});

test('S2/D1/D3: with tessera.health.token a request with it is answered from anywhere; without it, not even locally', async () => {
  settings.tessera = { health: { token: 's3cret-token' } };
  try {
    assert.equal((await get('10.0.0.5', { authorization: 'Bearer s3cret-token' })).status, 200);
    assert.equal((await get('10.0.0.5', { 'x-tessera-token': 's3cret-token' })).status, 200);
    assert.equal((await get('10.0.0.5', { authorization: 'Bearer wrong' })).status, 401);
    assert.equal((await get('10.0.0.5', { authorization: 'Basic czNjcmV0LXRva2Vu' })).status, 401);
    assert.equal((await get('127.0.0.1')).status, 401, 'behind a proxy every request is local');
  } finally {
    settings.tessera = {};
  }
});

test('D1: a token that is not a string refuses every request, with a warning (a proxy makes every request local)', async () => {
  settings.tessera = { health: { token: 12345 } };
  try {
    assert.equal((await get('10.0.0.5', { authorization: 'Bearer 12345' })).status, 401);
    assert.equal((await get('127.0.0.1')).status, 401);
    assert.ok(warnings.some((m) => m.includes('tessera.health.token must be a string')));
  } finally {
    settings.tessera = {};
  }
});

test('S2: a wrong Bearer (httpNodeAuth owns Authorization) does not hide a right X-Tessera-Token', async () => {
  settings.tessera = { health: { token: 's3cret-token' } };
  try {
    const both = (x) => get('10.0.0.5', { authorization: 'Bearer other', 'x-tessera-token': x });
    assert.equal((await both('s3cret-token')).status, 200);
    assert.equal((await both('nope')).status, 401);
  } finally {
    settings.tessera = {};
  }
});

test('D1: a token with spaces (a trailing newline) is a bad one, and a bad token warns once, not per request', async () => {
  settings.tessera = { health: { token: 'tok\n' } };
  warnings.length = 0;
  try {
    assert.equal((await get('10.0.0.5', { authorization: 'Bearer tok' })).status, 401);
    assert.equal((await get('127.0.0.1')).status, 401);
    await get('127.0.0.1');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /must be a string without spaces/);
  } finally {
    settings.tessera = {};
  }
});

test('S1: a report that fails answers 500 and logs it, it does not take Node-RED down', async () => {
  const pagesOf = hub.pagesOf;
  hub.pagesOf = () => {
    throw new Error('boom');
  };
  warnings.length = 0;
  try {
    const { status, body } = await get();
    assert.equal(status, 500);
    assert.deepEqual(body, { error: 'the health report could not be made' });
    assert.deepEqual(warnings, ['[tessera] health report failed: boom']);
  } finally {
    hub.pagesOf = pagesOf;
  }
});
