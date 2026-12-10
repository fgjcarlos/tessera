'use strict';
// #235: `init.server.entry`. The hub is one per process (globalThis): this file owns one runtime, and takes the
// "before" snapshot before any node exists.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { shellEntry } = require('../nodes/lib/shell');

const INDEX = path.join(__dirname, '..', 'dist', 'index.html');

let rt;
function load() {
  if (rt) return rt;
  const types = {};
  const RED = {
    settings: { httpNodeRoot: '/' },
    httpNode: { use() {}, get() {} },
    httpAdmin: { get() {}, post() {} },
    auth: { needsPermission: () => (_q, _s, n) => n() },
    log: { warn() {} },
    nodes: {
      registerType: (n, c) => (types[n] = c),
      createNode(node, config) {
        EventEmitter.call(node);
        node.on = () => {}; // the base registers its close handler
        node.id = config.id;
      },
    },
  };
  require('../nodes/tessera.js')(RED);
  const { hub } = require('../nodes/lib/hub')(RED);
  return (rt = { hub, base: (cfg) => new types['tessera-base']({ id: 'b1', path: 'tessera', ...cfg }) });
}

test(
  'server.entry is absent until the routes are mounted, then it is the entry of dist/index.html, in init and on deploys',
  { skip: !fs.existsSync(INDEX) },
  async () => {
    const { hub, base } = load();
    assert.equal('server' in hub.snapshot(), false, 'no dashboard routes yet: a stale tab must not reload into a 404');
    base({ title: 'T' });
    const entry = shellEntry(fs.readFileSync(INDEX, 'utf8'));
    assert.match(entry, /^assets\/index-.+\.js$/);
    assert.deepEqual(hub.snapshot().server, { entry });

    // the deploy init (scheduleInit → broadcast) carries it too
    const sent = [];
    hub.clients.set('c1', { path: 'tessera', readyState: 1, send: (m) => sent.push(JSON.parse(m)) });
    hub.scheduleInit();
    await new Promise((r) => setTimeout(r, 400));
    hub.clients.delete('c1');
    const init = sent.find((m) => m.t === 'init');
    assert.deepEqual(init?.server, { entry });
  },
);
