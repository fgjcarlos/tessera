'use strict';
// Runtime tests: load every node set (package.json node-red.nodes) against a minimal fake RED API on a
// real HTTP server, then talk to it over WebSocket like the browser does.
// Run with `npm test` (node:test, no extra dependencies).

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');

const types = {};
const sockets = new Set(); // every client opened by a test, closed in after()
const nodes = new Map();
const routes = {}; // RED.httpNode.get handlers, by path
const uses = {}; // RED.httpNode.use handlers, by path
const contexts = new Map(); // node id -> { data: Map, writes: number }: the fake context store (#83)
let server;
let port;

// One store per node id, kept when the node is re-created: that is what makes a restart observable.
function contextStore(id) {
  if (!contexts.has(id)) contexts.set(id, { data: new Map(), writes: 0 });
  return contexts.get(id);
}

function fakeRED() {
  return {
    settings: { httpNodeRoot: '/' },
    server,
    httpNode: { use: (p, h) => (uses[p] = h), get: (p, h) => (routes[p] = h) },
    httpAdmin: { get() {}, post() {} },
    auth: { needsPermission: () => (_req, _res, next) => next() },
    log: { warn() {} },
    util: {
      cloneMessage: (m) => structuredClone(m),
      evaluateNodeProperty: (v, t, _n, _m, cb) => cb(null, t === 'num' ? Number(v) : t === 'json' ? JSON.parse(v) : v),
    },
    nodes: {
      registerType: (name, ctor) => (types[name] = ctor),
      getNode: (id) => nodes.get(id),
      eachNode: (cb) => nodes.forEach(cb), // the flows as deployed: a test deletes a node with nodes.delete(id)
      createNode(node, config) {
        EventEmitter.call(node);
        for (const k of ['on', 'emit', 'once', 'removeAllListeners', 'listeners']) node[k] = EventEmitter.prototype[k];
        node.id = config.id;
        node.sent = [];
        node.send = (m) => node.sent.push(m);
        node.status = () => {};
        node.warn = (w) => (node.warnings ||= []).push(String(w));
        node.error = (e) => {
          throw e;
        };
        // node context (#83): a synchronous get and set(key, value, cb?), the two forms the runtime uses
        node.context = () => ({
          get: (key) => contextStore(config.id).data.get(key),
          set: (key, value, cb) => {
            const store = contextStore(config.id);
            if (store.setErr) return cb && setImmediate(() => cb(store.setErr)); // a store that refuses writes
            store.data.set(key, value);
            store.writes++;
            if (cb) setImmediate(() => cb(null)); // Node-RED's set() with a callback is asynchronous
          },
        });
        nodes.set(config.id, node);
      },
    },
  };
}

let createSeq = 0;
function create(type, config) {
  // a counter, not nodes.size: drop() removes nodes, and a recycled id would restore another widget's context state
  return new types[type]({ id: `${type}-${++createSeq}`, ...config });
}

function input(node, msg) {
  return new Promise((resolve, reject) => node.emit('input', msg, node.send, (err) => (err ? reject(err) : resolve())));
}

/** Close a node and wait for its close handler to call done (it flushes a pending context write, #83). */
const closeNode = (node) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the close handler never called done')), 2000);
    node.emit('close', false, () => {
      clearTimeout(timer);
      resolve();
    });
  });

/** Connect a client; resolves once the first `init` arrives. `legacy` opens the socket without `?v=2` (#203). */
function client({ legacy = false } = {}) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/tessera/ws${legacy ? '' : '?v=2'}`);
    sockets.add(ws);
    const inbox = [];
    const waiters = [];
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      inbox.push(m);
      for (const w of [...waiters]) if (w.match(m)) waiters.splice(waiters.indexOf(w), 1) && w.resolve(m);
      if (m.t === 'init' && m.clientId && !ws.clientId) {
        ws.clientId = m.clientId;
        resolve(ws);
      }
    });
    ws.inbox = inbox;
    ws.next = (match, ms = 1000) =>
      new Promise((resolve, reject) => {
        const hit = inbox.find(match);
        if (hit) return resolve(hit);
        const w = { match, resolve };
        waiters.push(w);
        setTimeout(() => reject(new Error('timeout waiting for message')), ms);
      });
    ws.sendEvent = (id, event, value) => ws.send(JSON.stringify({ t: 'event', id, event, value }));
  });
}

/** A deploy of the base: the old one closes, the new one starts (two bases on one path are two dashboards, #186). */
function rebase(cfg) {
  base.emit('close', false, () => {});
  return (base = create('tessera-base', cfg));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let base,
  page,
  stat,
  sw,
  btn,
  txt,
  led,
  bar,
  dd,
  seg,
  color,
  numIn,
  codeIn,
  pwIn,
  toast,
  dlg,
  tbl,
  page2,
  bandStat,
  lost;

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  // every node set, as Node-RED loads them (each gets its own RED API object)
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  base = create('tessera-base', { title: 'Test', path: 'tessera', nav: 'sidebar', kioskRotate: '15' });
  page = create('tessera-page', { title: 'Home', path: 'home', layout: 'sidebar-right', uiIcon: 'house' });
  stat = create('tessera-stat', { page: page.id, label: 'Temp', unit: '°C', uiIcon: 'thermometer' });
  sw = create('tessera-switch', { page: page.id, label: 'Pump', topic: 'pump', region: 'side' });
  txt = create('tessera-text', {
    page: page.id,
    label: 'State',
    format: 'Batch {{payload.id}}',
    size: 'huge',
    color: 'danger',
    markdown: true,
  });
  led = create('tessera-status', {
    page: page.id,
    label: 'Pump',
    style: 'neon',
    states: [
      { value: 'run', label: 'Running', color: 'success' },
      { value: 'fault', label: 'Fault', color: 'purple', blink: 'true' },
      { label: 'no value' },
    ],
  });
  bar = create('tessera-progress', {
    page: page.id,
    label: 'Tank',
    unit: 'L',
    max: '5000',
    warn: '4000',
    orientation: 'vertical',
    showValue: true,
  });
  dd = create('tessera-dropdown', {
    page: page.id,
    label: 'Recipe',
    topic: 'recipe',
    passthru: true,
    options: [
      { label: 'Olive 1 L', value: 'olive-1', type: 'str' },
      { label: 'Speed 2', value: '2', type: 'num' },
      { label: 'Enabled', value: 'true', type: 'bool' },
      { label: 'Broken', value: 'x', type: 'num' },
      { label: 'Empty', value: '' },
    ],
  });
  seg = create('tessera-segmented', {
    page: page.id,
    label: 'Mode',
    topic: 'mode',
    options: [
      { label: 'Auto', value: 'auto', type: 'str' },
      { label: 'Manual', value: 'manual', type: 'str' },
      { label: 'Off', value: '0', type: 'num' },
    ],
  });
  color = create('tessera-color', {
    page: page.id,
    label: 'Lamp',
    topic: 'lamp',
    swatches: '#FF0000, #00ff00, bad',
    custom: false,
  });
  numIn = create('tessera-input', {
    page: page.id,
    label: 'SP',
    mode: 'number',
    min: '10',
    max: '90',
    required: true,
    topic: 'sp',
  });
  codeIn = create('tessera-input', { page: page.id, label: 'Code', pattern: '[A-Z]{2}-\\d{4}' });
  pwIn = create('tessera-input', { page: page.id, label: 'PIN', mode: 'password' });
  toast = create('tessera-notification', { kind: 'toast', level: 'success', timeout: '3', position: 'nowhere' });
  dlg = create('tessera-notification', { kind: 'dialog', level: 'warning', title: 'Stop line?', topic: 'confirm' });
  tbl = create('tessera-table', {
    page: page.id,
    label: 'Batches',
    topic: 'batch',
    maxRows: '3',
    columns: [{ key: 'id', title: 'Batch' }, { key: 'qty', format: 'number' }, { key: '' }, { title: 'no key' }],
  });
  btn = create('tessera-button', { page: page.id, label: 'Go', payload: '42', payloadType: 'num', topic: 'cmd' });
  page2 = create('tessera-page', {
    title: 'Plant',
    path: 'plant',
    order: 1,
    layout: 'band-sidebar',
    regions: { side: { size: 400 }, main: { minRows: 4 }, bogus: { size: 5 }, band: { size: 'x' } },
    fit: true,
    fullWidth: 'true',
    kiosk: false,
  });
  bandStat = create('tessera-stat', { page: page2.id, label: 'KPI', region: 'band' });
  lost = create('tessera-stat', { page: page2.id, label: 'Lost', region: 'nowhere' });
  await sleep(300); // let the debounced init settle
});

after(() => {
  // A failed assertion can leave a client open: never let that hang the run.
  for (const ws of sockets) ws.terminate();
  for (const n of nodes.values()) n.emit('close', false, () => {}); // a tags node's close handler wants its done()
  server.closeAllConnections();
  server.close();
});

test('a new client receives the app, pages and widgets', async () => {
  const ws = await client();
  const init = ws.inbox[0];
  assert.equal(init.app.title, 'Test');
  assert.deepEqual(
    init.pages.map((p) => p.title),
    ['Home', 'Plant'],
  );
  const s = init.widgets.find((w) => w.id === stat.id);
  assert.equal(s.type, 'stat');
  assert.equal(s.props.icon, 'thermometer');
  ws.close();
});

test('stat sends only the new sample and init replays the full history', async () => {
  const a = await client();
  await input(stat, { payload: 21.5 });
  const m = await a.next((m) => m.t === 'sample' && m.id === stat.id);
  assert.equal(m.value, 21.5);
  assert.deepEqual(m.samples, [21.5]);
  assert.equal(typeof m.ts, 'number');
  // the key assertion: no 40-point history crosses the wire on every value
  assert.equal('state' in m, false);
  assert.equal('history' in m, false);
  assert.ok(JSON.stringify(m).length < 120, `a stat update is ${JSON.stringify(m).length} B`);
  // the runtime keeps the full ring: a browser that connects later gets the sparkline in `init`
  for (let i = 0; i < 45; i++) await input(stat, { payload: i });
  const b = await client();
  const s = b.inbox[0].widgets.find((w) => w.id === stat.id);
  assert.equal(s.state.history.length, 40);
  assert.equal(s.state.history.at(-1), 44);
  assert.equal(s.state.value, 44);
  a.close();
  b.close();
});

test('an init rebroadcast (deploy) restores the full stat history for every client', async () => {
  const a = await client();
  for (let i = 0; i < 5; i++) await input(stat, { payload: 100 + i });
  await a.next((m) => m.t === 'sample' && m.id === stat.id && m.value === 104);
  // adding a widget schedules the same debounced `init` a deploy broadcasts
  const extra = create('tessera-text', { page: page.id, label: 'Deploy' });
  const init = await a.next((m) => m.t === 'init' && m.widgets.some((w) => w.id === extra.id));
  const s = init.widgets.find((w) => w.id === stat.id);
  assert.equal(s.state.value, 104);
  assert.equal(s.state.history.at(-1), 104);
  extra.emit('close');
  a.close();
});

test('msg.ui changes props at runtime', async () => {
  const ws = await client();
  await input(btn, { ui: { disabled: true, label: 'Wait' } });
  const m = await ws.next((m) => m.t === 'props' && m.id === btn.id);
  assert.deepEqual(m.props, { disabled: true, label: 'Wait' });
  ws.close();
});

test('a switch event emits a message and syncs other clients', async () => {
  const a = await client();
  const b = await client();
  a.sendEvent(sw.id, 'change', true);
  const m = await b.next((m) => m.t === 'state' && m.id === sw.id);
  assert.equal(m.state.value, true);
  await sleep(50);
  const out = sw.sent.at(-1);
  assert.equal(out.payload, true);
  assert.equal(out.topic, 'pump');
  assert.equal(out._client.id, a.clientId);
  a.close();
  b.close();
});

test('switch and slider (#457): confirm and sendOn reach the browser, by config and by msg.ui; without them, as before', async () => {
  const props = async (n) => {
    const ws = await client();
    const w = ws.inbox[0].widgets.find((x) => x.id === n.id);
    ws.close();
    return w.props;
  };
  const asks = create('tessera-switch', { page: page.id, label: 'P', confirm: 'Switch it?' });
  assert.equal((await props(asks)).confirm, 'Switch it?');
  const drag = create('tessera-slider', { page: page.id, label: 'S', sendOn: 'drag', confirm: 'Change it?' });
  assert.deepEqual([(await props(drag)).sendOn, (await props(drag)).confirm], ['drag', 'Change it?']);
  // saved before: no keys at all
  const old = create('tessera-slider', { page: page.id, label: 'S' });
  assert.deepEqual([(await props(old)).sendOn, (await props(old)).confirm], ['release', '']);
  assert.equal((await props(create('tessera-slider', { page: page.id, sendOn: 'junk' }))).sendOn, 'release');
  await input(old, { ui: { sendOn: 'drag', confirm: 'Sure?' } });
  assert.deepEqual([(await props(old)).sendOn, (await props(old)).confirm], ['drag', 'Sure?']);
});

test('a button click sends the typed payload', async () => {
  const ws = await client();
  ws.sendEvent(btn.id, 'click');
  await sleep(50);
  assert.equal(btn.sent.at(-1).payload, 42);
  ws.close();
});

test('messages with _client.id go only to that browser and are not stored', async () => {
  const a = await client();
  const b = await client();
  await input(stat, { payload: 99, _client: { id: a.clientId } });
  const m = await a.next((m) => m.t === 'sample' && m.id === stat.id && m.value === 99);
  assert.deepEqual(m.samples, [99]);
  await sleep(100);
  assert.equal(
    b.inbox.some((m) => m.t === 'sample' && m.value === 99),
    false,
  );
  const c = await client();
  const s = c.inbox[0].widgets.find((w) => w.id === stat.id);
  assert.notEqual(s.state.value, 99);
  assert.equal(s.state.history.includes(99), false, 'the per-client sample is not persisted');
  for (const ws of [a, b, c]) ws.close();
});

test('a socket without ?v=2 still gets the full stat state and never a sample (#203 upgrade path)', async () => {
  const legacy = await client({ legacy: true });
  const v2 = await client();
  await input(stat, { payload: 31 });
  const s = await legacy.next((m) => m.t === 'state' && m.id === stat.id && m.state.value === 31);
  assert.equal(s.state.history.at(-1), 31, 'the legacy bundle gets the whole ring, as before');
  assert.equal(
    legacy.inbox.some((m) => m.t === 'sample'),
    false,
    'a bundle from before the upgrade does not know `sample`',
  );
  const n = await v2.next((m) => m.t === 'sample' && m.id === stat.id && m.value === 31);
  assert.deepEqual(n.samples, [31]);
  await sleep(50);
  assert.equal(
    v2.inbox.some((m) => m.t === 'state' && m.id === stat.id),
    false,
    'a v2 socket gets only the delta',
  );
  legacy.close();
  v2.close();
});

test('a _client stat update reaches its own legacy socket as state, and no other browser', async () => {
  const a = await client({ legacy: true });
  const b = await client();
  await input(stat, { payload: 77, _client: { id: a.clientId } });
  const m = await a.next((m) => m.t === 'state' && m.id === stat.id && m.state.value === 77);
  assert.equal(m.state.history.at(-1), 77);
  await sleep(100);
  assert.equal(
    b.inbox.some((x) => x.id === stat.id && (x.t === 'sample' || x.t === 'state')),
    false,
    'only the target browser receives it',
  );
  const c = await client();
  const s = c.inbox[0].widgets.find((w) => w.id === stat.id);
  assert.notEqual(s.state.value, 77);
  assert.equal(s.state.history.includes(77), false, 'a per-client sample is not persisted');
  for (const ws of [a, b, c]) ws.close();
});

test('msg.ui with _client.id reaches only that browser and is not stored; a broadcast msg.ui is stored', async () => {
  const a = await client();
  const b = await client();
  await input(stat, { ui: { label: 'Only A' }, _client: { id: a.clientId } });
  const m = await a.next((m) => m.t === 'props' && m.id === stat.id);
  assert.deepEqual(m.props, { label: 'Only A' });
  await sleep(100);
  assert.equal(
    b.inbox.some((m) => m.t === 'props' && m.id === stat.id),
    false,
    'other browser',
  );
  const c = await client();
  assert.notEqual(c.inbox[0].widgets.find((w) => w.id === stat.id).props.label, 'Only A', 'stored');
  // PRESERVE: without _client it goes to everyone and a later browser gets it in init
  await input(stat, { ui: { label: 'Everyone' } });
  await b.next((m) => m.t === 'props' && m.props.label === 'Everyone');
  const d = await client();
  assert.equal(d.inbox[0].widgets.find((w) => w.id === stat.id).props.label, 'Everyone');
  for (const ws of [a, b, c, d]) ws.close();
});

test('table: msg.ui.columns with _client.id reaches only that browser and is not stored; broadcast columns are stored', async () => {
  const t = create('tessera-table', { page: page.id, label: 'Cols', columns: [{ key: 'id', title: 'Batch' }] });
  const cols = (ws) => ws.inbox[0].widgets.find((w) => w.id === t.id).props.columns.map((c) => c.key);
  const a = await client();
  const b = await client();
  await input(t, { ui: { columns: [{ key: 'qty' }] }, _client: { id: a.clientId } });
  const m = await a.next((m) => m.t === 'props' && m.id === t.id);
  assert.deepEqual(
    m.props.columns.map((c) => c.key),
    ['qty'],
  );
  await sleep(100);
  assert.equal(
    b.inbox.some((m) => m.t === 'props' && m.id === t.id),
    false,
    'other browser',
  );
  const c = await client();
  assert.deepEqual(cols(c), ['id'], 'not stored');
  // PRESERVE: without _client it goes to everyone and a later browser gets it in init
  await input(t, { ui: { columns: [{ key: 'all' }] } });
  await b.next((m) => m.t === 'props' && m.id === t.id);
  const d = await client();
  assert.deepEqual(cols(d), ['all']);
  for (const ws of [a, b, c, d]) ws.close();
  t.emit('close');
});

// #202: with `gaps` on, a missing reading appends one gap point (y = null); off or unset keeps skipping it
test('chart: gaps on, a missing reading is a gap point, consecutive gaps collapse; gaps off or unset ignores it', async () => {
  const on = create('tessera-chart', { page: page.id, label: 'Gaps', gaps: true });
  const off = create('tessera-chart', { page: page.id, label: 'No gaps', gaps: false });
  const unset = create('tessera-chart', { page: page.id, label: 'Existing' });
  await sleep(300); // let the debounced init settle
  const stored = async (n) => {
    const ws = await client();
    const pts = ws.inbox[0].widgets.find((x) => x.id === n.id).state.points;
    ws.close();
    return pts;
  };
  const watch = await client();

  // a gap is stored and sent like a point; every kind of missing reading makes one, then collapses
  await input(on, { payload: 1, topic: 't', timestamp: 1 });
  await input(on, { payload: null, topic: 't', timestamp: 2 });
  assert.deepEqual(await watch.next((m) => m.t === 'append' && m.id === on.id && m.points[0][2] === null), {
    t: 'append',
    id: on.id,
    points: [[2, 't', null]],
  });
  for (const [i, payload] of ['', 'abc', undefined, NaN, true].entries())
    await input(on, { payload, topic: 't', timestamp: 3 + i });
  assert.deepEqual(await stored(on), [
    [1, 't', 1],
    [2, 't', null],
  ]);

  // a real value after a gap appends normally, and the next missing reading is a new gap
  await input(on, { payload: 0, topic: 't', timestamp: 10 });
  await input(on, { payload: '', topic: 't', timestamp: 11 });
  await input(on, { payload: 5, topic: 'u', timestamp: 12 }); // another series
  await input(on, { payload: null, topic: 'u', timestamp: 13 });
  await input(on, { payload: null, topic: 't', timestamp: 14 }); // 't' ends in a gap already
  assert.deepEqual(await stored(on), [
    [1, 't', 1],
    [2, 't', null],
    [10, 't', 0],
    [11, 't', null],
    [12, 'u', 5],
    [13, 'u', null],
  ]);

  // a series that starts with a missing reading starts with a gap; each series collapses on its own
  await input(on, { payload: null, topic: 'v', timestamp: 20 });
  await input(on, { payload: null, topic: 'v', timestamp: 21 });
  assert.equal((await stored(on)).filter((p) => p[1] === 'v').length, 1);

  // [] still clears
  await input(on, { payload: [] });
  assert.deepEqual(await stored(on), []);

  // off, and a node configured before the option existed (no `gaps`): nothing is stored
  for (const n of [off, unset]) {
    await input(n, { payload: 1, topic: 't', timestamp: 1 });
    for (const payload of [null, '', 'abc']) await input(n, { payload, topic: 't', timestamp: 2 });
    assert.deepEqual(await stored(n), [[1, 't', 1]]);
  }
  watch.close();
});

// #169: chart points stay ordered by timestamp, whatever the arrival order
test('chart: points are kept in timestamp order, equal timestamps in arrival order, trimmed from the oldest timestamp', async () => {
  const chart = create('tessera-chart', { page: page.id, label: 'Order', maxPoints: '5' });
  await sleep(300); // let the debounced init settle
  const stored = async () => {
    const ws = await client();
    const pts = ws.inbox[0].widgets.find((w) => w.id === chart.id).state.points;
    ws.close();
    return pts;
  };
  const send = (ts, topic, payload = 1, extra = {}) => input(chart, { payload, topic, timestamp: ts, ...extra });
  const reply = await client();

  // 1) out of order: sorted by timestamp; the broadcast point is the one that arrived
  for (const ts of [30, 10, 20]) await send(ts, 'a', ts);
  assert.deepEqual(
    (await stored()).map((p) => p[0]),
    [10, 20, 30],
  );
  assert.deepEqual(await reply.next((m) => m.t === 'append' && m.points[0][0] === 20), {
    t: 'append',
    id: chart.id,
    points: [[20, 'a', 20]],
  });

  // 2) equal timestamps keep their arrival order
  await send(20, 'b', 2);
  await send(20, 'c', 3);
  assert.deepEqual(
    (await stored()).map((p) => p[0] + p[1]),
    ['10a', '20a', '20b', '20c', '30a'],
  );

  // 3) over maxPoints (5): the oldest timestamps go, not the oldest arrivals
  await send(5, 'd'); // older than everything while full: dropped, nothing newer is evicted
  assert.deepEqual(
    (await stored()).map((p) => p[0]),
    [10, 20, 20, 20, 30],
  );
  await send(25, 'e');
  assert.deepEqual(
    (await stored()).map((p) => p[0]),
    [20, 20, 20, 25, 30],
  );

  // 4) _client.id is not stored; [] clears
  await send(99, 'f', 1, { _client: { id: reply.clientId } });
  assert.deepEqual(
    (await stored()).map((p) => p[0]),
    [20, 20, 20, 25, 30],
  );
  await input(chart, { payload: [] });
  assert.deepEqual(await stored(), []);
  reply.close();
});

test('layout settings reach the browser: nav, page layout and icon, widget region', async () => {
  const ws = await client();
  const init = ws.inbox[0];
  assert.equal(init.app.nav, 'sidebar');
  assert.equal(init.pages[0].layout, 'sidebar-right');
  assert.equal(init.pages[0].icon, 'house');
  assert.equal(init.widgets.find((w) => w.id === sw.id).region, 'side');
  assert.equal(init.widgets.find((w) => w.id === stat.id).region, 'main');
  ws.close();
});

test('region templates: layout, sanitized region sizes, fit and full width', async () => {
  const ws = await client();
  const init = ws.inbox[0];
  const p = init.pages.find((x) => x.id === page2.id);
  assert.equal(p.layout, 'band-sidebar');
  assert.deepEqual(p.regions, { side: { size: 400 }, main: { minRows: 4 } });
  assert.equal(p.fit, true);
  assert.equal(p.fullWidth, true);
  assert.equal(init.widgets.find((w) => w.id === bandStat.id).region, 'band');
  assert.equal(init.widgets.find((w) => w.id === lost.id).region, 'main');
  ws.close();
});

test('app settings: navigation style and app id for the layout editor', async () => {
  const ws = await client();
  const { app } = ws.inbox[0];
  assert.equal(app.nav, 'sidebar');
  assert.equal(app.id, base.id);
  ws.close();
});

test('kiosk (#151): "Kiosk by default" is the only kiosk setting; page rotation and "Include in kiosk" are gone', async () => {
  const ws = await client();
  const { app, pages } = ws.inbox[0];
  assert.equal(app.kioskDefault, false);
  // the test base and page2 still carry the old keys (kioskRotate, kiosk: false): read without error, never sent
  assert.equal('kioskRotate' in app, false);
  for (const p of pages) assert.equal('kiosk' in p, false, p.title);
  ws.close();
});

test('kiosk (#151): Kiosk by default, and the old nav "kiosk" is the top bar in kiosk by default', async () => {
  const keep = { ...require('../nodes/lib/hub')(fakeRED()).hub.app };
  const nav = async (cfg) => {
    rebase({ title: 'Test', path: 'tessera', ...cfg });
    await sleep(300);
    const ws = await client();
    const { app } = ws.inbox[0];
    ws.close();
    assert.equal('kioskRotate' in app, false, JSON.stringify(cfg));
    return [app.nav, app.kioskDefault];
  };
  assert.deepEqual(await nav({ nav: 'sidebar', kioskDefault: true, kioskRotate: '20' }), ['sidebar', true]);
  assert.deepEqual(await nav({ nav: 'sidebar', kioskDefault: 'true' }), ['sidebar', true]);
  assert.deepEqual(await nav({ nav: 'sidebar', kioskDefault: 'no' }), ['sidebar', false]);
  assert.deepEqual(await nav({ nav: 'kiosk', kioskRotate: '15' }), ['topbar', true]);
  assert.deepEqual(await nav({ nav: 'kiosk', kioskDefault: false }), ['topbar', true]);
  assert.deepEqual(await nav({ nav: 'tabs' }), ['topbar', false]); // ≤0.1
  assert.deepEqual(await nav({ nav: 'bogus' }), ['topbar', false]);
  // #98: the language of the interface; '' = each browser's, also for one there is no translation of
  for (const [lang, sent] of [
    ['pt', 'pt'],
    ['en', 'en'],
    [undefined, ''],
    ['fr', ''],
  ]) {
    rebase({ title: 'Test', path: 'tessera', lang });
    await sleep(100);
    const ws = await client();
    assert.equal(ws.inbox[0].app.lang, sent, String(lang));
    ws.close();
  }
  Object.assign(require('../nodes/lib/hub')(fakeRED()).hub.app, keep);
});

test('keep screen awake (#234): keepAwake reaches the client in init app, off by default, strings read like the other booleans', async () => {
  const keep = { ...require('../nodes/lib/hub')(fakeRED()).hub.app };
  const awake = async (cfg) => {
    rebase({ title: 'Test', path: 'tessera', nav: 'sidebar', ...cfg });
    await sleep(300);
    const ws = await client();
    const { app } = ws.inbox[0];
    ws.close();
    return app.keepAwake;
  };
  assert.equal(await awake({}), false);
  assert.equal(await awake({ keepAwake: true }), true);
  assert.equal(await awake({ keepAwake: 'true' }), true);
  assert.equal(await awake({ keepAwake: 'no' }), false);
  Object.assign(require('../nodes/lib/hub')(fakeRED()).hub.app, keep);
});

test('text: props are validated and any payload becomes its value', async () => {
  const ws = await client();
  const t = ws.inbox[0].widgets.find((w) => w.id === txt.id);
  assert.equal(t.type, 'text');
  assert.deepEqual(t.props, {
    label: 'State',
    icon: '',
    format: 'Batch {{payload.id}}',
    size: 'md', // unknown size falls back
    align: 'left',
    color: 'danger',
    markdown: true,
  });
  await input(txt, { payload: { id: 7 } });
  const m = await ws.next((m) => m.t === 'state' && m.id === txt.id);
  assert.deepEqual(m.state.value, { id: 7 });
  await input(txt, { ui: { color: 'success' }, payload: 'RUNNING' });
  const p = await ws.next((m) => m.t === 'props' && m.id === txt.id);
  assert.deepEqual(p.props, { color: 'success' });
  const s = await ws.next((m) => m.t === 'state' && m.id === txt.id && m.state.value === 'RUNNING');
  assert.ok(s);
  ws.close();
});

test('status: states are sanitized and the payload becomes the state value', async () => {
  const ws = await client();
  const st = ws.inbox[0].widgets.find((w) => w.id === led.id);
  assert.equal(st.type, 'status');
  assert.equal(st.props.style, 'led', 'unknown style falls back');
  assert.deepEqual(st.props.states, [
    { value: 'run', label: 'Running', color: 'success', icon: '', blink: false },
    { value: 'fault', label: 'Fault', color: 'neutral', icon: '', blink: true },
  ]);
  await input(led, { payload: 'fault' });
  assert.equal((await ws.next((m) => m.t === 'state' && m.id === led.id)).state.value, 'fault');
  await input(led, { payload: { code: 3 } });
  assert.ok(await ws.next((m) => m.t === 'state' && m.id === led.id && m.state.value === '{"code":3}'));
  ws.close();
});

test('status: default states when none are configured', async () => {
  const n = create('tessera-status', { page: page.id, label: 'Default' });
  await sleep(300);
  const ws = await client();
  const st = ws.inbox[0].widgets.find((w) => w.id === n.id);
  assert.deepEqual(
    st.props.states.map((s) => [s.value, s.label, s.color]),
    [
      ['true', 'On', 'success'],
      ['false', 'Off', 'neutral'],
    ],
  );
  ws.close();
});

test('progress: numeric props and payload, non-numbers clear the value', async () => {
  const ws = await client();
  const pb = ws.inbox[0].widgets.find((w) => w.id === bar.id);
  assert.equal(pb.type, 'progress');
  assert.deepEqual(pb.props, {
    label: 'Tank',
    icon: '',
    unit: 'L',
    min: 0,
    max: 5000,
    decimals: 0,
    warn: 4000,
    alarm: null,
    orientation: 'vertical',
    showValue: true,
  });
  await input(bar, { payload: '3200' });
  assert.ok(await ws.next((m) => m.t === 'state' && m.id === bar.id && m.state.value === 3200));
  await input(bar, { payload: 'n/a' });
  assert.ok(await ws.next((m) => m.t === 'state' && m.id === bar.id && m.state.value === null));
  ws.close();
});

// #199: a missing reading must not become a real 0
test('chart, gauge, slider: null, empty and non-numeric readings are not turned into 0', async () => {
  const chart = create('tessera-chart', { page: page.id, label: 'Missing' });
  const gauge = create('tessera-gauge', { page: page.id, label: 'Missing' });
  const slider = create('tessera-slider', { page: page.id, label: 'Missing', min: '5', passthru: true });
  await sleep(300); // let the debounced init settle
  const widget = async (n) => {
    const ws = await client();
    const w = ws.inbox[0].widgets.find((x) => x.id === n.id);
    ws.close();
    return w.state;
  };
  const missing = [null, undefined, '', '  ', true, false, 'abc', Infinity, NaN, {}];

  for (const payload of missing) await input(chart, { payload, topic: 't' });
  assert.deepEqual((await widget(chart)).points, []);
  await input(chart, { payload: 0, topic: 't', timestamp: 1 });
  await input(chart, { payload: ' 12.5 ', topic: 't', timestamp: 2 });
  await input(chart, { payload: '0', topic: 't', timestamp: 3 });
  assert.deepEqual((await widget(chart)).points, [
    [1, 't', 0],
    [2, 't', 12.5],
    [3, 't', 0],
  ]);
  await input(chart, { payload: [] });
  assert.deepEqual((await widget(chart)).points, []);

  await input(gauge, { payload: '12.5' });
  assert.equal((await widget(gauge)).value, 12.5);
  for (const payload of missing) {
    await input(gauge, { payload: 7 });
    await input(gauge, { payload });
    assert.equal((await widget(gauge)).value, null, `gauge ${String(payload)}`);
  }
  await input(gauge, { payload: 0 });
  assert.equal((await widget(gauge)).value, 0);
  await input(gauge, { payload: '0' });
  assert.equal((await widget(gauge)).value, 0);

  // slider: a missing reading is ignored (value kept, nothing passed through)
  assert.equal((await widget(slider)).value, 5);
  await input(slider, { payload: '30' });
  assert.equal((await widget(slider)).value, 30);
  assert.equal(slider.sent.length, 1);
  for (const payload of missing) await input(slider, { payload });
  assert.equal((await widget(slider)).value, 30);
  assert.equal(slider.sent.length, 1);
  await input(slider, { payload: 0 });
  assert.equal((await widget(slider)).value, 0);
});

// #140: a late `init` (built before the event reached the server) lands after the sender's local change
// and shows the old value; the echo that follows on the same socket corrects it.
test('event-driven state is echoed to the sender too, after a stale init', async () => {
  const a = await client();
  const b = await client();
  const stale = a.inbox[0]; // what the server held before the change
  const before = stale.widgets.find((w) => w.id === dd.id).state;
  assert.notDeepEqual(before, { value: 2 }, 'precondition: the dropdown is not on 2 yet');

  a.sendEvent(dd.id, 'change', 2);
  const echo = await a.next((m) => m.t === 'state' && m.id === dd.id);
  assert.deepEqual(echo.state, { value: 2 });
  assert.deepEqual((await b.next((m) => m.t === 'state' && m.id === dd.id)).state, { value: 2 }, 'others still follow');

  // the browser applies messages in arrival order: the stale init, then the echo → the new value wins
  const shown = new Map(stale.widgets.map((w) => [w.id, w.state]));
  shown.set(dd.id, before);
  shown.set(echo.id, echo.state);
  assert.deepEqual(shown.get(dd.id), { value: 2 });

  // a message addressed to one browser (_client.id) is still delivered to that browser only
  await input(dd, { payload: 'olive-1', _client: { id: b.clientId } });
  await b.next((m) => m.t === 'state' && m.id === dd.id && m.state.value === 'olive-1');
  await sleep(50);
  assert.equal(
    a.inbox.some((m) => m.t === 'state' && m.id === dd.id && m.state.value === 'olive-1'),
    false,
  );
  a.close();
  b.close();
});

test('event-driven state is echoed to the sender: switch, input and datetime', async () => {
  const a = await client();
  const echoed = (id, value) => a.next((m) => m.t === 'state' && m.id === id && m.state.value === value);
  a.sendEvent(sw.id, 'change', false);
  await echoed(sw.id, false);
  const num = create('tessera-input', { page: page.id, mode: 'number' });
  a.sendEvent(num.id, 'change', '33');
  await echoed(num.id, 33);
  const day = create('tessera-datetime', { page: page.id, mode: 'date' });
  const ts = Date.UTC(2026, 11, 1);
  a.sendEvent(day.id, 'change', { value: '2026-12-01', timestamp: ts });
  await echoed(day.id, '2026-12-01');
  a.close();
});

test('dropdown: typed options, selection emits only listed values', async () => {
  const ws = await client();
  const d = ws.inbox[0].widgets.find((w) => w.id === dd.id);
  assert.equal(d.type, 'dropdown');
  assert.deepEqual(d.props.options, [
    { label: 'Olive 1 L', value: 'olive-1' },
    { label: 'Speed 2', value: 2 },
    { label: 'Enabled', value: true },
  ]);
  ws.sendEvent(dd.id, 'change', '2'); // the browser may send a string: the node emits the typed value
  await sleep(50);
  assert.deepEqual({ payload: dd.sent.at(-1).payload, topic: dd.sent.at(-1).topic }, { payload: 2, topic: 'recipe' });
  const before = dd.sent.length;
  ws.sendEvent(dd.id, 'change', 'not-an-option');
  await sleep(50);
  assert.equal(dd.sent.length, before, 'values outside the list are ignored');
  ws.close();
});

test('dropdown: msg.payload selects without output (unless passthru), msg.options replaces the list', async () => {
  const ws = await client();
  const before = dd.sent.length;
  await input(dd, { payload: 'olive-1' });
  assert.ok(await ws.next((m) => m.t === 'state' && m.id === dd.id && m.state.value === 'olive-1'));
  assert.equal(dd.sent.length, before + 1, 'passthru forwards the input msg');
  assert.equal(dd.sent.at(-1).payload, 'olive-1');
  await input(dd, { options: ['A', { label: 'Bee', value: 'b' }, 3] });
  const p = await ws.next((m) => m.t === 'props' && m.id === dd.id && m.props.options);
  assert.deepEqual(p.props.options, [
    { label: 'A', value: 'A' },
    { label: 'Bee', value: 'b' },
    { label: '3', value: 3 },
  ]);
  const later = await client();
  assert.equal(later.inbox[0].widgets.find((w) => w.id === dd.id).props.options.length, 3, 'stored');
  // per-client options are not stored
  await input(dd, { options: ['Only me'], _client: { id: ws.clientId } });
  await ws.next((m) => m.t === 'props' && m.id === dd.id && m.props.options?.length === 1);
  const third = await client();
  assert.equal(third.inbox[0].widgets.find((w) => w.id === dd.id).props.options.length, 3);
  for (const c of [ws, later, third]) c.close();
});

test('dropdown, multiple: an array in and out, in the order of the list; a value outside it stops the whole message', async () => {
  const many = create('tessera-dropdown', {
    page: page.id,
    label: 'Lines',
    topic: 'lines',
    multiple: true,
    options: ['a', 'b', { value: '3', type: 'num' }],
  });
  const ws = await client();
  const now = async () => {
    const c = await client();
    c.close();
    return c.inbox[0].widgets.find((w) => w.id === many.id).state.value;
  };
  assert.equal(ws.inbox[0].widgets.find((w) => w.id === many.id).props.multiple, true);
  assert.equal(
    ws.inbox[0].widgets.find((w) => w.id === dd.id).props.multiple,
    undefined,
    'the others stay as they were',
  );
  for (const [payload, want] of [
    [
      ['3', 'a'],
      [3, 'a'],
    ],
    ['b', ['b']],
    [null, []],
  ]) {
    await input(many, { payload });
    assert.deepEqual(await now(), want);
  }
  assert.equal(many.sent.length, 0);
  ws.sendEvent(many.id, 'change', ['3', 'a']);
  await sleep(50);
  assert.deepEqual([many.sent.at(-1).payload, many.sent.at(-1).topic], [['a', 3], 'lines']);
  ws.sendEvent(many.id, 'change', []);
  await sleep(50);
  assert.deepEqual(many.sent.at(-1).payload, []);
  for (const bad of ['a', null, { 0: 'a' }, ['a', 'nope'], ['a', null]]) ws.sendEvent(many.id, 'change', bad);
  await sleep(50);
  assert.equal(many.sent.length, 2);
  assert.deepEqual(await now(), []);
  ws.close();
});

test('input: long text keeps its line breaks and follows the same rules', async () => {
  const note = create('tessera-input', {
    page: page.id,
    label: 'Note',
    mode: 'multiline',
    required: true,
    topic: 'note',
  });
  const ws = await client();
  assert.equal(ws.inbox[0].widgets.find((w) => w.id === note.id).props.mode, 'multiline');
  ws.sendEvent(note.id, 'change', 'Pump stopped\n\n  bearing hot');
  ws.sendEvent(note.id, 'change', ' \n ');
  await sleep(50);
  assert.deepEqual(
    note.sent.map((m) => m.payload),
    ['Pump stopped\n\n  bearing hot'],
    'only line breaks and spaces are an empty text',
  );
  ws.close();
});

test('segmented: typed options, msg.payload selects, click emits only listed values', async () => {
  const ws = await client();
  const s = ws.inbox[0].widgets.find((w) => w.id === seg.id);
  assert.equal(s.type, 'segmented');
  assert.deepEqual(s.props.options, [
    { label: 'Auto', value: 'auto' },
    { label: 'Manual', value: 'manual' },
    { label: 'Off', value: 0 },
  ]);
  assert.equal(s.props.orientation, 'horizontal');
  assert.deepEqual(s.state, { value: null });
  await input(seg, { payload: 'manual' });
  assert.ok(await ws.next((m) => m.t === 'state' && m.id === seg.id && m.state.value === 'manual'));
  assert.equal(seg.sent.length, 0, 'input does not emit without passthru');
  ws.sendEvent(seg.id, 'change', '0');
  await sleep(50);
  assert.deepEqual({ payload: seg.sent.at(-1).payload, topic: seg.sent.at(-1).topic }, { payload: 0, topic: 'mode' });
  assert.equal(seg.sent.at(-1)._client.id, ws.clientId);
  const before = seg.sent.length;
  ws.sendEvent(seg.id, 'change', 'boost');
  await sleep(50);
  assert.equal(seg.sent.length, before, 'values outside the list are ignored');
  await input(seg, { options: ['A', 'B'] });
  const p = await ws.next((m) => m.t === 'props' && m.id === seg.id && m.props.options);
  assert.deepEqual(p.props.options, [
    { label: 'A', value: 'A' },
    { label: 'B', value: 'B' },
  ]);
  ws.close();
});

test('color: payload normalized to #rrggbb, invalid ignored, events only from the swatches unless custom', async () => {
  const ws = await client();
  const c = ws.inbox[0].widgets.find((w) => w.id === color.id);
  assert.equal(c.type, 'color');
  assert.deepEqual(c.props.swatches, ['#ff0000', '#00ff00'], 'swatches parsed, lowercased, invalid dropped');
  assert.equal(c.props.custom, false);
  await input(color, { payload: '#0F0' });
  assert.ok(await ws.next((m) => m.t === 'state' && m.id === color.id && m.state.value === '#00ff00'));
  for (const bad of ['red', 12, null, '#12345']) await input(color, { payload: bad });
  await sleep(50);
  const later = await client();
  assert.equal(later.inbox[0].widgets.find((w) => w.id === color.id).state.value, '#00ff00', 'invalid input ignored');
  ws.sendEvent(color.id, 'change', '#FF0000');
  await sleep(50);
  assert.deepEqual(
    { payload: color.sent.at(-1).payload, topic: color.sent.at(-1).topic },
    { payload: '#ff0000', topic: 'lamp' },
  );
  const before = color.sent.length;
  ws.sendEvent(color.id, 'change', '#123456'); // not a swatch and custom is off
  ws.sendEvent(color.id, 'change', 'javascript:alert(1)');
  await sleep(50);
  assert.equal(color.sent.length, before, 'values outside the swatches are ignored');
  for (const x of [ws, later]) x.close();
});

test('input: number mode validates on the server and emits numbers', async () => {
  const ws = await client();
  const p = ws.inbox[0].widgets.find((w) => w.id === numIn.id).props;
  assert.deepEqual([p.mode, p.min, p.max, p.required, p.sendOn], ['number', 10, 90, true, 'enter']);
  for (const bad of ['', '9', '91', 'abc']) ws.sendEvent(numIn.id, 'change', bad);
  await sleep(60);
  assert.equal(numIn.sent.length, 0, 'invalid values are not sent');
  ws.sendEvent(numIn.id, 'change', '21,5');
  await sleep(60);
  assert.deepEqual([numIn.sent.at(-1).payload, numIn.sent.at(-1).topic], [21.5, 'sp']);
  ws.close();
});

test('input: pattern is a full match', async () => {
  const ws = await client();
  ws.sendEvent(codeIn.id, 'change', 'xAB-1234');
  ws.sendEvent(codeIn.id, 'change', 'AB-12345');
  await sleep(60);
  assert.equal(codeIn.sent.length, 0);
  ws.sendEvent(codeIn.id, 'change', 'AB-1234');
  await sleep(60);
  assert.equal(codeIn.sent.at(-1).payload, 'AB-1234');
  ws.close();
});

test('input: passwords are emitted but never stored or broadcast', async () => {
  const a = await client();
  const b = await client();
  a.sendEvent(pwIn.id, 'change', 's3cret');
  await sleep(80);
  assert.equal(pwIn.sent.at(-1).payload, 's3cret');
  assert.equal(
    b.inbox.some((m) => m.id === pwIn.id && m.t === 'state'),
    false,
  );
  await input(pwIn, { payload: 'from-flow' });
  await sleep(50);
  const c = await client();
  assert.equal(c.inbox[0].widgets.find((w) => w.id === pwIn.id).state.value, null);
  for (const ws of [a, b, c]) ws.close();
});

test('notification: not a grid widget; toasts reach every browser or one', async () => {
  const a = await client();
  const b = await client();
  assert.equal(
    a.inbox[0].widgets.some((w) => w.id === toast.id),
    false,
    'not in init',
  );
  await input(toast, { payload: 'Saved', ui: { title: 'Recipe' } });
  const m = await b.next((m) => m.t === 'notify' && m.id === toast.id);
  assert.deepEqual(
    { kind: m.kind, type: m.type, title: m.title, text: m.text, timeout: m.timeout, position: m.position },
    { kind: 'toast', type: 'success', title: 'Recipe', text: 'Saved', timeout: 3, position: 'top-right' },
  );
  await input(toast, { payload: { n: 1 }, ui: { type: 'error' }, _client: { id: a.clientId } });
  const only = await a.next((m) => m.t === 'notify' && m.type === 'error');
  assert.equal(only.text, '{"n":1}');
  await sleep(80);
  assert.equal(
    b.inbox.some((m) => m.t === 'notify' && m.type === 'error'),
    false,
    'per-client',
  );
  a.close();
  b.close();
});

test('notification: dialog answer keeps the msg, first answer wins and closes the others', async () => {
  const a = await client();
  const b = await client();
  await input(dlg, { payload: 'Stop line 2?', batch: 'B-7' });
  const m = await a.next((m) => m.t === 'notify' && m.id === dlg.id);
  assert.equal(m.kind, 'dialog');
  assert.deepEqual([m.ok, m.cancel, m.title], ['OK', 'Cancel', 'Stop line?']);
  a.sendEvent(dlg.id, 'action', { key: m.key, action: 'ok' });
  const closed = await b.next((x) => x.t === 'dismiss' && x.key === m.key);
  assert.ok(closed);
  await sleep(50);
  const out = dlg.sent.at(-1);
  assert.deepEqual([out.payload, out.topic, out.batch, out._client.id], ['ok', 'confirm', 'B-7', a.clientId]);
  const n = dlg.sent.length;
  b.sendEvent(dlg.id, 'action', { key: m.key, action: 'cancel' }); // too late
  b.sendEvent(dlg.id, 'action', { key: 'forged', action: 'ok' });
  await sleep(50);
  assert.equal(dlg.sent.length, n, 'answered once, unknown keys ignored');
  a.close();
  b.close();
});

test('notification: a dialog for one browser cannot be answered by another, but survives a reconnection', async () => {
  const a = await client();
  const b = await client();
  await input(dlg, { payload: 'Only you?', _client: { id: a.clientId } });
  const m = await a.next((m) => m.t === 'notify' && m.text === 'Only you?');
  assert.ok(!b.inbox.some((x) => x.t === 'notify' && x.text === 'Only you?'));
  assert.match(m.key, /:[0-9a-f-]{36}$/, 'nobody else can guess the key');
  const n = dlg.sent.length;
  for (let i = 0; i < 20; i++) b.sendEvent(dlg.id, 'action', { key: `${dlg.id}:${i}`, action: 'ok' });
  await sleep(50);
  assert.equal(dlg.sent.length, n);
  a.close();
  const again = await client(); // the same browser: a new client id, the dialog still open
  again.sendEvent(dlg.id, 'action', { key: m.key, action: 'ok' });
  await sleep(50);
  assert.equal(dlg.sent.length, n + 1);
  assert.equal(dlg.sent.at(-1)._client.id, again.clientId);
  again.close();
  b.close();
});

test('notification: msg.dismiss closes what the node shows', async () => {
  const ws = await client();
  await input(toast, { dismiss: true });
  assert.ok(await ws.next((m) => m.t === 'dismiss' && m.id === toast.id));
  ws.close();
});

test('table: replace, append with max rows, and clicks only on known rows', async () => {
  const ws = await client();
  const t = ws.inbox[0].widgets.find((w) => w.id === tbl.id);
  assert.deepEqual(
    t.props.columns.map((c) => [c.key, c.format, c.align]),
    [
      ['id', 'text', 'left'],
      ['qty', 'number', 'right'],
    ],
  );
  await input(tbl, { payload: [{ id: 'A' }, { id: 'B' }] });
  const s1 = await ws.next((m) => m.t === 'state' && m.id === tbl.id);
  assert.deepEqual(
    s1.state.rows.map((r) => r.id),
    ['A', 'B'],
  );
  await input(tbl, { payload: [{ id: 'C' }, { id: 'D' }], ui: { mode: 'append' } });
  const ap = await ws.next((m) => m.t === 'append' && m.id === tbl.id);
  assert.deepEqual([ap.rows.length, ap.max], [2, 3]);
  const later = await client();
  const stored = later.inbox[0].widgets.find((w) => w.id === tbl.id).state;
  assert.deepEqual(
    stored.rows.map((r) => r.id),
    ['B', 'C', 'D'],
    'oldest dropped',
  );
  // a click sends the row with that server id; trimmed or unknown ids send nothing
  ws.sendEvent(tbl.id, 'select', stored.ids[1]);
  await sleep(50);
  assert.deepEqual([tbl.sent.at(-1).payload, tbl.sent.at(-1).topic], [{ id: 'C' }, 'batch']);
  const n = tbl.sent.length;
  ws.sendEvent(tbl.id, 'select', s1.state.ids[0]); // row A was trimmed
  ws.sendEvent(tbl.id, 'select', 999);
  await sleep(50);
  assert.equal(tbl.sent.length, n);
  // [] clears in any mode
  await input(tbl, { payload: [] });
  assert.ok(await ws.next((m) => m.t === 'state' && m.id === tbl.id && m.state.rows.length === 0));
  ws.close();
  later.close();
});

test('export event (#250): the server builds { widget, what, count, ts } on the widget wire', async () => {
  const ws = await client();
  const seen = tbl.sent.length;
  const t0 = Date.now();
  ws.sendEvent(tbl.id, 'export', { count: 3 });
  await sleep(50);
  assert.equal(tbl.sent.length, seen + 1, 'one message per export');
  const msg = tbl.sent.at(-1);
  assert.deepEqual(Object.keys(msg).sort(), ['_client', 'payload', 'topic'], 'the standard output contract');
  assert.equal(msg.payload.widget, tbl.id);
  assert.equal(msg.payload.what, 'table');
  assert.equal(msg.payload.count, 3);
  assert.equal(typeof msg.payload.ts, 'number');
  assert.ok(msg.payload.ts >= t0 && msg.payload.ts <= Date.now(), 'the timestamp is the server clock');
  assert.deepEqual(Object.keys(msg.payload).sort(), ['count', 'ts', 'what', 'widget']);
  assert.equal(msg.topic, 'batch');
  assert.equal(msg._client.id, ws.clientId, 'the flow learns which browser exported');

  // the browser is never trusted: a negative, fractional or missing count is clamped to a non-negative integer
  ws.sendEvent(tbl.id, 'export', { count: -5 });
  await sleep(50);
  assert.equal(tbl.sent.at(-1).payload.count, 0);
  ws.sendEvent(tbl.id, 'export', { count: 2.9 });
  await sleep(50);
  assert.equal(tbl.sent.at(-1).payload.count, 2);
  const n = tbl.sent.length;
  ws.sendEvent(tbl.id, 'export', {});
  await sleep(50);
  assert.equal(tbl.sent.at(-1).payload.count, 0);
  assert.equal(tbl.sent.length, n + 1);

  // exportable: false: no button in the browser and no event on the wire
  const off = create('tessera-table', { page: page.id, label: 'Off', exportable: false });
  const offSeen = off.sent.length;
  ws.sendEvent(off.id, 'export', { count: 1 });
  await sleep(50);
  assert.equal(off.sent.length, offSeen, 'nothing sent');

  // a widget whose props do not declare `exportable` never accepts the event (the prop is the opt-in)
  const txtSeen = txt.sent.length;
  ws.sendEvent(txt.id, 'export', { count: 1 });
  await sleep(50);
  assert.equal(txt.sent.length, txtSeen, 'no export event without the prop');
  ws.close();
});

// #251: chart, bar and pie share the table's generic handler — the prop is the opt-in, the payload is built here
test('export event (#251): chart, bar and pie send { widget, what, count, ts } on their wire; exportable false refuses it', async () => {
  const widgets = {
    chart: create('tessera-chart', { page: page.id, label: 'Trend', topic: 'trend' }),
    bar: create('tessera-bar', { page: page.id, label: 'Units', topic: 'units' }),
    pie: create('tessera-pie', { page: page.id, label: 'Downtime', topic: 'down' }),
  };
  const offs = {
    chart: create('tessera-chart', { page: page.id, label: 'Off', exportable: false }),
    bar: create('tessera-bar', { page: page.id, label: 'Off', exportable: false }),
    pie: create('tessera-pie', { page: page.id, label: 'Off', exportable: false }),
  };
  await sleep(300);
  const ws = await client();
  const props = (n) => ws.inbox[0].widgets.find((x) => x.id === n.id).props;
  for (const [what, n] of Object.entries(widgets)) {
    assert.equal(props(n).exportable, true, `${what}: on by default (a node deployed before the prop reads it as on)`);
    assert.equal(props(offs[what]).exportable, false, `${what}: off when unticked`);
    const t0 = Date.now();
    ws.sendEvent(n.id, 'export', { count: 7 });
    await sleep(50);
    assert.equal(n.sent.length, 1, `${what}: one message per export`);
    const msg = n.sent[0];
    assert.deepEqual(Object.keys(msg).sort(), ['_client', 'payload', 'topic']);
    assert.deepEqual(Object.keys(msg.payload).sort(), ['count', 'ts', 'what', 'widget']);
    assert.deepEqual([msg.payload.widget, msg.payload.what, msg.payload.count], [n.id, what, 7]);
    assert.ok(msg.payload.ts >= t0 && msg.payload.ts <= Date.now(), 'the server clock');
    assert.equal(msg.topic, { chart: 'trend', bar: 'units', pie: 'down' }[what]);
    assert.equal(msg._client.id, ws.clientId);

    ws.sendEvent(n.id, 'export', { count: -5 }); // the browser is never trusted
    await sleep(50);
    assert.equal(n.sent.at(-1).payload.count, 0);

    ws.sendEvent(offs[what].id, 'export', { count: 1 });
    await sleep(50);
    assert.equal(offs[what].sent.length, 0, `${what}: exportable false sends nothing`);
  }
  // the select event of bar and pie still reaches their own handler next to the generic one
  await input(widgets.bar, { topic: 'L1', payload: { Mon: 4 } });
  ws.sendEvent(widgets.bar.id, 'select', { label: 'Mon', series: 'L1' });
  await sleep(50);
  assert.deepEqual(widgets.bar.sent.at(-1).payload, { label: 'Mon', series: 'L1', value: 4 });
  ws.close();
  drop(...Object.values(widgets), ...Object.values(offs));
});

// #251 review follow-up: an extension is not a built-in; the prop name and event are the built-ins' alone
test('export event (#251): an extension that declares its own `exportable` keeps its `export` event', async () => {
  const api = require('../nodes/lib/api.js')(fakeRED());
  const clientFile = require.resolve('../extensions/knob/client/knob.js');
  api.defineWidget('own-export', {
    client: clientFile,
    props: () => ({ exportable: false }), // its own meaning, even `false`
    initial: () => null,
    event(ev, value, w, clientId) {
      if (ev === 'export') w.emit({ mine: value }, clientId);
    },
  });
  const ext = create('own-export', { page: page.id });
  await sleep(300);
  const ws = await client();
  ws.sendEvent(ext.id, 'export', { count: 4 });
  await sleep(50);
  assert.deepEqual(
    ext.sent.map((m) => m.payload),
    [{ mine: { count: 4 } }],
    'the extension handles it, the hub does not intercept',
  );
  ws.close();
  drop(ext);
});

test('form: msg.payload pre-fills known fields, submit is validated and typed on the server', async () => {
  const form = create('tessera-form', {
    page: page.id,
    label: 'Batch',
    topic: 'batch',
    fields: [
      { key: 'recipe', type: 'select', options: 'R1, R2', required: true },
      { key: 'size', type: 'number', min: 1, max: 5000, required: true, value: '1200' },
      { key: 'rinse', type: 'toggle' },
      { key: 'date', type: 'date' },
      { key: 'size', type: 'text' }, // repeated key: dropped
      { label: 'no key' },
    ],
  });
  await sleep(300);
  const ws = await client();
  const p = ws.inbox[0].widgets.find((w) => w.id === form.id).props;
  assert.deepEqual(
    p.fields.map((f) => [f.key, f.type, f.value]),
    [
      ['recipe', 'select', null],
      ['size', 'number', 1200],
      ['rinse', 'toggle', false],
      ['date', 'date', ''],
    ],
  );
  assert.deepEqual([p.submitLabel, p.cancelLabel, p.resetOnSubmit], ['Submit', 'Cancel', false]);

  await input(form, { payload: { recipe: 'R2', other: 1 } });
  await sleep(50);
  assert.deepEqual((await client()).inbox[0].widgets.find((w) => w.id === form.id).state.value, { recipe: 'R2' });

  for (const bad of [{ recipe: 'R9', size: 10 }, { recipe: 'R1', size: 0 }, { recipe: 'R1' }, 'x', null]) {
    ws.sendEvent(form.id, 'submit', bad);
  }
  await sleep(60);
  assert.equal(form.sent.length, 0, 'invalid forms are not sent');
  ws.sendEvent(form.id, 'submit', { recipe: 'R1', size: '250,5', rinse: 'true', date: '2026-12-01', extra: 'x' });
  await sleep(60);
  const out = form.sent.at(-1);
  assert.deepEqual(out.payload, { recipe: 'R1', size: 250.5, rinse: true, date: '2026-12-01' });
  assert.equal(out.topic, 'batch');
  assert.ok(out._client.id);
  ws.close();
});

test('alarm list: input drives the list, Ack from a browser emits each alarm and syncs everyone', async () => {
  const al = create('tessera-alarms', { page: page.id, label: 'Alarms', topic: 'alarms', maxHistory: '10' });
  const ro = create('tessera-alarms', { page: page.id, label: 'Read-only', ackable: false });
  await sleep(300);
  await input(al, {
    payload: [
      { id: 'P1', severity: 'critical', text: 'Overload' },
      { id: 'T1', severity: 'minor' },
    ],
  });
  await input(ro, { payload: { id: 'X', text: 'x' } });
  const a = await client();
  const b = await client();
  const st = a.inbox[0].widgets.find((w) => w.id === al.id).state;
  assert.deepEqual(
    st.active.map((x) => [x.id, x.severity, x.ack]),
    [
      ['P1', 'critical', false],
      ['T1', 'minor', false],
    ],
  );
  a.sendEvent(al.id, 'ack', '*');
  await sleep(80);
  assert.deepEqual(
    al.sent.map((m) => [m.payload.id, m.payload.ack, m.topic]),
    [
      ['P1', true, 'alarms'],
      ['T1', true, 'alarms'],
    ],
  );
  const synced = b.inbox.filter((m) => m.t === 'state' && m.id === al.id).at(-1);
  assert.ok(
    synced.state.active.every((x) => x.ack),
    'the other browser sees the acknowledgement',
  );
  a.sendEvent(ro.id, 'ack', 'X');
  await sleep(60);
  assert.equal(ro.sent.length, 0, 'not ackable from the dashboard');
  await input(al, { payload: { id: 'P1', active: false } });
  await input(al, { reset: true });
  const c = await client();
  assert.deepEqual(c.inbox[0].widgets.find((w) => w.id === al.id).state, { active: [], history: [] });
  for (const ws of [a, b, c]) ws.close();
});

test('alarm list export (#252): the shared export event, and nothing when exportable is off', async () => {
  const al = create('tessera-alarms', { page: page.id, label: 'Alarms', topic: 'alarms' });
  const off = create('tessera-alarms', { page: page.id, label: 'No export', exportable: false });
  await sleep(300);
  const ws = await client();
  const props = (n) => ws.inbox[0].widgets.find((x) => x.id === n.id).props;
  assert.deepEqual([props(al).exportable, props(off).exportable], [true, false], 'on by default');
  ws.sendEvent(al.id, 'export', { count: 2 });
  await sleep(50);
  assert.equal(al.sent.length, 1);
  assert.deepEqual(Object.keys(al.sent[0].payload).sort(), ['count', 'ts', 'what', 'widget']);
  assert.deepEqual(
    [al.sent[0].payload.widget, al.sent[0].payload.what, al.sent[0].payload.count],
    [al.id, 'alarms', 2],
  );
  assert.equal(al.sent[0].topic, 'alarms');
  assert.equal(al.sent[0]._client.id, ws.clientId);
  ws.sendEvent(off.id, 'export', { count: 1 });
  await sleep(50);
  assert.equal(off.sent.length, 0, 'refused when exportable is off');
  // ack still works next to the export handler
  await input(al, { payload: { id: 'P1', text: 'x' } });
  ws.sendEvent(al.id, 'ack', 'P1');
  await sleep(50);
  assert.deepEqual(
    al.sent.slice(1).map((m) => [m.payload.id, m.payload.ack]),
    [['P1', true]],
  );
  ws.close();
});

test('bar and pie: msg.topic names the series, clicks send only values the server has', async () => {
  const bar = create('tessera-bar', {
    page: page.id,
    label: 'Units',
    topic: 'units',
    stacked: true,
    orientation: 'sideways',
  });
  const pie = create('tessera-pie', { page: page.id, label: 'Downtime', donut: false, labels: 'value' });
  await sleep(300);
  await input(bar, { topic: 'Line 1', payload: { Mon: 420, Tue: 465 } });
  await input(bar, { topic: 'Line 2', payload: [{ label: 'Mon', value: 380 }] });
  await input(pie, { topic: 'ignored', payload: { Changeover: 42, Breakdown: 27 } });
  const ws = await client();
  const w = (n) => ws.inbox[0].widgets.find((x) => x.id === n.id);
  assert.deepEqual(w(bar).state, {
    labels: ['Mon', 'Tue'],
    series: ['Line 1', 'Line 2'],
    data: { 'Line 1': { Mon: 420, Tue: 465 }, 'Line 2': { Mon: 380 } },
  });
  assert.deepEqual([w(bar).props.orientation, w(bar).props.stacked, w(bar).props.showValues], ['vertical', true, true]);
  assert.deepEqual([w(pie).props.donut, w(pie).props.labels, w(pie).state.series], [false, 'value', ['value']]);
  ws.sendEvent(bar.id, 'select', { label: 'Tue', series: 'Line 2' }); // no such bar
  ws.sendEvent(bar.id, 'select', { label: 'Tue', series: 'Line 1' });
  ws.sendEvent(pie.id, 'select', { label: 'Breakdown' });
  await sleep(60);
  assert.deepEqual(
    bar.sent.map((m) => [m.payload, m.topic]),
    [[{ label: 'Tue', series: 'Line 1', value: 465 }, 'units']],
  );
  assert.deepEqual(pie.sent[0].payload, { label: 'Breakdown', series: 'value', value: 27 });
  ws.close();
});

test('date / time: the server checks the value, outputs ISO and timestamps, stores and syncs it', async () => {
  const day = create('tessera-datetime', {
    page: page.id,
    label: 'Day',
    topic: 'day',
    max: '2026-12-31',
    required: true,
  });
  const at = create('tessera-datetime', { page: page.id, label: 'At', mode: 'datetime' });
  const per = create('tessera-datetime', { page: page.id, label: 'Period', mode: 'range' });
  const tm = create('tessera-datetime', { page: page.id, label: 'Shift', mode: 'time', min: '06:00', mode2: 'x' });
  await sleep(300);
  const a = await client();
  const b = await client();
  const ts = Date.UTC(2026, 11, 1, 13, 30);
  for (const bad of [
    { value: '2027-01-01', timestamp: 1 },
    { value: '2026-02-30', timestamp: 1 },
    { value: null },
    { value: '2026-12-01' },
  ]) {
    a.sendEvent(day.id, 'change', bad);
  }
  a.sendEvent(day.id, 'change', { value: '2026-12-01', timestamp: ts });
  a.sendEvent(at.id, 'change', { value: '2026-12-01T14:30', timestamp: ts });
  a.sendEvent(per.id, 'change', { value: { from: '2026-12-07', to: '2026-12-01' }, timestamp: { from: 1, to: 2 } });
  a.sendEvent(per.id, 'change', { value: { from: '2026-12-01', to: '2026-12-07' }, timestamp: { from: 1, to: 2 } });
  a.sendEvent(tm.id, 'change', { value: '05:00' });
  a.sendEvent(tm.id, 'change', { value: '06:30' });
  a.sendEvent(at.id, 'change', { value: null });
  await sleep(80);
  assert.deepEqual(
    day.sent.map((m) => [m.payload, m.timestamp, m.topic]),
    [['2026-12-01', ts, 'day']],
  );
  assert.deepEqual(
    at.sent.map((m) => [m.payload, m.timestamp]),
    [
      ['2026-12-01T13:30:00.000Z', ts],
      [null, null],
    ],
  );
  assert.deepEqual(
    per.sent.map((m) => [m.payload, m.timestamp]),
    [
      [
        { from: '2026-12-01', to: '2026-12-07' },
        { from: 1, to: 2 },
      ],
    ],
  );
  assert.deepEqual(
    tm.sent.map((m) => [m.payload, 'timestamp' in m]),
    [['06:30', false]],
  );
  const synced = b.inbox.filter((m) => m.t === 'state' && m.id === day.id).at(-1);
  assert.equal(synced.state.value, '2026-12-01');
  await input(per, { payload: { from: '2026-01-01', to: '2026-01-31' } });
  assert.deepEqual((await client()).inbox[0].widgets.find((w) => w.id === per.id).state.value, {
    from: '2026-01-01',
    to: '2026-01-31',
  });
  for (const ws of [a, b]) ws.close();
});

test('image, camera, embed: config URL, flow payloads filtered and stored', async () => {
  const img = create('tessera-image', { page: page.id, src: 'javascript:alert(1)', fit: 'zoom', refresh: '10' });
  const cam = create('tessera-camera', { page: page.id, label: 'Line 1', src: 'http://cam/video.mjpg', kind: 'rtsp' });
  const noPower = create('tessera-camera', { page: page.id, src: '/cam', showPower: false });
  const emb = create('tessera-embed', { page: page.id, src: '/grafana/d/x', allowPopups: true });
  const warnings = [];
  for (const n of [img, cam, emb]) n.warn = (m) => warnings.push(m);
  await sleep(300);
  const ws = await client();
  const w = (n) => ws.inbox[0].widgets.find((x) => x.id === n.id);
  assert.deepEqual([w(img).state.src, w(img).props.fit, w(img).props.refresh], ['', 'contain', 10]);
  assert.deepEqual([w(cam).state.src, w(cam).props.kind], ['http://cam/video.mjpg', 'auto']);
  assert.deepEqual(
    [w(cam).props.showPower, w(noPower).props.showPower],
    [true, false],
    'on/off button: shown unless off',
  );
  assert.equal(w(cam).props.live, undefined, 'msg.ui.live is the only source of `live`');
  assert.deepEqual(
    [w(emb).state.src, w(emb).props.allowScripts, w(emb).props.allowPopups, w(emb).props.allowSameOrigin],
    ['/grafana/d/x', true, true, false],
  );
  await input(cam, { ui: { live: false } });
  const live = await ws.next((m) => m.t === 'props' && m.id === cam.id);
  assert.deepEqual(live.props, { live: false }, 'msg.ui.live reaches the browsers as a prop');
  await input(img, { payload: Buffer.from('89504e470d0a1a0a', 'hex') });
  await input(cam, { payload: 'javascript:alert(1)' });
  await input(emb, { payload: null });
  await sleep(50);
  const c = await client();
  const s = (n) => c.inbox[0].widgets.find((x) => x.id === n.id).state.src;
  assert.match(s(img), /^data:image\/png;base64,/);
  assert.equal(s(cam), 'http://cam/video.mjpg', 'refused URL leaves the stream as it was');
  assert.equal(s(emb), '');
  assert.equal(warnings.length, 1);
  for (const x of [ws, c]) x.close();
});

test('template: config template as a prop, messages stored, send() is the output', async () => {
  const tpl = create('tessera-template', {
    page: page.id,
    label: 'Mine',
    topic: 'custom',
    template: '<b class="v"></b><script>on("message", (m) => {})</script>',
  });
  await sleep(300);
  const ws = await client();
  const w = ws.inbox[0].widgets.find((x) => x.id === tpl.id);
  assert.equal(w.type, 'template');
  assert.equal(w.props.template, '<b class="v"></b><script>on("message", (m) => {})</script>');
  assert.equal(w.state, null);
  assert.deepEqual([w.props.format, w.props.frame], ['html', true]);
  await input(tpl, { payload: { level: 3 }, topic: 'tank' });
  const st = await ws.next((m) => m.t === 'state' && m.id === tpl.id);
  assert.deepEqual(st.state, { payload: { level: 3 }, topic: 'tank' });
  ws.sendEvent(tpl.id, 'send', { ack: true });
  ws.sendEvent(tpl.id, 'other', 1); // unknown events are ignored
  await sleep(50);
  assert.equal(tpl.sent.length, 1);
  assert.deepEqual(tpl.sent[0].payload, { ack: true });
  assert.equal(tpl.sent[0].topic, 'custom');
  assert.equal(tpl.sent[0]._client.id, ws.clientId);
  const c = await client();
  assert.deepEqual(c.inbox[0].widgets.find((x) => x.id === tpl.id).state.payload, { level: 3 });
  for (const x of [ws, c]) x.close();
});

test('section: geometry-only frame, props cleaned, msg.ui works, payload and output do nothing', async () => {
  const sec = create('tessera-section', {
    page: page.id,
    label: 'Pumps',
    uiIcon: 'droplets',
    background: 'neon', // unknown falls back to none
    width: '6',
    height: '3',
    col: '0',
    row: '2',
  });
  const plain = create('tessera-section', { page: page.id, background: 'tint', border: false });
  await sleep(300);
  const ws = await client();
  const w = ws.inbox[0].widgets.find((x) => x.id === sec.id);
  assert.equal(w.type, 'section');
  assert.deepEqual(w.props, { label: 'Pumps', icon: 'droplets', background: 'none', border: true });
  assert.deepEqual([w.width, w.height, w.col, w.row], [6, 3, 0, 2]);
  assert.equal(w.state, null);
  const q = ws.inbox[0].widgets.find((x) => x.id === plain.id);
  assert.deepEqual(q.props, { label: '', icon: '', background: 'tint', border: false });
  await input(sec, { ui: { background: 'surface', border: false }, payload: 'ignored' });
  const p = await ws.next((m) => m.t === 'props' && m.id === sec.id);
  assert.deepEqual(p.props, { background: 'surface', border: false });
  await sleep(50);
  assert.equal(
    ws.inbox.some((m) => m.t === 'state' && m.id === sec.id),
    false,
    'a payload is not a value',
  );
  assert.equal(sec.sent.length, 0, 'no output');
  ws.close();
});

test('free placement: col and row from config (cleaned), or null', async () => {
  const at = create('tessera-stat', { page: page.id, label: 'Placed', col: '3', row: 2 });
  const far = create('tessera-stat', { page: page.id, label: 'Far', col: 60, row: -5 });
  const none = create('tessera-stat', { page: page.id, label: 'Flow', col: '', row: '' });
  await sleep(300);
  const ws = await client();
  const w = (n) => ws.inbox[0].widgets.find((x) => x.id === n.id);
  assert.deepEqual([w(at).col, w(at).row], [3, 2]);
  assert.deepEqual([w(far).col, w(far).row], [47, 0]); // up to 48 columns (#148)
  assert.deepEqual([w(none).col, w(none).row], [null, null]);
  ws.close();
});

test('per-device layout (#105): hideOn, phoneOrder and phoneHeight reach init, cleaned', async () => {
  const mk = (cfg) => create('tessera-stat', { page: page.id, label: 'Dev', ...cfg });
  const both = mk({ hideOn: ['tablet', 'phone'], phoneOrder: '2', phoneHeight: 3 });
  const bad = mk({ hideOn: ['desktop', 'phone', 7, 'phone'], phoneOrder: -4, phoneHeight: 0 });
  const junk = mk({ hideOn: 'phone', phoneOrder: 'x', phoneHeight: 'y' });
  const plain = mk({ hideOn: [], phoneOrder: '', phoneHeight: '' });
  const old = mk({}); // a node saved before #105
  await sleep(300);
  const ws = await client();
  const w = (n) => ws.inbox[0].widgets.find((x) => x.id === n.id);
  const dev = (n) => [w(n).hideOn, w(n).phoneOrder, w(n).phoneHeight];
  assert.deepEqual(dev(both), [['phone', 'tablet'], 2, 3]);
  assert.deepEqual(dev(bad), [['phone'], 0, null]);
  assert.deepEqual(dev(junk), [[], null, null]);
  assert.deepEqual(dev(plain), [[], null, null]);
  assert.deepEqual(dev(old), [[], null, null]);
  ws.close();
});

test('card look (#386): only known values reach init; msg.ui.card changes it live and for a browser opened later', async () => {
  const mk = (cfg) => create('tessera-stat', { page: page.id, label: 'Card', ...cfg });
  const set = mk({ card: 'flat', cardColor: 'warn' });
  const junk = mk({ card: 'round', cardColor: '#ff0000' });
  const old = mk({}); // a node saved before #386
  await sleep(300);
  const ws = await client();
  const look = (c, n) => {
    const { card, cardColor } = c.inbox[0].widgets.find((x) => x.id === n.id).props;
    return [card, cardColor];
  };
  assert.deepEqual(look(ws, set), ['flat', 'warn']);
  assert.deepEqual(look(ws, junk), [undefined, undefined]);
  assert.deepEqual(look(ws, old), [undefined, undefined]);
  await input(old, { ui: { card: 'none', cardColor: 'alarm' } });
  await sleep(100);
  assert.deepEqual(ws.inbox.find((m) => m.t === 'props' && m.id === old.id)?.props, {
    card: 'none',
    cardColor: 'alarm',
  });
  const late = await client();
  assert.deepEqual(look(late, old), ['none', 'alarm']);
  ws.close();
  late.close();
});

test('dashboard grid: gridCols, rowHeight, tabletCols and phoneCols cleaned on the base node; widths up to 48', async () => {
  const keep = { ...require('../nodes/lib/hub')(fakeRED()).hub.app };
  rebase({
    title: 'Test',
    path: 'tessera',
    nav: 'sidebar',
    kioskRotate: '15',
    gridCols: '24',
    rowHeight: '44',
  });
  const wide = create('tessera-stat', { page: page.id, label: 'Wide', width: 20, col: 4, row: 0 });
  const huge = create('tessera-stat', { page: page.id, label: 'Huge', width: 60, col: 4, row: 0 });
  await sleep(300);
  let ws = await client();
  const grid = () => {
    const a = ws.inbox[0].app;
    return [a.gridCols, a.rowHeight, a.tabletCols, a.phoneCols];
  };
  const gap = () => ws.inbox[0].app.gap;
  // no per-device keys (a dashboard from before #148): the tablet follows the desktop grid, phones have 4 columns
  assert.deepEqual(grid(), [24, 44, 0, 4]);
  assert.equal(gap(), '', 'no gap key (a dashboard from before #385): Normal, an optional key of app');
  const w = ws.inbox[0].widgets.find((x) => x.id === wide.id);
  assert.deepEqual([w.width, w.col], [20, 4]);
  assert.equal(ws.inbox[0].widgets.find((x) => x.id === huge.id).width, 48);
  ws.close();
  // odd counts are valid now (they used to fall back to 12); out of range is clamped
  const base = (cfg) => rebase({ title: 'Test', path: 'tessera', ...cfg });
  for (const [cfg, want] of [
    [{ gridCols: 16, rowHeight: 5 }, [16, 16, 0, 4]],
    [{ gridCols: '36', rowHeight: '20', tabletCols: '8', phoneCols: 6 }, [36, 20, 8, 6]],
    [{ gridCols: 99, rowHeight: 999, tabletCols: 40, phoneCols: 1 }, [48, 240, 16, 2]],
    [{ gridCols: 2, tabletCols: 2, phoneCols: 'x' }, [4, 104, 4, 4]],
    [{ gridCols: 'x', rowHeight: '', tabletCols: '', phoneCols: '' }, [12, 104, 0, 4]],
  ]) {
    base(cfg);
    await sleep(300);
    ws = await client();
    assert.deepEqual(grid(), want, JSON.stringify(cfg));
    ws.close();
  }
  // the gap between widgets (#385) travels in app next to gridCols; anything unknown is Normal
  for (const [cfg, want] of [
    [{ gap: 'tight' }, 'tight'],
    [{ gap: 'none', gridCols: 48 }, 'none'],
    [{ gap: 'wide' }, ''],
    [{ gap: 'None' }, ''],
    [{ gap: 5 }, ''],
    [{ gap: '' }, ''],
  ]) {
    base(cfg);
    await sleep(300);
    ws = await client();
    assert.equal(gap(), want, JSON.stringify(cfg));
    ws.close();
  }
  Object.assign(require('../nodes/lib/hub')(fakeRED()).hub.app, keep); // back to the shared base
});

test('the generated copies of the grid clean-up (runtime, editor) agree with ui/src/lib/grid.js (#148, #149)', async () => {
  const G = await import('../ui/src/lib/grid.js');
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../nodes/tessera.html'), 'utf8');
  const src = html.match(/\/\/ shared:grid\n([\s\S]*?)\/\/ \/shared:grid/)[1];
  const editor = new Function(`${src}; return cleanGridConfig;`)();
  const runtime = require('../nodes/lib/shared/grid.js').cleanGridConfig;
  const samples = [
    undefined,
    null,
    '',
    'x',
    NaN,
    -3,
    0,
    1,
    2,
    3,
    4,
    7.4,
    7.5,
    '8',
    12,
    16,
    17,
    24,
    '24',
    25,
    36,
    47,
    48,
    49,
    99,
    1e9,
    104,
    240,
    999,
  ];
  for (const g of samples)
    for (const r of [undefined, 5, 16, 44.6, 240, 999]) {
      const one = G.cleanGrid(g, r);
      const want = {
        gridCols: one.cols,
        rowHeight: one.rowHeight,
        tabletCols: G.cleanTablet(g),
        phoneCols: G.cleanPhone(g),
        gap: '',
      };
      assert.deepEqual(runtime({ gridCols: g, rowHeight: r, tabletCols: g, phoneCols: g }), want, `runtime ${g} ${r}`);
      assert.deepEqual(editor({ gridCols: g, rowHeight: r, tabletCols: g, phoneCols: g }), want, `editor ${g} ${r}`);
    }
});

// Extension packages (#69): the example knob, loaded like Node-RED loads a module
// next to Tessera (its require('@fgjcarlos/node-red-tessera') is the public API).
test('extension package: palette entry, client module, input → state, event → output', async () => {
  const Module = require('node:module');
  const resolve = Module._resolveFilename;
  Module._resolveFilename = function (req, ...rest) {
    return req === '@fgjcarlos/node-red-tessera'
      ? require.resolve('../nodes/lib/api.js')
      : resolve.call(this, req, ...rest);
  };
  try {
    require('../extensions/knob/knob.js')(fakeRED());
  } finally {
    Module._resolveFilename = resolve;
  }
  const knob = create('fgjcarlos-knob', {
    page: page.id,
    label: 'Speed',
    min: '0',
    max: '50',
    step: '5',
    width: 3,
    height: 2,
  });
  await sleep(300);
  const ws = await client();
  const init = ws.inbox[0];
  const w = init.widgets.find((x) => x.id === knob.id);
  assert.equal(w.type, 'fgjcarlos-knob'); // extension types keep their node type
  assert.deepEqual(w.props, { label: 'Speed', icon: '', unit: '', min: 0, max: 50, step: 5 });
  const ext = init.ext['fgjcarlos-knob'];
  assert.match(ext.url, /^ext\/fgjcarlos-knob\/knob\.js\?v=\w+$/);
  assert.equal(ext.catalog.category, 'controls');
  assert.deepEqual(ext.catalog.size, [3, 2]);
  assert.deepEqual(ext.catalog.sample, { value: 40 });

  // the browser module is served from the package's client folder, nothing else
  const get = (url) =>
    new Promise((ok) => {
      const req = { url: url.slice('/tessera/ext'.length), method: 'GET', headers: {} };
      const srv = http.createServer((rq, rs) => {
        rq.url = req.url;
        uses['/tessera/ext'](rq, rs, () => {
          rs.statusCode = 404;
          rs.end();
        });
      });
      srv.listen(0, '127.0.0.1', () =>
        http.get(`http://127.0.0.1:${srv.address().port}${url}`, (res) => {
          let body = '';
          res.on('data', (d) => (body += d));
          res.on('end', () => srv.close(() => ok({ status: res.statusCode, body })));
        }),
      );
    });
  const mod = await get('/tessera/ext/fgjcarlos-knob/knob.js');
  assert.equal(mod.status, 200);
  assert.match(mod.body, /export default function mount/);
  assert.equal((await get('/tessera/ext/fgjcarlos-knob/../knob.js')).status, 404);
  assert.equal((await get('/tessera/ext/fgjcarlos-knob/%2e%2e/knob.js')).status, 404);
  assert.equal((await get('/tessera/ext/nope/knob.js')).status, 404);

  // catalog.json lists it (dist/catalog.json may not be built yet: the merge itself)
  const hubModule = require('../nodes/lib/hub.js');
  const json = hubModule.withExtensions({ widgets: [] }, hubModule(fakeRED()).hub.extensions);
  const entry = json.widgets.find((x) => x.type === 'fgjcarlos-knob');
  assert.equal(entry.extension, true);
  assert.deepEqual(entry.size, { width: 3, height: 2 });
  assert.ok(entry.fields.some((f) => f.prop === 'max' && f.config === 'max'));

  await input(knob, { payload: '35' });
  assert.deepEqual((await ws.next((m) => m.t === 'state' && m.id === knob.id)).state, { value: 35 });
  ws.sendEvent(knob.id, 'change', 20);
  assert.deepEqual(
    (await ws.next((m) => m.t === 'state' && m.id === knob.id && m.state.value === 20)).state,
    { value: 20 },
    'echoed to the sender',
  );
  await sleep(100);
  assert.deepEqual(knob.sent.at(-1).payload, 20);
  assert.equal(knob.sent.at(-1)._client.id, ws.clientId);
  ws.close();
});

// `style` (copy / paste style, #103) and `inline` (inline editing, #100) are lists of prop keys an extension opts in with.
test('extension package: style and inline lists reach the browsers and catalog.json, anything else is dropped', async () => {
  const api = require('../nodes/lib/api.js')(fakeRED());
  const clientFile = require.resolve('../extensions/knob/client/knob.js');
  api.defineWidget('opt-in', { client: clientFile, catalog: { style: ['color', 'size'], inline: ['label'] } });
  api.defineWidget('opt-bad', {
    client: clientFile,
    catalog: { style: 'color', inline: ['label', 3, null, {}, ['x'], 'label', ''] },
  });
  api.defineWidget('opt-none', { client: clientFile, catalog: { label: 'None' } });
  const ws = await client();
  const ext = ws.inbox[0].ext;
  assert.deepEqual([ext['opt-in'].catalog.style, ext['opt-in'].catalog.inline], [['color', 'size'], ['label']]);
  assert.deepEqual([ext['opt-bad'].catalog.style, ext['opt-bad'].catalog.inline], [[], ['label']]);
  assert.deepEqual([ext['opt-none'].catalog.style, ext['opt-none'].catalog.inline], [[], []]);
  ws.close();

  const hubModule = require('../nodes/lib/hub.js');
  const json = hubModule.withExtensions({ widgets: [] }, hubModule(fakeRED()).hub.extensions);
  const entry = (t) => json.widgets.find((x) => x.type === t);
  assert.deepEqual([entry('opt-in').style, entry('opt-in').inline], [['color', 'size'], ['label']]);
  assert.deepEqual([entry('opt-bad').style, entry('opt-bad').inline], [[], ['label']]);
  assert.deepEqual([entry('opt-none').style, entry('opt-none').inline], [[], []]);
});

test('extension package: type names and entries are checked', () => {
  const api = require('../nodes/lib/api.js')(fakeRED());
  const client = require.resolve('../extensions/knob/client/knob.js');
  assert.throws(() => api.defineWidget('tessera-knob', { client }), /tessera- prefix/);
  assert.throws(() => api.defineWidget('Bad Name', { client }), /lowercase/);
  assert.throws(() => api.defineWidget('no-client', {}), /spec.client/);
  assert.throws(() => api.defineWidget('lost-file', { client: '/nope/x.js' }), /not found/);
  const { cleanEntry } = require('../nodes/lib/hub.js');
  const e = cleanEntry({
    label: 'X',
    size: [40, 'a'],
    sample: () => 1,
    fields: [{ key: 'a' }, { nokey: 1 }],
    extra: 1,
  });
  assert.deepEqual(
    [e.label, e.icon, e.category, e.size, e.sample, e.fields.length, 'extra' in e],
    ['X', 'puzzle', 'extensions', [12, 2], null, 1, false],
  );
});

// #184: the type-name rule (lowercase letters, digits and dashes, `tessera-` reserved) is
// enforced by defineWidget when the extension loads, not later by the builder.
test('extension package: defineWidget rejects widget types outside the name rule (#184)', async () => {
  const api = require('../nodes/lib/api.js')(fakeRED());
  const clientFile = require.resolve('../extensions/knob/client/knob.js');
  for (const type of ['my_widget', 'MyWidget', 'my widget', 'my.widget', 'myWid-get', '2fa-knob']) {
    assert.throws(
      () => api.defineWidget(type, { client: clientFile }),
      /use lowercase letters, digits and dashes/,
      `"${type}" is outside the name rule`,
    );
  }
  // the tessera- prefix stays reserved
  assert.throws(() => api.defineWidget('tessera-knob', { client: clientFile }), /not the tessera- prefix/);

  // a valid type still registers and reaches the browsers, as before
  api.defineWidget('my-widget', { client: clientFile, catalog: { label: 'My widget' } });
  const ws = await client();
  const ext = ws.inbox[0].ext['my-widget'];
  assert.equal(ext.catalog.label, 'My widget');
  assert.match(ext.url, /^ext\/my-widget\/knob\.js\?v=\w+$/);
  ws.close();
});

// ------------------------------------------------------------------ equipment (HMI spike #118)
// close what a test made and forget it, so after() does not close it twice
const drop = (...ns) =>
  ns.forEach((n) => {
    n.emit('close', false, () => {});
    nodes.delete(n.id);
  });
const eqState = (ws, id) => ws.inbox.find((m) => m.t === 'init').widgets.find((x) => x.id === id);

test('equipment: a culture tank follows the tags <prefix>/<Signal> (no other), with per-tag quality; props carry the clean limits', async () => {
  const tg = create('tessera-tags', { name: 'EQ1' });
  const eq = create('tessera-equipment', {
    page: page.id,
    label: 'T101',
    kind: 'culture-tank',
    prefix: ' EQ1/T101/ ',
    limits: { O2: { lo: 7, hi: 'x', min: null, bogus: 1, band: [8, 9] }, Nope: { lo: 1 }, Temp: 'x', Feed: { hi: 1 } },
  });
  await input(tg, { payload: { 'T101/O2': 5.8, 'T101/Level': 71, 'T101/Other': 1, 'T102/O2': 3 } });
  const ws = await client();
  const w = eqState(ws, eq.id);
  assert.equal(w.type, 'equipment');
  assert.deepEqual(w.state, { tags: { 'EQ1/T101/O2': { v: 5.8 }, 'EQ1/T101/Level': { v: 71 } } });
  assert.deepEqual(w.props, {
    label: 'T101',
    kind: 'culture-tank',
    prefix: 'EQ1/T101',
    tags: {},
    limits: { O2: { lo: 7, band: [8, 9] } },
    theme: 'classic',
  });
  // msg.payload on a wire is not data: values come from the tag table only
  await input(eq, { payload: 99, topic: 'EQ1/T101/O2' });
  await input(eq, { payload: { tags: { evil: { v: 1 } } } });
  await input(tg, { payload: { 'T101/O2': 6.1, 'T101/Feed': true } });
  await ws.next((m) => m.t === 'state' && m.id === eq.id && m.state.tags['EQ1/T101/O2']?.v === 6.1);
  await input(tg, { payload: { 'T101/O2': 6.2 }, quality: 'bad' });
  const bad = await ws.next((m) => m.t === 'state' && m.id === eq.id && m.state.tags['EQ1/T101/O2']?.q === 'bad');
  assert.deepEqual(bad.state.tags, {
    'EQ1/T101/O2': { v: 6.2, q: 'bad' },
    'EQ1/T101/Level': { v: 71 },
    'EQ1/T101/Feed': { v: true },
  });
  await input(tg, { payload: { 'T101/O2': 6.3 } });
  const good = await ws.next((m) => m.t === 'state' && m.id === eq.id && m.state.tags['EQ1/T101/O2']?.v === 6.3);
  assert.deepEqual(good.state.tags['EQ1/T101/O2'], { v: 6.3 }, 'a good value clears q');
  ws.close();
  drop(eq, tg);
});

test('equipment: an unknown kind is a tank, a missing tag is simply absent, no prefix follows nothing', async () => {
  const tg = create('tessera-tags', { name: 'EQ2' });
  const a = create('tessera-equipment', { page: page.id, kind: 'nope', prefix: 'EQ2/B1' });
  const none = create('tessera-equipment', { page: page.id, kind: 'tank', prefix: '' });
  await input(tg, { payload: { 'B1/Level': 8, 'B1/O2': 8, 'B1/Run': true } });
  const ws = await client();
  assert.deepEqual(eqState(ws, a.id).state, { tags: { 'EQ2/B1/Level': { v: 8 } } }, 'O2 and Run are not tank signals');
  assert.equal(eqState(ws, a.id).props.kind, 'tank');
  assert.deepEqual(eqState(ws, none.id).state, { tags: {} });
  ws.close();
  drop(a, none, tg);
});

test('equipment (S1): a signal follows its own tag; the prefix fills the empty ones; no prefix and no tag is unbound', async () => {
  const tg = create('tessera-tags', { name: 'EQ6' });
  const plc = create('tessera-tags', { name: 'PLC9' });
  const eq = create('tessera-equipment', {
    page: page.id,
    kind: 'culture-tank',
    prefix: 'EQ6/T1',
    // explicit wins (trimmed); '', a number, an unknown signal (Run is a pump's) and a non-string are dropped
    tags: { Temp: ' PLC9/temp_t101 ', O2: 'EQ6/other', Level: '  ', Feed: 5, Run: 'PLC9/run', Bogus: ['x'] },
  });
  const loose = create('tessera-equipment', {
    page: page.id,
    kind: 'culture-tank',
    prefix: '',
    tags: { Temp: 'PLC9/temp_t102' },
  });
  const bad = [null, 'PLC9/x', ['PLC9/x'], 7].map((tags) =>
    create('tessera-equipment', { page: page.id, kind: 'culture-tank', prefix: 'EQ6/T2', tags }),
  );
  await input(tg, {
    payload: { 'T1/Temp': 1, 'T1/O2': 2, 'T1/Level': 71, 'T1/Feed': true, 'T1/Run': true, other: 9 },
  });
  await input(plc, { payload: { temp_t101: 13.5, temp_t102: 14.5, run: true } });
  const ws = await client();
  const w = eqState(ws, eq.id);
  assert.deepEqual(w.props.tags, { Temp: 'PLC9/temp_t101', O2: 'EQ6/other' });
  assert.deepEqual(w.state, {
    tags: {
      'PLC9/temp_t101': { v: 13.5 },
      'EQ6/other': { v: 9 },
      'EQ6/T1/Level': { v: 71 },
      'EQ6/T1/Feed': { v: true },
    },
  });
  assert.deepEqual(eqState(ws, loose.id).props.tags, { Temp: 'PLC9/temp_t102' });
  assert.deepEqual(
    eqState(ws, loose.id).state,
    { tags: { 'PLC9/temp_t102': { v: 14.5 } } },
    'no prefix: only that one',
  );
  for (const b of bad) assert.deepEqual(eqState(ws, b.id).props.tags, {}, 'not an object: no explicit tags');
  // a new value on an explicit tag reaches the card under that tag
  await input(plc, { payload: { temp_t101: 14 } });
  const next = await ws.next((m) => m.t === 'state' && m.id === eq.id && m.state.tags['PLC9/temp_t101']?.v === 14);
  assert.equal(next.state.tags['EQ6/T1/Temp'], undefined);
  ws.close();
  drop(eq, loose, ...bad, tg, plc);
});

test('equipment (S1): a pump command uses the Run tag when it is set, else <prefix>/Run; a pump with neither refuses', async () => {
  const mapped = create('tessera-equipment', {
    page: page.id,
    kind: 'pump',
    prefix: 'EQ8/P1',
    tags: { Run: 'PLC1/P101_Run' },
  });
  const noPrefix = create('tessera-equipment', {
    page: page.id,
    kind: 'pump',
    prefix: '',
    tags: { Run: 'PLC1/P102_Run' },
  });
  const named = create('tessera-equipment', {
    page: page.id,
    kind: 'pump',
    prefix: 'EQ8/P3',
    topic: 'pump3',
    tags: { Run: 'PLC1/P103_Run' },
  });
  const speedOnly = create('tessera-equipment', { page: page.id, kind: 'pump', prefix: '', tags: { Speed: 'PLC1/S' } });
  const ws = await client();
  for (const n of [mapped, noPrefix, named, speedOnly]) ws.sendEvent(n.id, 'command', { action: 'start' });
  await sleep(250);
  const c = ws.clientId;
  assert.deepEqual(mapped.sent, [
    { payload: { item: 'EQ8/P1', action: 'start', value: true }, topic: 'PLC1/P101_Run', _client: { id: c } },
  ]);
  assert.deepEqual(noPrefix.sent, [
    { payload: { item: 'PLC1/P102_Run', action: 'start', value: true }, topic: 'PLC1/P102_Run', _client: { id: c } },
  ]);
  assert.deepEqual(named.sent, [
    { payload: { item: 'EQ8/P3', action: 'start', value: true }, topic: 'pump3', _client: { id: c } },
  ]);
  assert.deepEqual(speedOnly.sent, []);
  assert.match(speedOnly.warnings[0], /command refused/);
  ws.close();
  drop(mapped, noPrefix, named, speedOnly);
});

test('equipment: theme is classic (colour) unless it is isa101, so nodes saved without it render classic', async () => {
  const mk = (c) => create('tessera-equipment', { page: page.id, kind: 'culture-tank', prefix: 'EQ5/T1', ...c });
  const nodes5 = [mk({}), mk({ theme: 'classic' }), mk({ theme: 'isa101' }), mk({ theme: 'neon' }), mk({ theme: 7 })];
  const ws = await client();
  assert.deepEqual(
    nodes5.map((n) => eqState(ws, n.id).props.theme),
    ['classic', 'classic', 'isa101', 'classic', 'classic'],
  );
  ws.close();
  drop(...nodes5);
});

test('equipment: the tags it follows are the signals of the UI table, for each kind', async () => {
  const { KINDS } = await import('../ui/src/lib/equipment.js');
  const tg = create('tessera-tags', { name: 'EQ3' });
  for (const [kind, def] of Object.entries(KINDS)) {
    const eq = create('tessera-equipment', { page: page.id, kind, prefix: `EQ3/${kind}` });
    const all = { ...Object.fromEntries(Object.keys(def.signals).map((k) => [`${kind}/${k}`, 1])), [`${kind}/Zzz`]: 1 };
    await input(tg, { payload: all });
    const ws = await client();
    assert.deepEqual(
      Object.keys(eqState(ws, eq.id).state.tags)
        .map((t) => t.split('/')[2])
        .sort(),
      Object.keys(def.signals).sort(),
      kind,
    );
    ws.close();
    drop(eq);
  }
  drop(tg);
});

test('equipment: a pump command goes out as { item, action, value } from the action alone; a tank has none', async () => {
  const pump = create('tessera-equipment', { page: page.id, kind: 'pump', prefix: 'EQ4/P101' });
  const named = create('tessera-equipment', { page: page.id, kind: 'pump', prefix: 'EQ4/P102', topic: 'pump2' });
  const tank = create('tessera-equipment', { page: page.id, kind: 'culture-tank', prefix: 'EQ4/T101' });
  const bare = create('tessera-equipment', { page: page.id, kind: 'pump', prefix: '' });
  const ws = await client();
  ws.sendEvent(pump.id, 'command', { action: 'start', value: false }); // the browser's value is not used
  ws.sendEvent(pump.id, 'command', { action: 'stop' });
  ws.sendEvent(named.id, 'command', { action: 'start' });
  for (const bad of [{ action: 'toggle' }, { action: '' }, {}, { action: { x: 1 } }, null, 'start'])
    ws.sendEvent(pump.id, 'command', bad);
  ws.sendEvent(pump.id, 'click', { action: 'start' });
  ws.sendEvent(tank.id, 'command', { action: 'start' });
  ws.sendEvent(bare.id, 'command', { action: 'start' });
  await sleep(250);
  assert.deepEqual(pump.sent, [
    {
      payload: { item: 'EQ4/P101', action: 'start', value: true },
      topic: 'EQ4/P101/Run',
      _client: { id: ws.clientId },
    },
    {
      payload: { item: 'EQ4/P101', action: 'stop', value: false },
      topic: 'EQ4/P101/Run',
      _client: { id: ws.clientId },
    },
  ]);
  assert.deepEqual(named.sent, [
    { payload: { item: 'EQ4/P102', action: 'start', value: true }, topic: 'pump2', _client: { id: ws.clientId } },
  ]);
  assert.deepEqual([tank.sent, bare.sent], [[], []]);
  assert.match(tank.warnings[0], /command refused/);
  assert.equal(pump.warnings.length, 6, 'each refused command is logged');
  ws.close();
  drop(pump, named, tank, bare);
});

// ------------------------------------------------------------------ equipment (S2): templates, symbol, user signals
test('equipment (S2): a template expands to its signals, symbol and commands; saved nodes keep their props', async () => {
  const tg = create('tessera-tags', { name: 'EQ10' });
  const blower = create('tessera-equipment', { page: page.id, kind: 'blower', prefix: 'EQ10/B1', topic: 'blower1' });
  const pump = create('tessera-equipment', {
    page: page.id,
    kind: 'pump',
    prefix: 'EQ10/P1',
    limits: { Speed: { hi: 90 } },
  });
  const valve = create('tessera-equipment', { page: page.id, kind: 'valve', prefix: 'EQ10/V1', symbol: 'valve' });
  const bogus = create('tessera-equipment', { page: page.id, kind: 'valve', prefix: 'EQ10/V2', symbol: 'nope' });
  await input(tg, {
    payload: { 'B1/Run': true, 'B1/Pressure': 410, 'B1/Speed': 60, 'B1/Current': 22, 'B1/O2': 1, 'V1/Open': true },
  });
  const ws = await client();
  assert.deepEqual(Object.keys(eqState(ws, blower.id).state.tags).sort(), [
    'EQ10/B1/Current',
    'EQ10/B1/Pressure',
    'EQ10/B1/Run',
    'EQ10/B1/Speed',
  ]);
  assert.equal(eqState(ws, blower.id).props.kind, 'blower');
  // a saved node (tank or pump, with limits) has the props it always had: nothing is added when nothing is customised
  assert.deepEqual(eqState(ws, pump.id).props, {
    label: '',
    kind: 'pump',
    prefix: 'EQ10/P1',
    tags: {},
    limits: { Speed: { hi: 90 } },
    theme: 'classic',
  });
  assert.equal(eqState(ws, valve.id).props.symbol, 'valve', 'a library equipment symbol replaces the default');
  assert.equal('symbol' in eqState(ws, bogus.id).props, false, 'an unknown symbol is the template default');
  assert.deepEqual(Object.keys(eqState(ws, valve.id).state.tags), ['EQ10/V1/Open']);
  // Start and Stop belong to the signal with the command role: pump and blower have one, a valve has none
  ws.sendEvent(blower.id, 'command', { action: 'start' });
  ws.sendEvent(valve.id, 'command', { action: 'start' });
  await sleep(250);
  assert.deepEqual(blower.sent, [
    { payload: { item: 'EQ10/B1', action: 'start', value: true }, topic: 'blower1', _client: { id: ws.clientId } },
  ]);
  assert.deepEqual(valve.sent, []);
  assert.match(valve.warnings[0], /command refused/);
  ws.close();
  drop(blower, pump, valve, bogus, tg);
});

test('equipment (S2): user signals replace the template; each has its tag, the prefix fills the rest', async () => {
  const tg = create('tessera-tags', { name: 'EQ11' });
  const plc = create('tessera-tags', { name: 'PLC11' });
  const signals = [
    { key: 'Salinity', label: 'Salinity', unit: 'ppt', type: 'number', min: 0, max: 40, hi: 35, hihi: 38, dec: 1 },
    { key: 'Pump', label: 'Pump', type: 'bool', texts: ['Off', 'On'], role: 'command' },
    { key: 'Trip', label: 'Trip', type: 'bool', texts: ['OK', 'Tripped'], fault: true },
  ];
  const eq = create('tessera-equipment', {
    page: page.id,
    kind: 'custom',
    prefix: 'EQ11/X1',
    signals,
    tags: { Salinity: 'PLC11/sal', Level: 'PLC11/level' }, // Level is not one of the signals
  });
  await input(tg, { payload: { 'X1/Salinity': 1, 'X1/Pump': true, 'X1/Trip': false, 'X1/O2': 5 } });
  await input(plc, { payload: { sal: 31.5, level: 4 } });
  const ws = await client();
  const w = eqState(ws, eq.id);
  assert.deepEqual(w.props.signals, [
    { key: 'Salinity', label: 'Salinity', unit: 'ppt', dec: 1, min: 0, max: 40, hi: 35, hihi: 38 },
    { key: 'Pump', label: 'Pump', bool: true, texts: ['Off', 'On'], role: 'command' },
    { key: 'Trip', label: 'Trip', bool: true, texts: ['OK', 'Tripped'], fault: true },
  ]);
  assert.deepEqual(w.props.tags, { Salinity: 'PLC11/sal' });
  assert.deepEqual(w.state, {
    tags: { 'PLC11/sal': { v: 31.5 }, 'EQ11/X1/Pump': { v: true }, 'EQ11/X1/Trip': { v: false } },
  });
  ws.sendEvent(eq.id, 'command', { action: 'stop' });
  await sleep(250);
  assert.deepEqual(eq.sent, [
    { payload: { item: 'EQ11/X1', action: 'stop', value: false }, topic: 'EQ11/X1/Pump', _client: { id: ws.clientId } },
  ]);
  ws.close();
  drop(eq, tg, plc);
});

test('equipment (S2): invalid user signals are dropped one by one, never crash and never reach the card', async () => {
  const good = { key: 'Temp', label: 'Temp', unit: '°C', min: 0, max: 30, lo: 5, hi: 25 };
  const bad = [
    { ...good, key: 'Temp' }, // duplicate of the first
    { ...good, key: 'Inv', lo: 20, hi: 10 }, // limits out of order
    { ...good, key: 'Rng', min: 10, max: 10 }, // empty scale
    { ...good, key: 'Num', max: '30' }, // not a number
    { ...good, key: 'Band', band: [9, 3] },
    { ...good, key: 'bad key' },
    { ...good, key: '__proto__' },
    { ...good, key: 'Lab', label: 5 },
    { ...good, key: 'Txt', type: 'bool', texts: ['x'] },
    { ...good, key: 'Typ', type: 'float' },
    { ...good, key: 'Run', type: 'bool', texts: ['Off', 'On'], role: 'boss' }, // unknown role: only the role is dropped
    null,
    'x',
    7,
  ];
  const eq = create('tessera-equipment', { page: page.id, kind: 'custom', prefix: 'EQ12/X', signals: [good, ...bad] });
  const many = create('tessera-equipment', {
    page: page.id,
    kind: 'custom',
    prefix: 'EQ12/Y',
    signals: Array.from({ length: 40 }, (_, i) => ({ key: `S${i}`, label: `S${i}` })),
  });
  const none = [null, 'x', {}, 5, [{ nope: 1 }]].map((signals) =>
    create('tessera-equipment', { page: page.id, kind: 'tank', prefix: 'EQ12/Z', signals }),
  );
  const ws = await client();
  assert.deepEqual(
    eqState(ws, eq.id).props.signals.map((s) => s.key),
    ['Temp', 'Run'],
  );
  assert.equal('role' in eqState(ws, eq.id).props.signals[1], false);
  assert.equal(eqState(ws, many.id).props.signals.length, 16, 'at most 16 signals');
  for (const n of none)
    assert.equal('signals' in eqState(ws, n.id).props, false, 'nothing valid: the template applies');
  ws.close();
  drop(eq, many, ...none);
});

// ------------------------------------------------------------------ equipment (S3): general templates + aquaculture extras
test('equipment (S3): a generic tank follows Level, Temp and Pressure, a compressor starts and stops, a culture tank keeps O2', async () => {
  const tg = create('tessera-tags', { name: 'EQ13' });
  const tank = create('tessera-equipment', { page: page.id, kind: 'tank', prefix: 'EQ13/T1' });
  const comp = create('tessera-equipment', { page: page.id, kind: 'compressor', prefix: 'EQ13/C1', topic: 'comp1' });
  const hx = create('tessera-equipment', { page: page.id, kind: 'heat-exchanger', prefix: 'EQ13/H1' });
  const cult = create('tessera-equipment', { page: page.id, kind: 'culture-tank', prefix: 'EQ13/T1' });
  await input(tg, {
    payload: { 'T1/Level': 60, 'T1/Temp': 40, 'T1/Pressure': 2.5, 'T1/O2': 9, 'C1/Pressure': 7, 'H1/TempIn': 90 },
  });
  const ws = await client();
  assert.deepEqual(eqState(ws, tank.id).state.tags, {
    'EQ13/T1/Level': { v: 60 },
    'EQ13/T1/Temp': { v: 40 },
    'EQ13/T1/Pressure': { v: 2.5 },
  });
  assert.deepEqual(eqState(ws, cult.id).state.tags, {
    'EQ13/T1/O2': { v: 9 },
    'EQ13/T1/Temp': { v: 40 },
    'EQ13/T1/Level': { v: 60 },
  });
  assert.deepEqual(eqState(ws, comp.id).state.tags, { 'EQ13/C1/Pressure': { v: 7 } });
  assert.deepEqual(eqState(ws, hx.id).state.tags, { 'EQ13/H1/TempIn': { v: 90 } });
  assert.equal(eqState(ws, comp.id).props.kind, 'compressor');
  ws.sendEvent(comp.id, 'command', { action: 'start' });
  ws.sendEvent(tank.id, 'command', { action: 'start' });
  ws.sendEvent(hx.id, 'command', { action: 'start' });
  await sleep(250);
  assert.deepEqual(comp.sent, [
    { payload: { item: 'EQ13/C1', action: 'start', value: true }, topic: 'comp1', _client: { id: ws.clientId } },
  ]);
  assert.deepEqual([tank.sent, hx.sent], [[], []], 'a tank and a heat exchanger have no command');
  ws.close();
  drop(tank, comp, hx, cult, tg);
});

// ------------------------------------------------------------------ context persistence (#83)
test('persistence (#83): a widget restores its last state after a restart and flushes it on close', async () => {
  const cfg = { id: 'persist-stat', page: page.id, label: 'Saved' };
  let n = create('tessera-stat', cfg);
  await input(n, { payload: 42.5 });
  await input(n, { payload: 43 });
  assert.equal(contextStore(cfg.id).writes, 0, 'nothing written inside the throttle window');
  await closeNode(n); // the pending write must not be lost
  assert.equal(contextStore(cfg.id).data.get('state').value, 43);
  n = create('tessera-stat', cfg); // same id and store: a restarted runtime
  const ws = await client();
  assert.equal(eqState(ws, cfg.id).state.value, 43);
  ws.close();
  drop(n);
});

test('persistence (#83): chart points are restored after a restart', async () => {
  const cfg = { id: 'persist-chart', page: page.id, label: 'Trend', maxPoints: '5' };
  let n = create('tessera-chart', cfg);
  await input(n, { payload: 1, topic: 'a', timestamp: 1000 });
  await input(n, { payload: 2, topic: 'a', timestamp: 2000 });
  await closeNode(n);
  n = create('tessera-chart', cfg);
  const ws = await client();
  assert.deepEqual(eqState(ws, cfg.id).state.points, [
    [1000, 'a', 1],
    [2000, 'a', 2],
  ]);
  ws.close();
  drop(n);
});

test('persistence (#83): per-client messages are never written to the context store', async () => {
  const cfg = { id: 'persist-private', page: page.id, label: 'Private' };
  const n = create('tessera-stat', cfg);
  await input(n, { payload: 7, _client: { id: 'c1' } });
  await closeNode(n);
  assert.deepEqual([...contextStore(cfg.id).data.keys()], []);
  const again = create('tessera-stat', cfg);
  const ws = await client();
  assert.equal(eqState(ws, cfg.id).state.value, null);
  ws.close();
  drop(again);
});

test("persistence (#83): persist:'no' neither restores nor writes, and does not clear the stored value", async () => {
  const cfg = { id: 'persist-no', page: page.id, label: 'No', persist: 'no' };
  contextStore(cfg.id).data.set('state', { value: 99 }); // kept from when it was on
  const n = create('tessera-stat', cfg);
  const ws = await client();
  assert.equal(eqState(ws, cfg.id).state.value, null, 'not restored');
  await input(n, { payload: 1 });
  await closeNode(n);
  assert.equal(contextStore(cfg.id).writes, 0);
  assert.deepEqual(contextStore(cfg.id).data.get('state'), { value: 99 }, 'not cleared either');
  ws.close();
});

test('persistence (#83): persistDefault:false on the base disables keeping by default and persist:yes overrides it', async () => {
  rebase({ title: 'Test', path: 'tessera', nav: 'sidebar', persistDefault: false });
  const off = { id: 'persist-default-off', page: page.id, label: 'Off' };
  const on = { id: 'persist-yes', page: page.id, label: 'On', persist: 'yes' };
  try {
    const a = create('tessera-stat', off);
    const b = create('tessera-stat', on);
    await input(a, { payload: 1 });
    await input(b, { payload: 2 });
    await closeNode(a);
    await closeNode(b);
    assert.equal(contextStore(off.id).writes, 0, 'the default is off');
    assert.equal(contextStore(on.id).data.get('state').value, 2);
    contextStore(off.id).data.set('state', { value: 5 }); // left by a run with persistence on
    const a2 = create('tessera-stat', off);
    const b2 = create('tessera-stat', on);
    const ws = await client();
    assert.equal(eqState(ws, off.id).state.value, null, 'default off: not restored');
    assert.equal(eqState(ws, on.id).state.value, 2, 'persist:yes overrides the default');
    ws.close();
    drop(a2, b2);
  } finally {
    rebase({ title: 'Test', path: 'tessera', nav: 'sidebar' }); // back to the default (keep)
  }
});

test('persistence (#83): a burst of updates writes once per 5000 ms window, with the latest state', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const cfg = { id: 'persist-throttle', page: page.id, label: 'Throttle' };
  const n = create('tessera-stat', cfg);
  for (const v of [1, 2, 3]) await input(n, { payload: v });
  assert.equal(contextStore(cfg.id).writes, 0, 'nothing written inside the window');
  t.mock.timers.tick(4999);
  assert.equal(contextStore(cfg.id).writes, 0);
  t.mock.timers.tick(1);
  assert.equal(contextStore(cfg.id).writes, 1);
  assert.equal(contextStore(cfg.id).data.get('state').value, 3);
  await input(n, { payload: 4 }); // the window starts again after a write
  t.mock.timers.tick(5000);
  assert.equal(contextStore(cfg.id).writes, 2);
  assert.equal(contextStore(cfg.id).data.get('state').value, 4);
  drop(n);
});

test('persistence (#83): a corrupt or non-object stored value is ignored', async () => {
  const cfg = { id: 'persist-corrupt', page: page.id, label: 'Corrupt' };
  for (const bad of ['nope', 42, null]) {
    contextStore(cfg.id).data.set('state', bad);
    const n = create('tessera-stat', cfg);
    const ws = await client();
    assert.equal(eqState(ws, cfg.id).state.value, null, `ignored: ${JSON.stringify(bad)}`);
    ws.close();
    await closeNode(n);
  }
  nodes.delete(cfg.id);
});

test('persistence (#83): a password input with persist on stores only the null state', async () => {
  const cfg = { id: 'persist-password', page: page.id, label: 'PIN', mode: 'password', persist: 'yes' };
  const n = create('tessera-input', cfg);
  await input(n, { payload: 'hunter2' });
  await input(n, { payload: 'hunter3', _client: { id: 'c1' } });
  await closeNode(n);
  assert.deepEqual(contextStore(cfg.id).data.get('state'), { value: null });
  assert.equal(JSON.stringify([...contextStore(cfg.id).data]).includes('hunter'), false);
});

test('form: a password goes to the flow and nowhere else: not from a submit, a pre-fill, msg.ui or an older state', async () => {
  const id = 'form-password';
  const pin = (type) => ({ key: 'pin', type, required: true, value: 'hunter1' });
  const cfg = { id, page: page.id, label: 'Unlock', persist: 'yes', fields: [{ key: 'user' }, pin('password')] };
  // what the node kept while `pin` was a text field
  contextStore(id).data.set('state', { value: { user: 'ana', pin: 'hunter0' } });
  const form = create('tessera-form', cfg);
  await sleep(300);
  const ws = await client();
  const other = await client();
  assert.deepEqual(eqState(ws, id).state.value, { user: 'ana' });
  await input(form, { payload: { user: 'eva', pin: 'hunter2' } });
  await input(form, { payload: { pin: 'hunter2' } });
  ws.sendEvent(id, 'submit', { user: 'eva', pin: 'hunter3' });
  await sleep(60);
  assert.deepEqual(form.sent.at(-1).payload, { user: 'eva', pin: 'hunter3' });
  // the fields from the flow: a text field with a pre-fill turns into a password
  await input(form, { ui: { fields: [{ key: 'user' }, { key: 'code', type: 'text' }], disabled: true } });
  await input(form, { payload: { user: 'eva', code: '1234' } });
  await input(form, { ui: { fields: [{ key: 'user' }, { key: 'code', type: 'password', value: 'hunter4' }] } });
  await sleep(60);
  const now = await client();
  assert.deepEqual(eqState(now, id).state.value, { user: 'eva' }, 'the pre-fill it had as a text field is gone');
  now.close();
  await input(form, { ui: { fields: [pin('password')] }, _client: { id: ws.inbox[0].client?.id ?? 'nobody' } });
  await input(form, { ui: { fields: 'nope' } }); // not a list: ignored, the next pre-fill still works
  await input(form, { payload: { user: 'leo', code: 'hunter5' } });
  await sleep(60);
  const late = await client();
  const w = eqState(late, id);
  assert.deepEqual(w.state.value, { user: 'leo' });
  assert.deepEqual(
    [w.props.disabled, w.props.fields.map((f) => [f.key, f.type, f.value])],
    [
      true,
      [
        ['user', 'text', ''],
        ['code', 'password', ''],
      ],
    ],
  );
  for (const c of [ws, other, late]) {
    assert.equal(JSON.stringify(c.inbox).includes('hunter'), false);
    c.close();
  }
  await closeNode(form);
  assert.deepEqual(contextStore(id).data.get('state'), { value: { user: 'leo' } });
  nodes.delete(id);
});

test('persistence (#83): a per-client chart append is not written (receive path)', async () => {
  const cfg = { id: 'persist-chart-private', page: page.id, label: 'Trend', maxPoints: '5' };
  const n = create('tessera-chart', cfg);
  await input(n, { payload: 1, topic: 'a', timestamp: 100, _client: { id: 'c1' } });
  await closeNode(n);
  assert.deepEqual([...contextStore(cfg.id).data.keys()], []);
});

test('persistence (#83): a context set failure during the close flush surfaces via done', async () => {
  const cfg = { id: 'persist-flush-error', page: page.id, label: 'Flush error' };
  const n = create('tessera-stat', cfg);
  await input(n, { payload: 1 });
  contextStore(cfg.id).setErr = new Error('store boom'); // the store refuses the pending write
  const err = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the close handler never called done')), 2000);
    n.emit('close', false, (e) => {
      clearTimeout(timer);
      resolve(e);
    });
  });
  assert.equal(err && err.message, 'store boom');
  nodes.delete(cfg.id);
});

test('persistence (#83): persistDefault as a hand-edited string "false" disables keeping', async () => {
  rebase({ title: 'Test', path: 'tessera', nav: 'sidebar', persistDefault: 'false' });
  const cfg = { id: 'persist-default-string', page: page.id, label: 'String default' };
  try {
    const n = create('tessera-stat', cfg);
    await input(n, { payload: 1 });
    await closeNode(n);
    assert.equal(contextStore(cfg.id).writes, 0);
  } finally {
    rebase({ title: 'Test', path: 'tessera', nav: 'sidebar' }); // back to the default (keep)
  }
});

// ------------------------------------------------------------------ #230: persistence hardening
const closeRemoved = (n) => new Promise((resolve) => n.emit('close', true, resolve));

test('persistence (#230): a deleted node writes nothing on close; a disabled one keeps its pending state', async () => {
  const gone = create('tessera-stat', { id: 'persist-deleted', page: page.id, label: 'Gone' });
  const off = create('tessera-stat', { id: 'persist-disabled', page: page.id, label: 'Off' });
  await input(gone, { payload: 1 });
  await input(off, { payload: 2 });
  nodes.delete(gone.id); // Node-RED says `removed` for both, only this one left the flows
  await closeRemoved(gone);
  await closeRemoved(off);
  assert.equal(contextStore(gone.id).writes, 0);
  assert.equal(contextStore(off.id).data.get('state').value, 2);
  nodes.delete(off.id);
});

test('persistence (#230): an alarm rules node that is deleted writes nothing on close either', async () => {
  for (const [id, writes] of [
    ['rules-deleted', 0],
    ['rules-disabled', 1],
  ]) {
    contextStore(id).data.set('state', { active: [{ id: 'no-rule', severity: 'major' }], history: [] }); // cleared at start: a pending write
    const n = create('tessera-alarm-rules', { id, persist: 'yes', rules: [{ tag: 'R/X', when: '>', limit: 1 }] });
    if (!writes) nodes.delete(id);
    await closeRemoved(n);
    assert.equal(contextStore(id).writes, writes, id);
    nodes.delete(id);
  }
});

test('persistence (#230): a stored state of the wrong shape is ignored, one from an older version is completed', async () => {
  const restored = async (type, id, saved) => {
    contextStore(id).data.set('state', saved);
    const n = create(type, { id, page: page.id, label: id });
    const ws = await client();
    const { state } = eqState(ws, id);
    ws.close();
    await closeNode(n);
    nodes.delete(id);
    return state;
  };
  assert.deepEqual(await restored('tessera-chart', 'shape-chart', { points: 'x' }), { points: [] });
  assert.deepEqual(await restored('tessera-chart', 'shape-list', [1, 2]), { points: [] });
  assert.equal((await restored('tessera-stat', 'shape-map', new Map())).value, null);
  assert.deepEqual(await restored('tessera-table', 'shape-table', { rows: {}, ids: [] }), {
    rows: [],
    ids: [],
    seq: 0,
  });
  assert.deepEqual(await restored('tessera-table', 'shape-old', { rows: [{ a: 1 }], ids: [1] }), {
    rows: [{ a: 1 }],
    ids: [1],
    seq: 0,
  });
  assert.deepEqual(await restored('tessera-embed', 'shape-embed', { src: 'javascript:alert(1)' }), { src: '' });
  assert.deepEqual(await restored('tessera-embed', 'shape-url', { src: 'http://plant/' }), { src: 'http://plant/' });
  const foreign = require('node:vm').runInNewContext('({ value: 5 })'); // made in a function node
  assert.equal((await restored('tessera-stat', 'shape-vm', foreign)).value, 5);
});

test('persistence (#230): a message without data writes nothing', async () => {
  const cfg = { id: 'persist-props', page: page.id, label: 'Props' };
  const n = create('tessera-stat', cfg);
  const b = create('tessera-button', { id: 'persist-button', page: page.id, label: 'Go' });
  await input(n, { ui: { label: 'New' } });
  await input(b, { payload: 1 });
  await closeNode(n);
  await closeNode(b);
  assert.deepEqual([contextStore(cfg.id).writes, contextStore(b.id).writes], [0, 0]);
  nodes.delete(cfg.id);
  nodes.delete(b.id);
});

test('persistence (#230): close without a callback still writes the pending state', async () => {
  const n = create('tessera-stat', { id: 'persist-no-done', page: page.id, label: 'No done' });
  await input(n, { payload: 9 });
  n.emit('close', false);
  assert.equal(contextStore(n.id).data.get('state').value, 9);
  nodes.delete(n.id);
});

// ------------------------------------------------------------------ who may open the socket, and how much it may send
test('WebSocket: a page of another site is refused, the dashboard and non-browsers are not', async () => {
  const open = (headers) =>
    new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/tessera/ws?v=2`, { headers });
      sockets.add(ws);
      ws.on('error', () => {});
      ws.on('unexpected-response', (_req, res) => (res.resume(), resolve(res.statusCode)));
      ws.on('open', () => (ws.close(), resolve('open')));
    });
  assert.equal(await open({}), 'open');
  assert.equal(await open({ origin: `http://127.0.0.1:${port}` }), 'open');
  assert.equal(await open({ origin: 'http://evil.example' }), 403);
  assert.equal(await open({ origin: 'null' }), 403);
  assert.equal(await open({ origin: 'https://hmi.plant', 'x-forwarded-host': 'hmi.plant' }), 'open');
});

test('originAllowed: hosts without ports, IPv6 and the allowedOrigins setting', () => {
  const { originAllowed } = require('../nodes/lib/access');
  const ok = (origin, host, allowedOrigins) =>
    originAllowed({ headers: { origin, host } }, allowedOrigins && { tessera: { allowedOrigins } });
  assert.ok(ok('http://plant:8080', 'plant'), 'a proxy that drops the port');
  assert.ok(ok('http://PLANT', 'plant:1880'));
  assert.ok(ok('http://[::1]:1880', '[::1]:1880'));
  assert.ok(!ok('http://plant.evil.example', 'plant'));
  assert.ok(!ok('http://hmi.plant', '127.0.0.1:1880'));
  assert.ok(!ok('http://hmi.plant', undefined));
  assert.ok(ok('http://hmi.plant', '127.0.0.1:1880', ['http://hmi.plant/']));
  assert.ok(!ok('https://hmi.plant', '127.0.0.1:1880', ['http://hmi.plant']), 'a listed origin is exact');
  assert.ok(ok('http://any', '127.0.0.1', '*'));
});

test('WebSocket: a message over the limit disconnects that browser only', async () => {
  const [a, b] = [await client(), await client()];
  const closed = new Promise((r) => a.on('close', r));
  a.on('error', () => {});
  a.send('x'.repeat(5 * 1024 * 1024 + 1));
  assert.equal(await closed, 1009);
  assert.equal(b.readyState, WebSocket.OPEN);
  b.close();
});

// #89: state timeline. State = { points: [[ts, series, state], ...] } by timestamp (like the chart's points),
// bounded by maxChanges; a single message appends (the `append` message), an array replaces the series it names.
test('state timeline (#89): props default to run/idle/stop/fault, a 8 h window and 2000 changes; configured states are cleaned', async () => {
  const defaults = create('tessera-state-timeline', { page: page.id, label: 'Shift' });
  const custom = create('tessera-state-timeline', {
    page: page.id,
    label: 'Custom',
    window: '3600',
    maxChanges: '50',
    states: [{ value: 'up', label: 'Up', color: 'purple' }, { label: 'no value' }],
  });
  await sleep(300);
  const ws = await client();
  const d = eqState(ws, defaults.id);
  assert.equal(d.type, 'state-timeline');
  assert.deepEqual(d.state, { points: [] });
  assert.equal(d.props.label, 'Shift');
  assert.equal(d.props.window, 28800);
  assert.equal(d.props.maxChanges, 2000);
  assert.deepEqual(
    d.props.states.map((s) => [s.value, s.color]),
    [
      ['run', 'success'],
      ['idle', 'warning'],
      ['stop', 'neutral'],
      ['fault', 'danger'],
    ],
  );
  const c = eqState(ws, custom.id).props;
  assert.deepEqual([c.window, c.maxChanges], [3600, 50]);
  assert.deepEqual(c.states, [{ value: 'up', label: 'Up', color: 'neutral', icon: '', blink: false }]);
  ws.close();
  drop(defaults, custom);
});

test('state timeline (#89): a message appends a change at msg.timestamp or now, ordered by time, and is broadcast as `append`', async () => {
  const tl = create('tessera-state-timeline', { page: page.id, label: 'Append' });
  await sleep(300);
  const live = await client();
  const stored = async () => {
    const ws = await client();
    const pts = eqState(ws, tl.id).state.points;
    ws.close();
    return pts;
  };
  const before = Date.now();
  await input(tl, { topic: 'line 1', payload: 'run' }); // no timestamp: now
  const [[ts, series, state]] = await stored();
  assert.ok(ts >= before && ts <= Date.now());
  assert.deepEqual([series, state], ['line 1', 'run']);
  assert.deepEqual((await live.next((m) => m.t === 'append' && m.id === tl.id)).points, [[ts, 'line 1', 'run']]);

  await input(tl, { topic: 'line 1', payload: 'stop', timestamp: ts + 20000 });
  await input(tl, { topic: 'line 1', payload: 'fault', timestamp: ts + 10000 }); // late: goes between
  await input(tl, { topic: 'line 2', payload: 'run', timestamp: ts + 10000 }); // equal timestamps keep arrival order
  assert.deepEqual(await stored(), [
    [ts, 'line 1', 'run'],
    [ts + 10000, 'line 1', 'fault'],
    [ts + 10000, 'line 2', 'run'],
    [ts + 20000, 'line 1', 'stop'],
  ]);

  // the state is text: numbers and booleans are kept as their text; a series without topic is `value`
  await input(tl, { payload: 3, timestamp: ts + 30000 });
  await input(tl, { payload: true, topic: 'line 3', timestamp: ts + 30000 });
  assert.deepEqual((await stored()).slice(-2), [
    [ts + 30000, 'value', '3'],
    [ts + 30000, 'line 3', 'true'],
  ]);
  live.close();
  drop(tl);
});

test('state timeline (#89): the same state again, a missing state and an unknown state', async () => {
  const tl = create('tessera-state-timeline', { page: page.id, label: 'Rules' });
  await sleep(300);
  const stored = async () => {
    const ws = await client();
    const pts = eqState(ws, tl.id).state.points;
    ws.close();
    return pts;
  };
  const live = await client();
  await input(tl, { topic: 'a', payload: 'run', timestamp: 1000 });
  await input(tl, { topic: 'a', payload: 'run', timestamp: 2000 }); // no change: not stored, not sent
  await input(tl, { topic: 'b', payload: 'run', timestamp: 2000 }); // another series: a change
  for (const payload of [null, undefined, '', '  ', {}]) await input(tl, { topic: 'a', payload, timestamp: 3000 });
  await input(tl, { topic: 'a', payload: 'banana', timestamp: 4000 }); // not in `states`: kept as it came
  assert.deepEqual(await stored(), [
    [1000, 'a', 'run'],
    [2000, 'b', 'run'],
    [4000, 'a', 'banana'],
  ]);
  assert.equal(live.inbox.filter((m) => m.t === 'append' && m.id === tl.id).length, 3);
  live.close();
  drop(tl);
});

test('state timeline (#89): an array replaces the series it names; [] clears; a per-client message is not stored', async () => {
  const tl = create('tessera-state-timeline', { page: page.id, label: 'History' });
  await sleep(300);
  const stored = async () => {
    const ws = await client();
    const pts = eqState(ws, tl.id).state.points;
    ws.close();
    return pts;
  };
  const live = await client();
  await input(tl, { topic: 'a', payload: 'run', timestamp: 500 });
  await input(tl, { topic: 'b', payload: 'stop', timestamp: 600 });
  // history: message-shaped items (topic falls back to msg.topic); out of order; bad items skipped
  await input(tl, {
    topic: 'a',
    payload: [
      { payload: 'fault', timestamp: 3000 },
      { topic: 'a', payload: 'run', timestamp: 1000 },
      { topic: 'a', payload: 'stop', timestamp: 2000 },
      { topic: 'a', payload: null, timestamp: 2500 },
      'nope',
      null,
    ],
  });
  assert.deepEqual(await stored(), [
    [600, 'b', 'stop'], // another series is left alone
    [1000, 'a', 'run'],
    [2000, 'a', 'stop'],
    [3000, 'a', 'fault'],
  ]);
  const st = await live.next((m) => m.t === 'state' && m.id === tl.id);
  assert.equal(st.state.points.length, 4);

  // an array with nothing usable changes nothing
  await input(tl, { payload: [{ payload: null }, 7] });
  assert.equal((await stored()).length, 4);

  // per client: delivered to that browser only, never stored
  await input(tl, { topic: 'a', payload: 'idle', timestamp: 9000, _client: { id: live.clientId } });
  assert.deepEqual((await live.next((m) => m.t === 'append' && m.points[0][2] === 'idle')).points, [
    [9000, 'a', 'idle'],
  ]);
  assert.equal((await stored()).length, 4);

  await input(tl, { payload: [] });
  assert.deepEqual(await stored(), []);
  live.close();
  drop(tl);
});

test('state timeline (#89): bounded by maxChanges, oldest first', async () => {
  const tl = create('tessera-state-timeline', { page: page.id, label: 'Bound', maxChanges: '3' });
  await sleep(300);
  const stored = async () => {
    const ws = await client();
    const pts = eqState(ws, tl.id).state.points;
    ws.close();
    return pts.map((p) => p[0]);
  };
  for (const [i, s] of ['run', 'stop', 'run', 'stop', 'run'].entries())
    await input(tl, { topic: 'a', payload: s, timestamp: 10 * (i + 1) });
  assert.deepEqual(await stored(), [30, 40, 50]);
  await input(tl, { topic: 'a', payload: 'fault', timestamp: 5 }); // older than everything while full: dropped
  assert.deepEqual(await stored(), [30, 40, 50]);
  await input(tl, { topic: 'a', payload: 'fault', timestamp: 45 });
  assert.deepEqual(await stored(), [40, 45, 50]);
  // a history longer than the bound keeps the newest
  await input(tl, {
    topic: 'a',
    payload: ['run', 'stop', 'run', 'stop'].map((payload, i) => ({ payload, timestamp: i + 1 })),
  });
  assert.deepEqual(await stored(), [2, 3, 4]);
  drop(tl);
});

test('state timeline (#89): a busy machine never pushes out the last change of a quiet one', async () => {
  const tl = create('tessera-state-timeline', { page: page.id, label: 'Quiet', maxChanges: '3' });
  await sleep(300);
  await input(tl, { topic: 'quiet', payload: 'run', timestamp: 1 }); // running the whole shift: one change
  for (const [i, s] of ['run', 'stop', 'run', 'stop'].entries())
    await input(tl, { topic: 'busy', payload: s, timestamp: 10 * (i + 1) });
  const ws = await client();
  const pts = eqState(ws, tl.id).state.points;
  ws.close();
  // the quiet machine's change is the state it is in now: kept; the busy one's oldest go first
  assert.deepEqual(
    pts.map((p) => [p[0], p[1]]),
    [
      [1, 'quiet'],
      [30, 'busy'],
      [40, 'busy'],
    ],
  );
  // a history load is bounded the same way
  await input(tl, {
    topic: 'busy',
    payload: ['run', 'stop', 'run', 'stop'].map((payload, i) => ({ payload, timestamp: 100 + i })),
  });
  const ws2 = await client();
  assert.deepEqual(
    eqState(ws2, tl.id).state.points.map((p) => [p[0], p[1]]),
    [
      [1, 'quiet'],
      [102, 'busy'],
      [103, 'busy'],
    ],
  );
  ws2.close();
  drop(tl);
});

test('state timeline (#89): two changes of one machine at the same time: a click sends the later one, the band the browser draws', async () => {
  const tl = create('tessera-state-timeline', { page: page.id, label: 'Same ts' });
  await sleep(300);
  await input(tl, {
    topic: 'line 1',
    payload: [
      { payload: 'run', timestamp: 1000 },
      { payload: 'fault', timestamp: 1000 },
      { payload: 'stop', timestamp: 3000 },
    ],
  });
  const ws = await client();
  ws.sendEvent(tl.id, 'select', { series: 'line 1', from: 1000 });
  await sleep(50);
  ws.close();
  assert.deepEqual(tl.sent.at(-1).payload, { series: 'line 1', state: 'fault', from: 1000, to: 3000 });
  drop(tl);
});

test('state timeline (#89): a click sends { series, state, from, to } built from the stored history', async () => {
  const tl = create('tessera-state-timeline', { page: page.id, label: 'Click', topic: 'tl' });
  await sleep(300);
  await input(tl, { topic: 'line 1', payload: 'run', timestamp: 1000 });
  await input(tl, { topic: 'line 1', payload: 'stop', timestamp: 4000 });
  await input(tl, { topic: 'line 2', payload: 'fault', timestamp: 2000 });
  const ws = await client();
  const click = async (value) => {
    ws.sendEvent(tl.id, 'select', value);
    await sleep(50);
  };

  await click({ series: 'line 1', from: 1000 });
  assert.deepEqual(tl.sent.at(-1).payload, { series: 'line 1', state: 'run', from: 1000, to: 4000 });
  assert.equal(tl.sent.at(-1).topic, 'tl');
  assert.deepEqual(tl.sent.at(-1)._client, { id: ws.clientId });
  await click({ series: 'line 1', from: 4000, state: 'forged', to: 1 }); // the last band is still open; only the ids count
  assert.deepEqual(tl.sent.at(-1).payload, { series: 'line 1', state: 'stop', from: 4000, to: null });
  await click({ series: 'line 2', from: 2000 });
  assert.deepEqual(tl.sent.at(-1).payload, { series: 'line 2', state: 'fault', from: 2000, to: null });

  // nothing the server does not have
  const n = tl.sent.length;
  await click({ series: 'line 2', from: 1000 }); // that change is line 1's
  await click({ series: 'line 9', from: 1000 });
  await click({ series: 'line 1', from: 1234 });
  await click({ series: 'line 1' });
  await click({ series: 'line 1', from: '1000' }); // a number, as the server sent it
  await click({ series: 'line 1', from: null });
  await click('line 1');
  await click(null);
  assert.equal(tl.sent.length, n);
  ws.close();
  drop(tl);
});

test('state timeline (#89): changes are restored after a restart', async () => {
  const cfg = { id: 'persist-timeline', page: page.id, label: 'Shift' };
  let n = create('tessera-state-timeline', cfg);
  await input(n, { topic: 'a', payload: 'run', timestamp: 1000 });
  await input(n, { topic: 'a', payload: 'stop', timestamp: 2000 });
  await closeNode(n);
  n = create('tessera-state-timeline', cfg);
  const ws = await client();
  assert.deepEqual(eqState(ws, cfg.id).state.points, [
    [1000, 'a', 'run'],
    [2000, 'a', 'stop'],
  ]);
  ws.close();
  drop(n);
});
