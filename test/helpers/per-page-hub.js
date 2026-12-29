'use strict';
// Shared setup for the per-page tests that drive the real store (#204): a fake RED, a real hub on an ephemeral port,
// real `ws` clients and the SPA store attached to a real socket. Not a test file (the runner globs `*.test.js`).

const http = require('node:http');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');

const types = {};
const sockets = new Set();
let nodeSeq = 0;
let server;
let store; // the store `start()` loaded

function fakeRED() {
  return {
    settings: { httpNodeRoot: '/' },
    server,
    httpNode: { use() {}, get() {} },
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
        if (config.store) node.context = () => config.store; // a context store, for the tests of the kept state
        node.status = (s) => (node.lastStatus = s);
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
const close = (node) => node.emit('close', false, () => {}); // a page's close handler never calls done

/** Start the hub on a free port with the browser globals the store reads. Returns { hub, port, S, go, handlers }. */
async function start({ hash }) {
  const handlers = {};
  globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
  globalThis.window = { addEventListener: (t, f) => (handlers[t] = f) };
  globalThis.location = { hash, search: '', protocol: 'http:', host: 'h', pathname: '/tessera/' };
  const S = (store = await import('../../ui/src/lib/store.svelte.js'));
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  for (const file of Object.values(require('../../package.json')['node-red'].nodes))
    require(`../../${file}`)(fakeRED());
  const hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  create('tessera-base', { title: 'Test', path: 'tessera' });
  const go = (p) => {
    location.hash = `#/${p}`;
    handlers.hashchange();
  };
  return { hub, port, S, go, handlers };
}

/** A real socket for the store: the page parameter is the route it shows. */
function storeSocket(port, page) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/tessera/ws?v=2&page=${page}`);
  sockets.add(ws);
  return ws;
}

/** Connect a raw v2 client. `page` is the route for the `page` URL parameter; undefined leaves it out (builder, old bundles). */
function client(port, { page } = {}) {
  return new Promise((resolve) => {
    const query = `?v=2${page === undefined ? '' : `&page=${encodeURIComponent(page)}`}`;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/tessera/ws${query}`);
    sockets.add(ws);
    ws.inbox = [];
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      ws.inbox.push(m);
      if (m.t === 'init' && m.clientId && !ws.clientId) {
        ws.clientId = m.clientId;
        resolve(ws);
      }
    });
  });
}

/** The store reconnects on close (and throws on `import.meta.env` here): drop its handler before closing. */
function stop() {
  store?.attach({ readyState: 3 }); // #243: attaching a new socket disarms the store's watchdog timer, which would keep the process alive 15 s and then reconnect
  for (const ws of sockets) {
    ws.onclose = null;
    ws.terminate();
  }
  server.closeAllConnections();
  server.close();
}

module.exports = { create, input, sleep, close, start, storeSocket, client, stop, sockets };
