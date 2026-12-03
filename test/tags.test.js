'use strict';
// Tags (#158): tessera-tags feeds a shared tag table; widgets bound with `tag` get its values through input().
// Same fake RED / WebSocket setup as runtime.test.js. Run with `npm test`.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');

const types = {};
const sockets = new Set();
let nodeSeq = 0;
let server;
let port;
let hubRef;

function fakeRED() {
  return {
    settings: { httpNodeRoot: '/' },
    server,
    httpNode: { use() {}, get() {} },
    httpAdmin: { get() {}, post() {} },
    auth: { needsPermission: () => (_req, _res, next) => next() },
    log: { warn() {} },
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Connect a client; resolves once the first `init` arrives. */
function client() {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/tessera/ws`);
    sockets.add(ws);
    ws.inbox = [];
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      ws.inbox.push(m);
      if (m.t === 'init' && !ws.init) {
        ws.init = m;
        resolve(ws);
      }
    });
  });
}

const states = (ws, id) => ws.inbox.filter((m) => m.t === 'state' && m.id === id);
const valueOf = (init, id) => init.widgets.find((w) => w.id === id).state.value;

let page, tags;

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hubRef = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  create('tessera-base', { title: 'Test', path: 'tessera', nav: 'sidebar' });
  page = create('tessera-page', { title: 'Home', path: 'home' });
  tags = create('tessera-tags', { name: 'PLC1' });
});

after(async () => {
  for (const ws of sockets) ws.terminate();
  await new Promise((r) => server.close(r));
});

const led = (tag) => create('tessera-status', { page: page.id, label: 'Pump', tag });

test('a widget bound before the first value gets it; a browser sees the usual state', async () => {
  const w = led('PLC1/P101_Run');
  const ws = await client();
  assert.equal(valueOf(ws.init, w.id), null);
  await input(tags, { payload: { P101_Run: true, Tank1_Level: 62.3 } });
  await sleep(50);
  assert.deepEqual(states(ws, w.id), [{ t: 'state', id: w.id, state: { value: true } }]);
});

test('object payload: every key is a tag named <node name>/<key>, with value, quality and timestamp', () => {
  const t = hubRef.tags;
  assert.equal(t.get('PLC1/P101_Run').value, true);
  assert.equal(t.get('PLC1/Tank1_Level').value, 62.3);
  assert.equal(t.get('PLC1/P101_Run').quality, 'good');
  assert.ok(t.get('PLC1/P101_Run').ts > 0);
});

test('topic + scalar payload sets one tag; quality is stored', async () => {
  await input(tags, { topic: 'Valve7', payload: 'open', quality: 'uncertain' });
  assert.equal(hubRef.tags.get('PLC1/Valve7').value, 'open');
  assert.equal(hubRef.tags.get('PLC1/Valve7').quality, 'uncertain');
});

test('quality: any case, missing is good, an unknown value is uncertain (a bad value never looks good)', async () => {
  const q = async (quality) => {
    await input(tags, { topic: 'Q', payload: Math.random(), ...(quality === undefined ? {} : { quality }) });
    return hubRef.tags.get('PLC1/Q').quality;
  };
  assert.equal(await q('BAD'), 'bad');
  assert.equal(await q('Good'), 'good');
  assert.equal(await q('nonsense'), 'uncertain');
  assert.equal(await q(42), 'uncertain');
  assert.equal(await q(undefined), 'good');
});

test('a Buffer payload is a scalar: it needs a topic and is never one tag per byte', async () => {
  const count = hubRef.tags.size;
  await assert.rejects(input(tags, { payload: Buffer.from('ab') }), /topic/);
  assert.equal(hubRef.tags.size, count);
  await input(tags, { topic: 'Raw', payload: Buffer.from('ab') });
  assert.equal(hubRef.tags.has('PLC1/0'), false);
  assert.ok(hubRef.tags.has('PLC1/Raw'));
  const buf = Buffer.from('cd');
  await input(tags, { payload: { Blob: buf } }); // a Buffer value inside the object is stored as is
  assert.equal(hubRef.tags.get('PLC1/Blob').value, buf);
});

test('one bad key does not abort the rest: the others are set and the failing keys are reported once', async () => {
  const circular = {};
  circular.self = circular;
  await assert.rejects(input(tags, { payload: { Ok1: 1, Bad1: circular, Ok2: 2, Bad2: 10n } }), /Bad1, Bad2/);
  assert.equal(hubRef.tags.get('PLC1/Ok1').value, 1);
  assert.equal(hubRef.tags.get('PLC1/Ok2').value, 2);
  assert.equal(hubRef.tags.has('PLC1/Bad1'), false);
  assert.equal(hubRef.tags.has('PLC1/Bad2'), false);
});

test('a blank node name processes nothing', () => {
  const blank = create('tessera-tags', { name: '  ' });
  const count = hubRef.tags.size;
  blank.emit(
    'input',
    { topic: 'X', payload: 1 },
    () => {},
    () => {},
  );
  assert.equal(hubRef.tags.size, count);
});

test('a message with neither an object nor a topic is an error and changes nothing', async () => {
  const count = hubRef.tags.size;
  await assert.rejects(input(tags, { payload: 5 }), /topic/);
  assert.equal(hubRef.tags.size, count);
});

test('an unchanged tag sends nothing; a changed one sends only its widget', async () => {
  const a = led('PLC1/A');
  const b = led('PLC1/B');
  const ws = await client();
  await input(tags, { payload: { A: 1, B: 1 } });
  await sleep(50);
  ws.inbox.length = 0;
  await input(tags, { payload: { A: 1, B: 2 } });
  await sleep(50);
  assert.equal(states(ws, a.id).length, 0);
  assert.deepEqual(
    states(ws, b.id).map((m) => m.state.value),
    [2],
  );
  // the same value again: nothing at all, and the timestamp stays
  const ts = hubRef.tags.get('PLC1/B').ts;
  await sleep(5);
  await input(tags, { payload: { B: 2 } });
  await sleep(50);
  assert.equal(states(ws, b.id).length, 1);
  assert.equal(hubRef.tags.get('PLC1/B').ts, ts);
  // an object value that is deep-equal is unchanged too
  const o = led('PLC1/O');
  await input(tags, { payload: { O: { x: [1] } } });
  await input(tags, { payload: { O: { x: [1] } } });
  await sleep(50);
  assert.equal(states(ws, o.id).length, 1);
});

test('late init includes the value; a widget created after the tag has a value gets it', async () => {
  await input(tags, { payload: { Late: 'run' } });
  const first = led('PLC1/Late');
  const ws = await client();
  assert.equal(valueOf(ws.init, first.id), 'run');
  // a redeploy: the widget is closed and created again, the tag table is still there
  first.emit('close');
  const again = led('PLC1/Late');
  const ws2 = await client();
  assert.equal(valueOf(ws2.init, again.id), 'run');
});

test('a closed widget unbinds', async () => {
  const w = led('PLC1/Gone');
  const ws = await client();
  await input(tags, { payload: { Gone: 1 } });
  await sleep(50);
  assert.equal(states(ws, w.id).length, 1);
  w.emit('close');
  await input(tags, { payload: { Gone: 2 } });
  await sleep(50);
  assert.equal(states(ws, w.id).length, 1);
});

test('PRESERVE: a widget with a wire and no tag works as before; with both, the last value received shows', async () => {
  const plain = led('');
  const both = led('PLC1/Both');
  await input(plain, { payload: 'run' });
  assert.equal(hubRef.widgets.get(plain.id).state.value, 'run');
  await input(tags, { payload: { Both: 'tag' } });
  assert.equal(hubRef.widgets.get(both.id).state.value, 'tag');
  await input(both, { payload: 'wire' });
  assert.equal(hubRef.widgets.get(both.id).state.value, 'wire');
});
