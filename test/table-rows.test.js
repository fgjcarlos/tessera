'use strict';
// #291 add row, delete row and read-only of tessera-table, through the public interface: the `add` and `delete` events
// over a real WebSocket (the browser a user connects with comes from the settings.tessera.auth hook), the node's output,
// the stored state and the per-client `props` answers. Spec: odd/tasks/editable-table.md (S12-S16).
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
  { key: 'sku', title: 'SKU', editable: true, editType: 'text', pattern: '[A-Z][0-9]+' },
  { key: 'qty', title: 'Qty', editable: true, editType: 'number', min: 0, max: 10 },
  { key: 'kind', editable: true, editType: 'select', options: 'raw,done' },
  { key: 'day', title: 'Day', editable: true, editType: 'date' },
  { key: 'note', title: 'Note' }, // not editable
];
const ROWS = () => [
  { sku: 'A1', qty: 5, note: 'n' },
  { sku: 'B2', qty: 7, _actions: { delete: 'hidden', restart: 'hidden' } },
  { sku: 'C3', qty: 9, _actions: { delete: 'disabled' } },
];
/** A table with add and delete on, fed ROWS(). */
function table(config = {}, rows = ROWS()) {
  const t = new types['tessera-table']({
    id: `tr${++seq}`,
    page: 'trp',
    topic: 'rows',
    columns: COLUMNS,
    rowKey: 'sku',
    addRow: true,
    deleteRow: true,
    actions: [{ name: 'restart', label: 'Restart' }],
    ...config,
  });
  t.emit('input', { payload: rows }, t.send, () => {});
  return t;
}
const widget = (t) => hub.widgets.get(t.id);
const state = (t) => widget(t).state;
const ui = (t, u, extra = {}) => t.emit('input', { ui: u, ...extra }, t.send, () => {});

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
  await sleep(20); // the answer travels over the socket too
}
const add = (ws, t, values) => fire(ws, t, 'add', { values });
const del = (ws, t, i) => fire(ws, t, 'delete', { id: state(t).ids[i] });
const results = (ws, t) =>
  ws.got.filter((m) => m.t === 'props' && m.id === t.id && m.props.rowResult).map((m) => m.props.rowResult);
const answers = (ws, t, key) =>
  ws.got.filter((m) => m.t === 'props' && m.id === t.id && m.props[key]).map((m) => m.props[key]);
const states = (ws, t) => ws.got.filter((m) => m.t === 'state' && m.id === t.id);
const ops = (t, op) => t.sent.filter((m) => m.payload && m.payload.op === op);
const noOps = (t) =>
  t.sent.filter((m) => m.payload && ('op' in m.payload || 'column' in m.payload || 'action' in m.payload));

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  new types['tessera-base']({ id: 'base', title: 'Test', path: 'tessera', nav: 'sidebar' });
  new types['tessera-page']({ id: 'trp', base: 'base', title: 'Rows', path: 'rows', order: 0 });
  settings.tessera = { auth: (req) => (req.headers['x-test-user'] ? JSON.parse(req.headers['x-test-user']) : null) };
  await sleep(300);
});
after(() => {
  for (const ws of sockets) ws.terminate();
  server.closeAllConnections();
  return new Promise((r) => server.close(r));
});

test('S12/S13/S15: the options reach the browser as props: addRow with its label, deleteRow, readOnly; off = no key', () => {
  const p = (config) => widget(table(config)).def.props;
  const all = p({ readOnly: true });
  assert.deepEqual([all.addRow, all.addLabel, all.deleteRow, all.readOnly], [true, 'Add', true, true]);
  assert.equal(p({ addLabel: '  New batch ' }).addLabel, 'New batch');
  assert.equal(p({ addLabel: 'L'.repeat(100) }).addLabel.length, 40);
  assert.equal(p({ addLabel: 7 }).addLabel, 'Add', 'a label that is not text is the default');
  for (const off of [{}, { addRow: false }, { addRow: 'false' }, { addRow: 1 }]) {
    const props = p({ ...off, deleteRow: false, addRow: off.addRow ?? false });
    for (const k of ['addRow', 'addLabel', 'deleteRow', 'readOnly'])
      assert.equal(k in props, false, `${k} ${JSON.stringify(off)}`);
  }
  assert.equal(
    p({ addRow: 'true', deleteRow: 'true', readOnly: 'true' }).readOnly,
    true,
    'checkbox strings, like `confirm`',
  );
  assert.equal('addLabel' in p({ addRow: false, addLabel: 'X' }), false, 'a label without the option is nothing');
});

test('S12/S14: add emits { op: "add", row } with the typed editable values, the browser and msg.op; nothing is stored or answered', async () => {
  const t = table();
  const ws = await connect({ name: 'alice', roles: ['ops'] });
  const other = await connect();
  const was = JSON.stringify(state(t));
  await add(ws, t, { sku: 'D4', qty: '3,5', kind: 'done', day: '2026-02-03' });
  const [m] = ops(t, 'add');
  assert.deepEqual(m.payload, { op: 'add', row: { sku: 'D4', qty: 3.5, kind: 'done', day: '2026-02-03' } });
  assert.equal(m.op, 'add');
  assert.equal(m.topic, 'rows');
  assert.deepEqual(m._client, { id: ws.clientId, user: { name: 'alice', roles: ['ops'] } });
  assert.equal(JSON.stringify(state(t)), was, 'the flow remains the source of truth: nothing stored');
  assert.equal(states(ws, t).length + states(other, t).length, 0, 'nothing broadcast');
  assert.equal(results(ws, t).length, 0, 'no pending state, no answer');
  // a blank editable column is null (every editable column is in the row), a column that is not editable never is
  await add(ws, t, { sku: 'E5' });
  await add(ws, t, { sku: 'F6', qty: '' });
  assert.deepEqual(
    ops(t, 'add')
      .slice(1)
      .map((x) => x.payload.row),
    [
      { sku: 'E5', qty: null, kind: null, day: null },
      { sku: 'F6', qty: null, kind: null, day: null },
    ],
  );
});

test('S12: add is refused with a reason, and changes nothing, for an invalid value, an unknown or non-editable column, proto keys and a value that is no object', async () => {
  const t = table();
  const ws = await connect();
  const other = await connect();
  const was = JSON.stringify(state(t));
  await add(ws, t, { sku: 'D4', qty: 11 }); // max 10
  await add(ws, t, { sku: 'lower' }); // pattern
  await add(ws, t, { sku: 'D4', kind: 'cooked' }); // not an option
  await add(ws, t, { sku: 'D4', day: '2026-02-30' });
  await add(ws, t, { sku: 'D4', qty: { a: 1 } }); // an object is no value
  await add(ws, t, { sku: 'D4', nope: 1 }); // unknown column
  await add(ws, t, { sku: 'D4', note: 'x' }); // a column that is not editable
  await add(ws, t, { sku: 'D4', _actions: { delete: 'hidden' } });
  await add(ws, t, {}); // nothing to add
  await add(ws, t, { sku: '', qty: null });
  for (const v of [null, 'x', 5, ['D4'], undefined]) await fire(ws, t, 'add', { values: v });
  for (const v of [null, 'x', 5, []]) await fire(ws, t, 'add', v);
  ws.send('{"t":"event","id":"' + t.id + '","event":"add","value":{"values":{"sku":"D4","__proto__":{"polluted":1}}}}');
  ws.send(
    '{"t":"event","id":"' + t.id + '","event":"add","value":{"values":{"constructor":{"prototype":{"polluted":1}}}}}',
  );
  await fire(ws, t, 'export', { count: 0 });
  assert.equal({}.polluted, undefined);
  assert.equal(ops(t, 'add').length, 0, 'nothing reaches the flow');
  assert.equal(JSON.stringify(state(t)), was, 'nothing stored');
  assert.equal(states(ws, t).length + states(other, t).length, 0, 'nothing broadcast');
  assert.equal(results(other, t).length, 0, 'the other browser hears nothing');
  assert.deepEqual(
    // #340: a field's refusal names its column (the browser shows the reason next to it, with its own title)
    results(ws, t).map((r) => [r.op, r.status, r.reason, ...(r.column ? [r.column] : [])]),
    [
      ['add', 'refused', 'Max 10', 'qty'],
      ['add', 'refused', 'Does not match the format', 'sku'],
      ['add', 'refused', 'Not an option', 'kind'],
      ['add', 'refused', 'Invalid date', 'day'],
      ['add', 'refused', 'Not a valid value', 'qty'],
      ['add', 'refused', 'This column cannot be edited'],
      ['add', 'refused', 'This column cannot be edited'],
      ['add', 'refused', 'This column cannot be edited'],
      ['add', 'refused', 'Nothing to add'],
      ['add', 'refused', 'Nothing to add'],
      ...Array(5).fill(['add', 'refused', 'Not a valid row']),
      ...Array(4).fill(['add', 'refused', 'Not a valid row']),
      ['add', 'refused', 'This column cannot be edited'],
      ['add', 'refused', 'This column cannot be edited'],
    ],
    'the browser that sent them is told, each with its reason',
  );
  // a good one still goes after all that
  await add(ws, t, { sku: 'G7', qty: 1 });
  assert.equal(ops(t, 'add').length, 1);
});

test('S12: add checks a text pattern with a time limit, like an edit: a crafted value cannot block the server', async () => {
  const t = table({ columns: [{ key: 'sku', title: 'SKU', editable: true, editType: 'text', pattern: '(a+)+$' }] });
  const ws = await connect();
  const t0 = Date.now();
  await add(ws, t, { sku: 'a'.repeat(40) + '!' });
  assert.ok(Date.now() - t0 < 2000, 'refused quickly');
  await waitFor(() => results(ws, t).length); // the answer travels over the socket
  assert.equal(ops(t, 'add').length, 0);
  assert.deepEqual(
    results(ws, t).map((r) => [r.reason, r.column]),
    [['Does not match the format', 'sku']],
  );
  await add(ws, t, { sku: 'aaa' });
  assert.equal(ops(t, 'add').length, 1);
});

test('S12: without the option add is ignored: nothing emitted, stored or answered', async () => {
  const ws = await connect();
  for (const config of [{ addRow: false }, { addRow: undefined }, { addRow: 'no' }]) {
    const t = table(config);
    const was = JSON.stringify(state(t));
    await add(ws, t, { sku: 'D4', qty: 1 });
    assert.equal(ops(t, 'add').length, 0, JSON.stringify(config));
    assert.equal(JSON.stringify(state(t)), was);
    assert.equal(results(ws, t).length, 0);
  }
  const noEditable = table({ columns: [{ key: 'sku' }] }); // the form is built from editable columns: none, no form
  await add(ws, noEditable, { sku: 'D4' });
  assert.equal(ops(noEditable, 'add').length, 0);
});

test('S13/S14: delete emits { op: "delete", row } with the rowKey value, the browser and msg.op; nothing is stored or answered', async () => {
  const t = table();
  const ws = await connect({ name: 'alice', roles: ['ops'] });
  const other = await connect();
  const was = JSON.stringify(state(t));
  await del(ws, t, 0);
  const [m] = ops(t, 'delete');
  assert.deepEqual(m.payload, { op: 'delete', row: 'A1' });
  assert.equal(m.op, 'delete');
  assert.equal(m.topic, 'rows');
  assert.deepEqual(m._client, { id: ws.clientId, user: { name: 'alice', roles: ['ops'] } });
  assert.equal(JSON.stringify(state(t)), was, 'the row stays until the flow sends rows');
  assert.equal(states(ws, t).length + states(other, t).length, 0);
  assert.equal(results(ws, t).length, 0);
  // without a rowKey `row` is the index
  const byIndex = table({ rowKey: '' });
  await del(ws, byIndex, 0);
  await del(ws, byIndex, 0); // the same row again: the table has not changed
  assert.deepEqual(
    ops(byIndex, 'delete').map((x) => x.payload),
    [
      { op: 'delete', row: 0 },
      { op: 'delete', row: 0 },
    ],
  );
});

test('S13/S14: a row with no key, a shared key, an unknown row and a delete with the option off are refused or ignored', async () => {
  const ws = await connect();
  const dup = table({}, [{ sku: 'A', qty: 1 }, { sku: 'A', qty: 2 }, { qty: 3 }]);
  await del(ws, dup, 0);
  await del(ws, dup, 2);
  await fire(ws, dup, 'delete', { id: 9999 });
  await fire(ws, dup, 'delete', {});
  await fire(ws, dup, 'delete', null);
  await fire(ws, dup, 'delete', 'garbage');
  assert.equal(ops(dup, 'delete').length, 0);
  assert.deepEqual(
    results(ws, dup).map((r) => [r.op, r.status, r.reason]),
    [
      ['delete', 'refused', 'The row key is not unique'],
      ['delete', 'refused', 'The row has no key'],
      ['delete', 'refused', 'The row is gone'],
      ['delete', 'refused', 'The row is gone'],
      ['delete', 'refused', 'The row is gone'],
      ['delete', 'refused', 'The row is gone'],
    ],
  );
  const off = table({ deleteRow: false });
  await del(ws, off, 0);
  assert.equal(ops(off, 'delete').length, 0);
  assert.equal(results(ws, off).length, 0, 'ignored, like an action on a table that has none');
});

test('S13: `_actions.delete` hidden or disabled is refused on the server, per row; the other rows and the other actions are unaffected', async () => {
  const t = table();
  const ws = await connect();
  const other = await connect();
  const was = JSON.stringify(state(t));
  await del(ws, t, 1); // hidden
  await del(ws, t, 2); // disabled
  assert.equal(ops(t, 'delete').length, 0);
  assert.equal(JSON.stringify(state(t)), was);
  assert.equal(states(ws, t).length + states(other, t).length, 0);
  assert.equal(results(other, t).length, 0);
  assert.deepEqual(
    results(ws, t).map((r) => [r.op, r.status, r.reason]),
    [
      ['delete', 'refused', 'This action is not available for this row'],
      ['delete', 'refused', 'This action is disabled for this row'],
    ],
  );
  await del(ws, t, 0);
  assert.deepEqual(ops(t, 'delete')[0].payload, { op: 'delete', row: 'A1' });
  // the same row's other action is its own business (B2 hides `restart` too, A1 does not)
  await fire(ws, t, 'action', { id: state(t).ids[0], action: 'restart' });
  assert.deepEqual(t.sent.at(-2).payload, { action: 'restart', row: 'A1' });
  // `delete` hidden by the data does not hide a configured action of another name
  await fire(ws, t, 'action', { id: state(t).ids[2], action: 'restart' });
  assert.deepEqual(t.sent.at(-2).payload, { action: 'restart', row: 'C3' });
});

test('S16: editRoles: a browser without the role is refused add and delete with a reason it alone hears; with the role it acts', async () => {
  const t = table({ editRoles: ' ops , admin ' });
  const anon = await connect();
  const viewer = await connect({ name: 'vic', roles: ['viewer'] });
  const ops_ = await connect({ name: 'olga', roles: ['ops'] });
  const was = JSON.stringify(state(t));
  for (const ws of [anon, viewer]) {
    await add(ws, t, { sku: 'D4' });
    await del(ws, t, 0);
  }
  assert.equal(ops(t, 'add').length + ops(t, 'delete').length, 0, 'no output');
  assert.equal(JSON.stringify(state(t)), was);
  assert.equal(states(ops_, t).length, 0, 'nothing broadcast');
  for (const ws of [anon, viewer]) {
    assert.deepEqual(
      results(ws, t).map((r) => [r.op, r.status, r.reason, r.role]),
      [
        ['add', 'refused', 'You need the role ops, admin', true],
        ['delete', 'refused', 'You need the role ops, admin', true],
      ],
    );
  }
  assert.equal(results(ops_, t).length, 0);
  await add(ops_, t, { sku: 'D4' });
  await del(ops_, t, 0);
  assert.deepEqual(
    t.sent.filter((m) => m.payload.op).map((m) => m.payload),
    [
      { op: 'add', row: { sku: 'D4', qty: null, kind: null, day: null } },
      { op: 'delete', row: 'A1' },
    ],
  );
  // roles that name nobody: the browser learns it at once (no add or delete props), the events are ignored
  const nobody = table({ editRoles: ', ,' });
  for (const k of ['addRow', 'addLabel', 'deleteRow']) assert.equal(k in widget(nobody).def.props, false, k);
  await add(ops_, nobody, { sku: 'D4' });
  await del(ops_, nobody, 0);
  assert.equal(nobody.sent.filter((m) => m.payload.op).length, 0);
});

test('S15: the node option readOnly refuses edit, action, add and delete with a reason, and the props say so', async () => {
  const t = table({ readOnly: true, confirm: false });
  assert.equal(widget(t).def.props.readOnly, true);
  const late = await connect();
  assert.equal(late.init.widgets.find((x) => x.id === t.id).props.readOnly, true, 'a browser knows from its init');
  const ws = await connect();
  const was = JSON.stringify(state(t));
  const id = state(t).ids[0];
  await fire(ws, t, 'edit', { id, column: 'qty', value: 8 });
  await fire(ws, t, 'action', { id, action: 'restart' });
  await add(ws, t, { sku: 'D4' });
  await del(ws, t, 0);
  assert.equal(noOps(t).length, 0, 'nothing emitted');
  assert.equal(JSON.stringify(state(t)), was, 'nothing stored');
  assert.equal(states(ws, t).length, 0, 'nothing broadcast');
  assert.deepEqual(
    [...answers(ws, t, 'editResult'), ...answers(ws, t, 'actionResult'), ...results(ws, t)].map((r) => [
      r.status,
      r.reason,
      r.role,
    ]),
    Array(4).fill(['refused', 'The table is read-only', undefined]),
    'each refused with the reason, and not as a role refusal: the browser is not turned read-only for good',
  );
});

test('S15: msg.ui.readOnly switches the whole table, is broadcast and kept for new browsers, and false gives the table back', async () => {
  const t = table({ confirm: false });
  const ws = await connect();
  const id = () => state(t).ids[0];
  await fire(ws, t, 'edit', { id: id(), column: 'qty', value: 6 });
  assert.equal(noOps(t).length, 1, 'editable at first');
  ui(t, { readOnly: true });
  assert.equal(widget(t).def.props.readOnly, true);
  await waitFor(() => ws.got.some((m) => m.t === 'props' && m.props.readOnly === true));
  assert.equal((await connect()).init.widgets.find((x) => x.id === t.id).props.readOnly, true);
  const n = noOps(t).length;
  await fire(ws, t, 'edit', { id: id(), column: 'qty', value: 7 });
  await fire(ws, t, 'action', { id: id(), action: 'restart' });
  await add(ws, t, { sku: 'D4' });
  await del(ws, t, 0);
  assert.equal(noOps(t).length, n, 'refused while it is on');
  ui(t, { readOnly: false });
  assert.equal('readOnly' in widget(t).def.props, false, 'off is no key, like a table that never had it');
  await waitFor(() => ws.got.some((m) => m.t === 'props' && m.props.readOnly === false));
  await add(ws, t, { sku: 'D4' });
  await del(ws, t, 0);
  assert.deepEqual(
    noOps(t)
      .slice(n)
      .map((m) => m.payload.op),
    ['add', 'delete'],
  );
});

test('S15: msg.ui.readOnly with _client changes that browser only: the other browser still acts, nothing is stored', async () => {
  const t = table();
  const a = await connect();
  const b = await connect();
  ui(t, { readOnly: true }, { _client: { id: a.clientId } });
  assert.equal('readOnly' in widget(t).def.props, false, 'not stored');
  await waitFor(() => a.got.some((m) => m.t === 'props' && m.props.readOnly === true));
  assert.equal(
    b.got.some((m) => m.t === 'props' && 'readOnly' in m.props),
    false,
    'the other browser is not told',
  );
  assert.equal((await connect()).init.widgets.find((x) => x.id === t.id).props.readOnly, undefined);
  await add(a, t, { sku: 'D4' });
  await del(a, t, 0);
  assert.equal(ops(t, 'add').length + ops(t, 'delete').length, 0);
  assert.deepEqual(
    results(a, t).map((r) => r.reason),
    ['The table is read-only', 'The table is read-only'],
  );
  await add(b, t, { sku: 'D4' });
  await del(b, t, 0);
  assert.equal(ops(t, 'add').length + ops(t, 'delete').length, 2);
  // and a browser can be let in on a table that is read-only for the rest
  ui(t, { readOnly: true });
  ui(t, { readOnly: false }, { _client: { id: b.clientId } });
  await add(b, t, { sku: 'E5' });
  await add(a, t, { sku: 'F6' });
  assert.deepEqual(
    ops(t, 'add').map((m) => m.payload.row.sku),
    ['D4', 'E5'],
  );
});

test('S15: a msg.ui.readOnly that is not a boolean changes nothing: the table and the browsers keep what they had', async () => {
  const t = table();
  const ws = await connect();
  const heard = () =>
    ws.got.filter((m) => m.t === 'props' && m.id === t.id && 'readOnly' in m.props).at(-1)?.props.readOnly;
  for (const bad of ['true', 'false', 1, 0, null, {}, [], 'garbage']) {
    ui(t, { readOnly: bad });
    assert.equal('readOnly' in widget(t).def.props, false, JSON.stringify(bad));
    await waitFor(() => heard() === false); // the browsers are told what the table is
  }
  await add(ws, t, { sku: 'D4' });
  assert.equal(ops(t, 'add').length, 1, 'still open');
  ui(t, { readOnly: true });
  for (const bad of ['false', 0, null, 'x']) {
    ui(t, { readOnly: bad });
    assert.equal(widget(t).def.props.readOnly, true, JSON.stringify(bad));
    await waitFor(() => heard() === true);
  }
  await add(ws, t, { sku: 'E5' });
  assert.equal(ops(t, 'add').length, 1, 'still read-only');
  // for one browser: it is told what it has (the table is not read-only)
  ui(t, { readOnly: false });
  ui(t, { readOnly: 'x' }, { _client: { id: ws.clientId } });
  await sleep(60);
  assert.equal(heard(), false);
  await add(ws, t, { sku: 'F6' });
  assert.equal(ops(t, 'add').length, 2);
});

test('S12-S16: without the new options the table behaves as after #290: props, init bytes, outputs; add and delete are ignored', async () => {
  const cols = [{ key: 'sku' }, { key: 'qty', format: 'number', decimals: 1, editable: true, editType: 'number' }];
  const props = {
    label: 'Table',
    icon: '',
    columns: [
      { key: 'sku', title: '', format: 'text', align: 'left', width: null, decimals: null },
      {
        key: 'qty',
        title: '',
        format: 'number',
        align: 'right',
        width: null,
        decimals: 1,
        editable: true,
        editType: 'number',
      },
    ],
    mode: 'replace',
    maxRows: 500,
    search: true,
    emptyText: '',
    clickable: true,
    exportable: true,
  };
  const ws = await connect();
  for (const extra of [{}, { addRow: false, deleteRow: false, readOnly: false }, { addLabel: 'X', readOnly: 0 }]) {
    const t = table({ columns: cols, addRow: undefined, deleteRow: undefined, actions: undefined, ...extra }, [
      { sku: 'A', qty: 1 },
    ]);
    const w = widget(t);
    assert.deepEqual(w.def.props, props, JSON.stringify(extra));
    const late = await connect();
    assert.equal(JSON.stringify(late.init.widgets.find((x) => x.id === t.id).props), JSON.stringify(props));
    assert.deepEqual(Object.keys(w.state).sort(), ['ids', 'rows', 'seq']);
    // edit, action and the row click work as they did
    await fire(ws, t, 'edit', { id: w.state.ids[0], column: 'qty', value: 4 });
    assert.deepEqual(t.sent[0].payload, { row: 'A', column: 'qty', value: 4 });
    ws.send(JSON.stringify({ t: 'event', id: t.id, event: 'select', value: w.state.ids[0] }));
    await waitFor(() => t.sent.some((m) => m.payload.sku === 'A'));
    // add and delete change nothing and are not answered
    const was = JSON.stringify(w.state);
    const k = t.sent.length;
    await fire(ws, t, 'add', { values: { qty: 2 } });
    await fire(ws, t, 'delete', { id: w.state.ids[0] });
    assert.equal(JSON.stringify(w.state), was);
    assert.equal(t.sent.length, k + 2, 'only the export markers answered');
    assert.equal(results(ws, t).length, 0);
  }
  // msg.ui.readOnly on a table that never had the options works too, and a message without it adds no key
  const plain = table({ columns: cols, addRow: undefined, deleteRow: undefined });
  ui(plain, { label: 'x' });
  assert.equal('readOnly' in widget(plain).def.props, false);
});

test('S12-S16: with add and delete on, the actions and the edits of #289/#290 are as they were', async () => {
  const t = table({ confirm: true });
  const ws = await connect();
  await fire(ws, t, 'edit', { id: state(t).ids[0], column: 'qty', value: 8 });
  assert.deepEqual([t.sent[0].payload, t.sent[0].edit], [{ row: 'A1', column: 'qty', value: 8 }, 'pending']);
  await fire(ws, t, 'action', { id: state(t).ids[0], action: 'restart' });
  assert.deepEqual([t.sent.at(-2).payload, t.sent.at(-2).action], [{ action: 'restart', row: 'A1' }, 'restart']);
  assert.deepEqual(
    widget(t).def.props.actions,
    [{ name: 'restart', label: 'Restart', icon: '', color: 'neutral', confirm: '' }],
    'the delete button is not an action: the configured list is untouched',
  );
  ws.send(JSON.stringify({ t: 'event', id: t.id, event: 'select', value: state(t).ids[1] }));
  await waitFor(() => t.sent.some((m) => m.payload.sku === 'B2'));
});

test('S12-S16: the catalog describes the options, the add / delete output `{ op, row }` with msg.op, and read-only', async () => {
  const { buildCatalog } = await import('../ui/scripts/build-catalog.mjs');
  const t = (await buildCatalog()).widgets.find((w) => w.type === 'table');
  assert.deepEqual(
    [t.config.addRow, t.config.addLabel, t.config.deleteRow, t.config.readOnly],
    [{ default: false }, { default: 'Add' }, { default: false }, { default: false }],
  );
  for (const word of [
    "{ op: 'add', row:",
    "{ op: 'delete', row }",
    'msg.op',
    'addRow',
    'deleteRow',
    'readOnly',
    '_actions',
    'delete',
  ])
    assert.ok(t.messages.output.includes(word), word);
  assert.ok(t.messages.input.includes('msg.ui.readOnly'));
  assert.deepEqual(
    t.fields
      .filter((f) => ['addRow', 'addLabel', 'deleteRow', 'readOnly'].includes(f.prop))
      .map((f) => [f.prop, f.type, f.configOnly]),
    [
      ['addRow', 'toggle', true],
      ['addLabel', 'text', true],
      ['deleteRow', 'toggle', true],
      ['readOnly', 'toggle', true],
    ],
  );
});

test('S14: the add / delete output is described in the help of the table and in no other node', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../nodes/data.html'), 'utf8');
  const help = (type) => html.split(`data-help-name="${type}"`)[1].split('</script>')[0];
  for (const text of ["{ op: 'add', row }", "{ op: 'delete', row }", 'msg.op'])
    assert.ok(help('tessera-table').includes(text), `table help: ${text}`);
  for (const other of ['tessera-alarms', 'tessera-alarm-rules', 'tessera-history'])
    assert.equal(help(other).includes("op: 'add'"), false, `${other} help`);
  assert.equal(html.split("op: 'add', row }").length - 1, 1, 'said once in the editor file');
});

test('S13: with deleteRow on an `action` named delete is refused like an unknown action; with it off the configured one works', async () => {
  const actions = [{ name: 'delete', label: 'Remove' }, { name: 'restart' }];
  const ws = await connect();
  const on = table({ actions });
  await fire(ws, on, 'action', { id: state(on).ids[0], action: 'delete' });
  assert.equal(noOps(on).length, 0, 'nothing emitted');
  assert.deepEqual(
    answers(ws, on, 'actionResult').map((r) => [r.action, r.status, r.reason]),
    [['delete', 'refused', 'Unknown action']],
  );
  await fire(ws, on, 'action', { id: state(on).ids[0], action: 'restart' });
  assert.deepEqual(on.sent.at(-2).payload, { action: 'restart', row: 'A1' }, 'the other actions are as they were');
  const off = table({ actions, deleteRow: false });
  await fire(ws, off, 'action', { id: state(off).ids[0], action: 'delete' });
  assert.deepEqual([off.sent[0].payload, off.sent[0].action], [{ action: 'delete', row: 'A1' }, 'delete']);
});

// the whole event value as JSON text: a browser is not trusted, and JSON carries what JS would not (1e999, own __proto__)
const rawFire = (ws, t, event, json) => ws.send(`{"t":"event","id":"${t.id}","event":"${event}","value":${json}}`);

test('S12/S16: add trust boundary: every malformed request is refused once, to the sender only; nothing is emitted, stored, broadcast or polluted', async () => {
  const t = table();
  const ws = await connect();
  const other = await connect();
  const was = JSON.stringify(state(t));
  const vals = (v) => `{"values":${v}}`;
  const bad = [
    ...['null', '"x"', '5', '[]', 'true', '{}'], // the event value
    ...['null', '[]', '"x"', '5', 'true'].map((v) => vals(v)), // `values` that is no object
    vals('{}'), // nothing to add
    ...[
      '{"qty":{"a":1}}',
      '{"qty":[1]}',
      '{"sku":{"a":1}}',
      '{"sku":["A1"]}',
      '{"sku":{"__proto__":{"polluted":1}}}',
    ].map(vals),
    ...['"1e999"', '"Infinity"', '1e999', 'true', '11', '-1', '"abc"'].map((q) => vals(`{"sku":"A1","qty":${q}}`)),
    vals('{"sku":"A1","kind":"cooked"}'),
    vals('{"sku":"A1","day":"2026-02-30"}'),
    vals(`{"sku":"${'A'.repeat(200000)}"}`), // too long, and not the pattern
    vals(`{"sku":"A1${'1'.repeat(200000)}"}`),
    vals('{"sku":"A1","note":"x"}'), // not editable
    vals('{"sku":"A1","nope":1}'), // unknown
    vals('{"sku":"A1","__proto__":{"polluted":1}}'),
    vals('{"sku":"A1","constructor":{"prototype":{"polluted":1}}}'),
    vals('{"sku":"A1","prototype":1}'),
    '{"values":{"sku":"A1"},"__proto__":{"polluted":1}}', // the last: a good add with an own __proto__ key in the event value
  ];
  // the last one is a valid add with an extra own key in the event value: it must go through and pollute nothing
  const good = bad.pop();
  for (const json of bad) rawFire(ws, t, 'add', json);
  await waitFor(() => results(ws, t).length >= bad.length);
  await fire(ws, t, 'export', { count: 0 });
  await sleep(50);
  assert.equal({}.polluted, undefined);
  assert.equal(ops(t, 'add').length, 0, 'nothing reaches the flow');
  assert.equal(JSON.stringify(state(t)), was, 'nothing stored');
  assert.equal(states(ws, t).length + states(other, t).length, 0, 'nothing broadcast');
  assert.equal(results(other, t).length, 0, 'a bystander hears nothing');
  assert.equal(results(ws, t).length, bad.length, 'each one answered once');
  for (const r of results(ws, t)) {
    assert.deepEqual([r.op, r.status, r.id], ['add', 'refused', null]);
    assert.ok(r.reason.length < 200, 'a reason is short, never an echo of the value');
  }
  rawFire(ws, t, 'add', good);
  await waitFor(() => ops(t, 'add').length === 1);
  assert.equal(ops(t, 'add')[0].payload.row.sku, 'A1');
  assert.equal({}.polluted, undefined);
});

test('S13/S16: delete trust boundary: an id that is no row id is refused once, to the sender only; nothing is emitted, stored or broadcast', async () => {
  const t = table();
  const ws = await connect();
  const other = await connect();
  const was = JSON.stringify(state(t));
  const ids = [
    '"0"',
    'null',
    '[0]',
    '{}',
    'true',
    '0.5',
    '-1',
    '1e400',
    '99999999',
    `"${state(t).ids[0]}"`,
    `[${state(t).ids[0]}]`,
  ];
  for (const id of ids) rawFire(ws, t, 'delete', `{"id":${id}}`);
  for (const v of ['null', '"x"', '5', '[]', 'true', '{}', '{"__proto__":{"polluted":1}}']) rawFire(ws, t, 'delete', v);
  const n = ids.length + 7;
  await waitFor(() => results(ws, t).length >= n);
  await fire(ws, t, 'export', { count: 0 });
  assert.equal({}.polluted, undefined);
  assert.equal(ops(t, 'delete').length, 0, 'nothing reaches the flow');
  assert.equal(JSON.stringify(state(t)), was, 'nothing stored');
  assert.equal(states(ws, t).length + states(other, t).length, 0, 'nothing broadcast');
  assert.equal(results(other, t).length, 0);
  assert.equal(results(ws, t).length, n, 'each one answered once');
  for (const r of results(ws, t))
    assert.deepEqual([r.op, r.status, r.reason], ['delete', 'refused', 'The row is gone']);
});
