'use strict';
// #289 inline cell editing of tessera-table, through the public interface: the `edit` event over a real WebSocket (the
// browser a user connects with comes from the settings.tessera.auth hook), the node's output, the stored state, the
// per-client `props` answers and the confirm/reject message on the table input. Spec: odd/tasks/editable-table.md.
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
// generous: polling returns at once; a loaded machine (files in parallel, CI) needs time for 1000 ws messages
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
  { key: 'note', editable: true, editType: 'text', pattern: '[A-Z]{2}-\\d+' },
  { key: 'mode', editable: true, editType: 'select', options: 'run,stop' },
  { key: 'due', editable: true, editType: 'date' },
  { key: 'ro' },
];
const ROWS = () => [
  { sku: 'A1', qty: 5, note: 'AB-1', mode: 'run', due: '2026-01-02', ro: 'x' },
  { sku: 'B2', qty: 7, note: 'CD-2', mode: 'stop', due: '2026-02-03', ro: 'y' },
];
/** A table with editable columns, fed ROWS(). */
function table(config = {}, rows = ROWS()) {
  const t = new types['tessera-table']({
    id: `te${++seq}`,
    page: 'tep',
    topic: 'edits',
    columns: COLUMNS,
    rowKey: 'sku',
    ...config,
  });
  t.emit('input', { payload: rows }, t.send, () => {});
  return t;
}
const widget = (t) => hub.widgets.get(t.id);
const state = (t) => widget(t).state;
const reply = (t, msg) =>
  new Promise((resolve, reject) => t.emit('input', msg, t.send, (e) => (e ? reject(e) : resolve())));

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
/** The edit event of row `i` (by its server id, as the browser sends it). */
const edit = (ws, t, i, column, value) => fire(ws, t, 'edit', { id: state(t).ids[i], column, value });
const results = (ws, t) =>
  ws.got.filter((m) => m.t === 'props' && m.id === t.id && m.props.editResult).map((m) => m.props.editResult);
const states = (ws, t) => ws.got.filter((m) => m.t === 'state' && m.id === t.id);
const edits = (t) => t.sent.filter((m) => m.payload && 'column' in m.payload);

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  new types['tessera-base']({ id: 'base', title: 'Test', path: 'tessera', nav: 'sidebar' });
  new types['tessera-page']({ id: 'tep', base: 'base', title: 'Edit', path: 'edit', order: 0 });
  settings.tessera = { auth: (req) => (req.headers['x-test-user'] ? JSON.parse(req.headers['x-test-user']) : null) };
  await sleep(300);
});
after(() => {
  for (const ws of sockets) ws.terminate();
  server.closeAllConnections();
  return new Promise((r) => server.close(r));
});

test('S1: an editable column carries its type, limits, pattern and options in the props; the others are as before', async () => {
  const t = table();
  const cols = Object.fromEntries(widget(t).def.props.columns.map((c) => [c.key, c]));
  assert.deepEqual(cols.sku, { key: 'sku', title: 'SKU', format: 'text', align: 'left', width: null, decimals: null });
  assert.deepEqual(cols.ro, { key: 'ro', title: '', format: 'text', align: 'left', width: null, decimals: null });
  assert.deepEqual([cols.qty.editable, cols.qty.editType, cols.qty.min, cols.qty.max], [true, 'number', 0, 100]);
  assert.deepEqual([cols.note.editType, cols.note.pattern], ['text', '[A-Z]{2}-\\d+']);
  assert.deepEqual(cols.mode.options, [
    { label: 'run', value: 'run' },
    { label: 'stop', value: 'stop' },
  ]);
  assert.equal(cols.due.editType, 'date');
  // a pattern that is not a regular expression, or an unknown type, is dropped, never trusted
  const odd = table({ columns: [{ key: 'a', editable: true, editType: 'wat', pattern: '(' }] });
  const [a] = widget(odd).def.props.columns;
  assert.deepEqual([a.editable, a.editType, a.pattern], [true, 'text', undefined]);
});

test('S1/S2: the client and the server accept and refuse the same values, with the same message', async () => {
  const { checkCell } = require('../nodes/data.js').table;
  const { checkCell: client } = await import('../ui/src/lib/table-edit.js');
  const clean = Object.fromEntries(widget(table()).def.props.columns.map((c) => [c.key, c]));
  const cases = [
    ['qty', 5, { ok: true, value: 5 }],
    ['qty', '5,5', { ok: true, value: 5.5 }],
    ['qty', 101, { ok: false, error: 'Max 100' }],
    ['qty', -1, { ok: false, error: 'Min 0' }],
    ['qty', 'abc', { ok: false, error: 'Not a number' }],
    ['qty', '0x10', { ok: false, error: 'Not a number' }],
    ['qty', '1,000,000', { ok: false, error: 'Not a number' }],
    ['qty', { a: 1 }, { ok: false, error: 'Not a valid value' }],
    ['note', 'AB-12', { ok: true, value: 'AB-12' }],
    ['note', 'AB-12x', { ok: false, error: 'Does not match the format' }],
    ['note', 'xAB-12', { ok: false, error: 'Does not match the format' }],
    ['note', 'a'.repeat(2000), { ok: false, error: 'Too long' }],
    ['mode', 'stop', { ok: true, value: 'stop' }],
    ['mode', 'fly', { ok: false, error: 'Not an option' }],
    ['due', '2026-02-30', { ok: false, error: 'Invalid date' }],
    ['due', '2026-02-27', { ok: true, value: '2026-02-27' }],
  ];
  for (const [key, raw, want] of cases) {
    assert.deepEqual(checkCell(clean[key], raw), want, `server ${key} ${JSON.stringify(raw)}`);
    assert.deepEqual(client(clean[key], raw), want, `client ${key} ${JSON.stringify(raw)}`);
  }
});

test('S2: a valid edit emits { row, column, value } with the rowKey, and the browser that made it', async () => {
  const t = table({ confirm: false });
  const ws = await connect({ name: 'alice', roles: ['ops'] });
  await edit(ws, t, 1, 'qty', '42');
  const [m] = edits(t);
  assert.deepEqual(m.payload, { row: 'B2', column: 'qty', value: 42 }, 'typed, keyed by the rowKey column');
  assert.equal(m.topic, 'edits');
  assert.deepEqual(m._client, { id: ws.clientId, user: { name: 'alice', roles: ['ops'] } });
  assert.equal(m.edit, 'saved', 'the flow is told nothing is waiting for it');
});

test('S2: without a rowKey, `row` is the index of the row in the stored rows', async () => {
  const t = table({ rowKey: '' });
  const ws = await connect();
  await edit(ws, t, 1, 'note', 'ZZ-9');
  assert.deepEqual(edits(t)[0].payload, { row: 1, column: 'note', value: 'ZZ-9' });
  // a row with no key, or a key two rows share, is refused with a reason: a flow cannot tell which row it is
  const dup = table({}, [{ sku: 'A', qty: 1 }, { sku: 'A', qty: 2 }, { qty: 3 }]);
  await edit(ws, dup, 0, 'qty', 9);
  await edit(ws, dup, 2, 'qty', 9);
  assert.equal(edits(dup).length, 0);
  assert.deepEqual(
    results(ws, dup).map((r) => r.reason),
    ['The row key is not unique', 'The row has no key'],
  );
  assert.deepEqual(
    state(dup).rows.map((r) => r.qty),
    [1, 2, 3],
  );
});

test('S2: a value that fails the rules, from a crafted event, is refused: nothing emitted, stored or broadcast', async () => {
  const t = table({ confirm: true });
  const ws = await connect();
  const other = await connect();
  const was = JSON.stringify(state(t));
  const bad = [
    ['qty', 1000],
    ['qty', 'abc'],
    ['qty', { a: 1 }],
    ['note', 'nope'],
    ['mode', 'fly'],
    ['due', 'tomorrow'],
    ['ro', 'x'], // a column that is not editable
    ['nope', 'x'], // a column that does not exist
  ];
  for (const [column, value] of bad) await edit(ws, t, 0, column, value);
  ws.send(JSON.stringify({ t: 'event', id: t.id, event: 'edit', value: { id: 9999, column: 'qty', value: 1 } }));
  ws.send(JSON.stringify({ t: 'event', id: t.id, event: 'edit', value: null }));
  await fire(ws, t, 'edit', 'garbage');
  await sleep(50);
  assert.equal(edits(t).length, 0, 'nothing reaches the flow');
  assert.equal(JSON.stringify(state(t)), was, 'nothing stored');
  assert.equal(states(other, t).length, 0, 'nothing broadcast');
  assert.equal(results(other, t).length, 0, 'the other browser hears nothing');
  assert.deepEqual(
    results(ws, t).map((r) => [r.column, r.status]),
    bad.map(([column]) => [column, 'refused']).concat([['qty', 'refused']]),
    'the browser that sent them is told, each with a reason',
  );
  assert.ok(results(ws, t).every((r) => typeof r.reason === 'string' && r.reason));
  assert.equal(
    ws.got.some((m) => m.t === 'state' && m.id === t.id),
    false,
  );
});

test('S3 (confirm on): the cell stays pending, nothing stored; confirm saves it and every browser gets it', async () => {
  const t = table({ confirm: true });
  const ws = await connect();
  const other = await connect();
  await edit(ws, t, 0, 'qty', 20);
  assert.equal(edits(t)[0].edit, 'pending', 'the flow is told a reply is expected');
  assert.equal(state(t).rows[0].qty, 5, 'not stored while pending');
  assert.equal(states(other, t).length, 0);
  assert.equal(results(ws, t).length, 0, 'still waiting: no answer yet');
  // the flow answers with the output message it got, plus msg.edit (the row and column come from its payload)
  await reply(t, { ...edits(t)[0], edit: 'confirm' });
  await waitFor(() => states(other, t).length && results(ws, t).length);
  assert.equal(state(t).rows[0].qty, 20, 'saved');
  assert.equal(states(other, t).at(-1).state.rows[0].qty, 20, 'the other browser sees it');
  assert.equal(states(ws, t).at(-1).state.rows[0].qty, 20);
  assert.deepEqual(
    [results(ws, t)[0].status, results(ws, t)[0].column, results(ws, t)[0].id],
    ['saved', 'qty', state(t).ids[0]],
  );
  assert.equal(results(other, t).length, 0, 'the answer is for the browser that edited');
  assert.equal(edits(t).length, 1, 'confirming emits nothing');
  // a second confirm has nothing pending: ignored
  const n = states(other, t).length;
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await sleep(50);
  assert.equal(states(other, t).length, n);
  // the later browser's init has it
  const later = await connect();
  assert.equal(later.init.widgets.find((w) => w.id === t.id).state.rows[0].qty, 20);
});

test('S3 (confirm on): reject reverts, with its reason, in the browser that edited only; a reject object names the cell', async () => {
  const t = table({ confirm: true });
  const ws = await connect();
  const other = await connect();
  await edit(ws, t, 1, 'mode', 'run');
  await reply(t, { edit: { action: 'reject', row: 'B2', column: 'mode', reason: 'Line is busy' } });
  await waitFor(() => results(ws, t).length);
  assert.deepEqual(
    [results(ws, t)[0].status, results(ws, t)[0].reason, results(ws, t)[0].column],
    ['rejected', 'Line is busy', 'mode'],
  );
  assert.equal(state(t).rows[1].mode, 'stop', 'unchanged');
  assert.equal(states(other, t).length + states(ws, t).length, 0, 'no state change broadcast');
  assert.equal(results(other, t).length, 0);
  // no reason: a default one
  await edit(ws, t, 0, 'qty', 1);
  await reply(t, { edit: 'reject', payload: { row: 'A1', column: 'qty' } });
  await waitFor(() => results(ws, t).length === 2);
  assert.equal(results(ws, t)[1].reason, 'Rejected');
  assert.equal(state(t).rows[0].qty, 5);
  // a row replaced by the flow while pending: confirm says the row is gone and changes nothing
  await edit(ws, t, 0, 'qty', 2);
  t.emit('input', { payload: [{ sku: 'Z', qty: 1 }] }, t.send, () => {});
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await waitFor(() => results(ws, t).length === 3);
  assert.deepEqual([results(ws, t)[2].status, results(ws, t)[2].reason], ['rejected', 'The row is gone']);
  assert.deepEqual(state(t).rows, [{ sku: 'Z', qty: 1 }]);
});

test('S3 (confirm on): a cell waiting for another browser is refused; the same browser may replace its own edit', async () => {
  const t = table({ confirm: true });
  const ws = await connect();
  const other = await connect();
  await edit(ws, t, 0, 'qty', 1);
  await edit(other, t, 0, 'qty', 2);
  assert.equal(edits(t).length, 1);
  assert.equal(results(other, t)[0].reason, 'A change to this cell is waiting for confirmation');
  await edit(ws, t, 0, 'qty', 3);
  assert.deepEqual(
    edits(t).map((m) => m.payload.value),
    [1, 3],
  );
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await waitFor(() => results(ws, t).length);
  assert.equal(state(t).rows[0].qty, 3, 'the latest one is the one saved');
});

test('S3 (confirm off): saved at once and broadcast, the flow only receives the edit', async () => {
  const t = table({ confirm: false });
  const ws = await connect();
  const other = await connect();
  await edit(ws, t, 0, 'note', 'ZZ-1');
  assert.equal(state(t).rows[0].note, 'ZZ-1');
  // the flow output is synchronous; the sockets may still be delivering under load
  await waitFor(() => states(other, t).length && results(ws, t).length);
  assert.equal(states(other, t).at(-1).state.rows[0].note, 'ZZ-1');
  assert.equal(results(ws, t)[0].status, 'saved');
  assert.equal(edits(t).length, 1);
  assert.equal(edits(t)[0].edit, 'saved');
  // a nested column key edits the nested value
  const n = table({ rowKey: '', columns: [{ key: 'm.temp', editable: true, editType: 'number' }] }, [
    { id: 7, m: { temp: 1 } },
  ]);
  await edit(ws, n, 0, 'm.temp', 4);
  assert.deepEqual(state(n).rows[0], { id: 7, m: { temp: 4 } });
});

test('S5: editRoles: a browser without the role is refused with a reason it alone hears; with the role it edits', async () => {
  const t = table({ confirm: false, editRoles: ' ops , admin ' });
  const anon = await connect();
  const viewer = await connect({ name: 'vic', roles: ['viewer'] });
  const ops = await connect({ name: 'olga', roles: ['ops'] });
  const was = JSON.stringify(state(t));
  await edit(anon, t, 0, 'qty', 9);
  await edit(viewer, t, 0, 'qty', 9);
  assert.equal(edits(t).length, 0);
  assert.equal(JSON.stringify(state(t)), was, 'nothing stored');
  assert.equal(states(ops, t).length, 0, 'nothing broadcast');
  for (const ws of [anon, viewer]) {
    assert.deepEqual(
      results(ws, t).map((r) => [r.status, r.reason, r.role]),
      [['refused', 'You need the role ops, admin', true]],
    );
  }
  assert.equal(results(ops, t).length, 0);
  await edit(ops, t, 0, 'qty', 9);
  assert.equal(edits(t).length, 1);
  assert.equal(state(t).rows[0].qty, 9);
  // roles that name nobody: nobody edits, and the table is not editable for anyone (the browser knows at once)
  const nobody = table({ editRoles: ', ,' });
  assert.equal(
    widget(nobody).def.props.columns.some((c) => c.editable),
    false,
  );
  const nobodyState = JSON.stringify(state(nobody));
  await edit(ops, nobody, 0, 'qty', 9);
  assert.equal(edits(nobody).length, 0);
  assert.equal(JSON.stringify(state(nobody)), nobodyState, 'a crafted event changes nothing');
  assert.equal(results(ops, nobody).length, 0, 'it is ignored, like an edit to a table with nothing editable');
  // no roles: anyone who sees the page
  const open = table({ confirm: false });
  await edit(anon, open, 0, 'qty', 9);
  assert.equal(edits(open).length, 1);
});

test('S3: the edit fields of msg.ui.columns are cleaned like the node ones, and the table with no editable column ignores edits', async () => {
  const t = table({ confirm: false });
  t.emit(
    'input',
    { ui: { columns: [{ key: 'qty', editable: true, editType: 'number', max: '10' }, { key: 'sku' }] } },
    t.send,
    () => {},
  );
  assert.equal(widget(t).def.props.columns[0].max, 10);
  const ws = await connect();
  await edit(ws, t, 0, 'qty', 11);
  assert.equal(results(ws, t)[0].reason, 'Max 10');
  t.emit('input', { ui: { columns: [{ key: 'qty' }] } }, t.send, () => {});
  const before = results(ws, t).length;
  await edit(ws, t, 0, 'qty', 5);
  assert.equal(edits(t).length, 0);
  assert.equal(state(t).rows[0].qty, 5);
  assert.ok(results(ws, t).length >= before);
});

test('S6: a table with no editable column behaves as before: props, state, init, row click, CSV event and edits ignored', async () => {
  const cols = [{ key: 'sku' }, { key: 'qty', format: 'number', decimals: 1 }];
  const t = table({ columns: cols, rowKey: 'sku', confirm: true, editRoles: 'ops' }, [
    { sku: 'A', qty: 1 },
    { sku: 'B', qty: 2 },
  ]);
  const w = widget(t);
  // the props carry exactly the keys a table had before the feature: WS bytes unchanged
  assert.deepEqual(w.def.props, {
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
  });
  assert.deepEqual(Object.keys(w.state).sort(), ['ids', 'rows', 'seq']);
  const ws = await connect();
  const init = ws.init.widgets.find((x) => x.id === t.id);
  assert.equal(JSON.stringify(init.props), JSON.stringify(w.def.props));
  // the row click still emits the row as it is
  ws.send(JSON.stringify({ t: 'event', id: t.id, event: 'select', value: w.state.ids[1] }));
  await waitFor(() => t.sent.length === 1);
  assert.deepEqual(
    [t.sent[0].payload, t.sent[0].topic, t.sent[0]._client],
    [{ sku: 'B', qty: 2 }, 'edits', { id: ws.clientId }],
  );
  // the CSV export event still answers
  await fire(ws, t, 'export', { count: 2 });
  assert.equal(t.sent.at(-1).payload.what, 'table');
  // an edit event changes nothing and is not answered
  const was = JSON.stringify(w.state);
  const k = t.sent.length;
  await fire(ws, t, 'edit', { id: w.state.ids[0], column: 'qty', value: 9 });
  assert.equal(JSON.stringify(w.state), was);
  assert.equal(t.sent.length, k + 1, 'only the export marker answered');
  assert.equal(results(ws, t).length, 0);
});

test('S4: the CSV includes the pending edits, as the table shows them; saved and rejected cells are the stored value', async () => {
  const { withPending, cellKey } = await import('../ui/src/lib/table-edit.js');
  const { tableCsv } = await import('../ui/src/lib/table.js');
  const rows = [
    { sku: 'A1', qty: 5, m: { temp: 1 } },
    { sku: 'B2', qty: 7, m: { temp: 2 } },
  ];
  const ids = [11, 1];
  const props = { columns: [{ key: 'sku' }, { key: 'qty', format: 'number' }, { key: 'm.temp', format: 'number' }] };
  const cells = {
    [cellKey(11, 'qty')]: { state: 'pending', value: 20 },
    [cellKey(11, 'm.temp')]: { state: 'pending', value: 9 },
    [cellKey(1, 'qty')]: { state: 'rejected', reason: 'No' }, // id 1 must not match the pending edits of id 11
  };
  const was = JSON.stringify(rows);
  assert.deepEqual(tableCsv(props, withPending(rows, ids, cells)).rows, [
    ['A1', '20', '9'],
    ['B2', '7', '2'],
  ]);
  assert.equal(JSON.stringify(rows), was, 'the stored rows are not touched');
  assert.equal(withPending(rows, ids, {}), rows, 'nothing pending: the same rows');
});

test('S6: msg.edit that is not a confirm or reject answer is data: the rows are stored, with or without editable columns', async () => {
  for (const [name, config] of [
    ['an editable table', {}],
    ['a plain table', { columns: [{ key: 'sku' }, { key: 'qty' }] }],
  ]) {
    const t = table(config);
    for (const edit of ['saved', 'pending', 'anything', true, 5, { pending: true }, { action: 'nope' }]) {
      t.emit('input', { payload: [{ sku: 'N1', qty: 1 }], edit }, t.send, () => {});
      assert.deepEqual(state(t).rows, [{ sku: 'N1', qty: 1 }], `${name}: edit ${JSON.stringify(edit)} carries data`);
    }
  }
  // the answer itself still carries no rows on an editable table, and on a plain one it is data like any other
  const t = table();
  const was = JSON.stringify(state(t));
  for (const edit of ['confirm', 'reject', { action: 'confirm' }, { action: 'reject', reason: 'x' }]) {
    t.emit('input', { payload: [{ sku: 'N1' }], edit }, t.send, () => {});
    assert.equal(JSON.stringify(state(t)), was, `answer ${JSON.stringify(edit)} is not data`);
  }
  const plain = table({ columns: [{ key: 'sku' }] });
  plain.emit('input', { payload: [{ sku: 'N1' }], edit: 'confirm' }, plain.send, () => {});
  assert.deepEqual(state(plain).rows, [{ sku: 'N1' }]);
});

test('S1/S2: the server bounds the time a pattern may take: a catastrophic one is refused fast, a normal one still matches', async () => {
  const { checkCell } = require('../nodes/data.js').table;
  const { checkCell: client } = await import('../ui/src/lib/table-edit.js');
  const col = { editType: 'text', pattern: '(a+)+' };
  const t0 = Date.now();
  assert.deepEqual(checkCell(col, 'a'.repeat(40) + '!'), { ok: false, error: 'Does not match the format' });
  assert.ok(Date.now() - t0 < 500, `took ${Date.now() - t0} ms`);
  assert.deepEqual(checkCell(col, 'aaa'), { ok: true, value: 'aaa' });
  const normal = { editType: 'text', pattern: '[A-Z]{2}-\\d+' };
  for (const v of ['AB-12', 'ab-12', 'AB-12x', '']) {
    assert.deepEqual(checkCell(normal, v), client(normal, v), `server and browser agree on ${JSON.stringify(v)}`);
  }
  // the same bound through the event: nothing emitted or stored, and the node answers at once
  const t = table({ columns: [{ key: 'sku' }, { key: 'note', editable: true, editType: 'text', pattern: '(a+)+' }] });
  const ws = await connect();
  const start = Date.now();
  await edit(ws, t, 0, 'note', 'a'.repeat(40) + '!');
  assert.ok(Date.now() - start < 1000);
  assert.equal(edits(t).length, 0);
  await waitFor(() => results(ws, t).length);
  assert.equal(results(ws, t)[0].reason, 'Does not match the format');
});

test('S3: pending edits of rows that left the table are dropped (the editor is told); one whose row survives is kept', async () => {
  const t = table({ confirm: true });
  const ws = await connect();
  const other = await connect();
  await edit(ws, t, 0, 'qty', 11); // A1
  await edit(ws, t, 1, 'qty', 22); // B2
  assert.equal(widget(t).pending.size, 2);
  const oldA1 = state(t).ids[0];
  // the flow replaces the rows: A1 is still there (same rowKey, a new server id), B2 is not
  t.emit(
    'input',
    {
      payload: [
        { sku: 'A1', qty: 5 },
        { sku: 'Z9', qty: 1 },
      ],
    },
    t.send,
    () => {},
  );
  assert.equal(widget(t).pending.size, 1, 'B2 is dropped');
  await waitFor(() => results(ws, t).length === 1);
  assert.deepEqual(
    [results(ws, t)[0].status, results(ws, t)[0].column, results(ws, t)[0].reason],
    ['rejected', 'qty', 'The row is gone'],
  );
  assert.equal(results(other, t).length, 0, 'only the editor is told');
  // #334: the editor is told the new id of its kept edit, so it keeps the marker (and the CSV, and the edit guard)
  const moved = (c) => c.got.filter((m) => m.t === 'props' && m.id === t.id && m.props.pendingMoved);
  await waitFor(() => moved(ws).length === 1);
  assert.deepEqual(moved(ws)[0].props, { pendingMoved: [{ from: oldA1, id: state(t).ids[0], column: 'qty' }] });
  assert.equal(moved(other).length, 0, 'only the editor is told the new id');
  await reply(t, { edit: 'confirm', payload: { row: 'A1', column: 'qty' } });
  await waitFor(() => results(ws, t).length === 2);
  assert.equal(results(ws, t)[1].status, 'saved');
  assert.equal(results(ws, t)[1].id, state(t).ids[0], 'answered with the id the row has now');
  assert.deepEqual(state(t).rows, [
    { sku: 'A1', qty: 11 },
    { sku: 'Z9', qty: 1 },
  ]);
  assert.equal(widget(t).pending.size, 0);
  // rounds of replace and edit do not pile up, with a rowKey or with the index
  for (const rowKey of ['sku', '']) {
    const r = table({ confirm: true, rowKey });
    for (let i = 0; i < 20; i++) {
      await edit(ws, r, 0, 'qty', i);
      r.emit('input', { payload: [{ sku: `N${i}`, qty: 1 }] }, r.send, () => {});
    }
    assert.ok((widget(r).pending?.size ?? 0) <= 1, `rowKey "${rowKey}": ${widget(r).pending?.size}`);
  }
  // and the map has a ceiling: an edit past it is refused with a reason
  const rows = Array.from({ length: 1001 }, (_, k) => ({ sku: `K${k}`, qty: 1 }));
  const many = table({ confirm: true, maxRows: 2000 }, rows);
  for (const id of state(many).ids)
    ws.send(JSON.stringify({ t: 'event', id: many.id, event: 'edit', value: { id, column: 'qty', value: 2 } }));
  // one socket, in order: the export answer comes after every edit above. Wait for it, not for the first output (an
  // edit sends one too, so `fire` could return with edits still to come)
  ws.send(JSON.stringify({ t: 'event', id: many.id, event: 'export', value: { count: 0 } }));
  await waitFor(() => many.sent.some((m) => m.payload?.what));
  assert.equal(widget(many).pending.size, 1000);
  assert.equal(edits(many).length, 1000);
  await waitFor(() => results(ws, many).length);
  assert.equal(results(ws, many).at(-1).reason, 'Too many edits are waiting for the flow');
});
