'use strict';
// #294: escalation of an unacknowledged alarm of a tessera-alarm-rules node, per priority and in up to 3 levels. Through
// the public interface: the rules node's outputs, the lists' state (the hub), the audio widget bound to the node, the
// stored (#83) state and mock timers. Spec: odd/tasks/alarm-escalation.md.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');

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
const list = (config = {}) => new types['tessera-alarms']({ id: `es${++seq}`, page: 'esp', ...config });
const audio = (config = {}) => new types['tessera-audio']({ id: `esa${++seq}`, page: 'esp', ...config });
const view = (l) => hub.widgets.get(l.id).state;
const widget = (l) => hub.widgets.get(l.id);
const stored = (n) => contexts.get(n.id).get('state');
const kinds = (n) => n.sent.map((m) => m.payload.state);
// one rule per test, on its own tag: `ES/<name>`, priority 1 unless told otherwise
const rule = (name, priority = 1) => ({ tag: `ES/${name}`, when: '>', limit: 1, priority, text: 'Tank high' });
const idOf = (name) => `ES/${name}:>1`;
const MIN = 60000;

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  new types['tessera-base']({ id: 'esbase', title: 'Test', path: 'tessera', nav: 'sidebar' });
  new types['tessera-page']({ id: 'esp', base: 'esbase', title: 'Esc', path: 'esc', order: 0 });
  await sleep(300);
});
after(() => {
  server.closeAllConnections();
  return new Promise((r) => server.close(r));
});

/** Runs `fn` with mock timers (setTimeout and Date) starting at `now`. */
const mocked = async (now, fn) => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  try {
    await fn();
  } finally {
    mock.timers.reset();
  }
};
const T0 = 1_000_000;
const escalations = (n) => n.sent.filter((m) => m.payload.state === 'escalated');
const shelve = (l, id, minutes, reason = 'r') => widget(l).onEvent('shelve', { id, minutes, reason }, 'anon');

const levelsOf = (n) => escalations(n).map((m) => [m.payload.level, m.payload.elapsed]);

test('S1/S3/S4/S5: three levels of cumulative minutes, each once: the output, the list, the history and the stored state; a priority with no config does not escalate', async () => {
  await mocked(T0, async () => {
    const n = rules({ id: 'es-a', escalateP1: '5, 15, 30', rules: [rule('A'), rule('B', 2)] });
    const l = list({ source: 'es-a' });
    tag('ES/A', 5);
    tag('ES/B', 5); // priority 2: nothing configured
    assert.deepEqual(kinds(n), ['raised', 'raised']);
    mock.timers.tick(5 * MIN - 1);
    assert.equal(escalations(n).length, 0, 'not yet');
    assert.equal(engine(n).state.active[0].level, undefined);
    mock.timers.tick(1);
    assert.deepEqual(kinds(n), ['raised', 'raised', 'escalated']);
    const m = n.sent.at(-1);
    assert.deepEqual(m.payload, {
      tag: 'ES/A',
      rule: idOf('A'),
      state: 'escalated',
      priority: 1,
      severity: 'critical',
      text: 'Tank high',
      value: null,
      quality: null,
      ts: T0 + 5 * MIN,
      user: null,
      level: 1,
      elapsed: 5,
    });
    assert.equal(m.topic, 'ES/A');
    assert.equal('_client' in m, false, 'it goes to the flow, not to a browser');
    assert.equal(engine(n).state.active[0].level, 1);
    assert.deepEqual(view(l).active, engine(n).state.active, 'the list shows the level');
    assert.deepEqual(engine(n).state.history[0], {
      id: idOf('A'),
      kind: 'escalated',
      severity: 'critical',
      text: 'Tank high',
      cond: 'ES/A > 1', // #322: the rule's condition, which the list shows
      time: T0 + 5 * MIN,
      level: 1,
      elapsed: 5,
    });
    mock.timers.tick(10 * MIN - 1);
    assert.equal(escalations(n).length, 1);
    mock.timers.tick(1);
    mock.timers.tick(15 * MIN);
    assert.deepEqual(levelsOf(n), [
      [1, 5],
      [2, 15],
      [3, 30],
    ]);
    assert.deepEqual(
      escalations(n).map((x) => x.payload.ts),
      [T0 + 5 * MIN, T0 + 15 * MIN, T0 + 30 * MIN],
    );
    assert.equal(engine(n).state.active[0].level, 3);
    assert.equal(engine(n).state.active[1].level, undefined);
    assert.deepEqual(
      engine(n).state.history.map((h) => [h.kind, h.level, h.elapsed]),
      [
        ['escalated', 3, 30],
        ['escalated', 2, 15],
        ['escalated', 1, 5],
      ],
    );
    assert.deepEqual(view(l).history, engine(n).state.history);
    mock.timers.tick(600 * MIN);
    assert.equal(escalations(n).length, 3, 'no level beyond the last');
    const state = engine(n).state;
    await close(l, true);
    await close(n, true);
    assert.deepEqual(stored(n), state);
  });
});

test('S2: acknowledging stops the escalation (before or after a level), clearing too; the level reached stays', async () => {
  await mocked(T0, async () => {
    const n = rules({ id: 'es-b', escalateP1: '5, 15', rules: [rule('B1'), rule('B2'), rule('B3'), rule('B4')] });
    for (const x of ['B1', 'B2', 'B3', 'B4']) tag(`ES/${x}`, 5);
    mock.timers.tick(2 * MIN);
    assert.equal(engine(n).ack(idOf('B1')), 1); // before level 1
    tag('ES/B2', 0); // cleared before level 1
    mock.timers.tick(3 * MIN); // level 1 of B3 and B4
    assert.deepEqual(
      escalations(n).map((m) => m.payload.tag),
      ['ES/B3', 'ES/B4'],
    );
    assert.equal(engine(n).ack(idOf('B3')), 1); // after level 1
    tag('ES/B4', 0);
    const sent = n.sent.length;
    mock.timers.tick(600 * MIN);
    assert.equal(n.sent.length, sent, 'nothing more is sent');
    const level = (x) => engine(n).state.active.find((a) => a.id === idOf(x)).level;
    assert.deepEqual([level('B1'), level('B2'), level('B3'), level('B4')], [undefined, undefined, 1, 1]);
    assert.deepEqual(
      engine(n).state.history.map((h) => h.kind),
      ['escalated', 'escalated'],
    );
    await close(n, true);
  });
});

test('S2: shelving pauses the count (expiry resumes it), and a manual unshelve resumes from the time counted; the elapsed excludes the shelved time', async () => {
  await mocked(T0, async () => {
    const n = rules({ id: 'es-c', escalateP1: '5, 15', rules: [rule('C1'), rule('C2')] });
    const l = list({ source: 'es-c' });
    tag('ES/C1', 5);
    tag('ES/C2', 5);
    mock.timers.tick(3 * MIN);
    shelve(l, idOf('C1'), 15); // shelved from minute 3 to minute 18
    shelve(l, idOf('C2'), 60);
    mock.timers.tick(15 * MIN); // C1 expires; counted 3 min
    assert.equal(escalations(n).length, 0, 'the shelved minutes did not count');
    mock.timers.tick(2 * MIN - 1);
    assert.equal(escalations(n).length, 0);
    mock.timers.tick(1);
    assert.deepEqual(levelsOf(n), [[1, 5]]);
    assert.equal(n.sent.at(-1).payload.tag, 'ES/C1');
    assert.equal(n.sent.at(-1).payload.ts, T0 + 20 * MIN);
    // C2: still shelved at minute 20, unshelved by hand: 3 min counted so far, level 1 two minutes later
    widget(l).onEvent('unshelve', idOf('C2'), 'anon');
    mock.timers.tick(2 * MIN - 1);
    assert.equal(escalations(n).length, 1);
    mock.timers.tick(1);
    assert.deepEqual(levelsOf(n), [
      [1, 5],
      [1, 5],
    ]);
    assert.equal(n.sent.at(-1).payload.ts, T0 + 22 * MIN);
    // a shelved alarm does not escalate however long it stays shelved
    shelve(l, idOf('C2'), 480);
    mock.timers.tick(8 * MIN); // C1's level 2: minute 30 (15 min counted)
    mock.timers.tick(392 * MIN);
    assert.deepEqual(
      escalations(n).map((m) => [m.payload.tag, m.payload.level, m.payload.elapsed]),
      [
        ['ES/C1', 1, 5],
        ['ES/C2', 1, 5],
        ['ES/C1', 2, 15], // C1 was not shelved again
      ],
      'C2 stays at level 1',
    );
    for (const x of [l, n]) await close(x, true);
  });
});

test('S2: a re-raise is a new occurrence that starts at 0', async () => {
  await mocked(T0, async () => {
    const n = rules({ id: 'es-d', escalateP1: '5, 15', rules: [rule('D')] });
    tag('ES/D', 5);
    mock.timers.tick(5 * MIN);
    assert.deepEqual(levelsOf(n), [[1, 5]]);
    tag('ES/D', 0); // cleared, unacknowledged
    mock.timers.tick(30 * MIN);
    tag('ES/D', 5); // raised again
    const [again] = engine(n).state.active;
    assert.equal(again.level, undefined);
    assert.equal(again.time, T0 + 35 * MIN);
    mock.timers.tick(5 * MIN - 1);
    assert.equal(escalations(n).length, 1, 'the old count is not carried over');
    mock.timers.tick(1);
    assert.deepEqual(levelsOf(n), [
      [1, 5],
      [1, 5],
    ]);
    assert.equal(engine(n).state.active[0].level, 1);
    await close(n, true);
  });
});

test('S1: invalid levels (not increasing, more than 3, not numbers, zero or negative) give no escalation for that priority and one warning; the others are not affected', async () => {
  const bad = [
    '5, 5',
    '15, 5',
    '1, 2, 3, 4',
    'a',
    '5, x',
    '0',
    '-5',
    '5, -1',
    '5,,10',
    '5,',
    ' , ',
    'Infinity',
    '1e999',
    true,
    {},
    ['5'],
    NaN,
    0,
    -3,
  ];
  for (const value of bad) {
    await mocked(T0, async () => {
      const n = rules({ id: 'es-e', escalateP1: value, escalateP2: '1', rules: [rule('E1'), rule('E2', 2)] });
      assert.equal(n.warnings?.length, 1, `${JSON.stringify(value)}: one warning`);
      assert.match(n.warnings[0], /escalation/);
      assert.match(n.warnings[0], /priority 1/);
      tag('ES/E1', 5);
      tag('ES/E2', 5);
      mock.timers.tick(100 * MIN);
      assert.deepEqual(
        escalations(n).map((m) => m.payload.tag),
        ['ES/E2'],
        `${JSON.stringify(value)}: only priority 2 escalates`,
      );
      assert.equal(engine(n).state.active[0].level, undefined);
      tag('ES/E1', 0);
      tag('ES/E2', 0);
      await close(n, true);
    });
  }
});

test('S1: valid levels: spaces, fractions, one number, blank or absent (no warning); every priority has its own', async () => {
  await mocked(T0, async () => {
    const n = rules({
      id: 'es-f',
      escalateP1: ' 0.5 , 1.5 ',
      escalateP2: 5,
      escalateP3: '',
      escalateP4: '1',
      rules: [rule('F1'), rule('F2', 2), rule('F3', 3), rule('F4', 4)],
    });
    assert.equal(n.warnings, undefined);
    for (const x of ['F1', 'F2', 'F3', 'F4']) tag(`ES/${x}`, 5);
    mock.timers.tick(30_000);
    assert.deepEqual(levelsOf(n), [[1, 0.5]]);
    mock.timers.tick(30_000);
    assert.deepEqual(
      escalations(n).map((m) => [m.payload.priority, m.payload.severity, m.payload.level]),
      [
        [1, 'critical', 1],
        [4, 'info', 1],
      ],
    );
    mock.timers.tick(30_000);
    assert.deepEqual(levelsOf(n).at(-1), [2, 1.5]);
    mock.timers.tick(3.5 * MIN);
    assert.equal(escalations(n).at(-1).payload.priority, 2);
    assert.equal(escalations(n).at(-1).payload.elapsed, 5);
    assert.equal(escalations(n).filter((m) => m.payload.priority === 3).length, 0);
    await close(n, true);
  });
});

test('S6: a redeploy re-arms from the stored time: the counted time and the level survive, a level already emitted is not emitted again', async () => {
  await mocked(T0, async () => {
    const config = { id: 'es-g', persist: 'yes', escalateP1: '5, 15', rules: [rule('G')] };
    const first = rules(config);
    tag('ES/G', 5);
    mock.timers.tick(3 * MIN);
    await close(first); // a redeploy: the write is flushed
    const second = rules(config);
    assert.equal(engine(second).state.active[0].time, T0);
    mock.timers.tick(2 * MIN - 1);
    assert.equal(second.sent.length, 0);
    mock.timers.tick(1);
    assert.deepEqual(levelsOf(second), [[1, 5]]);
    await close(second);
    const third = rules(config);
    assert.equal(engine(third).state.active[0].level, 1, 'the level is stored');
    mock.timers.tick(0);
    assert.equal(third.sent.length, 0, 'level 1 is not sent again');
    mock.timers.tick(10 * MIN - 1);
    assert.equal(third.sent.length, 0);
    mock.timers.tick(1);
    assert.deepEqual(levelsOf(third), [[2, 15]]);
    await close(third, true);
  });
});

test('S6: levels that passed while Node-RED was down: only the highest reached is emitted, once, at the start', async () => {
  await mocked(T0, async () => {
    const config = { id: 'es-h', persist: 'yes', escalateP1: '5, 15, 30', rules: [rule('H1'), rule('H2')] };
    const first = rules(config);
    tag('ES/H1', 5);
    tag('ES/H2', 5);
    mock.timers.tick(5 * MIN);
    mock.timers.tick(MIN);
    assert.deepEqual(levelsOf(first), [
      [1, 5],
      [1, 5],
    ]);
    tag('ES/H2', 0);
    engine(first).ack(idOf('H1')); // H1 is acknowledged: it must not escalate, down or not
    await close(first);
    mock.timers.tick(40 * MIN); // down
    for (const t of ['ES/H1', 'ES/H2']) hub.tags.delete(t); // a restart forgets the tag values
    const second = rules(config);
    mock.timers.tick(0);
    assert.equal(second.sent.length, 0, 'an acknowledged one and a cleared one do not escalate');
    await close(second, true);

    // one that is unacknowledged and active, never escalated, down for 40 min: level 3 only
    const third = rules({ id: 'es-h3', persist: 'yes', escalateP1: '5, 15, 30', rules: [rule('H3')] });
    tag('ES/H3', 5);
    await close(third);
    mock.timers.tick(40 * MIN);
    hub.tags.delete('ES/H3');
    const fourth = rules({ id: 'es-h3', persist: 'yes', escalateP1: '5, 15, 30', rules: [rule('H3')] });
    assert.equal(fourth.sent.length, 0, 'nothing is sent from inside the constructor');
    mock.timers.tick(0);
    assert.deepEqual(levelsOf(fourth), [[3, 40]]);
    assert.equal(fourth.sent.length, 1);
    assert.equal(engine(fourth).state.active[0].level, 3);
    assert.deepEqual(
      engine(fourth).state.history.map((h) => [h.kind, h.level]),
      [['escalated', 3]],
    );
    mock.timers.tick(600 * MIN);
    assert.equal(fourth.sent.length, 1);

    // at level 1 when it went down for 20 min: level 2 only
    const fifth = rules({ id: 'es-h5', persist: 'yes', escalateP1: '5, 15, 30', rules: [rule('H5')] });
    tag('ES/H5', 5);
    mock.timers.tick(5 * MIN);
    await close(fifth);
    mock.timers.tick(15 * MIN);
    hub.tags.delete('ES/H5');
    const sixth = rules({ id: 'es-h5', persist: 'yes', escalateP1: '5, 15, 30', rules: [rule('H5')] });
    mock.timers.tick(0);
    assert.deepEqual(levelsOf(sixth), [[2, 20]]);
    await close(fourth, true);
    await close(sixth, true);
  });
});

test('S6: a stored shelve that ended while down does not count as time: the count resumes with what was counted', async () => {
  await mocked(10_000_000, async () => {
    const rec = {
      id: idOf('I'),
      severity: 'critical',
      text: 'Tank high',
      time: 10_000_000,
      ack: false,
      ackTime: null,
      cleared: false,
      clearTime: null,
      shelved: { time: 10_000_000 + 2 * MIN, until: 10_000_000 + 17 * MIN, user: null, reason: 'r' },
    };
    contexts.set('es-i', new Map([['state', { active: [rec], history: [] }]]));
    hub.tags.delete('ES/I');
    mock.timers.tick(30 * MIN); // down until minute 30; the shelve ran from 2 to 17
    const n = rules({ id: 'es-i', persist: 'yes', escalateP1: '5, 15, 30', rules: [rule('I')] });
    mock.timers.tick(0);
    mock.timers.tick(0);
    assert.deepEqual(kinds(n), ['unshelved', 'escalated']);
    assert.deepEqual(levelsOf(n), [[2, 15]], '30 min since the raise, 15 of them shelved');
    await close(n, true);
  });
});

test('S6: a far level (longer than a timer can wait) is not cut short: it waits in steps and escalates at its time', async () => {
  await mocked(T0, async () => {
    const n = rules({ id: 'es-j', escalateP1: '60000', rules: [rule('J')] });
    tag('ES/J', 5);
    mock.timers.tick(2 ** 31 - 1);
    assert.equal(escalations(n).length, 0);
    mock.timers.tick(60000 * MIN - (2 ** 31 - 1) - 1);
    assert.equal(escalations(n).length, 0);
    mock.timers.tick(1);
    assert.deepEqual(levelsOf(n), [[1, 60000]]);
    await close(n, true);
  });
});

test('S6: closing the node stops the timers: nothing is sent afterwards and the stored state is as it was', async () => {
  await mocked(T0, async () => {
    const n = rules({ id: 'es-k', persist: 'yes', escalateP1: '5', rules: [rule('K')] });
    const alive = rules({ id: 'es-k2', escalateP1: '5', rules: [rule('K2')] }); // the control: not closed
    tag('ES/K', 5);
    tag('ES/K2', 5);
    await close(n);
    const was = JSON.stringify(stored(n));
    mock.timers.tick(100 * MIN);
    assert.equal(n.sent.length, 1, 'only the raise');
    assert.equal(JSON.stringify(stored(n)), was);
    assert.equal(escalations(alive).length, 1);
    await close(alive, true);
  });
});

const legacyRecord = (name, extra = {}) => ({
  id: idOf(name),
  severity: 'critical',
  text: 'Tank high',
  time: T0,
  ack: false,
  ackTime: null,
  cleared: false,
  clearTime: null,
  ...extra,
});

test('S6: state stored by 0.11 and by 0.12 (shelving) loads unchanged and, with no escalation config, nothing changes', async () => {
  await mocked(T0, async () => {
    const shelved = { time: T0 + MIN, until: T0 + 500 * MIN, user: 'alice', reason: 'noisy' };
    const stateOf = () => ({
      active: [legacyRecord('L1'), legacyRecord('L2', { shelved }), legacyRecord('L3', { ack: true, ackTime: T0 + 5 })],
      history: [
        { id: 'ES/Old:>1', severity: 'info', text: 'Old', time: 1, ack: true, ackTime: 2, cleared: true, clearTime: 3 },
        {
          id: idOf('L2'),
          kind: 'shelved',
          severity: 'critical',
          text: 'Tank high',
          time: T0 + MIN,
          user: 'alice',
          reason: 'noisy',
          until: shelved.until,
        },
      ],
    });
    contexts.set('es-l', new Map([['state', stateOf()]]));
    for (const x of ['L1', 'L2', 'L3']) hub.tags.delete(`ES/${x}`);
    const config = { id: 'es-l', persist: 'yes', rules: [rule('L1'), rule('L2'), rule('L3')] };
    const n = rules(config);
    const a = audio({ source: 'es-l' });
    const l = list({ source: 'es-l' });
    assert.deepEqual(engine(n).state, stateOf());
    assert.deepEqual([view(l).active, view(l).history], [stateOf().active, stateOf().history]);
    mock.timers.tick(100 * MIN);
    assert.equal(n.sent.length, 0);
    assert.deepEqual(engine(n).state, stateOf());
    assert.equal(widget(a).state.alarm, 'critical');
    widget(l).onEvent('unshelve', idOf('L2'), 'anon'); // the 0.12 shelve ends as it always did: no new fields
    assert.deepEqual(kinds(n), ['unshelved']);
    const { shelved: _gone, ...plain } = stateOf().active[1];
    assert.deepEqual(engine(n).state.active[1], plain);
    for (const x of [a, l, n]) await close(x, true);
    for (const rec of [...stored(n).active, ...stored(n).history])
      for (const k of ['level', 'shelvedMs']) assert.equal(k in rec, false, k);

    // the same stored state under a node that has levels: the acknowledged and the shelved alarms stay as they are
    contexts.set('es-l2', new Map([['state', stateOf()]]));
    const m = rules({ ...config, id: 'es-l2', escalateP1: '5' });
    assert.deepEqual(engine(m).state, stateOf());
    mock.timers.tick(0);
    assert.deepEqual(
      escalations(m).map((x) => x.payload.tag),
      ['ES/L1'],
      'only the active unacknowledged one escalates, once, at the start',
    );
    assert.equal(engine(m).state.active[1].level, undefined);
    assert.equal(engine(m).state.active[2].level, undefined);
    await close(m, true);
  });
});

test('S7: a flow-fed list gets no escalation; the audio widget bound to the node sounds as before and is not touched by a level', async () => {
  await mocked(T0, async () => {
    const n = rules({ id: 'es-m', escalateP1: '5', rules: [rule('M')] });
    const a = audio({ source: 'es-m' });
    const flow = list({ source: '' });
    const l = list({ source: 'es-m' });
    flow.emit('input', { payload: { id: idOf('M'), severity: 'critical', text: 'Tank high' } }, flow.send, () => {});
    tag('ES/M', 5);
    const before = JSON.stringify(widget(a).state);
    mock.timers.tick(5 * MIN);
    assert.equal(escalations(n).length, 1);
    assert.equal(JSON.stringify(widget(a).state), before, 'the audio widget is unchanged by a level');
    assert.equal(widget(a).state.alarm, 'critical');
    assert.equal(view(flow).active.length, 1);
    assert.equal(view(flow).active[0].level, undefined);
    assert.equal(view(flow).history.length, 0);
    assert.equal(flow.sent.length, 0);
    assert.equal(view(l).active[0].level, 1);
    for (const x of [a, flow, l, n]) await close(x, true);
  });
});

// ---------------------------------------------------------------- fix round: stored counters, comm alarms, edited config
const seed = (id, records) =>
  contexts.set(
    id,
    new Map([['state', { active: records.map((r) => ({ ...legacyRecord(r.name), ...r.extra })), history: [] }]]),
  );

test('S2/S6: a stored shelvedMs that is negative, not a number or longer than the alarm has lived is clamped: no level before the real age, elapsed never above it', async () => {
  const cases = [
    ['-1e15', -1e15, T0 + 5 * MIN, 5], // counts as nothing held
    ['not a number', 'abc', T0 + 5 * MIN, 5],
    ['NaN', NaN, T0 + 5 * MIN, 5],
    ['longer than its life', 1e15, T0 + 7 * MIN, 5], // all of its 2 min of life held: counts from the start
  ];
  for (const [what, shelvedMs, at, elapsed] of cases) {
    await mocked(T0, async () => {
      const id = `es-n${++seq}`;
      const name = `N${seq}`;
      seed(id, [{ name, extra: { shelvedMs } }]);
      hub.tags.delete(`ES/${name}`);
      mock.timers.tick(2 * MIN); // the alarm is 2 min old when the node starts
      const n = rules({ id, persist: 'yes', escalateP1: '5', rules: [rule(name)] });
      mock.timers.tick(0);
      assert.equal(n.sent.length, 0, `${what}: nothing at the start`);
      const held = engine(n).state.active[0].shelvedMs;
      assert.ok(held >= 0 && held <= 2 * MIN, `${what}: held ${held} is within the alarm's life`);
      mock.timers.tick(at - Date.now() - 1);
      assert.equal(n.sent.length, 0, `${what}: not before ${(at - T0) / MIN} min`);
      mock.timers.tick(1);
      assert.deepEqual(levelsOf(n), [[1, elapsed]], what);
      assert.ok(n.sent[0].payload.elapsed * MIN <= Date.now() - T0, `${what}: elapsed is within the real age`);
      assert.equal(n.sent[0].payload.ts, at);
      await close(n, true);
    });
  }
});

test('S2/S6: a shelve of an alarm with a stored shelvedMs that is odd never counts more than the alarm has lived', async () => {
  await mocked(T0, async () => {
    seed('es-o', [{ name: 'O', extra: { shelvedMs: -1e15 } }]);
    hub.tags.delete('ES/O');
    const n = rules({ id: 'es-o', persist: 'yes', escalateP1: '5, 15', rules: [rule('O')] });
    const l = list({ source: 'es-o' });
    mock.timers.tick(MIN);
    shelve(l, idOf('O'), 15); // held 15 min
    mock.timers.tick(15 * MIN);
    const { shelvedMs } = engine(n).state.active[0];
    assert.equal(shelvedMs, 15 * MIN, 'the bad stored value counted as 0');
    mock.timers.tick(4 * MIN - 1); // 1 + 4 = 5 min counted at the next ms
    assert.equal(escalations(n).length, 0);
    mock.timers.tick(1);
    assert.deepEqual(levelsOf(n), [[1, 5]]);
    for (const x of [l, n]) await close(x, true);
  });
});

test('S2/S3: a communication alarm escalates with the config of priority 2: tag, rule <tag>:comm, priority 2, level 1, once', async () => {
  await mocked(T0, async () => {
    const n = rules({ id: 'es-p', escalateP2: '5', rules: [rule('P')] }); // the rule itself is priority 1: no levels
    hub.setTag('ES/P', 1, 'bad', 0, 'test');
    assert.deepEqual(kinds(n), ['raised']);
    assert.equal(n.sent[0].payload.rule, 'ES/P:comm');
    mock.timers.tick(5 * MIN - 1);
    assert.equal(escalations(n).length, 0);
    mock.timers.tick(1);
    assert.deepEqual(n.sent.at(-1).payload, {
      tag: 'ES/P',
      rule: 'ES/P:comm',
      state: 'escalated',
      priority: 2,
      severity: 'major',
      text: 'ES/P: bad quality',
      value: null,
      quality: null,
      ts: T0 + 5 * MIN,
      user: null,
      level: 1,
      elapsed: 5,
    });
    mock.timers.tick(100 * MIN);
    assert.equal(escalations(n).length, 1);
    assert.equal(engine(n).state.active[0].level, 1);
    await close(n, true);
  });
});

test('S6: config edited between deploys: fewer levels stop at what the alarm reached, a new time applies to the next level, no config sends nothing', async () => {
  await mocked(T0, async () => {
    const deploy = (id, escalateP1) =>
      rules({ id, persist: 'yes', escalateP1, rules: [rule(id.replace('es-', '').toUpperCase())] });
    const redeploy = async (n, id, escalateP1) => {
      await close(n);
      hub.tags.delete(`ES/${id.replace('es-', '').toUpperCase()}`);
      return deploy(id, escalateP1);
    };
    // fewer levels: the alarm is at level 2, the new list has 1 (and then 2)
    let a = deploy('es-q1', '5, 15, 30');
    tag('ES/Q1', 5);
    mock.timers.tick(5 * MIN);
    mock.timers.tick(10 * MIN);
    assert.deepEqual(levelsOf(a), [
      [1, 5],
      [2, 15],
    ]);
    a = await redeploy(a, 'es-q1', '5');
    mock.timers.tick(0);
    mock.timers.tick(100 * MIN);
    assert.equal(a.sent.length, 0, 'level 2 is past the only level now');
    assert.equal(engine(a).state.active[0].level, 2);
    a = await redeploy(a, 'es-q1', '5, 15');
    mock.timers.tick(100 * MIN);
    assert.equal(a.sent.length, 0);
    await close(a, true);

    // another time: the alarm is at level 1 and its next level moves from minute 15 to minute 20
    let b = deploy('es-q2', '5, 15');
    tag('ES/Q2', 5);
    mock.timers.tick(5 * MIN);
    assert.deepEqual(levelsOf(b), [[1, 5]]);
    b = await redeploy(b, 'es-q2', '5, 20');
    mock.timers.tick(15 * MIN - 1); // minute 20 of the alarm: 5 + 15 - 1
    mock.timers.tick(0);
    assert.equal(b.sent.length, 0, 'not at the old time');
    mock.timers.tick(1);
    assert.deepEqual(levelsOf(b), [[2, 20]]);
    await close(b, true);

    // config removed: nothing is sent, nothing throws, and the level reached stays on the alarm
    let c = deploy('es-q3', '5, 15');
    tag('ES/Q3', 5);
    mock.timers.tick(5 * MIN);
    c = await redeploy(c, 'es-q3', '');
    mock.timers.tick(0);
    mock.timers.tick(100 * MIN);
    assert.equal(c.sent.length, 0);
    assert.equal(engine(c).state.active[0].level, 1);
    assert.equal(c.warnings, undefined);
    await close(c, true);
  });
});

test('S4/S6: a stored level that is not an integer from 1 to 3 never reaches the list and throws nothing; levels 1-3 are sent once each', async () => {
  await mocked(T0, async () => {
    const odd = ['2', -1, 1e9, 1.5, null, 'abc', 0, 4, {}];
    const records = [
      ...odd.map((level, i) => ({ name: `R${i}`, extra: { level } })),
      { name: 'RV', extra: { level: 2 } },
    ];
    seed('es-r', records);
    const all = records.map((r) => r.name);
    for (const x of all) hub.tags.delete(`ES/${x}`);
    const l = list({ source: 'es-r' }); // first: a list may clear a timer handle of an earlier test's mock session
    const n = rules({ id: 'es-r', persist: 'yes', escalateP1: '5, 15, 30', rules: all.map((x) => rule(x)) });
    const levels = () => view(l).active.map((a) => a.level);
    assert.deepEqual(levels(), [...odd.map(() => undefined), 2], 'only a valid level is shown');
    assert.deepEqual(view(l).active, engine(n).state.active);
    mock.timers.tick(5 * MIN);
    mock.timers.tick(10 * MIN);
    mock.timers.tick(15 * MIN);
    mock.timers.tick(600 * MIN);
    const sent = escalations(n).map((m) => `${m.payload.tag}:${m.payload.level}`);
    assert.equal(new Set(sent).size, sent.length, 'each level once');
    for (const m of escalations(n)) assert.ok([1, 2, 3].includes(m.payload.level));
    for (let i = 0; i < odd.length; i++)
      assert.deepEqual(
        sent.filter((x) => x.startsWith(`ES/R${i}:`)),
        [`ES/R${i}:1`, `ES/R${i}:2`, `ES/R${i}:3`],
        `R${i} escalates from 0`,
      );
    assert.deepEqual(
      sent.filter((x) => x.startsWith('ES/RV:')),
      ['ES/RV:3'],
      'the valid level 2 goes on to 3',
    );
    assert.deepEqual(levels(), [...odd.map(() => 3), 3]);
    for (const x of [l, n]) await close(x, true);
    for (const rec of stored(n).active) assert.ok(rec.level === 3);
  });
});
