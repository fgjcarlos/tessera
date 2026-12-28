'use strict';
// #462 the update mode of tessera-table: a message changes the rows with its keys. Through the node's input, the stored
// state and what a real browser socket gets.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');

const types = {};
let server;
let port;
let hub;
let seq = 0;
const settings = { httpNodeRoot: '/' };
function fakeRED() {
  return {
    settings,
    server,
    httpNode: { use() {}, get() {} },
    httpAdmin: { get() {}, post() {} },
    auth: { needsPermission: () => (_q, _s, n) => n() },
    log: { warn() {} },
    util: { cloneMessage: (m) => structuredClone(m) },
    nodes: {
      registerType: (name, ctor) => (types[name] = ctor),
      getNode: () => undefined,
      createNode(node, config) {
        EventEmitter.call(node);
        for (const k of ['on', 'emit', 'once', 'removeAllListeners', 'listeners']) node[k] = EventEmitter.prototype[k];
        node.id = config.id;
        node.sent = [];
        node.send = (m) => node.sent.push(m);
        node.status = (st) => (node.shown = st);
        node.warn = (w) => (node.warnings ||= []).push(String(w));
        node.error = (e) => {
          throw e;
        };
      },
    },
  };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (cond, ms = 1500) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout waiting for a condition');
    await sleep(10);
  }
};

const ROWS = () => [
  { sku: 'A1', qty: 5, motor: { temp: 40, rpm: 900 } },
  { sku: 'B2', qty: 7 },
  { sku: 'C3', qty: 9 },
];
/** A table in update mode, fed ROWS(). */
function table(config = {}, rows = ROWS()) {
  const t = new types['tessera-table']({
    id: `tu${++seq}`,
    page: 'tup',
    columns: [{ key: 'sku' }, { key: 'qty', editable: true, editType: 'number' }],
    rowKey: 'sku',
    mode: 'update',
    ...config,
  });
  if (rows) hub.widgets.get(t.id).receive({ payload: rows, ui: { mode: 'replace' } });
  if (rows) hub.widgets.get(t.id).receive({ ui: { mode: config.mode ?? 'update' } });
  return t;
}
/** Sends a message to the node; answers the error of its `done`, or undefined. */
const send = (t, msg) => {
  let failed;
  t.emit('input', msg, t.send, (err) => (failed = err));
  return failed;
};
const state = (t) => hub.widgets.get(t.id).state;
const rowsOf = (t) => state(t).rows.map((r) => `${r.sku}:${r.qty}`);
const states = (ws, t) => ws.got.filter((m) => m.t === 'state' && m.id === t.id);

const sockets = new Set();
const connect = (user) =>
  new Promise((resolve) => {
    const headers = user ? { 'x-test-user': JSON.stringify(user) } : {};
    const ws = new WebSocket(`ws://127.0.0.1:${port}/tessera/ws?v=2`, { headers });
    sockets.add(ws);
    ws.on('error', () => {});
    ws.got = []; // everything but the init
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.t !== 'init') ws.got.push(m);
      else ws.init = m;
      if (m.t === 'init' && m.clientId && !ws.clientId) {
        ws.clientId = m.clientId;
        resolve(ws);
      }
    });
  });
// Sends an event and waits until the hub handled it: the same socket's next `export` is answered after it.
async function fire(ws, t, event, value) {
  const k = t.sent.length;
  ws.send(JSON.stringify({ t: 'event', id: t.id, event, value }));
  ws.send(JSON.stringify({ t: 'event', id: t.id, event: 'export', value: { count: 0 } }));
  await waitFor(() => t.sent.length > k);
}
before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  new types['tessera-base']({ id: 'base', title: 'Test', path: 'tessera', nav: 'sidebar' });
  new types['tessera-page']({ id: 'tup', base: 'base', title: 'Rows', path: 'rows', order: 0 });
  settings.tessera = { auth: (req) => (req.headers['x-test-user'] ? JSON.parse(req.headers['x-test-user']) : null) };
  await sleep(300);
});
after(() => {
  for (const ws of sockets) ws.terminate();
  server.closeAllConnections();
  return new Promise((r) => server.close(r));
});

test('a row changes in place, keeps what the message does not have and its server id; a new key goes last', () => {
  const t = table();
  const ids = [...state(t).ids];
  assert.equal(send(t, { payload: { sku: 'B2', qty: 8 } }), undefined);
  assert.deepEqual(state(t).rows[1], { sku: 'B2', qty: 8 });
  send(t, {
    payload: [
      { sku: 'A1', note: 'x' },
      { sku: 'D4', qty: 1 },
    ],
  });
  assert.deepEqual(rowsOf(t), ['A1:5', 'B2:8', 'C3:9', 'D4:1']);
  assert.deepEqual(state(t).rows[0], { sku: 'A1', qty: 5, note: 'x', motor: { temp: 40, rpm: 900 } });
  assert.deepEqual(state(t).ids.slice(0, 3), ids);
  assert.ok(!ids.includes(state(t).ids[3]));
});

test('an empty table takes its first rows, and the same new key twice in a message is one row', () => {
  const t = table({}, null);
  send(t, { payload: [{ sku: 'A1', qty: 1 }, { sku: 'A1', qty: 2 }, { sku: 'B2' }] });
  assert.deepEqual(rowsOf(t), ['A1:2', 'B2:undefined']);
});

test('_remove takes rows out, also one added by the same message; an unknown key does nothing; it is never stored', () => {
  const t = table();
  send(t, {
    payload: [
      { sku: 'B2', _remove: true },
      { sku: 'zz', _remove: true },
      { sku: 'A1', qty: 6, _remove: false },
    ],
  });
  assert.deepEqual(rowsOf(t), ['A1:6', 'C3:9']);
  assert.ok(!('_remove' in state(t).rows[0]));
  send(t, {
    payload: [
      { sku: 'N', qty: 1 },
      { sku: 'N', _remove: true },
    ],
  });
  assert.deepEqual(rowsOf(t), ['A1:6', 'C3:9']);
  send(t, {
    payload: [
      { sku: 'A1', _remove: true },
      { sku: 'A1', qty: 0 },
    ],
  });
  assert.deepEqual(rowsOf(t), ['C3:9', 'A1:0'], 'taken out and added again: a new row');
  assert.equal(state(t).ids.length, 2);
});

test('nested values: an object replaces, "motor.temp" changes one value; the message object is not changed', () => {
  const first = ROWS();
  const t = table({}, first);
  send(t, { payload: { sku: 'A1', 'motor.temp': 61 } });
  assert.deepEqual(state(t).rows[0].motor, { temp: 61, rpm: 900 });
  assert.equal(first[0].motor.temp, 40, 'the object of the earlier message is as it was');
  send(t, { payload: { sku: 'A1', motor: { temp: 1 } } });
  assert.deepEqual(state(t).rows[0].motor, { temp: 1 });
  send(t, { payload: { sku: 'A1', 'No.': 3 } });
  assert.equal(state(t).rows[0]['No.'], 3, 'a name with a dot that is not a path stays a name');
  send(t, { payload: JSON.parse('{"sku":"A1","__proto__":{"bad":1},"motor.__proto__.bad":1}') });
  assert.equal({}.bad, undefined);
  assert.equal(state(t).rows[0].bad, undefined);
});

test('the key can be a number, a text or a nested value', () => {
  const t = table({}, [
    { sku: 7, qty: 1 },
    { sku: 0, qty: 2 },
  ]);
  send(t, {
    payload: [
      { sku: '7', qty: 3 },
      { sku: 0, qty: 4 },
    ],
  });
  assert.deepEqual(rowsOf(t), ['7:3', '0:4']);
  const n = table({ rowKey: 'id.code' }, [{ id: { code: 'x' }, qty: 1 }]);
  send(n, { payload: { id: { code: 'x' }, qty: 2 } });
  assert.deepEqual(state(n).rows, [{ id: { code: 'x' }, qty: 2 }]);
});

test('all or nothing: an error reaches the flow and the table does not change', () => {
  const t = table();
  const before = JSON.stringify(state(t));
  const good = { sku: 'A1', qty: 99 };
  for (const [payload, why] of [
    [[good, { qty: 1 }], /a row has no "sku"/],
    [[good, { sku: '', qty: 1 }], /a row has no "sku"/],
    [[good, 'x'], /a list of rows/],
    ['x', /a list of rows/],
    [null, /a list of rows/],
  ]) {
    assert.match(String(send(t, { payload })?.message), why);
    assert.equal(JSON.stringify(state(t)), before);
  }
  const twice = table({}, [
    { sku: 'A1', qty: 1 },
    { sku: 'A1', qty: 2 },
    { sku: 'B2', qty: 3 },
  ]);
  assert.match(
    send(twice, {
      payload: [
        { sku: 'B2', qty: 0 },
        { sku: 'A1', qty: 0 },
      ],
    }).message,
    /several rows have the sku "A1"/,
  );
  assert.deepEqual(rowsOf(twice), ['A1:1', 'A1:2', 'B2:3']);
  assert.equal(send(twice, { payload: { sku: 'B2', qty: 0 } }), undefined, 'the rows with their own key still change');
});

test('without a Row key the node says so and changes nothing', () => {
  const t = table({ rowKey: ' ' });
  assert.match(t.shown.text, /no row key/);
  assert.match(send(t, { payload: { sku: 'A1', qty: 1 } }).message, /needs a Row key/);
  assert.deepEqual(rowsOf(t), ['A1:5', 'B2:7', 'C3:9']);
  assert.equal(table().shown, undefined);
});

test('[] clears in update mode too, and msg.ui.mode switches to it and back', () => {
  const t = table({ mode: 'replace' });
  send(t, { payload: { sku: 'A1', qty: 0 }, ui: { mode: 'update' } });
  assert.deepEqual(rowsOf(t), ['A1:0', 'B2:7', 'C3:9']);
  send(t, { payload: { sku: 'B2', qty: 0 } });
  assert.deepEqual(rowsOf(t), ['A1:0', 'B2:0', 'C3:9'], 'it stays for the later messages');
  send(t, { payload: [] });
  assert.deepEqual(state(t).rows, []);
  send(t, { payload: [{ sku: 'Z', qty: 1 }], ui: { mode: 'replace' } });
  assert.deepEqual(rowsOf(t), ['Z:1']);
});

test('maxRows drops the oldest rows when a new key goes over it', () => {
  const t = table({ maxRows: 3 });
  send(t, {
    payload: [
      { sku: 'D4', qty: 1 },
      { sku: 'C3', qty: 0 },
    ],
  });
  assert.deepEqual(rowsOf(t), ['B2:7', 'C3:0', 'D4:1']);
  assert.equal(state(t).ids.length, 3);
});

test('a burst of changes reaches the browsers as one message with the whole table, and a late one gets it in init', async () => {
  const t = table();
  const ws = await connect();
  for (let i = 0; i < 50; i++) send(t, { payload: { sku: 'B2', qty: i } });
  await waitFor(() => states(ws, t).length);
  await sleep(150);
  assert.equal(states(ws, t).length, 1);
  assert.deepEqual(
    states(ws, t)[0].state.rows.map((r) => r.qty),
    [5, 49, 9],
  );
  assert.deepEqual(states(ws, t)[0].state.ids, state(t).ids);
  send(t, { payload: { sku: 'B2', qty: 50 } });
  const late = await connect();
  assert.equal(late.init.widgets.find((w) => w.id === t.id).state.rows[1].qty, 50);
});

test('with _client the change is for that browser only and is not stored', async () => {
  const t = table();
  const a = await connect();
  const b = await connect();
  send(t, { payload: { sku: 'C3', qty: 1 } }); // for everybody, still waiting to be sent
  send(t, {
    payload: [
      { sku: 'A1', qty: 0 },
      { sku: 'own', qty: 1 },
    ],
    _client: { id: a.clientId },
  });
  await waitFor(() => states(a, t).length === 2 && states(b, t).length === 1);
  await sleep(150);
  assert.deepEqual(
    states(a, t)
      .at(-1)
      .state.rows.map((r) => r.qty),
    [0, 7, 1, 1],
  );
  assert.equal(states(b, t).length, 1);
  assert.deepEqual(rowsOf(t), ['A1:5', 'B2:7', 'C3:1']);
  const own = states(a, t).at(-1).state.ids[3];
  send(t, { payload: { sku: 'D4', qty: 1 } });
  assert.notEqual(state(t).ids[3], own, 'the server never gives that id to another row');
});

test('an edit that waits for the flow stays on its row, and is dropped when the row is taken out', async () => {
  const t = table({ confirm: true });
  const ws = await connect();
  const results = () => ws.got.filter((m) => m.props?.editResult && m.id === t.id).map((m) => m.props.editResult);
  await fire(ws, t, 'edit', { id: state(t).ids[1], column: 'qty', value: '70' });
  send(t, {
    payload: [
      { sku: 'B2', note: 'n' },
      { sku: 'A1', qty: 0 },
    ],
  });
  await sleep(150);
  assert.deepEqual(results(), []);
  send(t, { payload: { row: 'B2', column: 'qty' }, edit: 'confirm' });
  assert.deepEqual(state(t).rows[1], { sku: 'B2', qty: 70, note: 'n' });
  await fire(ws, t, 'edit', { id: state(t).ids[2], column: 'qty', value: '1' });
  send(t, { payload: { sku: 'C3', _remove: true } });
  await waitFor(() => results().length === 2);
  assert.deepEqual([results()[1].status, results()[1].reason], ['rejected', 'The row is gone']);
});
