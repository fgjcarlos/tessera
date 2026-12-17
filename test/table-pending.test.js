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
// Sends an event and waits until the hub handled it: the same socket's next `export` is answered after it, so its output
// (`payload.what`) is the signal, whatever the event itself emitted.
const exported = (t) => t.sent.filter((m) => m.payload && 'what' in m.payload).length;
async function fire(ws, t, event, value) {
  const want = exported(t) + (event === 'export' ? 2 : 1);
  ws.send(JSON.stringify({ t: 'event', id: t.id, event, value }));
  ws.send(JSON.stringify({ t: 'event', id: t.id, event: 'export', value: { count: 0 } }));
  await waitFor(() => exported(t) >= want);
}
const edit = (ws, t, i, column, value, token) =>
  fire(ws, t, 'edit', { id: state(t).ids[i], column, value, ...(token && { token }) });
const TOKEN = 'Test_Token_For_Claims_01'; // #343: what a browser sends with its edit (a fake, readable value)
const answers = (ws, t) => props(ws, t, 'pendingResumed'); // the reply to `resume`
const props = (ws, t, key) =>
  ws.got.filter((m) => m.t === 'props' && m.id === t.id && key in m.props).map((m) => m.props[key]);
const results = (ws, t) => props(ws, t, 'editResult');
const lists = (ws, t) => props(ws, t, 'pendingCells');
const states = (ws, t) => ws.got.filter((m) => m.t === 'state' && m.id === t.id);
const edits = (t) => t.sent.filter((m) => m.payload && 'column' in m.payload);
const said = (t, what) => edits(t).filter((m) => m.edit === what);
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
  const t = table({ confirmTimeout: 0.4 });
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
  assert.deepEqual(
    edits(t).map((m) => m.edit),
    ['pending', 'expired'],
    'the flow got the edit, then was told it expired',
  );
  await sleep(100);
  assert.equal(results(other, t).length, 0, 'only the editor is told');
  assert.equal(states(other, t).length + states(ws, t).length, 0, 'no state change broadcast');
  assert.equal(results(ws, t).length, 1);
  // the cell can be edited again
  await edit(ws, t, 0, 'qty', 21);
  assert.equal(edits(t).length, 3);
});

test('S18: a confirm (or reject) after the expiry finds nothing waiting: ignored, nothing saved or emitted', async () => {
  const t = table({ confirmTimeout: 0.1 });
  const ws = await connect();
  await edit(ws, t, 0, 'qty', 20);
  await waitFor(() => results(ws, t).length);
  const sent = t.sent.length; // the edit and its expiry
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await reply(t, { edit: { action: 'reject', row: 'A1', column: 'qty', reason: 'late' } });
  await sleep(100);
  assert.deepEqual(state(t).rows, ROWS());
  assert.deepEqual(
    results(ws, t).map((r) => r.status),
    ['rejected'],
    'only the expiry answered',
  );
  assert.equal(t.sent.length, sent, 'a late answer emits nothing');
  assert.equal(said(t, 'expired').length, 1);
});

test('S18: a confirm in time cancels the expiry; a replaced edit starts its time again', async () => {
  const t = table({ confirmTimeout: 0.4 });
  const ws = await connect();
  await edit(ws, t, 0, 'qty', 20);
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await waitFor(() => results(ws, t).length);
  await sleep(700);
  assert.deepEqual(
    results(ws, t).map((r) => r.status),
    ['saved'],
    'no expiry after the answer',
  );
  assert.equal(said(t, 'expired').length, 0);
  assert.equal(state(t).rows[0].qty, 20);
  // the same browser edits the cell again before the time is up: the clock restarts, the first one does not cut it
  const u = table({ confirmTimeout: 1 });
  await edit(ws, u, 1, 'qty', 1); // t = 0
  await sleep(600);
  await edit(ws, u, 1, 'qty', 2); // t = 600: the first one would end at 1000, this one at 1600
  await sleep(600); // t = 1200
  assert.equal(widget(u).pending.size, 1, 'alive at 1200 ms: the first edit’s clock was replaced');
  assert.equal(results(ws, u).length, 0);
  await waitFor(() => results(ws, u).length === 1);
  assert.equal(results(ws, u)[0].status, 'rejected');
  assert.equal(said(u, 'expired').length, 1, 'one expiry for the two edits');
});

test('S18: confirmTimeout is seconds; a missing field and 0 are never; a field that is not a valid number is 60, a huge one is clamped', async () => {
  const ws = await connect();
  const delay = async (confirmTimeout) => {
    const t = table(confirmTimeout === undefined ? {} : { confirmTimeout });
    const d = await delaysOf(() => edit(ws, t, 0, 'qty', 9));
    assert.equal(widget(t).pending.size, 1);
    return d.filter((ms) => ms >= 1000);
  };
  assert.deepEqual(await delay(undefined), [], 'no field (a table made before the option): never');
  for (const bad of ['', 'abc', -5, '-1', null, NaN, {}, [], true])
    assert.deepEqual(await delay(bad), [60000], `default for ${JSON.stringify(bad)}`);
  assert.deepEqual(await delay('30'), [30000], 'a number in a string, as the editor stores it');
  assert.deepEqual(await delay(2.5), [2500]);
  assert.deepEqual(await delay(1e9), [86400000], 'clamped to a day');
  assert.deepEqual(await delay(0), [], '0: never');
  assert.deepEqual(await delay(60), [60000]);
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
  assert.deepEqual(
    lists(late, t)[0],
    [{ id: state(t).ids[0], column: 'qty', old: true }],
    'offered, not its own: on a dashboard without login every browser is the same user',
  );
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
  await edit(a1, t, 0, 'qty', 20, TOKEN);
  const id = state(t).ids[0];
  a1.terminate();
  await waitFor(() => !hub.clients.has(a1.clientId));
  const a2 = await connect(ana);
  const bob = await connect({ name: 'bob', roles: [] });
  await waitFor(() => lists(a2, t).length && lists(bob, t).length);
  assert.deepEqual(lists(a2, t)[0], [{ id, column: 'qty', old: true }], 'offered, not yet its own');
  assert.deepEqual(lists(bob, t)[0], [], 'a different user is offered nothing');
  // bob claims it anyway, even with the token: nothing changes hands
  await fire(bob, t, 'resume', { cells: [{ id, column: 'qty', token: TOKEN }] });
  await waitFor(() => answers(bob, t).length);
  assert.deepEqual(answers(bob, t)[0], []);
  // ana claims it with its token: now it is hers
  await fire(a2, t, 'resume', { cells: [{ id, column: 'qty', token: TOKEN }, { id: 'x' }, null, 7] });
  await waitFor(() => answers(a2, t).length);
  assert.deepEqual(answers(a2, t)[0], [{ id, column: 'qty' }]);
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await waitFor(() => results(a2, t).length);
  assert.deepEqual(
    [results(a2, t)[0].status, results(a2, t)[0].id],
    ['saved', id],
    'the answer goes to the browser that claimed it',
  );
  assert.equal(results(bob, t).length, 0);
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
  const t = table({ confirmTimeout: 0.5 });
  const ws = await connect();
  await edit(ws, t, 0, 'qty', 1);
  assert.equal(t.statuses.at(-1).text, '1 edit waiting');
  await waitFor(() => results(ws, t).length);
  assert.deepEqual(t.statuses.at(-1), {});
});

test('S18: closing the node (a deploy) stops its timers: nobody hears an expiry after it, the status is left alone', async () => {
  const t = table({ confirmTimeout: 0.3 });
  const ws = await connect();
  await edit(ws, t, 0, 'qty', 1);
  const calls = t.statuses.length;
  await close(t);
  await sleep(700);
  assert.equal(results(ws, t).length, 0);
  assert.equal(t.statuses.length, calls);
  assert.equal(said(t, 'expired').length, 0, 'the flow is not told either');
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

test('S17: confirm on but no editable column: the browser gets no list, as before', async () => {
  const ro = table({ columns: [{ key: 'sku', title: 'SKU' }] });
  const ws = await connect();
  await sleep(150);
  assert.deepEqual(lists(ws, ro), []);
});

test('S17: a browser that reconnects while the server still holds its old socket is offered its edit (old) and may claim it', async () => {
  const t = table({ confirmTimeout: 0 });
  const ana = { name: 'ana', roles: [] };
  const a1 = await connect(ana);
  await edit(a1, t, 0, 'qty', 20, TOKEN);
  const id = state(t).ids[0];
  const a2 = await connect(ana); // a1 is not closed: a half-open socket is held up to the heartbeat limit
  assert.ok(hub.clients.has(a1.clientId));
  await waitFor(() => lists(a2, t).length);
  assert.deepEqual(lists(a2, t)[0], [{ id, column: 'qty', old: true }], 'not freed: claimable');
  await fire(a2, t, 'resume', { cells: [{ id, column: 'qty', token: TOKEN }] });
  await waitFor(() => answers(a2, t).length);
  assert.deepEqual(answers(a2, t)[0], [{ id, column: 'qty' }]);
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await waitFor(() => results(a2, t).length);
  assert.deepEqual([results(a2, t)[0].status, results(a2, t)[0].id], ['saved', id]);
  assert.equal(results(a1, t).length, 0, 'the answer moved to the browser that claimed it');
  assert.equal(state(t).rows[0].qty, 20);
});

test("#343: a browser of the same user without the edit's token claims nothing: the answer stays with the editor", async () => {
  const t = table({ confirmTimeout: 0 });
  const a1 = await connect(); // anonymous: every browser is the same user
  const stranger = await connect();
  await edit(a1, t, 0, 'qty', 20, TOKEN);
  const id = state(t).ids[0];
  const tries = [
    { id, column: 'qty' },
    { id, column: 'qty', token: '' },
    { id, column: 'qty', token: TOKEN.slice(1) },
    { id, column: 'qty', token: TOKEN.toLowerCase() },
    { id, column: 'qty', token: [TOKEN] },
    { id, column: 'qty', token: { toString: () => TOKEN } },
  ];
  for (const c of tries) await fire(stranger, t, 'resume', { cells: [c] });
  await waitFor(() => answers(stranger, t).length === tries.length);
  assert.ok(
    answers(stranger, t).every((l) => l.length === 0),
    'every reply names nothing',
  );
  const [p] = widget(t).pending.values();
  assert.equal(p.clientId, a1.clientId, 'still the editor’s');
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await waitFor(() => results(a1, t).length);
  assert.equal(results(a1, t)[0].status, 'saved', 'the editor hears the answer');
  assert.equal(results(stranger, t).length, 0);
  assert.equal(state(t).rows[0].qty, 20);
});

test('#343: an edit without a valid token is kept and answered, but no other connection can claim it', async () => {
  for (const token of [undefined, 'short', 'x'.repeat(65), 'bad token with spaces!!', 42]) {
    const t = table({ confirmTimeout: 0 });
    const ana = { name: 'ana', roles: [] };
    const a1 = await connect(ana);
    await fire(a1, t, 'edit', { id: state(t).ids[0], column: 'qty', value: 20, token });
    assert.equal(said(t, 'pending').length, 1, 'the edit reaches the flow');
    const a2 = await connect(ana);
    await fire(a2, t, 'resume', { cells: [{ id: state(t).ids[0], column: 'qty', token }] });
    await waitFor(() => answers(a2, t).length);
    assert.deepEqual(answers(a2, t)[0], [], String(token));
    assert.equal([...widget(t).pending.values()][0].clientId, a1.clientId);
  }
});

test('#343: an edit the greet missed (in flight across an init) is in the reply to a later resume on the same socket', async () => {
  const t = table({ confirmTimeout: 0 });
  const a = await connect();
  await waitFor(() => lists(a, t).length);
  assert.deepEqual(lists(a, t)[0], [], 'the greet was built before the edit');
  await edit(a, t, 0, 'qty', 20, TOKEN);
  await fire(a, t, 'resume', { cells: [{ id: state(t).ids[0], column: 'qty', token: TOKEN }] });
  await waitFor(() => answers(a, t).length);
  assert.deepEqual(answers(a, t)[0], [{ id: state(t).ids[0], column: 'qty' }], 'held: not lost');
  assert.equal(lists(a, t).length, 1, 'the reply is not a greet');
});

test('S17: a crafted resume claims nothing, throws nothing and pollutes nothing', async () => {
  const t = table({ confirmTimeout: 0 });
  const ana = { name: 'ana', roles: [] };
  const a1 = await connect(ana);
  await edit(a1, t, 0, 'qty', 20, TOKEN); // claimable with the token: none of the crafted ones carries it
  const id = state(t).ids[0];
  const owner = [...widget(t).pending.values()][0].clientId;
  const a2 = await connect(ana);
  const many = Array.from({ length: 1500 }, () => ({ id: -1, column: 'x' }));
  many[1200] = { id, column: 'qty' }; // past the 1000 the server looks at
  const crafted = [
    null,
    'x',
    5,
    [],
    {},
    { cells: null },
    { cells: 'abc' },
    { cells: { length: 1, 0: { id, column: 'qty' } } },
    { cells: [null, 1, 'a', [], {}, { column: 'qty' }, { id }, { id: String(id), column: 'qty' }] },
    {
      cells: [
        { id: [id], column: ['qty'] },
        { id, column: { toString: 'qty' } },
        { id: null, column: null },
      ],
    },
    {
      cells: [
        { id: '__proto__', column: 'constructor' },
        { id: 1e999, column: 'qty' },
      ],
    },
    { cells: many },
  ];
  for (const v of crafted) await fire(a2, t, 'resume', v);
  // keys that would walk the prototype chain, as the JSON a browser could really send
  const raw =
    '{"cells":[{"__proto__":{"polluted":1},"id":"1","column":"qty"},{"constructor":{"prototype":{"polluted":2}}}]}';
  const k = t.sent.length;
  a2.send(`{"t":"event","id":"${t.id}","event":"resume","value":${raw}}`);
  a2.send(JSON.stringify({ t: 'event', id: t.id, event: 'export', value: { count: 0 } }));
  await waitFor(() => t.sent.length > k);
  assert.equal([...widget(t).pending.values()][0].clientId, owner, 'still the first browser’s');
  assert.equal(widget(t).pending.size, 1);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
  assert.ok(
    answers(a2, t).every((l) => l.length === 0),
    'every reply names nothing',
  );
  assert.equal(edits(t).length, 1);
});

test('S17: a greet that throws is reported on the node and never reaches the connection or the timer', async () => {
  const t = table({ confirmTimeout: 0 });
  const errors = [];
  t.error = (e) => errors.push(e.message);
  widget(t).greet = () => {
    throw new Error('boom');
  };
  const ws = await connect();
  await waitFor(() => errors.length);
  assert.equal(errors[0], 'boom');
  await fire(ws, t, 'export', { count: 0 }); // the connection works
  table({ confirm: false }); // a widget change: the hub sends init again, 250 ms later, and greets again
  const first = errors.length;
  await waitFor(() => errors.length > first); // once per connected browser
  assert.ok(errors.every((m) => m === 'boom'));
});

test('S18: timers are unref’d, cleared when an edit is replaced, answered or the node closes', async () => {
  const t = table({ confirmTimeout: 30 });
  const ws = await connect();
  const made = [];
  const cleared = new Set();
  const { setTimeout: set, clearTimeout: clear } = global;
  global.setTimeout = (f, ms, ...a) => {
    const h = set(f, ms, ...a);
    if (ms === 30000) made.push(h);
    return h;
  };
  global.clearTimeout = (h) => (cleared.add(h), clear(h));
  try {
    await edit(ws, t, 0, 'qty', 1);
    await edit(ws, t, 0, 'qty', 2); // the same browser replaces its edit
    assert.equal(made.length, 2);
    assert.ok(cleared.has(made[0]), 'the replaced edit’s timer is cleared');
    await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
    assert.ok(cleared.has(made[1]), 'the answered edit’s timer is cleared');
    await edit(ws, t, 1, 'qty', 3);
    assert.equal(made.length, 3);
    assert.ok(!cleared.has(made[2]));
    await close(t);
    assert.ok(cleared.has(made[2]), 'closing the node clears it');
  } finally {
    global.setTimeout = set;
    global.clearTimeout = clear;
  }
  assert.ok(
    made.every((h) => h.hasRef() === false),
    'a timer never keeps the process alive',
  );
});

test('S18: a positive confirmTimeout that rounds to 0 ms is 1 ms, not never; only 0 is never', async () => {
  const ws = await connect();
  const t = table({ confirmTimeout: 0.0001 });
  const d = await delaysOf(() => edit(ws, t, 0, 'qty', 9));
  assert.deepEqual(
    d.filter((ms) => ms === 1),
    [1],
  );
  await waitFor(() => results(ws, t).length);
  assert.equal(results(ws, t)[0].reason, 'The flow did not answer');
});

test('S17/#343: judgePending asks about the cells a greet leaves out or offers as old; only the reply to that frees them', async () => {
  const { judgePending } = await import('../ui/src/lib/table-edit.js');
  const cells = {
    '1:qty': { state: 'pending', value: 1, at: 1, token: 't1' }, // before the latest init, held
    '2:qty': { state: 'pending', value: 2, at: 1, token: 't2' }, // before it, not held: asked, then lost
    '3:qty': { state: 'pending', value: 3, at: 1, token: 't3' }, // before it, held by an old socket: claimed
    '4:qty': { state: 'pending', value: 4, at: 2, token: 't4' }, // made after the init the list belongs to
    '5:qty': { state: 'saved', at: 1 },
    '6:qty': { state: 'rejected', reason: 'x', at: 1 },
    '7:qty': { state: 'pending', value: 7, at: 1 }, // no token (never sent with one): asked without
  };
  const list = [
    { id: 1, column: 'qty' },
    { id: 3, column: 'qty', old: true },
  ];
  // a greet: nothing is lost yet, the server is asked about what it did not list as this browser's
  assert.deepEqual(judgePending(cells, list, 2, false), {
    lost: [],
    claim: [
      { id: 2, column: 'qty', token: 't2' },
      { id: 3, column: 'qty', token: 't3' },
      { id: 7, column: 'qty' },
    ],
    moved: [],
  });
  // the reply to that question: what it leaves out is lost; it never offers old cells
  assert.deepEqual(judgePending(cells, [{ id: 1, column: 'qty' }], 2, true), {
    lost: ['2:qty', '3:qty', '7:qty'],
    claim: [],
    moved: [],
  });
  assert.deepEqual(judgePending(cells, [{ id: 1, column: 'qty' }], 3, true).lost, ['2:qty', '3:qty', '4:qty', '7:qty']);
  assert.deepEqual(judgePending(cells, [], 2, true).lost, ['1:qty', '2:qty', '3:qty', '7:qty']);
  assert.deepEqual(judgePending({}, list, 2, true), { lost: [], claim: [], moved: [] });
  assert.deepEqual(judgePending(cells, null, 2, true).lost, ['1:qty', '2:qty', '3:qty', '7:qty'], 'no list is empty');
  assert.deepEqual(judgePending(cells, null, 2, false).lost, [], 'a greet never frees');
});

test('S18: an expiry tells the flow: one msg.edit "expired" with the shape of the pending output, even if the editor is gone', async () => {
  const t = table({ confirmTimeout: 0.4, topic: 'batch-edit' });
  const ws = await connect({ name: 'ana', roles: ['ops'] });
  await edit(ws, t, 1, 'qty', 42);
  const [pending] = said(t, 'pending');
  assert.deepEqual(pending.payload, { row: 'B2', column: 'qty', value: 42 });
  ws.terminate(); // the browser leaves: the expiry still has who it was
  await waitFor(() => !hub.clients.has(ws.clientId));
  await waitFor(() => said(t, 'expired').length);
  await sleep(600); // and it is said once
  const [expired] = said(t, 'expired');
  assert.equal(said(t, 'expired').length, 1);
  assert.deepEqual({ ...expired, edit: 'pending' }, pending, 'same payload, topic and _client; only msg.edit differs');
  assert.deepEqual(expired._client, { id: ws.clientId, user: { name: 'ana', roles: ['ops'] } });
  assert.equal(expired.topic, 'batch-edit');
  assert.deepEqual(state(t).rows, ROWS(), 'nothing stored');
});

test('S18: nothing is said about an edit that was confirmed, rejected, replaced or pruned', async () => {
  const t = table({ confirmTimeout: 0.3 });
  const ws = await connect();
  await edit(ws, t, 0, 'qty', 1);
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await edit(ws, t, 1, 'qty', 2);
  await reply(t, { edit: 'reject', payload: { row: 'B2', column: 'qty' } });
  await edit(ws, t, 0, 'qty', 3);
  await edit(ws, t, 0, 'qty', 4); // replaced by the same browser
  await reply(t, { edit: { action: 'reject', row: 'A1', column: 'qty' } });
  await edit(ws, t, 1, 'qty', 5);
  t.emit('input', { payload: [{ sku: 'Z', qty: 1 }] }, t.send, () => {}); // B2 is gone: pruned
  assert.equal(widget(t).pending.size, 0);
  await sleep(700);
  assert.equal(said(t, 'expired').length, 0);
  assert.equal(said(t, 'pending').length, 5);
});

test('S18: a table without the confirmTimeout field (made before the option) keeps waiting for ever, as before', async () => {
  const ws = await connect();
  const t = table({}); // no confirmTimeout key at all
  assert.ok(!('confirmTimeout' in cfg()));
  const d = await delaysOf(() => edit(ws, t, 0, 'qty', 7));
  assert.deepEqual(
    d.filter((ms) => ms >= 1000),
    [],
    'no timer',
  );
  await sleep(300);
  assert.equal(widget(t).pending.size, 1);
  assert.equal(results(ws, t).length, 0);
  assert.equal(said(t, 'expired').length, 0);
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await waitFor(() => results(ws, t).length);
  assert.equal(results(ws, t)[0].status, 'saved');
  assert.equal(state(t).rows[0].qty, 7);
});

test('S18: the editor offers 60 s to a new node and shows 0 for one saved before the option', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../nodes/data.html'), 'utf8');
  assert.match(html, /confirmTimeout: \{ value: 60 \}/, 'a new table starts with 60');
  assert.match(
    html,
    /this\.confirmTimeout === undefined\) \$\('#node-input-confirmTimeout'\)\.val\(0\)/,
    'an old one shows 0',
  );
});

test('#371: a browser offline while the rows were replaced gets its edit back under the new row id, with the ids it had', async () => {
  const { judgePending } = await import('../ui/src/lib/table-edit.js');
  const t = table({ confirmTimeout: 0 });
  const ana = { name: 'ana', roles: [] };
  const a1 = await connect(ana);
  await edit(a1, t, 0, 'qty', 20, TOKEN);
  const oldId = state(t).ids[0];
  a1.terminate(); // never gets the pendingMoved of the refresh below
  await waitFor(() => !hub.clients.has(a1.clientId));
  await reply(t, { payload: ROWS() }); // new ids, A1 kept by its rowKey
  const newId = state(t).ids[0];
  assert.notEqual(newId, oldId);
  const a2 = await connect(ana);
  await waitFor(() => lists(a2, t).length);
  assert.deepEqual(lists(a2, t)[0], [{ id: newId, column: 'qty', old: true, from: [oldId] }]);
  // the browser still keys its cell by the old id: moved and claimed, not lost
  const cells = { [`${oldId}:qty`]: { state: 'pending', value: 20, at: 1, token: TOKEN } };
  assert.deepEqual(judgePending(cells, lists(a2, t)[0], 2, false), {
    lost: [],
    claim: [{ id: newId, column: 'qty', token: TOKEN }],
    moved: [{ from: `${oldId}:qty`, to: `${newId}:qty` }],
  });
  await fire(a2, t, 'resume', { cells: [{ id: newId, column: 'qty', token: TOKEN }] });
  await waitFor(() => answers(a2, t).length);
  assert.deepEqual(answers(a2, t)[0], [{ id: newId, column: 'qty', from: [oldId] }]);
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await waitFor(() => results(a2, t).length);
  assert.deepEqual([results(a2, t)[0].status, results(a2, t)[0].id], ['saved', newId], 'the confirm reaches it');
  assert.equal(state(t).rows[0].qty, 20);
});

test('#371: an edit keeps at most the last 10 ids it had; one never moved has no `from`', async () => {
  const t = table({ confirmTimeout: 0 });
  const a = await connect();
  await edit(a, t, 0, 'qty', 20);
  await waitFor(() => results(a, t).length === 0 && edits(t).length === 1);
  const had = [state(t).ids[0]];
  for (let i = 0; i < 12; i++) {
    await reply(t, { payload: ROWS() });
    had.push(state(t).ids[0]);
  }
  const b = await connect();
  await waitFor(() => lists(b, t).length);
  assert.deepEqual(lists(b, t)[0], [{ id: had.at(-1), column: 'qty', old: true, from: had.slice(-11, -1) }]);
  const t2 = table({ confirmTimeout: 0 });
  await edit(a, t2, 0, 'qty', 9);
  const c = await connect();
  await waitFor(() => lists(c, t2).length);
  assert.deepEqual(lists(c, t2)[0], [{ id: state(t2).ids[0], column: 'qty', old: true }]);
});

test("#343/#371: settlePending moves a cell to its row's new id and frees a lost one, in place; a greet frees nothing", async () => {
  const { settlePending, newToken } = await import('../ui/src/lib/table-edit.js');
  const cells = {
    '1:qty': { state: 'pending', value: 1, at: 1, token: 'a' },
    '2:qty': { state: 'pending', value: 2, at: 1, token: 'b' },
  };
  const list = [{ id: 9, column: 'qty', from: [1] }];
  assert.deepEqual(settlePending(cells, list, 2, false), { lost: [], claim: [{ id: 2, column: 'qty', token: 'b' }] });
  assert.deepEqual(Object.keys(cells), ['2:qty', '9:qty'], 'moved, the other still pending');
  assert.equal(cells['2:qty'].state, 'pending');
  assert.deepEqual(settlePending(cells, [{ id: 9, column: 'qty' }], 2, true), { lost: ['2:qty'], claim: [] });
  assert.deepEqual(cells['2:qty'], { state: 'rejected', reason: 'The edit was lost' });
  assert.deepEqual(cells['9:qty'], { state: 'pending', value: 1, at: 1, token: 'a' });
  const t = newToken();
  assert.match(t, /^[0-9a-f]{32}$/, 'a token the server accepts');
  assert.notEqual(newToken(), t);
});

const everything = (...wss) => JSON.stringify(wss.map((w) => [w.init, w.got]));
test('#343: the token never leaves the editor: no message, flow output or stored state carries it', async () => {
  const t = table({ confirmTimeout: 0 });
  const ana = { name: 'ana', roles: [] };
  const a1 = await connect(ana);
  const a2 = await connect(ana);
  const bob = await connect({ name: 'bob', roles: [] });
  await edit(a1, t, 0, 'qty', 20, TOKEN);
  const id = state(t).ids[0];
  await fire(bob, t, 'resume', { cells: [{ id, column: 'qty', token: TOKEN }] });
  await reply(t, { payload: ROWS() });
  await fire(a2, t, 'resume', { cells: [{ id: state(t).ids[0], column: 'qty', token: TOKEN }] });
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await waitFor(() => results(a2, t).length);
  for (const x of [
    everything(a1, a2, bob),
    JSON.stringify(t.sent),
    JSON.stringify(state(t)),
    JSON.stringify(widget(t).def),
  ])
    assert.ok(!x.includes(TOKEN));
});

test('#343: a token claims only its own cell, and a re-edit invalidates the old token', async () => {
  const t = table({ confirmTimeout: 0 });
  const a1 = await connect();
  const a2 = await connect();
  const T2 = 'Z'.repeat(20);
  await edit(a1, t, 0, 'qty', 20, TOKEN);
  await edit(a1, t, 1, 'qty', 21, T2);
  const [i0, i1] = state(t).ids;
  await fire(a2, t, 'resume', {
    cells: [
      { id: i0, column: 'qty', token: T2 },
      { id: i1, column: 'qty', token: TOKEN },
    ],
  });
  await waitFor(() => answers(a2, t).length);
  assert.deepEqual(answers(a2, t)[0], []);
  await edit(a1, t, 0, 'qty', 22, T2 + 'b');
  await fire(a2, t, 'resume', { cells: [{ id: i0, column: 'qty', token: TOKEN }] });
  await waitFor(() => answers(a2, t).length === 2);
  assert.deepEqual(answers(a2, t)[1], [], "the replaced edit's token is dead");
  await fire(a2, t, 'resume', { cells: [{ id: i0, column: 'qty', token: T2 + 'b' }] });
  await waitFor(() => answers(a2, t).length === 3);
  assert.deepEqual(answers(a2, t)[2], [{ id: i0, column: 'qty' }]);
});
