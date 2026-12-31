'use strict';
// #292 (ISA-18.2): shelving an alarm of a tessera-alarm-rules node from a bound alarm list. Through the public
// interface: the list's `shelve` / `unshelve` events (a real WebSocket for the ones that carry a user), the rules node's
// outputs, the lists' state, the audio widget bound to the node and the stored (#83) state. Spec: odd/tasks/alarm-shelving.md.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const WebSocket = require('ws');

const types = {};
let server;
let port;
let hub;
let seq = 0;
// #302: the audit log writes under userDir
const settings = { httpNodeRoot: '/', userDir: fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-shelf-')) };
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
        node.status = (s) => (node.lastStatus = s);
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
const contexts = new Map(); // a context store per node id, kept across "deploys" like Node-RED's
function rules(config, { ctx = true } = {}) {
  const id = config.id || `r${++seq}`;
  const Ctor = types['tessera-alarm-rules'];
  const proto = Object.create(Ctor.prototype);
  if (ctx) {
    if (!contexts.has(id)) contexts.set(id, new Map());
    const store = contexts.get(id);
    proto.context = () => ({
      get: (k) => store.get(k),
      set: (k, v, done) => (store.set(k, structuredClone(v)), done && done()),
    });
  }
  const node = Object.create(proto);
  Ctor.call(node, { id, ...config });
  return node;
}
const close = (node, removed = false) => new Promise((r) => node.emit('close', removed, r));
const engine = (n) => hub.alarmRules.get(n.id);
const tag = (name, value) => hub.setTag(name, value, 'good', 0, 'test');
const list = (config = {}) => new types['tessera-alarms']({ id: `sh${++seq}`, page: 'shp', ...config });
const audio = (config = {}) => new types['tessera-audio']({ id: `sha${++seq}`, page: 'shp', ...config });
const view = (l) => hub.widgets.get(l.id).state;
const widget = (l) => hub.widgets.get(l.id);
const stored = (n) => contexts.get(n.id).get('state');
const kinds = (n) => n.sent.map((m) => m.payload.state);
const RULE = { tag: 'SH/Level', when: '>', limit: 1, priority: 1, text: 'Tank high' };
const ID = 'SH/Level:>1';
const MIN = 60000;

// ---- a browser: a real socket whose user comes from the settings.tessera.auth hook
const sockets = new Set();
const connect = (user) =>
  new Promise((resolve) => {
    const headers = user ? { 'x-test-user': JSON.stringify(user) } : {};
    const ws = new WebSocket(`ws://127.0.0.1:${port}/tessera/ws?v=2`, { headers });
    sockets.add(ws);
    ws.on('error', () => {});
    ws.got = []; // everything but the init (#328: the refusals are per-client `props` messages)
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.t === 'hb') return; // the 5 s heartbeat may land inside any test
      if (m.t !== 'init') ws.got.push(m);
      else ws.init = raw.toString();
      if (m.t === 'init' && m.clientId && !ws.clientId) {
        ws.clientId = m.clientId;
        resolve(ws);
      }
    });
  });
// Sends an event and waits until the hub handled it: the same socket's next event (an `export` of the list, which the
// list always answers) is handled after it.
async function fire(ws, l, event, value) {
  const k = l.sent.length;
  ws.send(JSON.stringify({ t: 'event', id: l.id, event, value }));
  ws.send(JSON.stringify({ t: 'event', id: l.id, event: 'export', value: { count: 0 } }));
  await waitFor(() => l.sent.length > k);
}
const shelve = (ws, l, id, minutes, reason) => fire(ws, l, 'shelve', { id, minutes, reason });

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  new types['tessera-base']({ id: 'base', title: 'Test', path: 'tessera', nav: 'sidebar' });
  new types['tessera-page']({ id: 'shp', base: 'base', title: 'Shelf', path: 'shelf', order: 0 });
  settings.tessera = { auth: (req) => (req.headers['x-test-user'] ? JSON.parse(req.headers['x-test-user']) : null) };
  await sleep(300);
});
after(() => {
  fs.rmSync(settings.userDir, { recursive: true, force: true });
  for (const ws of sockets) ws.terminate();
  server.closeAllConnections();
  return new Promise((r) => server.close(r));
});

/** Asserts that `fn` changes nothing: not the engine's state, the outputs, nor what the list shows. */
async function unchanged(n, lists, fn) {
  const was = JSON.stringify([engine(n).state, lists.map(view)]);
  const sent = n.sent.length;
  await fn();
  assert.equal(JSON.stringify([engine(n).state, lists.map(view)]), was);
  assert.equal(n.sent.length, sent);
}

test('S1/S5: an operator shelves an active alarm with a duration and a reason: the node outputs it, the lists show it, it is not acknowledged', async () => {
  const n = rules({ id: 'sh-a', rules: [RULE] });
  const a = list({ source: 'sh-a' });
  const b = list({ source: 'sh-a' });
  tag('SH/Level', 5);
  const ws = await connect({ name: 'alice', roles: ['ops'] });
  const t0 = Date.now();
  await shelve(ws, a, ID, 15, '  Sensor drifting ');
  const shelved = engine(n).state.active[0];
  assert.deepEqual(shelved.shelved.user, 'alice');
  assert.equal(shelved.shelved.reason, 'Sensor drifting');
  assert.ok(shelved.shelved.until >= t0 + 15 * MIN && shelved.shelved.until <= Date.now() + 15 * MIN);
  assert.equal(shelved.ack, false, 'shelving does not acknowledge');
  assert.equal(shelved.cleared, false);
  for (const l of [a, b]) assert.deepEqual(view(l).active, engine(n).state.active);
  assert.deepEqual(kinds(n), ['raised', 'shelved']);
  const m = n.sent.at(-1);
  assert.deepEqual(m.payload, {
    tag: 'SH/Level',
    rule: ID,
    state: 'shelved',
    priority: 1,
    severity: 'critical',
    text: 'Tank high',
    value: null,
    quality: null,
    ts: m.payload.ts,
    user: 'alice',
    reason: 'Sensor drifting',
    until: shelved.shelved.until,
  });
  assert.equal(m.topic, 'SH/Level');
  assert.deepEqual(m._client, { id: ws.clientId, user: { name: 'alice', roles: ['ops'] } });
  assert.equal(a.sent.filter((x) => x.payload.state).length, 0, 'the list itself emits nothing');
  // the history shows the entry (S5)
  const [h] = engine(n).state.history;
  assert.deepEqual(h, {
    id: ID,
    kind: 'shelved',
    severity: 'critical',
    text: 'Tank high',
    cond: 'SH/Level > 1', // #322: the rule's condition, which the list shows
    time: shelved.shelved.time,
    user: 'alice',
    reason: 'Sensor drifting',
    until: shelved.shelved.until,
  });
  assert.deepEqual(view(a).history, engine(n).state.history);
  const state = engine(n).state;
  for (const x of [a, b, n]) await close(x, true); // closing flushes the pending write
  assert.deepEqual(stored(n), state, 'stored as the engine has it');
});

test('S1: the list is told what it may offer: the fixed choices up to shelveMax (8 h by default) and the roles', async () => {
  const full = rules({ id: 'sh-b1', rules: [RULE] });
  const short = rules({ id: 'sh-b2', rules: [RULE], shelveMax: '1', shelveRoles: ' ops , admin ' });
  const none = rules({ id: 'sh-b3', rules: [RULE], shelveMax: '0' });
  const junk = rules({ id: 'sh-b4', rules: [RULE], shelveMax: 'x' });
  const ls = ['sh-b1', 'sh-b2', 'sh-b3', 'sh-b4'].map((source) => list({ source }));
  assert.deepEqual(
    ls.map((l) => view(l).shelve),
    [
      { choices: [15, 60, 240, 480], roles: [] },
      { choices: [15, 60], roles: ['ops', 'admin'] },
      { choices: [], roles: [] },
      { choices: [15, 60, 240, 480], roles: [] },
    ],
  );
  for (const x of [...ls, full, short, none, junk]) await close(x, true);
});

test('S1: a refused shelve (empty reason, over shelveMax, not a choice, unknown, cleared or shelved already) changes nothing', async () => {
  const n = rules({ id: 'sh-c', rules: [RULE, { ...RULE, tag: 'SH/Other' }], shelveMax: '1' });
  const l = list({ source: 'sh-c' });
  const flow = list({ source: '' });
  tag('SH/Level', 5);
  tag('SH/Other', 5);
  tag('SH/Other', 0); // cleared, not acknowledged
  const ws = await connect();
  await unchanged(n, [l], async () => {
    await shelve(ws, l, ID, 15, '');
    await shelve(ws, l, ID, 15, '   ');
    await shelve(ws, l, ID, 15, 7); // not text
    await shelve(ws, l, ID, 15, undefined);
    await shelve(ws, l, ID, 240, 'too long'); // over this node's shelveMax (1 h)
    await shelve(ws, l, ID, 480, 'too long');
    await shelve(ws, l, ID, 30, 'not one of the choices');
    await shelve(ws, l, ID, '15', 'a string');
    await shelve(ws, l, ID, -15, 'negative');
    await shelve(ws, l, 'SH/Nope:>1', 15, 'unknown id');
    await shelve(ws, l, 'SH/Other:>1', 15, 'cleared');
    await shelve(ws, l, undefined, 15, 'no id');
    await fire(ws, l, 'shelve', null);
    await fire(ws, l, 'shelve', 'SH/Level:>1');
    await fire(ws, flow, 'shelve', { id: ID, minutes: 15, reason: 'a flow-fed list offers none' });
  });
  assert.equal(flow.sent.filter((x) => x.payload.state).length, 0);
  await shelve(ws, l, ID, 60, 'ok'); // the longest one this node offers
  assert.equal(engine(n).state.active[0].shelved.reason, 'ok');
  await unchanged(n, [l], () => shelve(ws, l, ID, 15, 'second time')); // already shelved
  assert.equal(engine(n).state.active[0].shelved.reason, 'ok');
  const state = engine(n).state;
  for (const x of [l, flow, n]) await close(x, true);
  assert.deepEqual(stored(n), state);
});

test('S2/S5: unshelve from the list: the node outputs unshelved (reason manual, the user), the alarm is as it was, the history has the entry', async () => {
  const n = rules({ id: 'sh-d', rules: [RULE] });
  const l = list({ source: 'sh-d' });
  tag('SH/Level', 5);
  const ws = await connect({ name: 'alice', roles: [] });
  const bob = await connect({ name: 'bob', roles: [] });
  await shelve(ws, l, ID, 60, 'noisy');
  const until = engine(n).state.active[0].shelved.until;
  await unchanged(n, [l], async () => {
    await fire(bob, l, 'unshelve', 'SH/Nope:>1'); // unknown
    await fire(bob, l, 'unshelve', undefined);
  });
  await fire(bob, l, 'unshelve', ID);
  assert.equal('shelved' in engine(n).state.active[0], false);
  assert.equal(engine(n).state.active[0].ack, false);
  const m = n.sent.at(-1);
  assert.deepEqual(
    { ...m.payload, ts: 0 },
    {
      tag: 'SH/Level',
      rule: ID,
      state: 'unshelved',
      priority: 1,
      severity: 'critical',
      text: 'Tank high',
      value: null,
      quality: null,
      ts: 0,
      user: 'bob',
      reason: 'manual',
      until,
    },
  );
  assert.equal(m._client.id, bob.clientId);
  assert.deepEqual(
    engine(n).state.history.map((h) => [h.kind, h.user, h.reason]),
    [
      ['unshelved', 'bob', 'manual'],
      ['shelved', 'alice', 'noisy'],
    ],
  );
  assert.deepEqual(view(l).history, engine(n).state.history);
  await unchanged(n, [l], () => fire(bob, l, 'unshelve', ID)); // not shelved any more
  tag('SH/Level', 0);
  await close(l, true);
  await close(n, true);
});

test('S2/S5: the expiry unshelves by itself: reason expired, no user; the alarm is as it was', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  try {
    const n = rules({ id: 'sh-e', rules: [RULE] });
    const l = list({ source: 'sh-e' });
    tag('SH/Level', 5);
    widget(l).onEvent('shelve', { id: ID, minutes: 15, reason: 'wait' }, 'anon');
    const until = engine(n).state.active[0].shelved.until;
    assert.equal(until, 1_000_000 + 15 * MIN);
    mock.timers.tick(15 * MIN - 1);
    assert.deepEqual(kinds(n), ['raised', 'shelved'], 'not yet');
    mock.timers.tick(1);
    assert.deepEqual(kinds(n), ['raised', 'shelved', 'unshelved']);
    assert.deepEqual(n.sent.at(-1).payload, {
      tag: 'SH/Level',
      rule: ID,
      state: 'unshelved',
      priority: 1,
      severity: 'critical',
      text: 'Tank high',
      value: null,
      quality: null,
      ts: until,
      user: null,
      reason: 'expired',
      until,
    });
    assert.equal('_client' in n.sent.at(-1), false);
    assert.equal('shelved' in engine(n).state.active[0], false);
    assert.equal(view(l).active[0].shelved, undefined);
    assert.equal(engine(n).state.history[0].kind, 'unshelved');
    // #302: the expiry is in the audit log too, with no user
    const { time, ...e } = (await auditEntries()).filter((x) => x.node === 'sh-e').at(-1);
    assert.deepEqual(e, {
      kind: 'alarm',
      action: 'unshelved',
      node: 'sh-e',
      alarm: ID,
      text: 'Tank high',
      user: null,
      reason: 'expired',
      until,
    });
    mock.timers.tick(60 * MIN);
    assert.equal(n.sent.length, 3, 'a timer fires once');
    // a manual unshelve cancels the timer
    widget(l).onEvent('shelve', { id: ID, minutes: 15, reason: 'again' }, 'anon');
    widget(l).onEvent('unshelve', ID, 'anon');
    mock.timers.tick(30 * MIN);
    assert.deepEqual(kinds(n).slice(3), ['shelved', 'unshelved']);
    await close(l, true);
    await close(n, true);
  } finally {
    mock.timers.reset();
  }
});

test('S2: the expiry survives a redeploy when the node persists: re-armed from the stored time; one already past unshelves at the start', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 5_000_000 });
  try {
    const config = { id: 'sh-f', persist: 'yes', rules: [RULE] };
    const n = rules(config);
    const l = list({ source: 'sh-f' });
    tag('SH/Level', 5);
    widget(l).onEvent('shelve', { id: ID, minutes: 60, reason: 'maintenance' }, 'anon');
    await close(n); // a redeploy: the write is flushed
    await close(l, true);
    assert.equal(stored(n).active[0].shelved.until, 5_000_000 + 60 * MIN);
    mock.timers.tick(10 * MIN);
    const again = rules(config);
    assert.equal(engine(again).state.active[0].shelved.reason, 'maintenance');
    assert.equal(again.sent.length, 0);
    mock.timers.tick(50 * MIN - 1);
    assert.equal(again.sent.length, 0);
    mock.timers.tick(1);
    assert.deepEqual(kinds(again), ['unshelved']);
    assert.equal(again.sent[0].payload.reason, 'expired');
    assert.equal(again.sent[0].payload.user, null);
    assert.equal(again.sent[0].payload.ts, 5_000_000 + 60 * MIN);
    await close(again); // an expiry past while the node was down: unshelved at the start
    const stale = stored(again);
    stale.active[0].shelved = { time: 1, until: 5_000_000 + 60 * MIN - 1, user: 'x', reason: 'old' };
    contexts.get('sh-f').set('state', stale);
    const third = rules(config);
    mock.timers.tick(0);
    assert.deepEqual(kinds(third), ['unshelved']);
    assert.equal('shelved' in engine(third).state.active[0], false);
    assert.equal(third.sent[0].payload.reason, 'expired');
    await close(third, true);
  } finally {
    mock.timers.reset();
  }
});

test('S3: the audio widget bound to the node does not sound for a shelved alarm, and does when it is unshelved unacknowledged', async () => {
  const n = rules({ id: 'sh-g', rules: [RULE, { ...RULE, tag: 'SH/Minor', priority: 2, text: 'Minor' }] });
  const a = audio({ source: 'sh-g', fromPriority: '2' });
  const l = list({ source: 'sh-g' });
  const ws = await connect();
  tag('SH/Level', 5);
  assert.equal(widget(a).state.alarm, 'critical');
  await shelve(ws, l, ID, 15, 'silence');
  assert.equal(widget(a).state.alarm, null);
  tag('SH/Minor', 5);
  assert.equal(widget(a).state.alarm, 'major', 'another alarm still sounds');
  await fire(ws, l, 'unshelve', ID);
  assert.equal(widget(a).state.alarm, 'critical');
  await shelve(ws, l, ID, 15, 'again');
  tag('SH/Level', 0); // its shelve ends with it: cleared and unacknowledged does not sound either
  assert.equal(widget(a).state.alarm, 'major');
  tag('SH/Minor', 0);
  for (const x of [a, l, n]) await close(x, true);
});

test('S3: the browser helpers: a shelved alarm is not counted and sorts after the others', async () => {
  const { sortAlarms, counts } = await import('../ui/src/lib/alarms.js');
  const list = [
    { id: 'a', severity: 'critical', time: 1, ack: false, shelved: { until: 9, user: null, reason: 'r' } },
    { id: 'b', severity: 'minor', time: 2, ack: true },
    { id: 'c', severity: 'major', time: 3, ack: false },
  ];
  assert.deepEqual(
    sortAlarms(list, 'severity').map((a) => a.id),
    ['c', 'b', 'a'],
  );
  assert.deepEqual(counts(list), { critical: 0, major: 1, minor: 1, info: 0 });
});

test('S4: shelveRoles: a user without the role, and an anonymous one, are refused; one with it shelves and unshelves, with the name in the output', async () => {
  const n = rules({ id: 'sh-h', rules: [RULE], shelveRoles: 'ops, admin' });
  const l = list({ source: 'sh-h' });
  tag('SH/Level', 5);
  const [anon, viewer, ops] = [
    await connect(),
    await connect({ name: 'vic', roles: ['viewer'] }),
    await connect({ name: 'olga', roles: ['admin'] }),
  ];
  await unchanged(n, [l], async () => {
    await shelve(anon, l, ID, 15, 'no user');
    await shelve(viewer, l, ID, 15, 'no role');
  });
  await shelve(ops, l, ID, 15, 'allowed');
  assert.equal(n.sent.at(-1).payload.user, 'olga');
  await unchanged(n, [l], () => fire(viewer, l, 'unshelve', ID));
  await unchanged(n, [l], () => fire(anon, l, 'unshelve', ID));
  assert.ok(engine(n).state.active[0].shelved);
  await fire(ops, l, 'unshelve', ID);
  assert.equal(n.sent.at(-1).payload.user, 'olga');
  assert.equal('shelved' in engine(n).state.active[0], false);
  tag('SH/Level', 0);
  await close(l, true);
  await close(n, true);
});

test('S4: without shelveRoles anyone who reaches the list shelves; a user on a page they cannot see does not reach it', async () => {
  new types['tessera-page']({ id: 'shp2', base: 'base', title: 'Closed', path: 'closed', roles: 'boss' });
  const n = rules({ id: 'sh-i', rules: [RULE] });
  const open = list({ source: 'sh-i' });
  const hidden = new types['tessera-alarms']({ id: 'sh-hidden', page: 'shp2', source: 'sh-i' });
  tag('SH/Level', 5);
  const ws = await connect({ name: 'vic', roles: ['viewer'] });
  await unchanged(n, [open], async () => {
    ws.send(
      JSON.stringify({ t: 'event', id: hidden.id, event: 'shelve', value: { id: ID, minutes: 15, reason: 'x' } }),
    );
    await fire(ws, open, 'noop'); // handled after it: the socket's events go in order
  });
  await shelve(ws, open, ID, 15, 'reachable');
  assert.equal(engine(n).state.active[0].shelved.user, 'vic');
  tag('SH/Level', 0);
  for (const x of [open, hidden, n]) await close(x, true);
});

test('S6: an alarm that clears while shelved ends its shelve and follows its normal lifecycle; shelving never acknowledges; Ack all skips a shelved alarm', async () => {
  const n = rules({ id: 'sh-j', rules: [RULE, { ...RULE, tag: 'SH/Two' }] });
  const l = list({ source: 'sh-j' });
  const ws = await connect();
  tag('SH/Level', 5);
  tag('SH/Two', 5);
  await shelve(ws, l, ID, 60, 'x');
  await fire(ws, l, 'ack', '*'); // only the alarm that is not shelved
  assert.deepEqual(
    engine(n).state.active.map((a) => [a.id, a.ack]),
    [
      [ID, false],
      ['SH/Two:>1', true],
    ],
  );
  assert.deepEqual(kinds(n).slice(-1), ['acknowledged']);
  tag('SH/Level', 0); // clears while shelved
  assert.deepEqual(kinds(n).slice(-2), ['unshelved', 'cleared']);
  const gone = n.sent.at(-2).payload;
  assert.deepEqual([gone.reason, gone.user], ['cleared', null]);
  const cleared = engine(n).state.active.find((a) => a.id === ID);
  assert.equal(cleared.cleared, true);
  assert.equal(cleared.ack, false, 'still to be acknowledged');
  assert.equal('shelved' in cleared, false);
  assert.equal(engine(n).state.history[0].kind, 'unshelved');
  await unchanged(n, [l], () => shelve(ws, l, ID, 15, 'cleared alarms are not shelved'));
  await fire(ws, l, 'ack', ID); // the normal lifecycle: acknowledged, then in the history
  assert.equal(
    engine(n).state.active.some((a) => a.id === ID),
    false,
  );
  assert.equal(
    engine(n).state.history.some((h) => h.id === ID && h.cleared && h.ack),
    true,
  );
  tag('SH/Level', 5); // raised again: a new occurrence, not shelved
  assert.equal(engine(n).state.active.find((a) => a.id === ID).shelved, undefined);
  tag('SH/Level', 0);
  tag('SH/Two', 0);
  await close(l, true);
  await close(n, true);
});

test('S6: a flow-fed list offers no shelving and behaves as before', async () => {
  const flow = list();
  assert.equal('shelve' in view(flow), false);
  widget(flow).receive({ payload: { id: 'F1', severity: 'critical', text: 'Fed' } });
  const before = JSON.stringify(view(flow));
  widget(flow).onEvent('shelve', { id: 'F1', minutes: 15, reason: 'nope' }, 'c');
  widget(flow).onEvent('unshelve', 'F1', 'c');
  assert.equal(JSON.stringify(view(flow)), before);
  assert.equal(flow.sent.length, 0);
  widget(flow).onEvent('ack', 'F1', 'c');
  assert.equal(view(flow).active[0].ack, true);
  await close(flow, true);
});

test('S7: state persisted by 0.11 (no shelve fields) loads unchanged and ack, clear, audio and outputs behave as before', async () => {
  const legacy = {
    active: [
      {
        id: ID,
        severity: 'critical',
        text: 'Tank high',
        time: 100,
        ack: false,
        ackTime: null,
        cleared: false,
        clearTime: null,
      },
      {
        id: 'SH/Two:>1',
        severity: 'major',
        text: 'Two',
        time: 200,
        ack: true,
        ackTime: 300,
        cleared: false,
        clearTime: null,
      },
    ],
    history: [
      { id: 'SH/Old:>1', severity: 'info', text: 'Old', time: 1, ack: true, ackTime: 2, cleared: true, clearTime: 3 },
    ],
  };
  for (const t of ['SH/Level', 'SH/Two', 'SH/Old']) hub.tags.delete(t); // no value yet, as after a restart
  contexts.set('sh-k', new Map([['state', structuredClone(legacy)]]));
  const config = { id: 'sh-k', persist: 'yes', rules: [RULE, { ...RULE, tag: 'SH/Two' }, { ...RULE, tag: 'SH/Old' }] };
  const n = rules(config);
  const a = audio({ source: 'sh-k' });
  const l = list({ source: 'sh-k' });
  assert.deepEqual(engine(n).state, legacy);
  assert.deepEqual([view(l).active, view(l).history], [legacy.active, legacy.history]);
  assert.equal(widget(a).state.alarm, 'critical');
  await sleep(30); // nothing is re-armed or emitted for an alarm that was never shelved
  assert.equal(n.sent.length, 0);
  assert.equal(engine(n).ack(ID), 1);
  assert.deepEqual(
    { ...n.sent[0].payload, ts: 0 },
    {
      tag: 'SH/Level',
      rule: ID,
      state: 'acknowledged',
      priority: 1,
      severity: 'critical',
      text: 'Tank high',
      value: null,
      quality: null,
      ts: 0,
      user: null,
    },
  );
  assert.equal(widget(a).state.alarm, null);
  tag('SH/Level', 5);
  tag('SH/Level', 0); // a first value after the start judges as always: the acknowledged alarm clears into the history
  assert.deepEqual(kinds(n), ['acknowledged', 'cleared']);
  assert.deepEqual(Object.keys(n.sent[1].payload), Object.keys(n.sent[0].payload));
  assert.equal(engine(n).state.active.length, 1);
  assert.deepEqual(
    engine(n).state.history.map((h) => [h.id, 'kind' in h, 'shelved' in h]),
    [
      [ID, false, false],
      ['SH/Old:>1', false, false],
    ],
  );
  for (const x of [a, l, n]) await close(x, true);
  for (const rec of [...stored(n).active, ...stored(n).history]) assert.equal('shelved' in rec, false);
});

// ---------------------------------------------------------------- fix round: ackable, roles that name nobody, odd input, timers
const raw = (ws, l, frame) => ws.send(JSON.stringify({ t: 'event', id: l.id, ...frame }));

test('S1/S4: a read-only list (ackable off) refuses shelve and unshelve and does not offer them, like Ack', async () => {
  const n = rules({ id: 'sh-l', rules: [RULE, { ...RULE, tag: 'SH/Ro' }] });
  const open = list({ source: 'sh-l' });
  const ro = list({ source: 'sh-l', ackable: false });
  tag('SH/Level', 5);
  tag('SH/Ro', 5);
  const ws = await connect();
  await shelve(ws, open, 'SH/Ro:>1', 15, 'shelved from the other list');
  await unchanged(n, [open, ro], async () => {
    await shelve(ws, ro, ID, 15, 'read-only list');
    await fire(ws, ro, 'unshelve', 'SH/Ro:>1');
  });
  assert.equal(widget(ro).def.props.ackable, false);
  assert.ok(engine(n).state.active.find((a) => a.id === 'SH/Ro:>1').shelved, 'still shelved');
  const state = engine(n).state;
  for (const x of [open, ro, n]) await close(x, true);
  assert.deepEqual(stored(n), state, 'the stored state is the unchanged one');
  tag('SH/Level', 0);
  tag('SH/Ro', 0);
});

test('S4: roles that name nobody (", ,", 5) offer nothing and refuse everyone, whatever roles they carry; roles are exact', async () => {
  const users = [
    { name: 'a', roles: [''] },
    { name: 'b', roles: ['Ops'] },
    { name: 'c', roles: ['ops'] },
    { name: 'd', roles: ['ops', 'admin'] },
  ];
  for (const shelveRoles of [', ,', 5]) {
    const n = rules({ id: `sh-m${seq++}`, rules: [RULE], shelveRoles });
    const l = list({ source: n.id });
    tag('SH/Level', 5);
    assert.deepEqual(view(l).shelve, { choices: [], roles: [] }, 'nothing to offer');
    await unchanged(n, [l], async () => {
      for (const u of users) await shelve(await connect(u), l, ID, 15, 'nobody may');
      await shelve(await connect(), l, ID, 15, 'anonymous');
    });
    tag('SH/Level', 0);
    for (const x of [l, n]) await close(x, true);
  }
  // ' Ops ' means the role Ops: case counts, spaces around a role do not
  const n = rules({ id: 'sh-m-exact', rules: [RULE], shelveRoles: ' Ops ' });
  const l = list({ source: 'sh-m-exact' });
  tag('SH/Level', 5);
  assert.deepEqual(view(l).shelve.roles, ['Ops']);
  await unchanged(n, [l], async () => shelve(await connect({ name: 'c', roles: ['ops'] }), l, ID, 15, 'wrong case'));
  await shelve(await connect({ name: 'e', roles: ['Ops '] }), l, ID, 15, 'trimmed');
  assert.equal(engine(n).state.active[0].shelved.user, 'e');
  tag('SH/Level', 0);
  for (const x of [l, n]) await close(x, true);
});

test('S4: a frame that names another client or user is judged by its own socket; an unprivileged unshelve of a privileged shelve changes nothing', async () => {
  const n = rules({ id: 'sh-n', rules: [RULE], shelveRoles: 'ops' });
  const l = list({ source: 'sh-n' });
  tag('SH/Level', 5);
  const boss = await connect({ name: 'boss', roles: ['ops'] });
  const vic = await connect({ name: 'vic', roles: ['viewer'] });
  await unchanged(n, [l], async () => {
    raw(vic, l, {
      event: 'shelve',
      value: { id: ID, minutes: 15, reason: 'spoofed' },
      clientId: boss.clientId,
      _client: { id: boss.clientId, user: { name: 'boss', roles: ['ops'] } },
      user: { name: 'boss', roles: ['ops'] },
    });
    await fire(vic, l, 'noop');
  });
  await shelve(boss, l, ID, 60, 'by boss');
  await unchanged(n, [l], async () => {
    raw(vic, l, { event: 'unshelve', value: ID, clientId: boss.clientId, _client: { id: boss.clientId } });
    await fire(vic, l, 'unshelve', ID);
  });
  assert.equal(engine(n).state.active[0].shelved.user, 'boss');
  tag('SH/Level', 0);
  for (const x of [l, n]) await close(x, true);
});

test('S1: odd shapes of a shelve or unshelve request leave everything unchanged and throw nothing', async () => {
  const n = rules({ id: 'sh-o', rules: [RULE] });
  const l = list({ source: 'sh-o' });
  tag('SH/Level', 5);
  const ws = await connect();
  const ok = { id: ID, minutes: 15, reason: 'fine' };
  await unchanged(n, [l], async () => {
    for (const value of [
      null,
      'a string',
      42,
      [ok],
      { ...ok, id: [ID] },
      { ...ok, id: { toString: () => ID } },
      { ...ok, minutes: '15' },
      { ...ok, minutes: [15] },
      { ...ok, minutes: 15.5 },
      { ...ok, reason: { text: 'x' } },
      { ...ok, reason: ['x'] },
      { ...ok, reason: '   \n\t ' },
      { ...ok, reason: 15 },
    ])
      await fire(ws, l, 'shelve', value);
    for (const value of [null, 42, [ID], { id: ID }, { toString: () => ID }, '', 'SH/Level:>1 '])
      await fire(ws, l, 'unshelve', value);
  });
  tag('SH/Level', 0);
  for (const x of [l, n]) await close(x, true);
});

const seedShelved = (id, shelved) => {
  const rec = {
    id: 'SH/Seed:>1',
    severity: 'critical',
    text: 'Seed',
    time: 1,
    ack: false,
    ackTime: null,
    cleared: false,
    clearTime: null,
  };
  contexts.set(id, new Map([['state', { active: [{ ...rec, shelved }], history: [] }]]));
  return { id, persist: 'yes', rules: [{ ...RULE, tag: 'SH/Seed' }] };
};

test('S2: a stored shelve that is malformed (no usable time) unshelves once at the start, reason expired, until null', async () => {
  const bad = [{ until: 'abc' }, true, 'x', {}, { until: null }, { until: [5] }, { time: 1, user: 'u', reason: 'r' }];
  for (const [i, shelved] of bad.entries()) {
    const n = rules(seedShelved(`sh-p${i}`, shelved));
    await waitFor(() => n.sent.length > 0);
    await sleep(20);
    assert.deepEqual(kinds(n), ['unshelved'], JSON.stringify(shelved));
    const p = n.sent[0].payload;
    assert.deepEqual([p.reason, p.user, p.until], ['expired', null, null], JSON.stringify(shelved));
    assert.equal('shelved' in engine(n).state.active[0], false);
    assert.deepEqual(
      [engine(n).state.history[0].kind, engine(n).state.history[0].until],
      ['unshelved', null],
      'the history entry has no undefined either',
    );
    await close(n, true);
    assert.equal('shelved' in stored(n).active[0], false);
  }
});

test('S2: a far expiry (1e20) is not cut short by the timer limit: it stays shelved, with no overflow warning', async () => {
  const warnings = [];
  const onWarning = (w) => warnings.push(w.name);
  process.on('warning', onWarning);
  const far = Date.now() + 30 * 24 * 3600 * 1000; // beyond the 24.8 days a timer holds
  for (const until of [1e20, far]) {
    const n = rules(seedShelved(`sh-q${until}`, { time: 1, until, user: null, reason: 'far' }));
    await sleep(60);
    assert.equal(n.sent.length, 0, `until ${until}`);
    assert.equal(engine(n).state.active[0].shelved.until, until);
    await close(n, true);
    assert.equal(stored(n).active[0].shelved.until, until);
  }
  await sleep(10); // process warnings are emitted on the next tick
  process.off('warning', onWarning);
  assert.deepEqual(warnings, []);
});

test('S2: a far expiry waits in steps and still unshelves at its time', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10_000_000 });
  try {
    const until = 10_000_000 + 30 * 24 * 3600 * 1000;
    const n = rules(seedShelved('sh-r', { time: 1, until, user: null, reason: 'far' }));
    mock.timers.tick(2 ** 31 - 1); // the first step wakes early and arms again
    assert.equal(n.sent.length, 0);
    mock.timers.tick(until - 10_000_000 - (2 ** 31 - 1) - 1);
    assert.equal(n.sent.length, 0);
    mock.timers.tick(1);
    assert.deepEqual(kinds(n), ['unshelved']);
    assert.equal(n.sent[0].payload.until, until);
    await close(n, true);
  } finally {
    mock.timers.reset();
  }
});

test('S2: closing a node whose shelve expires soon emits nothing afterwards, and the stored state stays shelved', async () => {
  const until = Date.now() + 250;
  const n = rules(seedShelved('sh-s', { time: 1, until, user: 'u', reason: 'soon' }));
  assert.equal(n.sent.length, 0);
  await close(n); // a redeploy
  await sleep(400);
  assert.equal(n.sent.length, 0);
  assert.equal(stored(n).active[0].shelved.until, until);
  assert.equal(stored(n).history.length, 0);
});

// ---- #328: a refused shelve/unshelve tells the browser that sent it why (a per-client `props`), and nobody else
const refusals = (ws) => ws.got.filter((m) => m.t === 'props' && 'shelveRefused' in m.props);
const TEXT = {
  nobody: 'Nobody may shelve alarms here',
  role: 'You need the role ops',
  empty: 'Write a reason',
  duration: 'That duration is not offered',
  missing: 'The alarm was not found',
  cleared: 'The alarm has cleared',
  already: 'The alarm is already shelved',
  notShelved: 'The alarm is not shelved',
  readOnly: 'This list is read-only',
  unbound: 'This list cannot shelve alarms',
};
/** `act` is refused: the sender gets exactly { id, text } for `l` as a per-client props; `other` (same page) gets nothing; nothing changes. */
async function refused(n, lists, l, ws, other, act, text, id = ID) {
  // what was sent before (the broadcast of a shelve) has arrived: the pong comes after it
  await Promise.all([ws, other].map((s) => new Promise((r) => (s.once('pong', r), s.ping()))));
  const [k, o, og] = [refusals(ws).length, refusals(other).length, other.got.length];
  await unchanged(n, lists, async () => {
    await act();
    await waitFor(() => refusals(ws).length > k);
    await sleep(40);
  });
  const got = refusals(ws).slice(k);
  assert.equal(got.length, 1, 'one refusal');
  assert.deepEqual(got[0], { t: 'props', id: l.id, props: { shelveRefused: { id, text } } });
  assert.equal(refusals(other).length, o, 'the other browser sees no refusal');
  assert.equal(other.got.length, og, 'the other browser receives nothing at all');
  assert.equal('shelveRefused' in widget(l).def.props, false, 'it is not stored in the widget props');
}

test('S1/S2/S4: every refusal of a shelve tells the sender its own reason, no other browser, and changes nothing', async () => {
  const n = rules({ id: 'sh-r1', rules: [RULE, { ...RULE, tag: 'SH/R1b' }], shelveMax: '1', shelveRoles: 'ops' });
  const l = list({ source: 'sh-r1' });
  tag('SH/Level', 5);
  tag('SH/R1b', 5);
  tag('SH/R1b', 0); // cleared, not acknowledged
  const [vic, other, ops] = [
    await connect({ name: 'vic', roles: ['viewer'] }),
    await connect({ name: 'zoe', roles: ['viewer'] }),
    await connect({ name: 'olga', roles: ['ops'] }),
  ];
  const sh = (ws, id, m, r) => () => shelve(ws, l, id, m, r);
  await refused(n, [l], l, vic, other, sh(vic, ID, 15, 'no role'), TEXT.role);
  await refused(n, [l], l, vic, other, sh(vic, ID, 15, ''), TEXT.role); // the role is judged first
  await refused(n, [l], l, ops, other, sh(ops, ID, 15, '   '), TEXT.empty);
  await refused(n, [l], l, ops, other, sh(ops, ID, 15, 7), TEXT.empty);
  await refused(n, [l], l, ops, other, sh(ops, ID, 240, 'too long'), TEXT.duration);
  await refused(n, [l], l, ops, other, sh(ops, ID, '15', 'text'), TEXT.duration);
  await refused(n, [l], l, ops, other, sh(ops, 'SH/Nope:>1', 15, 'x'), TEXT.missing, 'SH/Nope:>1');
  await refused(n, [l], l, ops, other, sh(ops, 'SH/R1b:>1', 15, 'x'), TEXT.cleared, 'SH/R1b:>1');
  await refused(n, [l], l, ops, other, () => fire(ops, l, 'shelve', null), TEXT.empty, null);
  assert.equal(refusals(ops).length, 7);
  await shelve(ops, l, ID, 15, 'fine'); // a success sends no refusal
  assert.equal(refusals(ops).length, 7);
  assert.equal(refusals(other).length, 0);
  await refused(n, [l], l, ops, other, sh(ops, ID, 15, 'again'), TEXT.already);
  const state = engine(n).state;
  for (const x of [l, n]) await close(x, true);
  assert.deepEqual(stored(n), state, 'the stored state is the unchanged one');
  // a browser that arrives later is told nothing of it
  const late = await connect({ name: 'late', roles: ['ops'] });
  assert.equal(late.init.includes('shelveRefused'), false);
  tag('SH/Level', 0);
  tag('SH/R1b', 5);
  tag('SH/R1b', 0);
});

test('S1/S2/S4: every refusal of an unshelve tells the sender its own reason, no other browser, and changes nothing', async () => {
  const n = rules({ id: 'sh-r2', rules: [RULE, { ...RULE, tag: 'SH/R2b' }], shelveRoles: 'ops' });
  const l = list({ source: 'sh-r2' });
  tag('SH/Level', 5);
  tag('SH/R2b', 5);
  const [vic, other, ops] = [
    await connect({ name: 'vic', roles: ['viewer'] }),
    await connect({ name: 'zoe', roles: ['viewer'] }),
    await connect({ name: 'olga', roles: ['ops'] }),
  ];
  const un = (ws, id) => () => fire(ws, l, 'unshelve', id);
  await shelve(ops, l, ID, 15, 'held');
  await refused(n, [l], l, vic, other, un(vic, ID), TEXT.role); // shelved, but not for this user
  await refused(n, [l], l, ops, other, un(ops, 'SH/R2b:>1'), TEXT.notShelved, 'SH/R2b:>1');
  await refused(n, [l], l, ops, other, un(ops, 'SH/Nope:>1'), TEXT.missing, 'SH/Nope:>1');
  await refused(n, [l], l, ops, other, un(ops, 7), TEXT.missing, null);
  assert.equal(refusals(ops).length, 3);
  await fire(ops, l, 'unshelve', ID); // a success sends no refusal
  assert.equal(refusals(ops).length, 3);
  assert.equal(refusals(other).length, 0);
  for (const x of [l, n]) await close(x, true);
  tag('SH/Level', 0);
  tag('SH/R2b', 0);
});

test('S4: a list nobody may shelve from, a read-only list and a flow-fed one each say so', async () => {
  const nobody = rules({ id: 'sh-r3', rules: [RULE], shelveRoles: ', ,' });
  const ln = list({ source: 'sh-r3' });
  const ro = list({ source: 'sh-r3', ackable: false });
  const flow = list({ source: '' });
  tag('SH/Level', 5);
  const [ws, other] = [await connect({ name: 'olga', roles: ['ops'] }), await connect()];
  await refused(nobody, [ln, ro], ln, ws, other, () => shelve(ws, ln, ID, 15, 'x'), TEXT.nobody);
  await refused(nobody, [ln, ro], ln, ws, other, () => fire(ws, ln, 'unshelve', ID), TEXT.nobody);
  await refused(nobody, [ln, ro], ro, ws, other, () => shelve(ws, ro, ID, 15, 'x'), TEXT.readOnly);
  await refused(nobody, [ln, ro], ro, ws, other, () => fire(ws, ro, 'unshelve', ID), TEXT.readOnly);
  await refused(nobody, [ln, ro], flow, ws, other, () => shelve(ws, flow, ID, 15, 'x'), TEXT.unbound);
  await refused(nobody, [ln, ro], flow, ws, other, () => fire(ws, flow, 'unshelve', ID), TEXT.unbound);
  for (const x of [ln, ro, flow, nobody]) await close(x, true);
  tag('SH/Level', 0);
});

test('S2: a later broadcast of props or state does not carry or wipe a refusal: it is never part of the list', async () => {
  const n = rules({ id: 'sh-r4', rules: [RULE], shelveRoles: 'ops' });
  const l = list({ source: 'sh-r4' });
  tag('SH/Level', 5);
  const [vic, other] = [await connect({ name: 'vic', roles: ['viewer'] }), await connect()];
  await refused(n, [l], l, vic, other, () => shelve(vic, l, ID, 15, 'no role'), TEXT.role);
  widget(l).receive({ ui: { label: 'Renamed' } });
  await waitFor(() => other.got.some((m) => m.t === 'props' && m.props.label === 'Renamed'));
  await sleep(40);
  for (const ws of [vic, other])
    for (const m of ws.got.filter((m) => m.t === 'props' && m.props.label))
      assert.deepEqual(m.props, { label: 'Renamed' });
  assert.equal(refusals(other).length, 0);
  assert.equal(JSON.stringify(view(l)).includes('shelveRefused'), false);
  for (const x of [l, n]) await close(x, true);
  tag('SH/Level', 0);
});

// ---- #302: acknowledgements, shelves and unshelves carry the user and the time, in the history and the audit log
const auditEntries = async () => {
  await hub.audit.idle();
  const dir = path.join(settings.userDir, 'tessera-audit');
  const lines = [];
  for (const f of fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.jsonl'))
        .sort()
    : [])
    lines.push(
      ...fs
        .readFileSync(path.join(dir, f), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l)),
    );
  return lines.filter((e) => e.kind === 'alarm');
};

test('#302: an ack from a bound list stores the user and the time, outputs the user and is in the audit log', async () => {
  const n = rules({ id: 'sh-au1', rules: [RULE] });
  const l = list({ source: 'sh-au1' });
  tag('SH/Level', 5);
  const ws = await connect({ name: 'ana', roles: [] });
  const k = (await auditEntries()).length;
  const t0 = Date.now();
  await fire(ws, l, 'ack', ID);
  const a = engine(n).state.active[0];
  assert.equal(a.ack, true);
  assert.equal(a.ackUser, 'ana');
  assert.ok(a.ackTime >= t0);
  const m = n.sent.at(-1);
  assert.equal(m.payload.state, 'acknowledged');
  assert.equal(m.payload.user, 'ana');
  tag('SH/Level', 0); // cleared and acknowledged: it moves to the history with who acknowledged it
  assert.equal(engine(n).state.history[0].ackUser, 'ana');
  assert.deepEqual(view(l).history, engine(n).state.history);
  const [e, ...more] = (await auditEntries()).slice(k);
  assert.equal(more.length, 0);
  assert.ok(Date.parse(e.time) >= t0);
  assert.deepEqual(
    { ...e, time: 0 },
    {
      time: 0,
      kind: 'alarm',
      action: 'acknowledged',
      node: 'sh-au1',
      alarm: ID,
      text: 'Tank high',
      user: { name: 'ana' },
    },
  );
  for (const x of [l, n]) await close(x, true);
});

test('#302: Ack all by an anonymous browser logs one entry per alarm, with no user', async () => {
  const n = rules({ id: 'sh-au2', rules: [RULE, { ...RULE, tag: 'SH/Temp', text: 'Hot' }] });
  const l = list({ source: 'sh-au2' });
  tag('SH/Level', 5);
  tag('SH/Temp', 5);
  const ws = await connect();
  const k = (await auditEntries()).length;
  await fire(ws, l, 'ack', '*');
  assert.deepEqual(
    engine(n).state.active.map((a) => [a.ack, a.ackUser]),
    [
      [true, null],
      [true, null],
    ],
  );
  assert.deepEqual(
    (await auditEntries())
      .slice(k)
      .map((e) => [e.action, e.alarm, e.user])
      .sort((x, y) => x[1].localeCompare(y[1])),
    [
      ['acknowledged', ID, null],
      ['acknowledged', 'SH/Temp:>1', null],
    ],
  );
  for (const x of [l, n]) await close(x, true);
  tag('SH/Level', 0);
  tag('SH/Temp', 0);
});

test('#302: shelve and manual unshelve are in the audit log with user, reason and until', async () => {
  const n = rules({ id: 'sh-au3', rules: [RULE] });
  const l = list({ source: 'sh-au3' });
  tag('SH/Level', 5);
  const ws = await connect({ name: 'ana', roles: [] });
  const k = (await auditEntries()).length;
  await shelve(ws, l, ID, 15, 'sensor drift');
  const until = engine(n).state.active[0].shelved.until;
  await fire(ws, l, 'unshelve', ID);
  const got = (await auditEntries()).slice(k).map(({ time, ...e }) => e);
  assert.deepEqual(got, [
    {
      kind: 'alarm',
      action: 'shelved',
      node: 'sh-au3',
      alarm: ID,
      text: 'Tank high',
      user: { name: 'ana' },
      reason: 'sensor drift',
      until,
    },
    {
      kind: 'alarm',
      action: 'unshelved',
      node: 'sh-au3',
      alarm: ID,
      text: 'Tank high',
      user: { name: 'ana' },
      reason: 'manual',
      until,
    },
  ]);
  for (const x of [l, n]) await close(x, true);
  tag('SH/Level', 0);
});

test('#302: a refused shelve or a repeated ack writes nothing to the audit log', async () => {
  const n = rules({ id: 'sh-au4', rules: [RULE], shelveRoles: 'ops' });
  const l = list({ source: 'sh-au4' });
  tag('SH/Level', 5);
  const ws = await connect({ name: 'vic', roles: [] });
  await fire(ws, l, 'ack', ID);
  const k = (await auditEntries()).length;
  await shelve(ws, l, ID, 15, 'no role');
  await fire(ws, l, 'ack', ID); // already acknowledged
  assert.equal((await auditEntries()).length, k);
  for (const x of [l, n]) await close(x, true);
  tag('SH/Level', 0);
});

test('#302: an ack on a flow-fed list stores the user, emits it and is in the audit log', async () => {
  const l = list();
  widget(l).receive({ payload: { id: 'F1', text: 'Door open', severity: 'warning' } });
  const ws = await connect({ name: 'bob', roles: [] });
  const k = (await auditEntries()).length;
  await fire(ws, l, 'ack', 'F1');
  const out = l.sent.find((m) => m.payload && m.payload.id === 'F1');
  assert.equal(out.payload.ackUser, 'bob');
  assert.equal(view(l).active[0].ackUser, 'bob');
  const got = (await auditEntries()).slice(k).map(({ time, ...e }) => e);
  assert.deepEqual(got, [
    { kind: 'alarm', action: 'acknowledged', node: l.id, alarm: 'F1', text: 'Door open', user: { name: 'bob' } },
  ]);
  await close(l, true);
});

// ---- #480: ackRoles, the roles that Ack and Ack all need. `init.locks` tells a browser what it lacks.
const ana = { name: 'ana', roles: ['operator'] };
const eva = { name: 'eva', roles: ['supervisor'] };
const locks = (ws, l) => JSON.parse(ws.init).locks?.[l.id];

test('#480: ackRoles of the rules node: Ack and Ack all of a user without the role change nothing in any bound list; one with it acknowledges', async () => {
  const n = rules({ id: 'ar-a', rules: [RULE], ackRoles: 'supervisor, admin' });
  const [l, other] = [list({ source: 'ar-a' }), list({ source: 'ar-a' })];
  tag('SH/Level', 5);
  const [anon, op, sup] = [await connect(), await connect(ana), await connect(eva)];
  for (const ws of [anon, op]) {
    assert.deepEqual(locks(ws, l), { ack: ['supervisor', 'admin'] });
    assert.deepEqual(locks(ws, other), { ack: ['supervisor', 'admin'] });
    await unchanged(n, [l, other], async () => {
      await fire(ws, l, 'ack', ID);
      await fire(ws, l, 'ack', '*');
      for (const value of [[ID], ['*'], { id: ID, user: eva }, 0, true]) await fire(ws, l, 'ack', value);
      ws.send(JSON.stringify({ t: 'event', id: l.id, event: 'ack', value: '*', user: eva, _client: { user: eva } }));
      await fire(ws, l, 'ack', ID);
    });
  }
  assert.equal(locks(sup, l), undefined);
  await shelve(op, l, ID, 15, 'shelving has its own roles');
  assert.equal(n.sent.at(-1).payload.state, 'shelved');
  await fire(op, l, 'unshelve', ID);
  await fire(sup, l, 'ack', '*');
  assert.equal(n.sent.at(-1).payload.state, 'acknowledged');
  assert.equal(n.sent.at(-1).payload.user, 'eva');
  assert.equal(view(other).active[0].ack, true);
  tag('SH/Level', 0);
  for (const node of [l, other, n]) await close(node, true);
});

test('#480: ackRoles of a flow-fed list: checked for Ack and Ack all; an acknowledge from the flow is not; msg.ui cannot change it', async () => {
  const l = list({ ackRoles: 'supervisor' });
  const free = list();
  const input = (msg) => new Promise((r) => l.emit('input', msg, l.send, r));
  await input({ payload: ['a', 'b', 'c'].map((id) => ({ id, text: id })), ui: { ackRoles: '' } });
  const [op, sup] = [await connect(ana), await connect(eva)];
  assert.deepEqual(locks(op, l), { ack: ['supervisor'] });
  assert.equal(locks(op, free), undefined);
  assert.equal(locks(sup, l), undefined);
  const acked = () =>
    view(l)
      .active.filter((a) => a.ack)
      .map((a) => a.id)
      .sort()
      .join();
  await fire(op, l, 'ack', 'a');
  await fire(op, l, 'ack', '*');
  assert.equal(acked(), '');
  assert.equal(l.sent.filter((m) => m.payload.ack).length, 0);
  await input({ payload: { id: 'b', ack: true } });
  assert.equal(acked(), 'b');
  await fire(sup, l, 'ack', 'a');
  assert.equal(acked(), 'a,b');
  await fire(sup, l, 'ack', '*');
  assert.equal(acked(), 'a,b,c');
  await close(l, true);
  await close(free, true);
});

test('#480: a list with a source needs a role of both; roles that name nobody lock it for everyone', async () => {
  const n = rules({ id: 'ar-b', rules: [RULE], ackRoles: 'operator' });
  const both = list({ source: 'ar-b', ackRoles: 'supervisor' });
  const nobody = list({ source: 'ar-b', ackRoles: ', ,' });
  tag('SH/Level', 5);
  const [op, sup] = [await connect(ana), await connect(eva)];
  const all = await connect({ name: 'max', roles: ['operator', 'supervisor'] });
  assert.deepEqual(locks(op, both), { ack: ['supervisor'] });
  assert.deepEqual(locks(sup, both), { ack: ['operator'] });
  for (const ws of [all, sup]) assert.deepEqual(locks(ws, nobody), { ack: [] });
  await unchanged(n, [both, nobody], async () => {
    await fire(op, both, 'ack', ID);
    await fire(sup, both, 'ack', ID);
    await fire(all, nobody, 'ack', ID);
  });
  await fire(all, both, 'ack', ID);
  assert.equal(view(both).active[0].ack, true);
  tag('SH/Level', 0);
  for (const node of [both, nobody, n]) await close(node, true);
});

test('#480: a deploy of the rules node alone tells the open browsers its new roles, and when it has none any more', async () => {
  let n = rules({ id: 'ar-c', rules: [RULE] });
  const l = list({ source: 'ar-c' });
  const op = await connect(ana);
  await sleep(300); // the init of the new list
  const redeploy = async (ackRoles) => {
    op.init = '{}';
    await close(n);
    n = rules({ id: 'ar-c', rules: [RULE], ackRoles });
    await waitFor(() => op.init !== '{}');
    return locks(op, l);
  };
  assert.deepEqual(await redeploy('supervisor'), { ack: ['supervisor'] });
  assert.equal(await redeploy(''), undefined);
  await close(l, true);
  await close(n, true);
});
