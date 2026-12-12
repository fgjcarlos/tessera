'use strict';
// #293: first-out per group of a tessera-alarm-rules node. Through the public interface: cleanRules, the rules node's
// outputs, the lists' state (the hub), the audio widget bound to the node, the stored (#83) state and mock timers.
// Spec: odd/tasks/alarm-first-out.md.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');

const types = {};
let server;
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
const list = (config = {}) => new types['tessera-alarms']({ id: `fol${++seq}`, page: 'fop', ...config });
const audio = (config = {}) => new types['tessera-audio']({ id: `foa${++seq}`, page: 'fop', ...config });
const view = (l) => hub.widgets.get(l.id).state;
const widget = (l) => hub.widgets.get(l.id);
const stored = (n) => contexts.get(n.id).get('state');
const kinds = (n) => n.sent.map((m) => m.payload.state);
// a rule on its own tag `FO/<name>`; `group` as given, priority 2 unless told otherwise
const rule = (name, group, priority = 2) => ({
  tag: `FO/${name}`,
  when: '>',
  limit: 1,
  priority,
  text: `FO ${name}`,
  ...(group === undefined ? {} : { group }),
});
const idOf = (name) => `FO/${name}:>1`;
const activeOf = (n, name) => engine(n).state.active.find((a) => a.id === idOf(name));
const firstOuts = (n) =>
  engine(n)
    .state.active.filter((a) => a.firstOut)
    .map((a) => a.id);
const shelve = (l, id, minutes = 15, reason = 'r') => widget(l).onEvent('shelve', { id, minutes, reason }, 'anon');
const MIN = 60000;
const T0 = 1_000_000;
const mocked = async (now, fn) => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  try {
    await fn();
  } finally {
    mock.timers.reset();
  }
};

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  new types['tessera-base']({ id: 'fobase', title: 'Test', path: 'tessera', nav: 'sidebar' });
  new types['tessera-page']({ id: 'fop', base: 'fobase', title: 'FO', path: 'fo', order: 0 });
  await sleep(300);
});
after(() => {
  server.closeAllConnections();
  return new Promise((r) => server.close(r));
});

const { cleanRules } = require('../nodes/data.js').rules;
const { applyAlarms } = require('../nodes/data.js').alarms;

test('S1: a rule has a free-text group, trimmed; empty, blank, missing or not text is no group; the rule id does not change', () => {
  const base = { tag: 'T/a', when: '>', limit: 1 };
  const { rules: out, rejected } = cleanRules([
    { ...base, group: '  Boiler 1  ' },
    { ...base, limit: 2, group: 'Boiler 1' },
    { ...base, limit: 3, group: '   ' },
    { ...base, limit: 4, group: '' },
    { ...base, limit: 5 },
    { ...base, limit: 6, group: 7 },
    { ...base, limit: 7, group: null },
  ]);
  assert.equal(rejected.length, 0);
  assert.deepEqual(
    out.map((r) => [r.id, r.group]),
    [
      ['T/a:>1', 'Boiler 1'],
      ['T/a:>2', 'Boiler 1'],
      ['T/a:>3', undefined],
      ['T/a:>4', undefined],
      ['T/a:>5', undefined],
      ['T/a:>6', undefined],
      ['T/a:>7', undefined],
    ],
  );
  for (const r of out.slice(2)) assert.equal('group' in r, false, 'no group is no key');
  // the group is not part of the id: two rules that differ only in the group are still a duplicate
  const dup = cleanRules([
    { ...base, group: 'A' },
    { ...base, group: 'B' },
  ]);
  assert.equal(dup.rules.length, 1);
  assert.equal(dup.rejected.length, 1);
  assert.equal(dup.rules[0].group, 'A');
});

test('S2: the first alarm of a burst is first-out, the later ones of its group are not; the list shows it', async () => {
  const n = rules({ id: 'fo-a', rules: [rule('A1', 'G'), rule('A2', 'G'), rule('A3', 'G')] });
  const l = list({ source: 'fo-a' });
  tag('FO/A2', 5);
  tag('FO/A1', 5);
  tag('FO/A3', 5);
  assert.deepEqual(firstOuts(n), [idOf('A2')], 'the first raised, not the first rule');
  assert.equal(activeOf(n, 'A2').group, 'G');
  assert.equal(activeOf(n, 'A1').group, 'G');
  assert.equal('firstOut' in activeOf(n, 'A1'), false);
  assert.deepEqual(view(l).active, engine(n).state.active);
  tag('FO/A2', 0); // the first-out clears: the mark stays on it (it is still in the list, unacknowledged)
  assert.deepEqual(firstOuts(n), [idOf('A2')]);
  assert.equal(activeOf(n, 'A2').cleared, true);
  for (const x of [l, n]) await close(x, true);
});

test('S2: acknowledging the first-out does not end it; the mark ends when the group is all cleared and acknowledged, and the next raise starts a new burst', async () => {
  const n = rules({ id: 'fo-b', rules: [rule('B1', 'G'), rule('B2', 'G'), rule('B3', 'G')] });
  tag('FO/B1', 5);
  tag('FO/B2', 5);
  assert.equal(engine(n).ack(idOf('B1')), 1);
  assert.deepEqual(firstOuts(n), [idOf('B1')], 'acknowledged but still active');
  tag('FO/B3', 5);
  assert.deepEqual(firstOuts(n), [idOf('B1')], 'still the same burst');
  tag('FO/B1', 0); // cleared and acknowledged: it leaves the list; B2 and B3 are still active
  tag('FO/B1', 5);
  assert.deepEqual(firstOuts(n), [], 'B1 is back while B2 and B3 are active: not first-out');
  tag('FO/B1', 0);
  tag('FO/B2', 0);
  tag('FO/B3', 0);
  // B2, B3 and the second B1 are cleared and unacknowledged: the group is not clear yet
  tag('FO/B3', 5);
  assert.deepEqual(firstOuts(n), [], 'cleared but unacknowledged alarms still hold the burst');
  tag('FO/B3', 0);
  engine(n).ack('*');
  assert.equal(engine(n).state.active.length, 0);
  tag('FO/B2', 5);
  assert.deepEqual(firstOuts(n), [idOf('B2')], 'a new burst: its first alarm is first-out');
  tag('FO/B3', 5);
  assert.deepEqual(firstOuts(n), [idOf('B2')]);
  await close(n, true);
});

test('S2: a cleared, unacknowledged first-out that is raised again alone is first-out again; the old occurrence keeps its flag in the history', async () => {
  const n = rules({ id: 'fo-c', rules: [rule('C1', 'G')] });
  tag('FO/C1', 5);
  tag('FO/C1', 0);
  tag('FO/C1', 5);
  const [now] = engine(n).state.active;
  assert.equal(now.firstOut, true);
  assert.equal(now.cleared, false);
  assert.equal(engine(n).state.history.length, 1, 'the first occurrence ended in the history');
  assert.equal(engine(n).state.history[0].firstOut, true);
  await close(n, true);
});

test('S2: two alarms raised in the same evaluation: the first one evaluated (the first rule of the tag) wins', async () => {
  const n = rules({ id: 'fo-d', rules: [rule('D', 'G'), { ...rule('D', 'G'), limit: 2 }] });
  tag('FO/D', 5); // both rules are on
  assert.deepEqual(firstOuts(n), [idOf('D')], 'rule order: `>1` before `>2`');
  assert.deepEqual(
    engine(n).state.active.map((a) => a.id),
    ['FO/D:>1', 'FO/D:>2'],
  );
  const m = rules({ id: 'fo-d2', rules: [{ ...rule('D', 'G'), limit: 2 }, rule('D', 'G')] });
  await close(n, true); // m judges the tag at its start (a redeploy), with the rules in its own order
  assert.deepEqual(
    engine(m).state.active.map((a) => [a.id, !!a.firstOut]),
    [
      ['FO/D:>2', true],
      ['FO/D:>1', false],
    ],
    'the other order, the other winner',
  );
  await close(m, true);
});

test('S2: shelving does not change first-out: a shelved first-out keeps it, and it holds the burst', async () => {
  const n = rules({ id: 'fo-e', rules: [rule('E1', 'G'), rule('E2', 'G')] });
  const l = list({ source: 'fo-e' });
  tag('FO/E1', 5);
  assert.equal(shelve(l, idOf('E1')), undefined);
  assert.ok(activeOf(n, 'E1').shelved);
  assert.deepEqual(firstOuts(n), [idOf('E1')]);
  tag('FO/E2', 5);
  assert.deepEqual(firstOuts(n), [idOf('E1')], 'a shelved alarm is still an alarm of the group');
  widget(l).onEvent('unshelve', idOf('E1'), 'anon');
  assert.deepEqual(firstOuts(n), [idOf('E1')]);
  assert.equal(activeOf(n, 'E1').shelved, undefined);
  // a later one shelved is not first-out either
  assert.equal(shelve(l, idOf('E2')), undefined);
  assert.equal('firstOut' in activeOf(n, 'E2'), false);
  for (const x of [l, n]) await close(x, true);
});

test('S2: groups are independent, and a rule with no group is never first-out nor holds a group', async () => {
  const n = rules({
    id: 'fo-f',
    rules: [rule('F1', 'G1'), rule('F2', 'G1'), rule('F3', 'G2'), rule('F4'), rule('F5', ''), rule('F6', ' G1 ')],
  });
  tag('FO/F4', 5); // no group
  tag('FO/F1', 5);
  tag('FO/F3', 5);
  tag('FO/F2', 5);
  tag('FO/F5', 5);
  tag('FO/F6', 5); // ' G1 ' is trimmed: the same group as F1
  assert.deepEqual(firstOuts(n), [idOf('F1'), idOf('F3')]);
  for (const name of ['F4', 'F5']) assert.equal('group' in activeOf(n, name), false);
  assert.equal(activeOf(n, 'F6').group, 'G1');
  // ending G1 does not touch G2
  for (const name of ['F1', 'F2', 'F6']) tag(`FO/${name}`, 0);
  engine(n).ack('*');
  assert.deepEqual(firstOuts(n), [idOf('F3')], 'F3 is another group: unacknowledged and active, it keeps it');
  await close(n, true);
});

test('S4: the output carries group on a grouped alarm and firstOut: true on the first-out one, in every message of it; the history keeps the flag', async () => {
  await mocked(T0, async () => {
    const n = rules({ id: 'fo-g', escalateP2: '5', rules: [rule('G1', 'Pumps'), rule('G2', 'Pumps')] });
    const l = list({ source: 'fo-g' });
    tag('FO/G1', 5);
    tag('FO/G2', 5);
    assert.deepEqual(n.sent[0].payload, {
      tag: 'FO/G1',
      rule: idOf('G1'),
      state: 'raised',
      priority: 2,
      severity: 'major',
      text: 'FO G1',
      value: 5,
      quality: 'good',
      ts: T0,
      user: null,
      group: 'Pumps',
      firstOut: true,
    });
    assert.equal(n.sent[1].payload.group, 'Pumps');
    assert.equal('firstOut' in n.sent[1].payload, false, 'a later alarm of the burst has the group only');
    mock.timers.tick(5 * MIN); // both escalate
    assert.equal(shelve(l, idOf('G1')), undefined);
    widget(l).onEvent('unshelve', idOf('G1'), 'anon');
    assert.equal(engine(n).ack(idOf('G1')), 1);
    tag('FO/G1', 0);
    const mine = n.sent.filter((m) => m.payload.tag === 'FO/G1');
    assert.deepEqual(
      mine.map((m) => m.payload.state),
      ['raised', 'escalated', 'shelved', 'unshelved', 'acknowledged', 'cleared'],
    );
    for (const m of mine) assert.deepEqual([m.payload.group, m.payload.firstOut], ['Pumps', true], m.payload.state);
    for (const m of n.sent.filter((x) => x.payload.tag === 'FO/G2'))
      assert.deepEqual([m.payload.group, 'firstOut' in m.payload], ['Pumps', false], m.payload.state);
    // acknowledged and cleared: it left the list; its history entry keeps the flag
    const entry = engine(n).state.history.find((h) => h.id === idOf('G1') && !h.kind);
    assert.equal(entry.firstOut, true);
    assert.equal(entry.group, 'Pumps');
    assert.deepEqual(view(l).history, engine(n).state.history);
    for (const x of [l, n]) await close(x, true);
  });
});

test('S5: with no groups nothing changes: outputs, list, audio and escalation carry no new field', async () => {
  await mocked(T0, async () => {
    const n = rules({ id: 'fo-h', escalateP1: '5', rules: [rule('H1', undefined, 1), rule('H2', ' ', 1)] });
    const l = list({ source: 'fo-h' });
    const a = audio({ source: 'fo-h' });
    tag('FO/H1', 5);
    tag('FO/H2', 5);
    mock.timers.tick(5 * MIN);
    engine(n).ack(idOf('H1'));
    tag('FO/H1', 0);
    assert.deepEqual(kinds(n), ['raised', 'raised', 'escalated', 'escalated', 'acknowledged', 'cleared']);
    for (const m of n.sent)
      assert.deepEqual(
        Object.keys(m.payload),
        ['tag', 'rule', 'state', 'priority', 'severity', 'text', 'value', 'quality', 'ts', 'user'].concat(
          m.payload.state === 'escalated' ? ['level', 'elapsed'] : [],
        ),
        m.payload.state,
      );
    for (const rec of [...engine(n).state.active, ...engine(n).state.history])
      for (const k of ['group', 'firstOut']) assert.equal(k in rec, false, k);
    assert.deepEqual(view(l).active, engine(n).state.active);
    assert.equal(widget(a).state.alarm, 'critical');
    for (const x of [a, l, n]) await close(x, true);
  });
});

test('S5: the flag survives a restart or redeploy; a later alarm of the same burst is still not first-out; the burst ends as before', async () => {
  const config = { id: 'fo-i', persist: 'yes', rules: [rule('I1', 'G'), rule('I2', 'G')] };
  const first = rules(config);
  tag('FO/I1', 5);
  await close(first); // the write is flushed
  assert.equal(stored(first).active[0].firstOut, true);
  assert.equal(stored(first).active[0].group, 'G');
  hub.tags.delete('FO/I1'); // a restart forgets the tag values
  const second = rules(config);
  assert.deepEqual(firstOuts(second), [idOf('I1')]);
  tag('FO/I2', 5);
  assert.deepEqual(firstOuts(second), [idOf('I1')]);
  await close(second);
  hub.tags.delete('FO/I1');
  hub.tags.delete('FO/I2');
  const third = rules(config);
  assert.deepEqual(
    engine(third).state.active.map((a) => [a.id, !!a.firstOut]),
    [
      [idOf('I1'), true],
      [idOf('I2'), false],
    ],
  );
  assert.equal(third.sent.length, 0, 'loading sends nothing');
  tag('FO/I1', 5);
  tag('FO/I1', 0);
  tag('FO/I2', 5);
  tag('FO/I2', 0);
  engine(third).ack('*');
  assert.equal(engine(third).state.active.length, 0);
  tag('FO/I2', 5);
  assert.deepEqual(firstOuts(third), [idOf('I2')]);
  await close(third, true);
});

test('S5: state stored by 0.11/0.12 (no groups) loads unchanged, under rules with or without groups', async () => {
  const old = () => ({
    active: [
      {
        id: idOf('J1'),
        severity: 'major',
        text: 'FO J1',
        time: 5,
        ack: false,
        ackTime: null,
        cleared: false,
        clearTime: null,
      },
      {
        id: idOf('J2'),
        severity: 'major',
        text: 'FO J2',
        time: 6,
        ack: true,
        ackTime: 7,
        cleared: false,
        clearTime: null,
      },
    ],
    history: [{ id: 'old', severity: 'minor', text: 'x', time: 1, ack: true, ackTime: 2, cleared: true, clearTime: 3 }],
  });
  for (const [id, group] of [
    ['fo-j', undefined],
    ['fo-j2', 'G'],
  ]) {
    contexts.set(id, new Map([['state', old()]]));
    const n = rules({ id, persist: 'yes', rules: [rule('J1', group), rule('J2', group)] });
    assert.deepEqual(engine(n).state, old());
    assert.equal(n.sent.length, 0);
    await close(n, true);
    assert.deepEqual(stored(n), old());
  }
});

test('S5: malformed stored values never throw and are dropped; a valid flag is kept', async () => {
  const at = (extra) => ({
    id: idOf('K1'),
    severity: 'major',
    text: 'FO K1',
    time: 5,
    ack: false,
    ackTime: null,
    cleared: false,
    clearTime: null,
    ...extra,
  });
  const cases = [
    [
      { group: 'G', firstOut: true },
      { group: 'G', firstOut: true },
    ],
    [{ group: 'G' }, { group: 'G' }],
    [{ group: 'G', firstOut: 'yes' }, { group: 'G' }],
    [{ group: 'G', firstOut: 1 }, { group: 'G' }],
    [{ group: 'G', firstOut: false }, { group: 'G' }],
    [{ group: 7, firstOut: true }, {}],
    [{ group: '', firstOut: true }, {}],
    [{ group: '  ', firstOut: true }, {}],
    [{ group: { a: 1 }, firstOut: true }, {}],
    [{ firstOut: true }, {}],
    [{ group: null, firstOut: null }, {}],
    [{ group: [], firstOut: [] }, {}],
  ];
  for (const [i, [bad, good]] of cases.entries()) {
    const id = `fo-k${i}`;
    contexts.set(id, new Map([['state', { active: [at(bad)], history: [at(bad)] }]]));
    let n;
    assert.doesNotThrow(
      () => (n = rules({ id, persist: 'yes', rules: [rule('K1', 'G'), rule('K2', 'G')] })),
      JSON.stringify(bad),
    );
    assert.deepEqual(engine(n).state.active[0], at(good), JSON.stringify(bad));
    tag('FO/K2', 5); // raising on top of it works
    assert.equal(
      activeOf(n, 'K2').firstOut,
      good.group ? undefined : true,
      'a stored alarm without a group does not hold it',
    );
    hub.tags.delete('FO/K2');
    await close(n, true);
  }
});

// a stored alarm of the K group, as a 0.13 node writes it
const storedAt = (name, extra) => ({
  id: idOf(name),
  severity: 'major',
  text: `FO ${name}`,
  time: 5,
  ack: false,
  ackTime: null,
  cleared: false,
  clearTime: null,
  ...extra,
});
const loaded = (id, state) => {
  contexts.set(id, new Map([['state', state]]));
  return rules({ id, persist: 'yes', rules: [rule('K1', 'G'), rule('K2', 'G'), rule('K3', 'G'), rule('K4', 'H')] });
};

test('S5: stored state with two first-outs in one group keeps exactly the first; another group keeps its own', async () => {
  const n = loaded('fo-m', {
    active: [
      storedAt('K1', { group: 'G', firstOut: true }),
      storedAt('K2', { group: 'G', firstOut: true }),
      storedAt('K3', { group: 'G' }),
      storedAt('K4', { group: 'H', firstOut: true }),
    ],
    history: [],
  });
  assert.deepEqual(firstOuts(n), [idOf('K1'), idOf('K4')]);
  assert.equal(activeOf(n, 'K2').group, 'G', 'only the mark goes');
  const second = storedAt('K2', { group: 'G', firstOut: true });
  const m = loaded('fo-m2', {
    active: [storedAt('K1', { group: 'G' }), second, storedAt('K3', { group: 'G', firstOut: true })],
    history: [],
  });
  assert.deepEqual(firstOuts(m), [idOf('K2')], 'the first one that has the mark');
  for (const x of [n, m]) await close(x, true);
});

test('S2/S5: a stored grouped alarm that is cleared and acknowledged is over: it moves to the history and the group starts a new burst', async () => {
  const done = storedAt('K1', { group: 'G', firstOut: true, cleared: true, clearTime: 6, ack: true, ackTime: 7 });
  const old = { id: 'old', severity: 'minor', text: 'x', time: 1, ack: true, ackTime: 2, cleared: true, clearTime: 3 };
  const n = loaded('fo-n', { active: [done, storedAt('K4', { group: 'H', firstOut: true })], history: [old] });
  assert.deepEqual(
    engine(n).state.active.map((a) => a.id),
    [idOf('K4')],
  );
  assert.deepEqual(engine(n).state.history, [done, old], 'newest first, with its flag');
  assert.equal(n.sent.length, 0, 'loading sends nothing');
  tag('FO/K2', 5);
  assert.deepEqual(firstOuts(n), [idOf('K4'), idOf('K2')], 'K2 starts a new burst of G');
  await close(n, true);
  assert.deepEqual(stored(n).history[0], done, 'the move is written again');
  // ungrouped alarms and 0.11/0.12 shapes are left as they were
  const plain = storedAt('K1', { cleared: true, clearTime: 6, ack: true, ackTime: 7 });
  hub.tags.delete('FO/K2'); // a restart forgets the tag values
  const m = loaded('fo-n2', { active: [plain], history: [] });
  assert.deepEqual(engine(m).state, { active: [plain], history: [] });
  await close(m, true);
});

test('S5: a stored group is trimmed: " G " is the group of the rule "G"', async () => {
  const n = loaded('fo-o', { active: [storedAt('K1', { group: ' G ', firstOut: true })], history: [] });
  assert.equal(activeOf(n, 'K1').group, 'G');
  assert.equal(activeOf(n, 'K1').firstOut, true);
  tag('FO/K2', 5);
  assert.equal('firstOut' in activeOf(n, 'K2'), false, 'K1 still holds the burst of G');
  await close(n, true);
});

test('S4/S5: history entries loaded from the store are sanitised like active alarms; a valid flag in the history is kept', async () => {
  const entry = (extra) => storedAt('K1', { cleared: true, clearTime: 6, ack: true, ackTime: 7, ...extra });
  const n = loaded('fo-p', {
    active: [],
    history: [
      entry({ firstOut: true }),
      entry({ group: ' ', firstOut: true }),
      entry({ group: 7, firstOut: true }),
      entry({ group: 'G', firstOut: 'yes' }),
      entry({ group: ' G ', firstOut: true }),
      entry({ group: 'G', firstOut: true }),
      { id: 'x', kind: 'escalated', level: 1, elapsed: 5, time: 4, severity: 'major', text: 'x' },
    ],
  });
  assert.deepEqual(
    engine(n).state.history.map((h) => [h.group, h.firstOut]),
    [
      [undefined, undefined],
      [undefined, undefined],
      [undefined, undefined],
      ['G', undefined],
      ['G', true],
      ['G', true],
      [undefined, undefined],
    ],
  );
  assert.equal(engine(n).state.history.length, 7);
  await close(n, true);
});

test('S1/S5: group is only read from a rules node: a flow-fed list and applyAlarms without it ignore it', () => {
  const l = list({});
  l.emit(
    'input',
    { payload: { id: 'x', text: 'x', group: 'G' } },
    () => {},
    () => {},
  );
  assert.deepEqual(Object.keys(view(l).active[0]).sort(), [
    'ack',
    'ackTime',
    'clearTime',
    'cleared',
    'id',
    'severity',
    'text',
    'time',
  ]);
  const state = applyAlarms({ active: [], history: [] }, { id: 'y', group: 'G' });
  assert.equal('group' in state.active[0], false);
  const marked = applyAlarms(
    { active: [], history: [] },
    [
      { id: 'a', group: 'G' },
      { id: 'b', group: 'G' },
      { id: 'c', group: 7 },
    ],
    {
      groups: true,
    },
  );
  assert.deepEqual(
    marked.active.map((a) => [a.group, a.firstOut]),
    [
      ['G', true],
      ['G', undefined],
      [undefined, undefined],
    ],
  );
});
