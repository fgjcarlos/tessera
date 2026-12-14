'use strict';
// Panel doctor, runtime side (#305, odd/tasks/panel-doctor.md T1: S2, D2, D4, D5): `diag` from the browser and
// GET /tessera/doctor. Real node sets on a fake RED, a real WebSocket browser.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');

const types = {};
const admin = [];
let nodeSeq = 0;
let server, port, hub;

function fakeRED() {
  return {
    settings: { httpNodeRoot: '/', tessera: {} },
    server,
    version: () => '5.0.10',
    httpNode: { use() {}, get() {} },
    httpAdmin: { get: (p, ...handlers) => admin.push({ path: p, handlers }), post() {} },
    auth: {
      needsPermission: (permission) => Object.assign((_req, _res, next) => next(), { permission }),
    },
    log: { warn() {}, error() {} },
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
const route = () => admin.find((r) => r.path === '/tessera/doctor');
const get = () =>
  new Promise((resolve) => route().handlers.at(-1)({}, { json: (b) => resolve(JSON.parse(JSON.stringify(b))) }));
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const connect = async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/tessera/ws?v=2&page=home`);
  const messages = [];
  ws.on('message', (d) => messages.push(JSON.parse(d)));
  await new Promise((r) => ws.once('open', r));
  await wait();
  return { ws, messages };
};
const diag = async (b, m) => {
  b.ws.send(JSON.stringify(m));
  await wait();
};
const mine = (body, check) => body.findings.filter((f) => f.check === check);

let tags, home, chart, gauge, a, b;

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  create('tessera-base', { title: 'Line 2', path: 'tessera' });
  home = create('tessera-page', { title: 'Home', path: 'home', order: 1 });
  tags = create('tessera-tags', { name: 'PLC1' });
  gauge = create('tessera-gauge', { page: home.id, tag: 'PLC1/Temp' });
  create('tessera-gauge', { page: home.id, tag: 'PLC1/Level' });
  chart = create('tessera-chart', { page: home.id, maxPoints: 3 });
  await input(tags, { payload: { Level: 4.5 } });
  await wait(50); // the deferred init mounts the routes
  a = await connect();
  b = await connect();
});

after(async () => {
  a.ws.close();
  b.ws.close();
  await new Promise((r) => server.close(r));
});

test('D4: the route is on httpAdmin behind flows.read, like the tags route', () => {
  assert.equal(route().handlers[0].permission, 'flows.read');
});

test('D4: the answer has findings and the number of connected browsers; no diag, no browser finding', async () => {
  const body = await get();
  assert.equal(body.browsers, 2);
  assert.ok(Array.isArray(body.findings));
  assert.deepEqual(mine(body, 'slow-repaint'), []);
  assert.deepEqual(mine(body, 'old-build'), []);
});

test('S2/D4: a tag never received is one finding per bound widget, with message and fix; a live tag has none', async () => {
  const f = mine(await get(), 'tag-stale');
  assert.deepEqual(f, [
    {
      check: 'tag-stale',
      dashboard: 'tessera',
      widget: gauge.id,
      page: home.id,
      tag: 'PLC1/Temp',
      browser: null,
      message: 'Tag "PLC1/Temp" has never received a value.',
      fix: f[0].fix,
    },
  ]);
  assert.match(f[0].fix, /\S/);
});

test('S2/D4: a tag that stopped arriving is stale, one finding for each widget bound to it', async () => {
  const other = create('tessera-gauge', { page: home.id, tag: 'PLC1/Level' });
  hub.tags.get('PLC1/Level').stale = true;
  try {
    const f = mine(await get(), 'tag-stale').filter((x) => x.tag === 'PLC1/Level');
    assert.equal(f.length, 2);
    assert.ok(f.some((x) => x.widget === other.id));
    assert.match(f[0].message, /^Tag "PLC1\/Level" is stale/);
  } finally {
    hub.tags.get('PLC1/Level').stale = false;
    await new Promise((r) => other.emit('close', true, r));
  }
});

test('S2/D4: a chart whose stored points reached maxPoints is a finding; below it, none', async () => {
  for (let i = 0; i < 2; i++) await input(chart, { payload: i, topic: 's' });
  assert.deepEqual(mine(await get(), 'chart-full'), []);
  await input(chart, { payload: 3, topic: 's' });
  const [f, ...rest] = mine(await get(), 'chart-full');
  assert.equal(rest.length, 0);
  assert.equal(f.widget, chart.id);
  assert.equal(f.page, home.id);
  assert.equal(f.tag, null);
  assert.equal(f.browser, null);
  assert.equal(f.dashboard, 'tessera');
  assert.match(f.message, /3 points/);
  assert.match(f.fix, /maxPoints|Max points/i);
});

test('#357: a state timeline holding maxChanges entries is a finding; below it, none', async () => {
  const tl = create('tessera-state-timeline', { page: home.id, maxChanges: 3 });
  try {
    for (const s of ['run', 'stop']) await input(tl, { payload: s, topic: 'm1' });
    assert.deepEqual(mine(await get(), 'timeline-full'), []);
    await input(tl, { payload: 'run', topic: 'm1' });
    const [f, ...rest] = mine(await get(), 'timeline-full');
    assert.equal(rest.length, 0);
    assert.deepEqual(f, {
      check: 'timeline-full',
      dashboard: 'tessera',
      widget: tl.id,
      page: home.id,
      tag: null,
      browser: null,
      message: 'State timeline holds 3 changes, its maxChanges: the oldest are being dropped.',
      fix: f.fix,
    });
    assert.match(f.fix, /^Raise Max changes/);
    assert.deepEqual(
      mine(await get(), 'chart-full').map((x) => x.widget),
      [chart.id],
    ); // the chart check is unchanged
  } finally {
    await new Promise((r) => tl.emit('close', true, r));
  }
});

test('D5: a valid diag is stored on its socket (lag, entry, at) and never broadcast to the other browser', async () => {
  const before = Date.now();
  a.messages.length = b.messages.length = 0;
  await diag(a, { t: 'diag', lag: 12, entry: 'assets/index-x.js' });
  const ws = [...hub.clients.values()].find((c) => c.diag);
  assert.equal(ws.diag.lag, 12);
  assert.equal(ws.diag.entry, 'assets/index-x.js');
  assert.ok(ws.diag.at >= before);
  assert.deepEqual(
    [...a.messages, ...b.messages].filter((m) => m.t === 'diag'),
    [],
  );
});

test('D5: an invalid diag is ignored: not stored, the stored one stays', async () => {
  const bad = [
    { lag: -1, entry: 'e' },
    { lag: 60001, entry: 'e' },
    { lag: Infinity, entry: 'e' }, // JSON turns it into null
    { lag: '5', entry: 'e' },
    { lag: 5, entry: 7 },
    { lag: 5, entry: 'x'.repeat(201) },
    { lag: 5 },
    { entry: 'e' },
  ];
  const ws = [...hub.clients.values()].find((c) => c.diag);
  const stored = { ...ws.diag };
  for (const m of bad) await diag(a, { t: 'diag', ...m });
  assert.deepEqual(ws.diag, stored);
  const fresh = [...hub.clients.values()].find((c) => !c.diag);
  for (const m of bad) await diag(b, { t: 'diag', ...m });
  assert.equal(fresh.diag, undefined);
  assert.equal(b.ws.readyState, WebSocket.OPEN);
});

test('S2/D4/D5: slow repaint is p95 > 250 ms, per browser; exactly 250 is fine', async () => {
  await diag(a, { t: 'diag', lag: 250, entry: 'assets/index-x.js' });
  assert.deepEqual(mine(await get(), 'slow-repaint'), []);
  await diag(b, { t: 'diag', lag: 251, entry: 'assets/index-x.js' });
  const [f, ...rest] = mine(await get(), 'slow-repaint');
  assert.equal(rest.length, 0);
  assert.equal(f.dashboard, 'tessera');
  assert.equal(f.widget, null);
  assert.equal(f.tag, null);
  assert.equal(f.page, hub.clients.get(f.browser).page);
  assert.match(f.message, /251 ms/);
  assert.match(f.fix, /\S/);
  assert.ok(hub.clients.has(f.browser));
});

test('S2/D5: a browser running another entry than the one dist/ serves is old-build; the same one, or an unknown build, is not', () => {
  const { findings } = require('../nodes/lib/doctor');
  const old = (entry, known) =>
    findings(hub, known).filter((f) => f.check === 'old-build' && hub.clients.get(f.browser).diag.entry === entry);
  assert.equal(old('assets/index-x.js', 'assets/index-new.js').length, 2);
  const [f] = old('assets/index-x.js', 'assets/index-new.js');
  assert.equal(f.dashboard, 'tessera');
  assert.equal(f.widget, null);
  assert.match(f.message, /index-x\.js/);
  assert.match(f.fix, /reload/i);
  assert.deepEqual(old('assets/index-x.js', 'assets/index-x.js'), []);
  assert.deepEqual(old('assets/index-x.js', undefined), [], 'build unknown: no finding');
});

test('D4: findings are sorted by dashboard, check, then message', async () => {
  const f = (await get()).findings;
  const key = (x) => [x.dashboard, x.check, x.message].join('\u0000');
  assert.deepEqual(f.map(key), f.map(key).sort());
  assert.ok(f.length >= 3);
});

test('D5: a closed browser takes its diag with it', async () => {
  const before = (await get()).browsers;
  b.ws.close();
  await wait(50);
  const body = await get();
  assert.equal(body.browsers, before - 1);
  assert.deepEqual(mine(body, 'slow-repaint'), []);
  b = await connect();
});
