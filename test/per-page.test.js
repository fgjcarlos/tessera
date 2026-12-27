'use strict';
// Per-page subscriptions (#204, slice 1): a socket that connects with `page=<route>` gets every widget def but the
// state of the shown page only, and only that page's state/append/sample. A socket without `page` (old bundles, the
// builder) keeps today's full stream. Same fake RED and real WebSocket setup as runtime.test.js. Run with `npm test`.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');

const types = {};
const sockets = new Set();
let nodeSeq = 0;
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

const create = (type, config) => new types[type]({ id: `${type}-${++nodeSeq}`, ...config });
const input = (node, msg) =>
  new Promise((resolve, reject) => node.emit('input', msg, node.send, (err) => (err ? reject(err) : resolve())));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const close = (node) => node.emit('close', false, () => {}); // a page's close handler never calls done

/** Connect a v2 client. `page` is the route for the `page` URL parameter; undefined leaves it out (builder, old bundles). */
function client({ page } = {}) {
  return new Promise((resolve) => {
    const query = `?v=2${page === undefined ? '' : `&page=${encodeURIComponent(page)}`}`;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/tessera/ws${query}`);
    sockets.add(ws);
    const inbox = [];
    const waiters = [];
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      inbox.push(m);
      for (const w of [...waiters]) if (w.match(m)) waiters.splice(waiters.indexOf(w), 1) && w.resolve(m);
      if (m.t === 'init' && m.clientId && !ws.clientId) {
        ws.clientId = m.clientId;
        ws.first = m;
        resolve(ws);
      }
    });
    ws.inbox = inbox;
    ws.next = (match, ms = 1500) =>
      new Promise((res, rej) => {
        const hit = inbox.find(match);
        if (hit) return res(hit);
        waiters.push({ match, resolve: res });
        setTimeout(() => rej(new Error('timeout waiting for message')), ms);
      });
    ws.page = (p) => ws.send(JSON.stringify({ t: 'page', path: p }));
  });
}

let pageA, pageB, chartA, statA, tableA, switchA, chartB, statB, tableB, textB, tagStatB;

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  create('tessera-base', { title: 'Test', path: 'tessera' });
  pageA = create('tessera-page', { title: 'A', path: 'a', order: 0 });
  pageB = create('tessera-page', { title: 'B', path: 'b', order: 1 });
  chartA = create('tessera-chart', { page: pageA.id, label: 'CA' });
  statA = create('tessera-stat', { page: pageA.id, label: 'SA' });
  tableA = create('tessera-table', { page: pageA.id, label: 'TA', mode: 'append', columns: [{ key: 'id' }] });
  switchA = create('tessera-switch', { page: pageA.id, label: 'WA' });
  chartB = create('tessera-chart', { page: pageB.id, label: 'CB' });
  statB = create('tessera-stat', { page: pageB.id, label: 'SB' });
  tableB = create('tessera-table', { page: pageB.id, label: 'TB', mode: 'append', columns: [{ key: 'id' }] });
  textB = create('tessera-text', { page: pageB.id, label: 'XB' });
  tagStatB = create('tessera-stat', { page: pageB.id, label: 'GB', tag: 'PP/V' });
  await sleep(300); // the debounced init
});

after(() => {
  for (const ws of sockets) ws.terminate();
  server.closeAllConnections();
  server.close();
});

const pageOf = (id) => (id === pageA.id ? 'A' : id === pageB.id ? 'B' : id);
const defs = (init) => init.widgets.map(({ state: _s, ...def }) => def);
const stateIds = (init) => init.widgets.filter((w) => 'state' in w).map((w) => w.id);
const idsOn = (page) => [...hub.widgets.values()].filter((w) => w.def.page === page.id).map((w) => w.def.id);
// An update that is global (props) and sent last: once it arrived, every earlier message of the socket has too.
const barrier = async (...wss) => {
  const label = `barrier ${++nodeSeq}`;
  await input(textB, { ui: { label } });
  for (const ws of wss) await ws.next((m) => m.t === 'props' && m.props.label === label);
};
const seen = (ws, ...ids) => ws.inbox.filter((m) => ids.includes(m.id)).map((m) => m.t);

test('a paged init carries every widget def, `page`, and the state of the shown page only', async () => {
  const full = await client();
  const b = await client({ page: 'b' });
  assert.equal(b.first.page, pageB.id);
  assert.deepEqual(defs(b.first), defs(full.first), 'every widget def of every page, same order and props');
  assert.deepEqual(stateIds(b.first).sort(), idsOn(pageB).sort());
  for (const w of b.first.widgets.filter((w) => w.page === pageA.id))
    assert.equal('state' in w, false, 'no state key at all (a null state is a real value)');
  // the state it does send is the one the full init has
  for (const w of b.first.widgets.filter((w) => 'state' in w))
    assert.deepEqual(w.state, full.first.widgets.find((x) => x.id === w.id).state);
  // top-level keys: today's, plus page
  const { page: _p, clientId: _c, ...rest } = b.first;
  const { clientId: _d, ...fullRest } = full.first;
  assert.deepEqual(Object.keys(rest), Object.keys(fullRest));
  full.close();
  b.close();
});

test('a socket without `page` gets exactly today: full init, no `page`, every update (builder / old bundles)', async () => {
  const full = await client();
  assert.equal('page' in full.first, false);
  assert.equal(stateIds(full.first).length, full.first.widgets.length, 'state of every page');
  await input(chartA, { payload: 1 });
  await input(chartB, { payload: 2 });
  await input(statA, { payload: 3 });
  await input(statB, { payload: 4 });
  await barrier(full);
  assert.deepEqual(seen(full, chartA.id, chartB.id, statA.id, statB.id), ['append', 'append', 'sample', 'sample']);
  full.close();
});

test('an empty, unknown or malformed `page` is the first page', async () => {
  for (const page of ['', 'nope', '%']) {
    const c = await client({ page });
    assert.equal(c.first.page, pageA.id, JSON.stringify(page));
    assert.deepEqual(stateIds(c.first).sort(), idsOn(pageA).sort());
    c.close();
  }
});

test('state, append and sample reach the sockets that show the widget page only; props and notify reach everyone', async () => {
  const a = await client({ page: 'a' });
  const b = await client({ page: 'b' });
  const full = await client();
  const toast = create('tessera-notification', { kind: 'toast', level: 'info', timeout: '3', position: 'nowhere' });
  await input(chartA, { payload: 5 }); // append
  await input(statA, { payload: 6 }); // sample
  await input(switchA, { payload: true }); // state
  await input(tableA, { payload: { id: 'r1' } }); // append (rows)
  await input(chartB, { payload: 7 });
  await input(statB, { payload: 8 });
  await input(toast, { payload: 'hi' }); // notify, no page
  await input(toast, { dismiss: true }); // dismiss, no page
  await barrier(a, b, full);
  const onA = [chartA.id, statA.id, switchA.id, tableA.id];
  const onB = [chartB.id, statB.id];
  assert.deepEqual(seen(a, ...onA, ...onB), ['append', 'sample', 'state', 'append']);
  assert.deepEqual(seen(b, ...onA, ...onB), ['append', 'sample']);
  assert.equal(seen(full, ...onA, ...onB).length, 6, 'no page: everything');
  for (const ws of [a, b, full]) {
    assert.ok(
      ws.inbox.some((m) => m.t === 'notify' && m.id === toast.id),
      'notify to everyone',
    );
    assert.ok(
      ws.inbox.some((m) => m.t === 'dismiss' && m.id === toast.id),
      'dismiss to everyone',
    );
    assert.ok(
      ws.inbox.some((m) => m.t === 'props' && m.id === textB.id),
      'props of a widget on another page too',
    );
  }
  a.close();
  b.close();
  full.close();
});

test('_client-targeted messages still reach that browser whatever page it shows, and no other', async () => {
  const a = await client({ page: 'a' });
  const b = await client({ page: 'b' });
  await input(statA, { payload: 31, _client: { id: b.clientId } }); // a widget of A, to the browser on B
  await input(switchA, { payload: true, _client: { id: b.clientId } });
  await input(chartA, { payload: 32, _client: { id: b.clientId } });
  await barrier(a, b);
  assert.deepEqual(seen(b, statA.id, switchA.id, chartA.id), ['sample', 'state', 'append']);
  assert.deepEqual(seen(a, statA.id, switchA.id, chartA.id), [], 'not to the other browser');
  // and not stored: a new browser on A does not see it
  const late = await client({ page: 'a' });
  assert.notEqual(late.first.widgets.find((w) => w.id === statA.id).state.value, 31);
  a.close();
  b.close();
  late.close();
});

test('a `page` message is answered with the states of that page; updates follow with no gap', async () => {
  const c = await client({ page: 'a' });
  const full = await client();
  c.page('b');
  const reply = await c.next((m) => m.t === 'page');
  assert.equal(reply.page, pageB.id);
  assert.deepEqual(Object.keys(reply.states).sort(), idsOn(pageB).sort());
  for (const [id, state] of Object.entries(reply.states))
    assert.deepEqual(state, full.first.widgets.find((w) => w.id === id).state, 'the current state');
  assert.deepEqual(Object.keys(reply).sort(), ['page', 'states', 't'], 'no props: they are in the defs');
  // updates of B flow, updates of A stopped, and a write after the reply is not lost
  await input(chartA, { payload: 41 });
  await input(chartB, { payload: 42 });
  await barrier(c);
  assert.deepEqual(seen(c, chartA.id, chartB.id).slice(-1), ['append']);
  const after = c.inbox.slice(c.inbox.indexOf(reply) + 1);
  assert.deepEqual(
    after.filter((m) => m.t === 'append').map((m) => m.id),
    [chartB.id],
  );
  // and back to A
  c.page('a');
  const back = await c.next((m) => m.t === 'page' && m.page === pageA.id);
  assert.deepEqual(Object.keys(back.states).sort(), idsOn(pageA).sort());
  c.close();
  full.close();
});

test('a switch delivers a pending coalesced burst once, to the sockets that had the page, and never again in the reply', async () => {
  const had = await client({ page: 'b' });
  const mover = await client({ page: 'a' });
  hub.setTag('PP/V', 9); // a burst of the stat on B: its sample goes out 100 ms later
  mover.page('b');
  const reply = await mover.next((m) => m.t === 'page');
  assert.equal(reply.states[tagStatB.id].value, 9, 'the reply carries the pending value');
  await sleep(hub.coalesceMs + 150);
  assert.equal(seen(mover, tagStatB.id).length, 0, 'not sent again after the reply');
  assert.deepEqual(seen(had, tagStatB.id), ['sample'], 'the socket that had the page gets it once');
  had.close();
  mover.close();
});

test('a `page` message is ignored on a socket that did not opt in, and a non-string path is ignored', async () => {
  const full = await client();
  full.page('b');
  const paged = await client({ page: 'a' });
  paged.send(JSON.stringify({ t: 'page', path: 5 }));
  paged.send(JSON.stringify({ t: 'page' }));
  paged.page('b'); // a valid one, last: it must be the only reply
  await paged.next((m) => m.t === 'page');
  await input(chartA, { payload: 51 });
  await barrier(full, paged);
  assert.equal(paged.inbox.filter((m) => m.t === 'page').length, 1);
  assert.equal(
    full.inbox.some((m) => m.t === 'page'),
    false,
  );
  assert.deepEqual(seen(full, chartA.id), ['append'], 'still the full stream');
  full.close();
  paged.close();
});

test('an unknown path in a `page` message is the first page', async () => {
  const c = await client({ page: 'b' });
  c.page('nowhere');
  const reply = await c.next((m) => m.t === 'page');
  assert.equal(reply.page, pageA.id);
  c.close();
});

test('a deploy re-init is built per socket: its page, the full one without `page`, a gone page falls back', async () => {
  const gone = create('tessera-page', { title: 'G', path: 'g', order: 2 });
  const goneStat = create('tessera-stat', { page: gone.id, label: 'GS' });
  await sleep(300);
  const a = await client({ page: 'a' });
  const b = await client({ page: 'b' });
  const g = await client({ page: 'g' });
  const full = await client();
  assert.equal(g.first.page, gone.id);
  const marks = [a, b, g, full].map((ws) => ws.inbox.length);
  const extra = create('tessera-text', { page: pageB.id, label: 'Added' }); // schedules the debounced init
  await sleep(450);
  const reinit = (ws, i) =>
    ws.inbox.slice(marks[i]).find((m) => m.t === 'init' && m.widgets.some((w) => w.id === extra.id));
  const [ia, ib, ig, ifull] = [a, b, g, full].map(reinit);
  assert.ok(ia && ib && ig && ifull, 'every socket got a re-init');
  assert.equal(ia.page, pageA.id);
  assert.deepEqual(stateIds(ia).sort(), idsOn(pageA).sort());
  assert.equal(ib.page, pageB.id);
  assert.deepEqual(stateIds(ib).sort(), idsOn(pageB).sort());
  assert.equal(ig.page, gone.id);
  assert.deepEqual(stateIds(ig), [goneStat.id]);
  assert.equal('page' in ifull, false);
  assert.equal(stateIds(ifull).length, ifull.widgets.length);
  assert.equal('clientId' in ia, false, 'as before: the re-init does not repeat the clientId');
  // the shown page is deleted by a deploy: the socket falls back to the first page
  const before = g.inbox.length;
  close(goneStat);
  close(gone);
  await sleep(450);
  const fell = g.inbox.slice(before).find((m) => m.t === 'init' && !m.pages.some((p) => p.id === gone.id));
  assert.ok(fell, 're-init after the page is gone');
  assert.equal(fell.page, pageA.id);
  assert.deepEqual(stateIds(fell).sort(), idsOn(pageA).sort());
  // and updates now follow the new page
  await input(chartA, { payload: 61 });
  await input(chartB, { payload: 62 });
  await barrier(g);
  assert.deepEqual(seen(g, chartA.id, chartB.id).slice(-1), ['append']);
  assert.equal(g.inbox.slice(before).filter((m) => m.t === 'append' && m.id === chartB.id).length, 0);
  for (const ws of [a, b, g, full]) ws.close();
});

// A new server → client message type that mutates a widget must be page filtered (state/append/sample) or safe for a
// widget on a page that is not shown (design note #204, consequence 6). Reviewing a new type = adding it here.
test('every message type the server sends is classified against the page filter', () => {
  const KNOWN = {
    init: 'per socket (snapshot)',
    page: 'reply to a switch',
    state: 'page filtered',
    append: 'page filtered',
    sample: 'page filtered',
    props: 'everyone: defs of other pages stay current',
    notify: 'everyone: not a widget',
    dismiss: 'everyone: not a widget',
    hb: 'everyone: the heartbeat (#243), a paged socket on a quiet page needs it most',
    goto: 'per socket: the page the flow asks a screen for (#454)',
  };
  const found = new Set();
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) walk(p);
      else if (f.name.endsWith('.js'))
        for (const m of fs.readFileSync(p, 'utf8').matchAll(/\bt: '([a-z]+)'/g)) found.add(m[1]);
    }
  };
  walk(path.join(__dirname, '..', 'nodes'));
  assert.deepEqual([...found].sort(), Object.keys(KNOWN).sort());
});
