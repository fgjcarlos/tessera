'use strict';
// #290 row action buttons of tessera-table, through the public interface: the `action` event over a real WebSocket (the
// browser a user connects with comes from the settings.tessera.auth hook), the node's output, the stored state and the
// per-client `props` answers. Spec: odd/tasks/editable-table.md (S7-S11).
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
const waitFor = async (cond, ms = 1500) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout waiting for a condition');
    await sleep(10);
  }
};

const ACTIONS = [
  { name: 'restart', label: 'Restart', icon: 'rotate-ccw', color: 'danger', confirm: 'Restart the line?' },
  { name: 'details', label: 'Details', icon: 'info' },
];
const ROWS = () => [
  { sku: 'A1', qty: 5 },
  { sku: 'B2', qty: 7, _actions: { restart: 'hidden', details: 'disabled' } },
  { sku: 'C3', qty: 9, _actions: { restart: 'disabled' } },
];
/** A table with two actions, fed ROWS(). */
function table(config = {}, rows = ROWS()) {
  const t = new types['tessera-table']({
    id: `ta${++seq}`,
    page: 'tap',
    topic: 'acts',
    columns: [{ key: 'sku', title: 'SKU' }, { key: 'qty' }],
    rowKey: 'sku',
    actions: ACTIONS,
    ...config,
  });
  t.emit('input', { payload: rows }, t.send, () => {});
  return t;
}
const widget = (t) => hub.widgets.get(t.id);
const state = (t) => widget(t).state;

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
/** The action event of row `i` (by its server id, as the browser sends it). */
const act = (ws, t, i, action) => fire(ws, t, 'action', { id: state(t).ids[i], action });
const results = (ws, t) =>
  ws.got.filter((m) => m.t === 'props' && m.id === t.id && m.props.actionResult).map((m) => m.props.actionResult);
const states = (ws, t) => ws.got.filter((m) => m.t === 'state' && m.id === t.id);
const actions = (t) => t.sent.filter((m) => m.payload && 'action' in m.payload);

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  new types['tessera-base']({ id: 'base', title: 'Test', path: 'tessera', nav: 'sidebar' });
  new types['tessera-page']({ id: 'tap', base: 'base', title: 'Acts', path: 'acts', order: 0 });
  settings.tessera = { auth: (req) => (req.headers['x-test-user'] ? JSON.parse(req.headers['x-test-user']) : null) };
  await sleep(300);
});
after(() => {
  for (const ws of sockets) ws.terminate();
  server.closeAllConnections();
  return new Promise((r) => server.close(r));
});

test('S7: the actions config is cleaned: icon, label, color from the token set, confirmation text; junk is dropped', () => {
  const t = table({
    actions: [
      ACTIONS[0],
      { name: ' ack ', color: 'rainbow', icon: '../x.svg', label: '', confirm: 5 }, // unknown color and icon: defaults
      { name: 'warn', color: 'warning', icon: 'triangle-alert', label: 'L'.repeat(100), confirm: 'C'.repeat(500) },
      { name: 'restart', label: 'again' }, // the name is taken
      { name: '' },
      { name: '   ' },
      { name: 7 },
      { name: 'N'.repeat(100) },
      { label: 'no name' },
      null,
      'restart',
      5,
      [],
    ],
  });
  const [restart, ack, warn, ...rest] = widget(t).def.props.actions;
  assert.deepEqual(restart, {
    name: 'restart',
    label: 'Restart',
    icon: 'rotate-ccw',
    color: 'danger',
    confirm: 'Restart the line?',
  });
  assert.deepEqual(ack, { name: 'ack', label: 'ack', icon: '', color: 'neutral', confirm: '' });
  assert.deepEqual([warn.color, warn.label.length, warn.confirm.length], ['warning', 40, 120]);
  assert.deepEqual(rest, [], 'everything else is dropped');
  // every color of the set is kept, no other value is
  const colors = ['accent', 'neutral', 'success', 'warning', 'danger'];
  const all = table({ actions: [...colors, 'red', '#f00', 'var(--x)'].map((color, i) => ({ name: `a${i}`, color })) });
  assert.deepEqual(
    widget(all).def.props.actions.map((a) => a.color),
    [...colors, 'neutral', 'neutral', 'neutral'],
  );
  // a lot of actions are capped, and what is not a list is nothing
  const many = table({ actions: Array.from({ length: 30 }, (_, i) => ({ name: `n${i}` })) });
  assert.equal(widget(many).def.props.actions.length, 8);
  for (const bad of ['restart', 5, { name: 'x' }, null, []]) {
    assert.equal('actions' in widget(table({ actions: bad })).def.props, false, JSON.stringify(bad));
  }
});

test('S8: a click emits { action, row } with the rowKey value, the browser and msg.action; nothing is stored or answered', async () => {
  const t = table();
  const ws = await connect({ name: 'alice', roles: ['ops'] });
  const other = await connect();
  const was = JSON.stringify(state(t));
  await act(ws, t, 0, 'restart');
  const [m] = actions(t);
  assert.deepEqual(m.payload, { action: 'restart', row: 'A1' });
  assert.equal(m.action, 'restart');
  assert.equal(m.topic, 'acts');
  assert.deepEqual(m._client, { id: ws.clientId, user: { name: 'alice', roles: ['ops'] } });
  assert.equal(JSON.stringify(state(t)), was, 'the flow changes the data if needed');
  assert.equal(states(other, t).length + states(ws, t).length, 0, 'nothing broadcast');
  assert.equal(results(ws, t).length, 0, 'no pending state, no answer');
  // a row that does not hide the action, with the other action disabled elsewhere: still its own
  await act(ws, t, 1, 'restart'); // hidden for B2: refused (see S9)
  await act(ws, t, 2, 'details');
  assert.deepEqual(
    actions(t).map((x) => x.payload),
    [
      { action: 'restart', row: 'A1' },
      { action: 'details', row: 'C3' },
    ],
  );
});

test('S8: without a rowKey, `row` is the index of the row; a row with no key or a shared one is refused with a reason', async () => {
  const t = table({ rowKey: '' });
  const ws = await connect();
  await act(ws, t, 2, 'details');
  assert.deepEqual(actions(t)[0].payload, { action: 'details', row: 2 });
  const dup = table({}, [{ sku: 'A', qty: 1 }, { sku: 'A', qty: 2 }, { qty: 3 }]);
  await act(ws, dup, 0, 'details');
  await act(ws, dup, 2, 'details');
  assert.equal(actions(dup).length, 0);
  assert.deepEqual(
    results(ws, dup).map((r) => [r.status, r.action, r.reason]),
    [
      ['refused', 'details', 'The row key is not unique'],
      ['refused', 'details', 'The row has no key'],
    ],
  );
});

test('S9: an action the row hides or disables, an unknown action and an unknown row are refused: nothing emitted, stored or broadcast', async () => {
  const t = table();
  const ws = await connect();
  const other = await connect();
  const was = JSON.stringify(state(t));
  await act(ws, t, 1, 'restart'); // hidden
  await act(ws, t, 1, 'details'); // disabled
  await act(ws, t, 2, 'restart'); // disabled
  await act(ws, t, 0, 'nope'); // unknown
  await act(ws, t, 0, '__proto__');
  await act(ws, t, 0, 7); // not a name
  ws.send(JSON.stringify({ t: 'event', id: t.id, event: 'action', value: { id: 9999, action: 'restart' } }));
  ws.send(JSON.stringify({ t: 'event', id: t.id, event: 'action', value: { action: 'restart' } }));
  ws.send(JSON.stringify({ t: 'event', id: t.id, event: 'action', value: null }));
  await fire(ws, t, 'action', 'garbage');
  await sleep(50);
  assert.equal(actions(t).length, 0, 'nothing reaches the flow');
  assert.equal(JSON.stringify(state(t)), was, 'nothing stored');
  assert.equal(states(other, t).length + states(ws, t).length, 0, 'nothing broadcast');
  assert.equal(results(other, t).length, 0, 'the other browser hears nothing');
  const told = results(ws, t);
  assert.deepEqual(
    told.map((r) => [r.status, r.reason]),
    [
      ['refused', 'This action is not available for this row'],
      ['refused', 'This action is disabled for this row'],
      ['refused', 'This action is disabled for this row'],
      ['refused', 'Unknown action'],
      ['refused', 'Unknown action'],
      ['refused', 'Unknown action'],
      ['refused', 'The row is gone'],
      ['refused', 'The row is gone'], // no id at all
    ],
    'the browser that sent them is told, each with its reason',
  );
  assert.deepEqual(told[0], {
    id: state(t).ids[1],
    action: 'restart',
    status: 'refused',
    reason: 'This action is not available for this row',
  });
  // _actions that says nothing the server knows leaves every action available
  const odd = table({}, [
    { sku: 'X', _actions: { restart: 'enabled', details: 5, nope: 'hidden' } },
    { sku: 'Y', _actions: 'hidden' },
  ]);
  await act(ws, odd, 0, 'restart');
  await act(ws, odd, 0, 'details');
  await act(ws, odd, 1, 'restart');
  assert.deepEqual(
    actions(odd).map((x) => x.payload),
    [
      { action: 'restart', row: 'X' },
      { action: 'details', row: 'X' },
      { action: 'restart', row: 'Y' },
    ],
  );
});

test('S9: the browser and the server read `_actions` with the same function', async () => {
  const { actionState } = await import('../ui/src/lib/table-actions.js');
  const server = require('../nodes/lib/shared/tableActions').actionState;
  const rows = [
    {},
    { _actions: null },
    { _actions: { a: 'hidden', b: 'disabled', c: 'x', d: 1 } },
    { _actions: 'hidden' },
  ];
  for (const row of rows)
    for (const name of ['a', 'b', 'c', 'd', 'e', '__proto__', 'toString']) {
      assert.equal(actionState(row, name), server(row, name), `${JSON.stringify(row)} ${name}`);
    }
  assert.deepEqual(
    ['a', 'b', 'c', 'e', 'toString'].map((n) => actionState(rows[2], n)),
    ['hidden', 'disabled', '', '', ''],
  );
  assert.equal(actionState(undefined, 'a'), '');
});

test('S11: editRoles: a browser without the role is refused with a reason it alone hears; with the role it acts', async () => {
  const t = table({ editRoles: ' ops , admin ' });
  const anon = await connect();
  const viewer = await connect({ name: 'vic', roles: ['viewer'] });
  const ops = await connect({ name: 'olga', roles: ['ops'] });
  const was = JSON.stringify(state(t));
  await act(anon, t, 0, 'restart');
  await act(viewer, t, 0, 'restart');
  assert.equal(actions(t).length, 0, 'no output');
  assert.equal(JSON.stringify(state(t)), was, 'nothing stored');
  assert.equal(states(ops, t).length, 0, 'nothing broadcast');
  for (const ws of [anon, viewer]) {
    assert.deepEqual(
      results(ws, t).map((r) => [r.status, r.action, r.reason, r.role]),
      [['refused', 'restart', 'You need the role ops, admin', true]],
    );
  }
  assert.equal(results(ops, t).length, 0);
  await act(ops, t, 0, 'restart');
  assert.deepEqual(
    actions(t).map((x) => x.payload),
    [{ action: 'restart', row: 'A1' }],
  );
  // roles that name nobody: nobody acts, and the browser learns it at once (no action in the props)
  const nobody = table({ editRoles: ', ,' });
  assert.equal('actions' in widget(nobody).def.props, false);
  const nobodyState = JSON.stringify(state(nobody));
  await act(ops, nobody, 0, 'restart');
  assert.equal(actions(nobody).length, 0);
  assert.equal(JSON.stringify(state(nobody)), nobodyState);
  assert.equal(results(ops, nobody).length, 0, 'ignored, like an action on a table that has none');
  // no roles: anyone who sees the page
  const open = table();
  await act(anon, open, 0, 'restart');
  assert.equal(actions(open).length, 1);
});

test('S11: without actions the table behaves as after #289: props, init bytes, outputs; an action event is ignored', async () => {
  const cols = [{ key: 'sku' }, { key: 'qty', format: 'number', decimals: 1 }];
  const rows = () => [
    { sku: 'A', qty: 1, _actions: { restart: 'hidden' } },
    { sku: 'B', qty: 2 },
  ];
  const props = {
    label: 'Table',
    icon: '',
    columns: [
      { key: 'sku', title: '', format: 'text', align: 'left', width: null, decimals: null },
      { key: 'qty', title: '', format: 'number', align: 'right', width: null, decimals: 1 },
    ],
    mode: 'replace',
    maxRows: 500,
    search: true,
    emptyText: '',
    clickable: true,
    exportable: true,
  };
  const ws = await connect();
  // no `actions` key, an empty list and a list of junk all send exactly the props a table had before the feature
  for (const actions of [undefined, [], [{ name: '' }, null]]) {
    const t = table({ columns: cols, actions }, rows());
    const w = widget(t);
    assert.deepEqual(w.def.props, props);
    const late = await connect(); // its init is what a browser downloads
    assert.equal(JSON.stringify(late.init.widgets.find((x) => x.id === t.id).props), JSON.stringify(props));
    assert.deepEqual(Object.keys(w.state).sort(), ['ids', 'rows', 'seq']);
    // the row click still emits the row as it is (its `_actions` included, it is data)
    ws.send(JSON.stringify({ t: 'event', id: t.id, event: 'select', value: w.state.ids[0] }));
    await waitFor(() => t.sent.length === 1);
    assert.deepEqual([t.sent[0].payload, t.sent[0].topic, t.sent[0]._client], [rows()[0], 'acts', { id: ws.clientId }]);
    // an action event changes nothing and is not answered
    const was = JSON.stringify(w.state);
    const k = t.sent.length;
    await fire(ws, t, 'action', { id: w.state.ids[1], action: 'restart' });
    assert.equal(JSON.stringify(w.state), was);
    assert.equal(t.sent.length, k + 1, 'only the export marker answered');
    assert.equal(results(ws, t).length, 0);
  }
});

test('S11: a table with actions also keeps editing and the row click as they were', async () => {
  const t = table({
    confirm: false,
    columns: [{ key: 'sku' }, { key: 'qty', editable: true, editType: 'number', min: 0, max: 10 }],
  });
  const ws = await connect();
  await fire(ws, t, 'edit', { id: state(t).ids[0], column: 'qty', value: 8 });
  assert.deepEqual(t.sent[0].payload, { row: 'A1', column: 'qty', value: 8 });
  assert.equal(t.sent[0].edit, 'saved');
  assert.equal(state(t).rows[0].qty, 8);
  ws.send(JSON.stringify({ t: 'event', id: t.id, event: 'select', value: state(t).ids[1] }));
  await waitFor(() => t.sent.some((m) => m.payload.sku === 'B2'));
});

test('S9/S11: `_actions` is not a column and not in the CSV, whatever the actions config', async () => {
  const { columnsFor, tableCsv } = await import('../ui/src/lib/table.js');
  const rows = [
    { sku: 'A1', qty: 5, _actions: { restart: 'hidden' } },
    { sku: 'B2', qty: 7 },
  ];
  assert.deepEqual(
    columnsFor([], rows).map((c) => c.key),
    ['sku', 'qty'],
  );
  const props = { columns: [], actions: ACTIONS };
  assert.deepEqual(tableCsv(props, rows), {
    columns: ['Sku', 'Qty'],
    rows: [
      ['A1', '5'],
      ['B2', '7'],
    ],
  });
});

test('S7/S8/S9: the catalog describes the action config, the output message with `action` and `_actions`, and the row fields', async () => {
  const { buildCatalog } = await import('../ui/scripts/build-catalog.mjs');
  const t = (await buildCatalog()).widgets.find((w) => w.type === 'table');
  assert.deepEqual(t.config.actions, { default: [] });
  for (const word of [
    '{ action: <name>, row }',
    'msg.action',
    '_actions',
    "'hidden' | 'disabled'",
    'confirm',
    'editRoles',
  ])
    assert.ok(t.messages.output.includes(word), word);
  assert.deepEqual(
    t.fields.filter((f) => ['rowKey', 'editRoles'].includes(f.prop)).map((f) => [f.prop, f.type, f.configOnly]),
    [
      ['rowKey', 'text', true],
      ['editRoles', 'text', true],
    ],
  );
});

const ui = (t, u, extra = {}) => t.emit('input', { ui: u, ...extra }, t.send, () => {});
const actionProps = (ws, t) => ws.got.filter((m) => m.t === 'props' && m.id === t.id && 'actions' in m.props);

test('S7: msg.ui.actions is cleaned like the config; a value that is not a list is ignored and the actions stay', async () => {
  const t = table();
  const ws = await connect();
  const heard = async () => (await sleep(60), actionProps(ws, t).at(-1).props.actions); // the last list a browser got
  const junk = { name: 'x', color: 'url(javascript:alert(1))', icon: '../../etc/passwd', label: 'L'.repeat(500) };
  ui(t, { actions: [junk, { name: 'x' }, null, { name: '' }] });
  const clean = [{ name: 'x', label: 'L'.repeat(40), icon: '', color: 'neutral', confirm: '' }];
  assert.deepEqual(widget(t).def.props.actions, clean);
  assert.deepEqual(await heard(), clean, 'the last thing a browser hears is the clean list');
  await act(ws, t, 0, 'x');
  assert.deepEqual(
    actions(t).map((m) => m.payload),
    [{ action: 'x', row: 'A1' }],
  );
  // not a list: the current actions stay, in the node and in the browsers; an action event still works
  for (const bad of ['garbage', 5, { name: 'x' }, null, true]) {
    ui(t, { actions: bad });
    assert.deepEqual(widget(t).def.props.actions, clean, JSON.stringify(bad));
    assert.deepEqual(await heard(), clean, `${JSON.stringify(bad)} leaves the browsers with the current list`);
  }
  await act(ws, t, 2, 'x');
  assert.equal(actions(t).length, 2, 'the event after a bad msg.ui.actions does not throw');
  // an empty list takes the buttons away, and the key is gone like a config with no actions
  ui(t, { actions: [] });
  assert.equal('actions' in widget(t).def.props, false);
  assert.deepEqual(await heard(), []);
  await act(ws, t, 0, 'x');
  assert.equal(actions(t).length, 2, 'no actions: an action event is ignored');
  // nobody may act (roles that name nobody): the list is dropped, as the config's is
  const nobody = table({ editRoles: ', ,' });
  ui(nobody, { actions: [{ name: 'x' }] });
  assert.equal('actions' in widget(nobody).def.props, false);
  // a message for one browser changes that browser only and is not stored
  const one = table();
  const before = JSON.stringify(widget(one).def.props.actions);
  ui(one, { actions: [{ name: 'p', color: 'red' }] }, { _client: { id: ws.clientId } });
  assert.equal(JSON.stringify(widget(one).def.props.actions), before);
  await sleep(60);
  assert.deepEqual(actionProps(ws, one).at(-1).props.actions, [
    { name: 'p', label: 'p', icon: '', color: 'neutral', confirm: '' },
  ]);
});

test('#338: msg.ui is cleaned before it is stored or sent: one frame per change, none for an unchanged list', async () => {
  const t = table();
  const ws = await connect();
  const frames = async () => (await sleep(60), ws.got.filter((m) => m.t === 'props' && m.id === t.id));
  const clean = [{ name: 'x', label: 'L'.repeat(40), icon: '', color: 'neutral', confirm: '' }];
  const raw = [{ name: 'x', color: 'url(javascript:alert(1))', label: 'L'.repeat(500) }];
  let seen = (await frames()).length;
  const fresh = async () => {
    const all = await frames();
    const out = all.slice(seen);
    seen = all.length;
    return out.map((m) => m.props);
  };
  ui(t, { actions: raw });
  assert.deepEqual(
    await fresh(),
    [{ actions: clean }],
    'one frame, with the clean list only (the raw one is never sent)',
  );
  ui(t, { actions: raw });
  assert.deepEqual(await fresh(), [], 'the same list again: no frame');
  ui(t, { actions: raw, label: 'Orders' });
  assert.deepEqual(await fresh(), [{ label: 'Orders' }], 'the other msg.ui keys still go, without the unchanged list');
  assert.equal(widget(t).def.props.label, 'Orders');
  for (const bad of ['garbage', 5, null]) ui(t, { actions: bad });
  assert.deepEqual(await fresh(), [], 'not a list: the actions stay and nothing is sent');
  assert.deepEqual(widget(t).def.props.actions, clean);
  ui(t, { actions: [] });
  assert.deepEqual(await fresh(), [{ actions: [] }]);
  assert.equal('actions' in widget(t).def.props, false, 'no key, like a config with no actions');
  ui(t, { actions: [] });
  assert.deepEqual(await fresh(), [], 'still none: no frame');
  // for one browser: always sent (it may hold a list of its own), never stored
  ui(t, { actions: raw }, { _client: { id: ws.clientId } });
  assert.deepEqual(await fresh(), [{ actions: clean }]);
  assert.equal('actions' in widget(t).def.props, false);
  // columns and readOnly: one frame each, never the raw value first
  ui(t, { columns: [{ key: 'qty', junk: 1 }] });
  const [cols] = await fresh();
  assert.deepEqual(Object.keys(cols), ['columns']);
  assert.deepEqual(cols.columns, widget(t).def.props.columns);
  assert.equal('junk' in cols.columns[0], false);
  ui(t, { readOnly: 'yes' });
  assert.deepEqual(await fresh(), [{ readOnly: false }], 'a readOnly that is no boolean is not stored or sent raw');
  assert.equal('readOnly' in widget(t).def.props, false);
  ui(t, { readOnly: true });
  assert.deepEqual(await fresh(), [{ readOnly: true }]);
});

test('S9: crafted action events never pollute, throw, emit for a hidden or disabled action, or echo a long name', async () => {
  const rows = JSON.parse(`[
    {"sku":"A","_actions":{"__proto__":"hidden","constructor":"hidden"}},
    {"sku":"B","_actions":["hidden","hidden"]},
    {"sku":"C","_actions":"hidden"},
    {"sku":"D","_actions":{"restart":"HIDDEN","details":"disabled","details":"hidden"}},
    {"sku":"E","_actions":{"restart":"enabled","restart":"hidden","details":"disabled"}}
  ]`);
  const t = table({}, rows);
  const ws = await connect();
  const other = await connect();
  const was = JSON.stringify(state(t));
  const ids = state(t).ids;
  const names = [
    '__proto__',
    'constructor',
    'toString',
    'hasOwnProperty',
    'valueOf',
    ['restart'],
    { a: 1 },
    null,
    'x'.repeat(1e6),
  ];
  for (const action of names) for (const id of ids) await fire(ws, t, 'action', { id, action });
  for (const id of [NaN, 1.5, '1', [1], {}, null, -1, 1e21, true])
    await fire(ws, t, 'action', { id, action: 'restart' });
  // the hidden, disabled and duplicate-key rows
  await fire(ws, t, 'action', { id: ids[3], action: 'details' });
  await fire(ws, t, 'action', { id: ids[4], action: 'restart' });
  await fire(ws, t, 'action', { id: ids[4], action: 'details' });
  ws.send(
    `{"t":"event","id":"${t.id}","event":"action","value":{"id":${ids[4]},"action":"restart","__proto__":{"polluted":1}}}`,
  );
  ws.send(
    `{"t":"event","id":"${t.id}","event":"action","value":{"id":${ids[0]},"action":"__proto__","constructor":{"prototype":{"polluted":1}}}}`,
  );
  await fire(ws, t, 'export', { count: 0 });
  assert.equal({}.polluted, undefined);
  assert.equal(actions(t).length, 0, 'nothing reaches the flow');
  assert.equal(JSON.stringify(state(t)), was, 'nothing stored');
  assert.equal(states(ws, t).length + states(other, t).length, 0);
  assert.equal(results(other, t).length, 0, 'a bystander hears nothing');
  assert.ok(results(ws, t).length > 0);
  for (const r of results(ws, t))
    assert.ok(String(r.action).length <= 200, `reply action ${String(r.action).length} chars`);
  // what the data allows still goes: keys that name no action change nothing, 'HIDDEN' is not a state
  for (const i of [0, 1, 2]) {
    await act(ws, t, i, 'restart');
    await act(ws, t, i, 'details');
  }
  await act(ws, t, 3, 'restart');
  assert.deepEqual(
    actions(t).map((m) => `${m.payload.row}:${m.payload.action}`),
    ['A:restart', 'A:details', 'B:restart', 'B:details', 'C:restart', 'C:details', 'D:restart'],
  );
  assert.equal({}.polluted, undefined);
});

test('S11: the role match is exact: another case, a user without roles and an anonymous browser are refused', async () => {
  const t = table({ editRoles: 'ops' });
  const was = JSON.stringify(state(t));
  const users = [
    { name: 'upper', roles: ['OPS'] },
    { name: 'other', roles: ['admin'] },
    { name: 'none' },
    { name: 'empty', roles: [] },
    { name: 'str', roles: 'admin,viewer' },
    null,
  ];
  for (const user of users) {
    const ws = await connect(user ?? undefined);
    await act(ws, t, 0, 'restart');
    assert.deepEqual(
      results(ws, t).map((r) => [r.status, r.reason, r.role]),
      [['refused', 'You need the role ops', true]],
      JSON.stringify(user),
    );
  }
  assert.equal(actions(t).length, 0, 'nothing emitted');
  assert.equal(JSON.stringify(state(t)), was);
  const ok = await connect({ name: 'olga', roles: ['ops'] });
  await act(ok, t, 0, 'restart');
  assert.equal(actions(t).length, 1);
});
