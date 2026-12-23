'use strict';
// #431: the hub deflates large messages and leaves the live values alone. A real hub on a real socket; the bytes are the
// ones the client's TCP socket reads.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const WebSocket = require('ws');

const HUB = Symbol.for('@fgjcarlos/node-red-tessera/hub');
const servers = [];
const sockets = [];

/** A hub of its own (its settings are read once), as another Node-RED would have. */
async function start(tessera) {
  const server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  delete globalThis[HUB];
  for (const k of Object.keys(require.cache)) if (/[\\/]nodes[\\/]/.test(k)) delete require.cache[k];
  const types = {};
  const warnings = [];
  const RED = {
    settings: { httpNodeRoot: '/', tessera },
    server,
    httpNode: { use() {}, get() {} },
    httpAdmin: { get() {}, post() {} },
    auth: { needsPermission: () => (_req, _res, next) => next() },
    log: { warn: (m) => warnings.push(m) },
    util: { cloneMessage: structuredClone, evaluateNodeProperty: (v, _t, _n, _m, cb) => cb(null, v) },
    nodes: {
      registerType: (name, ctor) => (types[name] = ctor),
      getNode: () => undefined,
      createNode(node, config) {
        Object.assign(node, { id: config.id, on() {}, send() {}, status() {}, warn() {}, error() {} });
      },
    },
  };
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(RED);
  new types['tessera-base']({ id: 'b1', title: 'T', path: 'tessera' });
  new types['tessera-page']({ id: 'pa', title: 'A', path: 'a', order: 0 });
  await new Promise((r) => setTimeout(r, 300)); // the debounced init
  return { hub: globalThis[HUB].hub, port: server.address().port, warnings };
}

async function connect({ port }, options) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/tessera/ws?v=2`, options);
  sockets.push(ws);
  ws.inbox = [];
  ws.on('message', (raw) => ws.inbox.push(JSON.parse(raw)));
  await got(ws, 1);
  return ws;
}
async function got(ws, n) {
  for (let i = 0; ws.inbox.length < n; i++) {
    assert.ok(i < 400, `message ${n} arrived`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
/** The bytes on the wire of what `send` sends (`n` messages). */
async function wire(ws, n, send) {
  const from = ws._socket.bytesRead;
  const have = ws.inbox.length;
  send();
  await got(ws, have + n);
  return ws._socket.bytesRead - from;
}

const points = Array.from({ length: 2000 }, (_, i) => [1766480000000 + i * 1000, 20 + Math.round(i % 37) / 10]);
const big = { t: 'test', points };
const small = { t: 'test', value: 23.4 };
const bytes = (o) => Buffer.byteLength(JSON.stringify(o));

let on;
let off;
before(async () => {
  off = await start({ compress: false });
  on = await start();
});
after(() => {
  for (const ws of sockets) ws.terminate();
  for (const s of servers) (s.closeAllConnections(), s.close());
});

test('a large message travels deflated, a live value as it is', async () => {
  const ws = await connect(on);
  assert.match(ws.extensions, /permessage-deflate/);
  const large = await wire(ws, 1, () => on.hub.broadcast(big));
  assert.ok(large < bytes(big) / 2, `${large} B on the wire for ${bytes(big)} B`);
  assert.deepEqual(ws.inbox.at(-1), big);
  assert.equal(await wire(ws, 1, () => on.hub.broadcast(small)), bytes(small) + 2, 'the text and its 2-byte header');
});

test('the order holds: values sent while a large message is being deflated arrive after it', async () => {
  const ws = await connect(on);
  await wire(ws, 4, () => {
    on.hub.broadcast({ t: 'test', n: 1 });
    on.hub.broadcast({ ...big, n: 2 });
    on.hub.broadcast({ t: 'test', n: 3 });
    on.hub.broadcast({ t: 'test', n: 4 });
  });
  assert.deepEqual(
    ws.inbox.slice(-4).map((m) => m.n),
    [1, 2, 3, 4],
  );
});

test('a client that does not offer it, and `compress: false`, get everything as it is', async () => {
  const plain = await connect(on, { perMessageDeflate: false });
  assert.equal(plain.extensions, '');
  assert.ok((await wire(plain, 1, () => on.hub.broadcast(big))) > bytes(big));
  assert.deepEqual(plain.inbox.at(-1), big);

  const disabled = await connect(off);
  assert.equal(disabled.extensions, '');
  assert.ok((await wire(disabled, 1, () => off.hub.broadcast(big))) > bytes(big));
});

test('a slow browser counts as alive while a deflated message leaves, and gets it whole', async () => {
  const ws = await connect(on);
  const server = [...on.hub.clients.values()].at(-1);
  // does not compress: random text, more than the buffers of the two sockets hold
  const noise = {
    t: 'test',
    noise: require('node:crypto')
      .randomBytes(12 * 1024 * 1024)
      .toString('base64'),
  };
  ws.pause();
  server.send(JSON.stringify(noise));
  for (let i = 0; i < 400 && !server._socket.writableLength; i++) await new Promise((r) => setTimeout(r, 5)); // deflated
  const t0 = Date.now();
  on.hub.beat(t0);
  const waiting = server.bufferedAmount;
  assert.ok(waiting > 0, 'bytes are waiting');
  ws.resume();
  for (let i = 0; i < 400 && server.bufferedAmount >= waiting; i++) await new Promise((r) => setTimeout(r, 5));
  server.seen = t0 - 60_000; // no pong for a minute
  on.hub.beat(t0);
  assert.equal(server.readyState, 1, 'not terminated');
  for (let i = 0; i < 600 && !ws.inbox.some((m) => m.noise); i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(ws.inbox.find((m) => m.noise)?.noise, noise.noise);
});

test('the size limit counts the inflated message: a small bomb is refused', async () => {
  const ws = await connect(on);
  const closed = new Promise((r) => ws.on('close', r));
  ws.on('error', () => {});
  ws.send(JSON.stringify({ t: 'x', pad: 'a'.repeat(6 * 1024 * 1024) }), { compress: true }); // a few KB on the wire
  assert.equal(await closed, 1009);
  assert.match(on.warnings.join('\n'), /over 5242880 bytes/);
});
