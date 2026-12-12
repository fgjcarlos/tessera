'use strict';
// #336 pending edits of tessera-table (confirm on): expiry (`confirmTimeout`), what a browser learns when it connects
// again, the node status and the timers, through the public interface: the `edit` event over a real WebSocket, the
// node's input/output, `node.status` and the per-client `props` answers. Spec: odd/tasks/editable-table.md (S17-S20).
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
        node.status = () => {};
        node.warn = (w) => (node.warnings ||= []).push(String(w));
        node.error = (e) => {
          throw e;
        };
      },
    },
  };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (cond, ms = 5000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout waiting for a condition');
    await sleep(10);
  }
};

const COLUMNS = [
  { key: 'sku', title: 'SKU' },
  { key: 'qty', format: 'number', editable: true, editType: 'number', min: 0, max: 100 },
];
const ROWS = () => [
  { sku: 'A1', qty: 5 },
  { sku: 'B2', qty: 7 },
];
const cfg = (config = {}) => ({
  id: `tp${++seq}`,
  page: 'tpp',
  topic: 'edits',
  columns: COLUMNS,
  rowKey: 'sku',
  confirm: true,
  ...config,
});
/** A table with an editable column, fed `rows`. `status` records every node.status() call. */
function table(config = {}, rows = ROWS()) {
  const t = new types['tessera-table'](cfg(config));
  t.statuses = [];
  t.status = (s) => t.statuses.push(s);
  t.emit('input', { payload: rows }, t.send, () => {});
  return t;
}
const widget = (t) => hub.widgets.get(t.id);
const state = (t) => widget(t).state;
const reply = (t, msg) =>
  new Promise((resolve, reject) => t.emit('input', msg, t.send, (e) => (e ? reject(e) : resolve())));
const close = (t) => new Promise((resolve) => t.emit('close', false, resolve));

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
const edit = (ws, t, i, column, value) => fire(ws, t, 'edit', { id: state(t).ids[i], column, value });
const props = (ws, t, key) =>
  ws.got.filter((m) => m.t === 'props' && m.id === t.id && key in m.props).map((m) => m.props[key]);
const results = (ws, t) => props(ws, t, 'editResult');
const lists = (ws, t) => props(ws, t, 'pendingCells');
const states = (ws, t) => ws.got.filter((m) => m.t === 'state' && m.id === t.id);
const edits = (t) => t.sent.filter((m) => m.payload && 'column' in m.payload);
/** The delays (ms) of the timers `fn` starts. */
async function delaysOf(fn) {
  const real = global.setTimeout;
  const delays = [];
  global.setTimeout = (f, ms, ...a) => (delays.push(ms), real(f, ms, ...a));
  try {
    await fn();
  } finally {
    global.setTimeout = real;
  }
  return delays;
}

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  new types['tessera-base']({ id: 'base', title: 'Test', path: 'tessera', nav: 'sidebar' });
  new types['tessera-page']({ id: 'tpp', base: 'base', title: 'Pending', path: 'pending', order: 0 });
  settings.tessera = { auth: (req) => (req.headers['x-test-user'] ? JSON.parse(req.headers['x-test-user']) : null) };
  await sleep(300);
});
after(() => {
  for (const ws of sockets) ws.terminate();
  server.closeAllConnections();
  return new Promise((r) => server.close(r));
});

test('S18: an edit the flow never answers expires: reverted, nothing stored, the editor alone hears why, once', async () => {
  const t = table({ confirmTimeout: 0.05 });
  const ws = await connect();
  const other = await connect();
  await edit(ws, t, 0, 'qty', 20);
  assert.equal(widget(t).pending.size, 1);
  await waitFor(() => results(ws, t).length);
  assert.deepEqual(results(ws, t), [
    { id: state(t).ids[0], column: 'qty', status: 'rejected', reason: 'The flow did not answer' },
  ]);
  assert.equal(widget(t).pending.size, 0, 'the entry is gone');
  assert.deepEqual(state(t).rows, ROWS(), 'nothing stored');
  assert.equal(edits(t).length, 1, 'the flow got the edit, nothing else');
  await sleep(100);
  assert.equal(results(other, t).length, 0, 'only the editor is told');
  assert.equal(states(other, t).length + states(ws, t).length, 0, 'no state change broadcast');
  assert.equal(results(ws, t).length, 1);
  // the cell can be edited again
  await edit(ws, t, 0, 'qty', 21);
  assert.equal(edits(t).length, 2);
});

test('S18: a confirm (or reject) after the expiry finds nothing waiting: ignored, nothing saved or emitted', async () => {
  const t = table({ confirmTimeout: 0.05 });
  const ws = await connect();
  await edit(ws, t, 0, 'qty', 20);
  await waitFor(() => results(ws, t).length);
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await reply(t, { edit: { action: 'reject', row: 'A1', column: 'qty', reason: 'late' } });
  await sleep(100);
  assert.deepEqual(state(t).rows, ROWS());
  assert.deepEqual(
    results(ws, t).map((r) => r.status),
    ['rejected'],
    'only the expiry answered',
  );
  assert.equal(edits(t).length, 1);
});

test('S18: a confirm in time cancels the expiry; a replaced edit starts its time again', async () => {
  const t = table({ confirmTimeout: 0.15 });
  const ws = await connect();
  await edit(ws, t, 0, 'qty', 20);
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await waitFor(() => results(ws, t).length);
  await sleep(250);
  assert.deepEqual(
    results(ws, t).map((r) => r.status),
    ['saved'],
    'no expiry after the answer',
  );
  assert.equal(state(t).rows[0].qty, 20);
  // the same browser edits the cell again before the time is up: the clock restarts, the first one does not cut it
  await edit(ws, t, 1, 'qty', 1);
  await sleep(100);
  await edit(ws, t, 1, 'qty', 2);
  await sleep(100);
  assert.equal(widget(t).pending.size, 1, '200 ms after the first edit, 100 after the second');
  await waitFor(() => results(ws, t).length === 2);
  assert.equal(results(ws, t)[1].status, 'rejected');
});

test('S18: confirmTimeout is seconds, 60 by default, 0 = never; a bad value is the default, a huge one is clamped', async () => {
  const ws = await connect();
  const delay = async (confirmTimeout) => {
    const t = table(confirmTimeout === undefined ? {} : { confirmTimeout });
    const d = await delaysOf(() => edit(ws, t, 0, 'qty', 9));
    assert.equal(widget(t).pending.size, 1);
    return d.filter((ms) => ms >= 1000);
  };
  assert.deepEqual(await delay(undefined), [60000], 'default');
  for (const bad of ['', 'abc', -5, '-1', null, NaN, {}, [], true])
    assert.deepEqual(await delay(bad), [60000], `default for ${JSON.stringify(bad)}`);
  assert.deepEqual(await delay('30'), [30000], 'a number in a string, as the editor stores it');
  assert.deepEqual(await delay(2.5), [2500]);
  assert.deepEqual(await delay(1e9), [86400000], 'clamped to a day');
  assert.deepEqual(await delay(0), [], '0: never');
  assert.deepEqual(await delay('0'), [], '"0": never');
  // never: it is still waiting long after, and the flow can answer
  const t = table({ confirmTimeout: 0 });
  await edit(ws, t, 0, 'qty', 9);
  await sleep(150);
  assert.equal(results(ws, t).length, 0);
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await waitFor(() => results(ws, t).length);
  assert.equal(results(ws, t)[0].status, 'saved');
});

test('S18: a browser that disconnects keeps its pending edits: the flow can still confirm, everyone gets the value', async () => {
  const t = table({ confirmTimeout: 0 });
  const ws = await connect();
  const other = await connect();
  await edit(ws, t, 0, 'qty', 33);
  ws.terminate();
  await waitFor(() => !hub.clients.has(ws.clientId));
  assert.equal(widget(t).pending.size, 1, 'kept');
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await waitFor(() => states(other, t).length);
  assert.equal(state(t).rows[0].qty, 33);
  assert.equal(states(other, t).at(-1).state.rows[0].qty, 33);
  assert.equal(widget(t).pending.size, 0);
  // and one nobody answers still expires with its browser gone: it does not fill the table for ever
  const u = table({ confirmTimeout: 0.05 });
  const gone = await connect();
  await edit(gone, u, 0, 'qty', 1);
  gone.terminate();
  await waitFor(() => !hub.clients.has(gone.clientId));
  await waitFor(() => widget(u).pending.size === 0);
});

test('S17: a browser is told which of its cells the server holds, when it connects and after a deploy; none when the server lost them', async () => {
  const t = table({ confirmTimeout: 0 });
  const ws = await connect();
  await waitFor(() => lists(ws, t).length === 1);
  assert.deepEqual(lists(ws, t)[0], [], 'a new browser waits for nothing');
  await edit(ws, t, 0, 'qty', 9);
  const late = await connect();
  await waitFor(() => lists(late, t).length === 1);
  assert.deepEqual(lists(late, t)[0], [], 'another browser’s edit is not listed for it');
  // any widget change makes the hub send `init` again, 250 ms later: the table still holds the edit, its browser is told
  table({ confirm: false });
  await waitFor(() => lists(ws, t).length === 2);
  assert.deepEqual(lists(ws, t)[1], [{ id: state(t).ids[0], column: 'qty' }]);
  // a deploy of the table: the new node knows nothing of the old one's pending edits (a restart is the same)
  await close(t);
  const next = new types['tessera-table'](cfg({ id: t.id, confirmTimeout: 0 }));
  await waitFor(() => lists(ws, t).length === 3);
  assert.deepEqual(lists(ws, t)[2], [], 'the markers of the browser are to be dropped');
  await close(next);
});

test('S17: the same user back on a new connection gets its waiting edits (and claims them: the answer reaches it); a stranger neither', async () => {
  const t = table({ confirmTimeout: 0 });
  const ana = { name: 'ana', roles: [] };
  const a1 = await connect(ana);
  await edit(a1, t, 0, 'qty', 20);
  const id = state(t).ids[0];
  a1.terminate();
  await waitFor(() => !hub.clients.has(a1.clientId));
  const a2 = await connect(ana);
  const bob = await connect({ name: 'bob', roles: [] });
  await waitFor(() => lists(a2, t).length && lists(bob, t).length);
  assert.deepEqual(lists(a2, t)[0], [{ id, column: 'qty', old: true }], 'offered, not yet its own');
  assert.deepEqual(lists(bob, t)[0], [], 'a different user is offered nothing');
  // bob claims it anyway: nothing changes hands
  await fire(bob, t, 'resume', { cells: [{ id, column: 'qty' }] });
  await waitFor(() => lists(bob, t).length === 2);
  assert.deepEqual(lists(bob, t)[1], []);
  // ana claims it: now it is hers
  await fire(a2, t, 'resume', { cells: [{ id, column: 'qty' }, { id: 'x' }, null, 7] });
  await waitFor(() => lists(a2, t).length === 2);
  assert.deepEqual(lists(a2, t)[1], [{ id, column: 'qty' }]);
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await waitFor(() => results(a2, t).length);
  assert.deepEqual(
    [results(a2, t)[0].status, results(a2, t)[0].id],
    ['saved', id],
    'the answer goes to the browser that claimed it',
  );
  assert.equal(results(bob, t).length, 0);
  // a claim for a cell that is waiting for a browser still connected changes nothing
  const live = await connect(ana);
  await edit(live, t, 1, 'qty', 3);
  const mine = await connect(ana);
  await fire(mine, t, 'resume', { cells: [{ id: state(t).ids[1], column: 'qty' }] });
  await waitFor(() => lists(mine, t).length === 2);
  assert.deepEqual(lists(mine, t)[1], []);
  assert.equal(widget(t).pending.values().next().value.clientId, live.clientId);
});

test('S19: the node status says how many edits wait: blue, yellow near the cap of 1000, cleared at 0', async () => {
  const t = table({ confirmTimeout: 0 });
  const ws = await connect();
  assert.deepEqual(t.statuses, [], 'nothing waits: no status at all');
  await edit(ws, t, 0, 'qty', 1);
  assert.deepEqual(t.statuses.at(-1), { fill: 'blue', shape: 'dot', text: '1 edit waiting' });
  await edit(ws, t, 1, 'qty', 2);
  assert.deepEqual(t.statuses.at(-1), { fill: 'blue', shape: 'dot', text: '2 edits waiting' });
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  assert.deepEqual(t.statuses.at(-1), { fill: 'blue', shape: 'dot', text: '1 edit waiting' });
  await reply(t, { edit: 'reject', payload: { row: 'B2', column: 'qty' } });
  assert.deepEqual(t.statuses.at(-1), {}, 'cleared at 0');
  // a row that left the table drops its edit: the status follows
  await edit(ws, t, 0, 'qty', 3);
  t.emit('input', { payload: [{ sku: 'Z', qty: 1 }] }, t.send, () => {});
  assert.deepEqual(t.statuses.at(-1), {});
  await close(t);

  const rows = Array.from({ length: 1000 }, (_, k) => ({ sku: `K${k}`, qty: 1 }));
  const many = table({ confirmTimeout: 0, maxRows: 2000 }, rows);
  const send = (i) =>
    ws.send(
      JSON.stringify({
        t: 'event',
        id: many.id,
        event: 'edit',
        value: { id: state(many).ids[i], column: 'qty', value: 2 },
      }),
    );
  for (let i = 0; i < 799; i++) send(i);
  await waitFor(() => widget(many).pending?.size === 799);
  assert.deepEqual(many.statuses.at(-1), { fill: 'blue', shape: 'dot', text: '799 edits waiting' });
  send(799);
  await waitFor(() => widget(many).pending?.size === 800);
  assert.equal(many.statuses.at(-1).fill, 'yellow', '80 % of the cap');
  assert.equal(many.statuses.at(-1).text, '800 edits waiting (max 1000)');
  for (let i = 800; i < 1000; i++) send(i);
  await waitFor(() => widget(many).pending?.size === 1000);
  assert.equal(many.statuses.at(-1).text, '1000 edits waiting (max 1000)');
  await close(many);
});

test('S19: an expiry lowers the status; at 0 it is cleared', async () => {
  const t = table({ confirmTimeout: 0.05 });
  const ws = await connect();
  await edit(ws, t, 0, 'qty', 1);
  assert.equal(t.statuses.at(-1).text, '1 edit waiting');
  await waitFor(() => results(ws, t).length);
  assert.deepEqual(t.statuses.at(-1), {});
});

test('S18: closing the node (a deploy) stops its timers: nobody hears an expiry after it, the status is left alone', async () => {
  const t = table({ confirmTimeout: 0.05 });
  const ws = await connect();
  await edit(ws, t, 0, 'qty', 1);
  const calls = t.statuses.length;
  await close(t);
  await sleep(200);
  assert.equal(results(ws, t).length, 0);
  assert.equal(t.statuses.length, calls);
});

test('S17/S18: with confirm off nothing is kept: no timer, no status, no list for the browser, same props', async () => {
  const off = table({ confirm: false, confirmTimeout: 0.05 });
  const plain = table({ confirm: false });
  const ws = await connect();
  const d = await delaysOf(() => edit(ws, off, 0, 'qty', 5));
  assert.deepEqual(
    d.filter((ms) => ms === 50),
    [],
    'no timer for the edit',
  );
  assert.deepEqual(off.statuses, []);
  assert.equal(widget(off).pending, undefined);
  assert.equal(state(off).rows[0].qty, 5, 'saved at once, as before');
  await sleep(150);
  assert.deepEqual(lists(ws, off), []);
  assert.deepEqual(widget(off).def.props, widget(plain).def.props, 'the option is not in the props bytes');
  // and with confirm on the option stays on the server too
  const on = table({ confirmTimeout: 5 });
  const on0 = table({});
  assert.deepEqual(widget(on).def.props, widget(on0).def.props);
  assert.ok(!('confirmTimeout' in widget(on).def.props));
  assert.ok(!JSON.stringify(ws.init).includes('confirmTimeout'));
});
