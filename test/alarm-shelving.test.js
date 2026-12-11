'use strict';
// #292 (ISA-18.2): shelving an alarm of a tessera-alarm-rules node from a bound alarm list. Through the public
// interface: the list's `shelve` / `unshelve` events (a real WebSocket for the ones that carry a user), the rules node's
// outputs, the lists' state, the audio widget bound to the node and the stored (#83) state. Spec: odd/tasks/alarm-shelving.md.
const { test, before, after, mock } = require('node:test');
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
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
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
