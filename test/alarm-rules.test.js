'use strict';
// #262: tessera-alarm-rules, the pure part: rule rows and the judgement of one value.
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanRules, judge } = require('../nodes/data.js').rules;

test('cleanRules: id, default text, priority → severity; a tag can have several rules', () => {
  const { rules, rejected } = cleanRules([
    { tag: ' PLC1/Tank1_Level ', when: '>', limit: '80', deadband: '2', onDelay: '5', priority: '3', text: '' },
    { tag: 'PLC1/Tank1_Level', when: '>', limit: 90, priority: 1, text: 'Tank 1 very high' },
    { tag: 'PLC1/Pump_Fault', when: 'true', priority: 2 },
  ]);
  assert.equal(rejected.length, 0);
  assert.deepEqual(rules, [
    {
      id: 'PLC1/Tank1_Level:>80',
      tag: 'PLC1/Tank1_Level',
      when: '>',
      limit: 80,
      deadband: 2,
      onDelay: 5,
      priority: 3,
      severity: 'minor',
      text: 'PLC1/Tank1_Level > 80',
    },
    {
      id: 'PLC1/Tank1_Level:>90',
      tag: 'PLC1/Tank1_Level',
      when: '>',
      limit: 90,
      deadband: 0,
      onDelay: 0,
      priority: 1,
      severity: 'critical',
      text: 'Tank 1 very high',
    },
    {
      id: 'PLC1/Pump_Fault:true',
      tag: 'PLC1/Pump_Fault',
      when: 'true',
      limit: null,
      deadband: 0,
      onDelay: 0,
      priority: 2,
      severity: 'major',
      text: 'PLC1/Pump_Fault true',
    },
  ]);
});

test('cleanRules: priority 4 is info; invalid rows are rejected with a reason; a duplicate id keeps the first', () => {
  const { rules, rejected } = cleanRules([
    { tag: 'a', when: '<=', limit: 1, priority: 4 },
    { tag: '', when: '>', limit: 1, priority: 1 }, // no tag
    { tag: 'b', when: '==', limit: 1, priority: 1 }, // unknown comparison
    { tag: 'c', when: '>', limit: 'high', priority: 1 }, // limit not a number
    { tag: 'd', when: '>', limit: 1, deadband: -1, priority: 1 },
    { tag: 'e', when: '>', limit: 1, onDelay: -2, priority: 1 },
    { tag: 'f', when: '>', limit: 1, priority: 5 },
    { tag: 'a', when: '<=', limit: 1, priority: 1, text: 'second' }, // same id as the first row
    null,
  ]);
  assert.deepEqual(
    rules.map((r) => [r.id, r.severity]),
    [['a:<=1', 'info']],
  );
  assert.equal(rejected.length, 8);
  for (const r of rejected) assert.equal(typeof r.reason, 'string');
});

test('judge: comparisons on numbers (numeric strings too), anything else is not judged', () => {
  const r = (when, limit) => ({ when, limit, deadband: 0 });
  assert.equal(judge(r('>', 80), 81, false), true);
  assert.equal(judge(r('>', 80), 80, false), false);
  assert.equal(judge(r('>=', 80), 80, false), true);
  assert.equal(judge(r('<', 10), 9.5, false), true);
  assert.equal(judge(r('<=', 10), 10, false), true);
  assert.equal(judge(r('>', 80), '85', false), true);
  for (const v of [null, undefined, 'high', '', NaN, Infinity, true, {}, [90]])
    assert.equal(judge(r('>', 80), v, false), null);
});

test('judge: true/false match true/1 and false/0, anything else is not judged', () => {
  const t = { when: 'true', limit: null, deadband: 0 };
  const f = { when: 'false', limit: null, deadband: 0 };
  assert.equal(judge(t, true, false), true);
  assert.equal(judge(t, 1, false), true);
  assert.equal(judge(t, false, true), false);
  assert.equal(judge(t, 0, true), false);
  assert.equal(judge(f, false, false), true);
  assert.equal(judge(f, 0, false), true);
  assert.equal(judge(f, true, true), false);
  for (const v of ['true', 2, null, 'on']) assert.equal(judge(t, v, false), null);
});

test('judge: a raised rule clears only past limit ∓ deadband (anti-chatter)', () => {
  const hi = { when: '>', limit: 80, deadband: 2 };
  assert.equal(judge(hi, 80.5, false), true); // raises as soon as it is over the limit
  assert.equal(judge(hi, 79, true), true); // back under the limit, inside the deadband: still on
  assert.equal(judge(hi, 78, true), false); // past 80 - 2: clears
  assert.equal(judge(hi, 79, false), false); // not raised: the deadband does not raise it
  const lo = { when: '<=', limit: 10, deadband: 1 };
  assert.equal(judge(lo, 10, false), true);
  assert.equal(judge(lo, 10.9, true), true);
  assert.equal(judge(lo, 11.1, true), false);
});

// ------------------------------------------------------------------ the node, through the hub's setTag hook
const { before, after } = require('node:test');
const http = require('node:http');
const { EventEmitter } = require('node:events');

const types = {};
let server;
let hub;
let seq = 0;
function fakeRED() {
  return {
    settings: { httpNodeRoot: '/' },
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
// a context store per node id, kept across "deploys" like Node-RED's
const contexts = new Map();
function rules(config, { ctx = true } = {}) {
  const id = config.id || `r${++seq}`;
  const Ctor = types['tessera-alarm-rules'];
  // context() is read in the constructor: put it on the prototype chain before construction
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
const engine = (node) => hub.alarmRules.get(node.id);
const tag = (name, value, quality = 'good') => hub.setTag(name, value, quality, 0, 'test');

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  new types['tessera-base']({ id: 'base', title: 'Test', path: 'tessera', nav: 'sidebar' });
});
after(() => new Promise((r) => server.close(r)));

test('node: a tag over the limit raises once, through setTag, with the full output message', async () => {
  const n = rules({ rules: [{ tag: 'A/Level', when: '>', limit: 80, priority: 1 }] });
  tag('A/Level', 50);
  assert.equal(n.sent.length, 0);
  const before = Date.now();
  tag('A/Level', 85);
  tag('A/Level', 86); // still over: no second raise
  assert.equal(n.sent.length, 1);
  const { payload, topic } = n.sent[0];
  assert.equal(topic, 'A/Level'); // no node topic: the tag name
  assert.ok(payload.ts >= before && payload.ts <= Date.now());
  assert.deepEqual(
    { ...payload, ts: 0 },
    {
      tag: 'A/Level',
      rule: 'A/Level:>80',
      state: 'raised',
      priority: 1,
      severity: 'critical',
      text: 'A/Level > 80',
      value: 85,
      quality: 'good',
      ts: 0,
      user: null,
    },
  );
  // the state is the alarm list's { active, history }, through applyAlarms
  const [a] = engine(n).state.active;
  assert.equal(a.id, 'A/Level:>80');
  assert.equal(a.severity, 'critical');
  assert.equal(a.cleared, false);
  await close(n, true);
});

test('node: clears only past the deadband; the node topic wins over the tag name', async () => {
  const n = rules({
    topic: 'tank-alarms',
    rules: [{ tag: 'B/Level', when: '>', limit: 80, deadband: 5, priority: 3 }],
  });
  tag('B/Level', 90);
  tag('B/Level', 78); // inside 80 - 5: still raised
  assert.deepEqual(
    n.sent.map((m) => m.payload.state),
    ['raised'],
  );
  tag('B/Level', 74);
  assert.deepEqual(
    n.sent.map((m) => m.payload.state),
    ['raised', 'cleared'],
  );
  const cleared = n.sent[1];
  assert.equal(cleared.topic, 'tank-alarms');
  assert.equal(cleared.payload.value, 74);
  assert.equal(cleared.payload.severity, 'minor');
  assert.equal(engine(n).state.active[0].cleared, true); // cleared, not acknowledged: stays in active
  await close(n, true);
});

test('node: several rules on one tag judge independently', async () => {
  const n = rules({
    rules: [
      { tag: 'C/Level', when: '>', limit: 80, priority: 3 },
      { tag: 'C/Level', when: '>', limit: 90, priority: 1 },
    ],
  });
  tag('C/Level', 85);
  tag('C/Level', 95);
  tag('C/Level', 70);
  assert.deepEqual(
    n.sent.map((m) => [m.payload.rule, m.payload.state]),
    [
      ['C/Level:>80', 'raised'],
      ['C/Level:>90', 'raised'],
      ['C/Level:>80', 'cleared'],
      ['C/Level:>90', 'cleared'],
    ],
  );
  await close(n, true);
});

test('node: onDelay raises only if the condition holds for the delay, even with no new value', async () => {
  const n = rules({ rules: [{ tag: 'D/Temp', when: '>', limit: 60, onDelay: 0.08, priority: 2 }] });
  tag('D/Temp', 65);
  assert.equal(n.sent.length, 0);
  tag('D/Temp', 55); // back before the delay: never raised
  await sleep(120);
  assert.equal(n.sent.length, 0);
  tag('D/Temp', 70);
  tag('D/Temp', 71); // still over: the delay is not restarted
  await sleep(40);
  assert.equal(n.sent.length, 0);
  await sleep(80);
  assert.deepEqual(
    n.sent.map((m) => [m.payload.state, m.payload.value]),
    [['raised', 71]],
  );
  // clearing is immediate
  tag('D/Temp', 50);
  assert.deepEqual(
    n.sent.map((m) => m.payload.state),
    ['raised', 'cleared'],
  );
  await close(n, true);
});

test('node (#263): a bad value is not judged, it raises <tag>:comm; uncertain is judged, with "(uncertain)"', async () => {
  const n = rules({ rules: [{ tag: 'E/Run', when: 'false', priority: 4, text: 'E stopped' }] });
  const sent = () => n.sent.map((m) => [m.payload.rule, m.payload.state, m.payload.text, m.payload.priority]);
  tag('E/Run', false, 'bad');
  assert.deepEqual(sent(), [['E/Run:comm', 'raised', 'E/Run: bad quality', 2]]);
  assert.equal(n.sent[0].payload.severity, 'major');
  assert.equal(n.sent[0].payload.tag, 'E/Run');
  assert.ok(!('cond' in engine(n).state.active[0])); // it has no condition: the list shows its id
  tag('E/Run', false, 'uncertain'); // a judged value clears comm, then the rule is judged
  assert.deepEqual(sent().slice(1), [
    ['E/Run:comm', 'cleared', 'E/Run: bad quality', 2],
    ['E/Run:false', 'raised', 'E stopped (uncertain)', 4],
  ]);
  assert.equal(engine(n).state.active.find((a) => a.id === 'E/Run:false').text, 'E stopped (uncertain)');
  tag('E/Run', true, 'bad'); // a bad value never clears a process alarm
  assert.deepEqual(sent().slice(3), [['E/Run:comm', 'raised', 'E/Run: bad quality', 2]]);
  assert.equal(engine(n).state.active.find((a) => a.id === 'E/Run:false').cleared, false);
  tag('E/Run', true, 'bad'); // still bad: nothing new
  assert.equal(n.sent.length, 4);
  await close(n, true);
});

test('node (#263): a stale tag raises "no data"; the same value back clears it and is judged again', async () => {
  const n = rules({ rules: [{ tag: 'S/Level', when: '>', limit: 10, priority: 1 }] });
  tag('S/Level', 5);
  assert.equal(n.sent.length, 0);
  hub.markStale('S/Level', hub.tags.get('S/Level'));
  assert.deepEqual(
    n.sent.map((m) => [m.payload.rule, m.payload.state, m.payload.text]),
    [['S/Level:comm', 'raised', 'S/Level: no data']],
  );
  tag('S/Level', 5); // same value, fresh: comm clears
  assert.deepEqual(
    n.sent.slice(1).map((m) => [m.payload.rule, m.payload.state]),
    [['S/Level:comm', 'cleared']],
  );
  await close(n, true);
});

test('node (#263): a stale tag during the on-delay cancels it; back with the same value, the delay starts again', async () => {
  const n = rules({ rules: [{ tag: 'SD/Temp', when: '>', limit: 10, onDelay: 0.05, priority: 2 }] });
  tag('SD/Temp', 20);
  hub.markStale('SD/Temp', hub.tags.get('SD/Temp'));
  await sleep(80);
  assert.deepEqual(
    n.sent.map((m) => m.payload.rule),
    ['SD/Temp:comm'],
  );
  tag('SD/Temp', 20); // back, same value: judged again, the delay restarts
  await sleep(80);
  assert.deepEqual(
    n.sent.slice(1).map((m) => [m.payload.rule, m.payload.state]),
    [
      ['SD/Temp:comm', 'cleared'],
      ['SD/Temp:>10', 'raised'],
    ],
  );
  await close(n, true);
});

test('node (#263): a declared tag with no value yet (a restart) is never judged, comm included', async () => {
  hub.declareTags('decl', [{ name: 'Level' }]); // ts 0, stale: "no data" for the widgets
  const n = rules({ rules: [{ tag: 'decl/Level', when: '<', limit: 10, priority: 1 }] });
  hub.markStale('decl/Level', hub.tags.get('decl/Level'));
  assert.equal(n.sent.length, 0);
  tag('decl/Level', 50);
  assert.equal(n.sent.length, 0);
  await close(n, true);
});

test('node (#263): restored alarms stay active until the first value; a restored comm alarm is not an orphan', async () => {
  const config = { id: 'restart263', rules: [{ tag: 'RS/Level', when: '>', limit: 10, priority: 1 }] };
  const n = rules(config);
  tag('RS/Level', 20, 'bad');
  tag('RS/Level', 20); // comm cleared, process alarm raised
  tag('RS/Level', 20, 'bad'); // comm raised again
  await close(n);
  hub.tags.delete('RS/Level'); // a restart: the tag table is empty
  const again = rules(config);
  const up = () =>
    engine(again)
      .state.active.filter((a) => !a.cleared)
      .map((a) => a.id)
      .sort();
  assert.deepEqual(up(), ['RS/Level:>10', 'RS/Level:comm']);
  assert.equal(again.sent.length, 0);
  tag('RS/Level', 5); // the first value clears both
  assert.deepEqual(up(), []);
  assert.deepEqual(
    again.sent.map((m) => [m.payload.rule, m.payload.state]),
    [
      ['RS/Level:comm', 'cleared'],
      ['RS/Level:>10', 'cleared'],
    ],
  );
  await close(again, true);
});

test('node: a tag that already has a value is judged at deploy; a closed node no longer judges', async () => {
  tag('F/Level', 99);
  const n = rules({ rules: [{ tag: 'F/Level', when: '>=', limit: 99, priority: 4 }] });
  assert.deepEqual(
    n.sent.map((m) => [m.payload.state, m.payload.severity]),
    [['raised', 'info']],
  );
  await close(n, true);
  assert.equal(hub.alarmRules.has(n.id), false);
  tag('F/Level', 0);
  assert.equal(n.sent.length, 1);
});

test('node: acknowledge emits acknowledged with value null; acked and cleared moves to history', async () => {
  const n = rules({ rules: [{ tag: 'G/Level', when: '>', limit: 1, priority: 2 }] });
  tag('G/Level', 5);
  tag('G/Level', 0);
  const acked = engine(n).ack('G/Level:>1');
  assert.equal(acked, 1);
  const last = n.sent.at(-1);
  assert.deepEqual(
    { ...last.payload, ts: 0 },
    {
      tag: 'G/Level',
      rule: 'G/Level:>1',
      state: 'acknowledged',
      priority: 2,
      severity: 'major',
      text: 'G/Level > 1',
      value: null,
      quality: null,
      ts: 0,
      user: null,
    },
  );
  assert.equal(engine(n).state.active.length, 0);
  assert.equal(engine(n).state.history[0].id, 'G/Level:>1');
  assert.equal(engine(n).ack('G/Level:>1'), 0); // nothing left to acknowledge: no message
  assert.equal(n.sent.length, 3);
  await close(n, true);
});

test('node: the alarm state persists (#83) and is restored on the next deploy, as saved', async () => {
  const n = rules({ id: 'persisted', rules: [{ tag: 'H/Level', when: '>', limit: 10, priority: 1 }] });
  tag('H/Level', 20);
  await close(n); // a redeploy: the pending write is flushed
  hub.tags.delete('H/Level'); // as after a restart: tag values are not kept
  const again = rules({ id: 'persisted', rules: [{ tag: 'H/Level', when: '>', limit: 10, priority: 1 }] });
  assert.equal(engine(again).state.active[0].id, 'H/Level:>10');
  assert.equal(again.sent.length, 0); // no value yet: no judgement
  tag('H/Level', 5);
  assert.deepEqual(
    again.sent.map((m) => m.payload.state),
    ['cleared'],
  );
  await close(again, true);
});

test('node: persist "no" keeps nothing', async () => {
  const n = rules({ id: 'volatile', persist: 'no', rules: [{ tag: 'I/Level', when: '>', limit: 10, priority: 1 }] });
  tag('I/Level', 20);
  await close(n);
  assert.equal(contexts.get('volatile').get('state'), undefined);
});

test('node: invalid rows are warned about and skipped; the status counts the active alarms', async () => {
  const n = rules({
    rules: [
      { tag: 'J/Level', when: '>', limit: 1, priority: 1 },
      { tag: 'J/Level', when: '>', limit: 'x', priority: 1 },
    ],
  });
  assert.equal(n.warnings.length, 1);
  assert.match(n.warnings[0], /1 rule ignored/);
  tag('J/Level', 2);
  assert.match(n.lastStatus.text, /1 active/);
  await close(n, true);
});

test('node: a restored alarm whose rule was removed clears at deploy, silently, and can still be acknowledged', async () => {
  const n = rules({ id: 'orphan', rules: [{ tag: 'K/Level', when: '>', limit: 10, priority: 1 }] });
  tag('K/Level', 20);
  await close(n);
  const again = rules({ id: 'orphan', rules: [{ tag: 'K/Level', when: '>', limit: 50, priority: 1 }] });
  const old = engine(again).state.active.find((a) => a.id === 'K/Level:>10');
  assert.equal(old.cleared, true);
  assert.equal(again.sent.length, 0);
  assert.equal(engine(again).ack('K/Level:>10'), 1);
  // the rule is gone, but its id still names the tag: tag, priority and topic are never null (review of #262)
  const { payload, topic } = again.sent[0];
  assert.deepEqual(
    [payload.rule, payload.state, payload.tag, payload.priority, payload.severity, topic],
    ['K/Level:>10', 'acknowledged', 'K/Level', 1, 'critical', 'K/Level'],
  );
  await close(again, true);
});

test('hook: a throwing watcher stops neither the tag update nor another rules node on the tag', async () => {
  const n = rules({ rules: [{ tag: 'L/Level', when: '>', limit: 1, priority: 1 }] });
  const boom = () => {
    throw new Error('boom');
  };
  hub.tagWatchers.get('L/Level').add(boom);
  const [first] = hub.tagWatchers.get('L/Level'); // the rules node's, before the throwing one…
  hub.tagWatchers.get('L/Level').delete(first);
  hub.tagWatchers.get('L/Level').add(first); // …now after it
  tag('L/Level', 5);
  assert.equal(hub.tags.get('L/Level').value, 5);
  assert.deepEqual(
    n.sent.map((m) => m.payload.state),
    ['raised'],
  );
  hub.tagWatchers.get('L/Level').delete(boom);
  await close(n, true);
});

test('hook: two rules nodes on one tag both judge; closing one leaves the other and no watcher behind', async () => {
  const a = rules({ rules: [{ tag: 'M/Level', when: '>', limit: 1, priority: 1 }] });
  const b = rules({ rules: [{ tag: 'M/Level', when: '>', limit: 1, priority: 2 }] });
  tag('M/Level', 5);
  assert.equal(a.sent.length, 1);
  assert.equal(b.sent.length, 1);
  await close(a, true);
  tag('M/Level', 0);
  assert.equal(a.sent.length, 1);
  assert.deepEqual(
    b.sent.map((m) => m.payload.state),
    ['raised', 'cleared'],
  );
  await close(b, true);
  assert.equal(hub.tagWatchers.has('M/Level'), false);
});

test('node: the silent clear of a removed rule is persisted at deploy', async () => {
  const n = rules({ id: 'orphan2', rules: [{ tag: 'N/Level', when: '>', limit: 10, priority: 1 }] });
  tag('N/Level', 20);
  await close(n);
  const again = rules({ id: 'orphan2', rules: [] });
  await close(again); // nothing else changed: the close flushes the pending write
  assert.equal(contexts.get('orphan2').get('state').active[0].cleared, true);
});

test('node (#263): acknowledging a communication alarm sends its tag, priority 2 and stored text', async () => {
  const n = rules({ rules: [{ tag: 'AK/Level', when: '>', limit: 10, priority: 4 }] });
  tag('AK/Level', 1);
  tag('AK/Level', 1, 'bad');
  assert.equal(engine(n).ack('AK/Level:comm'), 1);
  const { payload, topic } = n.sent.at(-1);
  assert.deepEqual(
    [payload.rule, payload.state, payload.tag, payload.priority, payload.severity, payload.text, topic],
    ['AK/Level:comm', 'acknowledged', 'AK/Level', 2, 'major', 'AK/Level: bad quality', 'AK/Level'],
  );
  await close(n, true);
});

test('node (#263): a tag name with ":" keeps its own communication alarm', async () => {
  const config = {
    id: 'colon263',
    rules: [
      { tag: 'CA', when: '>', limit: 1, priority: 1 },
      { tag: 'CA:comm', when: '>', limit: 1, priority: 1 },
    ],
  };
  const n = rules(config);
  tag('CA', 0, 'bad');
  tag('CA:comm', 0, 'bad');
  assert.deepEqual(
    engine(n)
      .state.active.map((a) => a.id)
      .sort(),
    ['CA:comm', 'CA:comm:comm'],
  );
  engine(n).ack('CA:comm:comm');
  assert.equal(n.sent.at(-1).payload.tag, 'CA:comm');
  await close(n);
  const again = rules({ ...config, rules: [config.rules[1]] }); // the rule on CA is gone: only its comm is an orphan
  const up = engine(again)
    .state.active.filter((a) => !a.cleared)
    .map((a) => a.id);
  assert.deepEqual(up, ['CA:comm:comm']);
  await close(again, true);
});

test('hook (#263): a throwing watcher does not stop the stale sweep of the other tags', async () => {
  const n = rules({ rules: [{ tag: 'EX/B', when: '>', limit: 1, priority: 1 }] });
  tag('EX/A', 1);
  tag('EX/B', 1);
  for (const name of ['EX/A', 'EX/B']) Object.assign(hub.tags.get(name), { owner: 'ex263', seen: 0 });
  const boom = () => {
    throw new Error('boom');
  };
  hub.tagWatchers.set('EX/A', new Set([boom]));
  hub.expireTags('ex263', 10);
  assert.equal(hub.tags.get('EX/A').stale, true);
  assert.equal(hub.tags.get('EX/B').stale, true);
  assert.deepEqual(
    n.sent.map((m) => [m.payload.rule, m.payload.text]),
    [['EX/B:comm', 'EX/B: no data']],
  );
  hub.tagWatchers.delete('EX/A');
  await close(n, true);
});

// ------------------------------------------------------------------ the alarm list's Source (#264)
let lseq = 0;
const list = (config = {}) => new types['tessera-alarms']({ id: `sl${++lseq}`, page: 'p', ...config });
const view = (l) => hub.widgets.get(l.id).state;
const widget = (l) => hub.widgets.get(l.id);
const acks = (n) => n.sent.filter((m) => m.payload.state === 'acknowledged');
// one full life of the rule's alarm: raised, cleared, acknowledged (it ends in the history)
const cycle = (n, name) => (tag(name, 5), tag(name, 0), engine(n).ack(`${name}:>1`));

test('source: a bound list shows the rule state; each list slices the history to its own maxHistory', async () => {
  const n = rules({ id: 'src-a', rules: [{ tag: 'S1/Level', when: '>', limit: 1, priority: 2 }] });
  const short = list({ source: 'src-a', maxHistory: 2 });
  const long = list({ source: 'src-a', maxHistory: 5 });
  for (let i = 0; i < 4; i++) cycle(n, 'S1/Level');
  tag('S1/Level', 9);
  assert.equal(engine(n).state.history.length, 4); // the rule keeps the largest maxHistory
  for (const [l, h] of [
    [short, 2],
    [long, 4],
  ]) {
    assert.deepEqual(view(l).active, engine(n).state.active);
    assert.equal(view(l).active[0].id, 'S1/Level:>1');
    assert.equal(view(l).history.length, h);
    assert.deepEqual(view(l).history, engine(n).state.history.slice(0, h));
  }
  for (const x of [short, long, n]) await close(x, true);
});

test('source: Ack and Ack all from a browser go to the rule node; every bound list updates (user stays null)', async () => {
  const n = rules({
    id: 'src-b',
    rules: [
      { tag: 'S2/Level', when: '>', limit: 1, priority: 1 },
      { tag: 'S2/Level', when: '>', limit: 2, priority: 3 },
    ],
  });
  const a = list({ source: 'src-b' });
  const b = list({ source: 'src-b' });
  const ro = list({ source: 'src-b', ackable: false });
  tag('S2/Level', 5);
  assert.equal(n.sent.length, 2);
  widget(ro).onEvent('ack', '*', 'cx'); // not ackable: refused, as for a flow-fed list
  widget(a).onEvent('ack', 'S2/Level:>1', 'c1');
  assert.equal(acks(n).length, 1);
  assert.equal(acks(n)[0]._client.id, 'c1');
  assert.equal(acks(n)[0].payload.user, null);
  assert.equal(acks(n)[0].payload.rule, 'S2/Level:>1');
  for (const l of [a, b, ro])
    assert.deepEqual(
      view(l).active.map((x) => x.ack),
      [true, false],
    );
  assert.equal(a.sent.length, 0); // the list itself emits nothing: the rule node does
  widget(b).onEvent('ack', '*', 'c2');
  assert.equal(acks(n).length, 2);
  assert.deepEqual(
    [acks(n)[1]._client.id, acks(n)[1].payload.rule, acks(n)[1].payload.user],
    ['c2', 'S2/Level:>2', null],
  );
  for (const l of [a, b, ro])
    assert.deepEqual(
      view(l).active.map((x) => x.ack),
      [true, true],
    );
  widget(a).onEvent('ack', '*', 'c3'); // nothing left
  assert.equal(acks(n).length, 2);
  for (const x of [a, b, ro, n]) await close(x, true);
});

test('source: flow messages to a bound list are ignored (payload and reset)', async () => {
  const n = rules({ id: 'src-c', rules: [{ tag: 'S3/Level', when: '>', limit: 1, priority: 2 }] });
  const l = list({ source: 'src-c' });
  tag('S3/Level', 5);
  assert.equal(view(l).active.length, 1);
  const before = JSON.stringify(view(l));
  widget(l).receive({ payload: [{ id: 'X', text: 'from the flow' }] });
  widget(l).receive({ payload: { id: 'S3/Level:>1', active: false } });
  widget(l).receive({ reset: true });
  assert.equal(JSON.stringify(view(l)), before);
  assert.equal(engine(n).state.active.length, 1);
  for (const x of [l, n]) await close(x, true);
});

test('source: a list without one is the flow-fed list it always was', async () => {
  const l = list({ maxHistory: 2 });
  widget(l).receive({ payload: { id: 'X', text: 'x' } });
  assert.deepEqual(
    view(l).active.map((a) => a.id),
    ['X'],
  );
  widget(l).onEvent('ack', 'X', 'c1');
  assert.equal(l.sent[0].payload.id, 'X');
  assert.equal(l.sent[0]._client.id, 'c1');
  widget(l).receive({ reset: true });
  assert.deepEqual(view(l), { active: [], history: [] });
  assert.equal(l.lastStatus, undefined);
  await close(l, true);
});

test('source: deploy order does not matter, and the rule node redeployed alone is picked up again', async () => {
  const early = list({ source: 'src-d' }); // list first: no rule node yet
  assert.deepEqual(view(early), { active: [], history: [] });
  let n = rules({ id: 'src-d', rules: [{ tag: 'S4/Level', when: '>', limit: 1, priority: 2 }] });
  tag('S4/Level', 5);
  assert.equal(view(early).active.length, 1);
  assert.notEqual(early.lastStatus && early.lastStatus.fill, 'yellow'); // found now: no warning left
  const late = list({ source: 'src-d' }); // rule node first: shown at once
  assert.equal(view(late).active.length, 1);
  await close(n); // redeployed alone: same id, a new node
  n = rules({ id: 'src-d', rules: [{ tag: 'S4/Level', when: '>', limit: 1, priority: 2 }] });
  tag('S4/Level', 6);
  tag('S4/Level', 0); // the new node drives both lists
  for (const l of [early, late]) assert.equal(view(l).active[0].cleared, true);
  widget(late).onEvent('ack', '*', 'c1');
  assert.equal(acks(n).length, 1);
  for (const l of [early, late]) assert.deepEqual([view(l).active.length, view(l).history.length], [0, 1]);
  await close(n, true); // deleted: the lists empty out and say why
  for (const l of [early, late]) {
    assert.deepEqual(view(l), { active: [], history: [] });
    assert.equal(l.lastStatus.fill, 'yellow');
  }
  for (const x of [early, late]) await close(x, true);
});

test('source: the rule node keeps the largest maxHistory of its bound lists, 50 with none, 1000 at most', async () => {
  const n = rules({ id: 'src-e', rules: [{ tag: 'S5/Level', when: '>', limit: 1, priority: 2 }] }, { ctx: false });
  for (let i = 0; i < 55; i++) cycle(n, 'S5/Level');
  assert.equal(engine(n).state.history.length, 50, 'no bound list: the default');
  const a = list({ source: 'src-e', maxHistory: 3 });
  const b = list({ source: 'src-e', maxHistory: 7 });
  const other = list({ source: 'someone-else', maxHistory: 900 }); // not ours: does not count
  cycle(n, 'S5/Level');
  assert.equal(engine(n).state.history.length, 7);
  assert.deepEqual([view(a).history.length, view(b).history.length], [3, 7]);
  const c = list({ source: 'src-e', maxHistory: 5000 }); // the list clamps it to 1000
  for (let i = 0; i < 1005; i++) cycle(n, 'S5/Level');
  assert.equal(engine(n).state.history.length, 1000);
  assert.equal(view(c).history.length, 1000);
  for (const x of [a, b, other, c, n]) await close(x, true);
});

test('source: an id that is not a rules node leaves the list empty, with a status warning', async () => {
  const l = list({ source: 'base', maxHistory: 5 }); // a node that exists, but is not a rules node
  assert.deepEqual(view(l), { active: [], history: [] });
  assert.equal(l.lastStatus.fill, 'yellow');
  assert.match(l.lastStatus.text, /alarm rules/);
  widget(l).onEvent('ack', '*', 'c1'); // nothing to acknowledge, nothing thrown
  assert.equal(l.sent.length, 0);
  await close(l, true);
});

// ------------------------------------------------------------------ only the alarms of one machine (#461)
const over = (name, priority = 2) => ({ tag: name, when: '>', limit: 1, priority });
const ids = (rows) => rows.map((a) => a.id);

test('prefix: the list has the alarms of the tags under it, communication ones too, and not those of a longer name', async () => {
  const n = rules({ id: 'one-a', rules: [over('A/T1/Ox'), over('A/T10/Ox'), over('A/T1/P/Run')] });
  const one = list({ source: 'one-a', prefix: ' /A/T1/ ' });
  const all = list({ source: 'one-a' });
  for (const name of ['A/T1/Ox', 'A/T10/Ox', 'A/T1/P/Run']) tag(name, 5);
  assert.deepEqual(ids(view(one).active), ['A/T1/Ox:>1', 'A/T1/P/Run:>1']);
  assert.equal(view(all).active.length, 3);
  tag('A/T1/Ox', 5, 'bad');
  tag('A/T10/Ox', 5, 'bad');
  assert.ok(ids(view(one).active).includes('A/T1/Ox:comm'));
  assert.ok(!ids(view(one).active).includes('A/T10/Ox:comm'));
  assert.equal(view(one).unruled, undefined);
  assert.deepEqual(one.lastStatus, {});
  for (const x of [one, all, n]) await close(x, true);
});

test('prefix: Ack, Ack all, Shelve and Unshelve reach only the alarms of the list, whatever the browser asks', async () => {
  const n = rules({ id: 'one-b', rules: [over('B/T1/Ox'), over('B/T1/Temp'), over('B/T2/Ox')] });
  const one = list({ source: 'one-b', prefix: 'B/T1' });
  const two = list({ source: 'one-b', prefix: 'B/T2' });
  for (const name of ['B/T1/Ox', 'B/T1/Temp', 'B/T2/Ox']) tag(name, 5);
  const acked = () => engine(n).state.active.filter((a) => a.ack);
  widget(one).onEvent('ack', 'B/T2/Ox:>1', 'c1');
  assert.equal(acked().length, 0);
  widget(one).onEvent('shelve', { id: 'B/T2/Ox:>1', minutes: 15, reason: 'x' }, 'c1');
  assert.ok(engine(n).state.active.every((a) => !a.shelved));
  widget(two).onEvent('shelve', { id: 'B/T2/Ox:>1', minutes: 15, reason: 'x' }, 'c1');
  assert.ok(view(two).active[0].shelved);
  widget(one).onEvent('unshelve', 'B/T2/Ox:>1', 'c1');
  assert.ok(view(two).active[0].shelved);
  widget(two).onEvent('unshelve', 'B/T2/Ox:>1', 'c1');
  assert.ok(!view(two).active[0].shelved);
  widget(one).onEvent('ack', '*', 'c1');
  assert.deepEqual(ids(acked()), ['B/T1/Ox:>1', 'B/T1/Temp:>1']);
  assert.equal(view(two).active[0].ack, false);
  for (const x of [one, two, n]) await close(x, true);
});

test('prefix: an alarm whose rule was removed is still in the list of its machine, to be acknowledged', async () => {
  let n = rules({ id: 'one-c', rules: [over('C:1/T1/Ox'), over('C:1/T1/Temp')] });
  tag('C:1/T1/Ox', 5);
  await close(n);
  n = rules({ id: 'one-c', rules: [over('C:1/T1/Temp')] });
  const one = list({ source: 'one-c', prefix: 'C:1/T1' });
  assert.deepEqual(
    view(one).active.map((a) => [a.id, a.cleared]),
    [['C:1/T1/Ox:>1', true]],
  );
  widget(one).onEvent('ack', '*', 'c1');
  assert.deepEqual([view(one).active.length, ids(view(one).history)], [0, ['C:1/T1/Ox:>1']]);
  for (const x of [one, n]) await close(x, true);
});

test('prefix: each list keeps the history it asks for; the lists of several machines add up, to 1000', async () => {
  const n = rules({ id: 'one-d', rules: [over('D/T1/Ox'), over('D/T2/Ox')] }, { ctx: false });
  const lists = ['D/T1', 'D/T2'].map((prefix) => list({ source: 'one-d', prefix, maxHistory: 5 }));
  const again = list({ source: 'one-d', prefix: 'D/T1', maxHistory: 3 }); // the same machine: does not add
  const whole = list({ source: 'one-d', maxHistory: 4 });
  for (let i = 0; i < 5; i++) cycle(n, 'D/T1/Ox');
  for (let i = 0; i < 5; i++) cycle(n, 'D/T2/Ox');
  assert.equal(engine(n).state.history.length, 10);
  assert.deepEqual(
    [...lists, again, whole].map((l) => view(l).history.length),
    [5, 5, 3, 4],
  );
  assert.ok(view(lists[0]).history.every((a) => a.id === 'D/T1/Ox:>1'));
  cycle(n, 'D/T2/Ox');
  assert.equal(engine(n).state.history.length, 10);
  const big = list({ source: 'one-d', prefix: 'D/T3', maxHistory: 1000 });
  for (let i = 0; i < 1000; i++) cycle(n, 'D/T2/Ox');
  assert.equal(engine(n).state.history.length, 1000);
  for (const x of [...lists, again, whole, big, n]) await close(x, true);
});

test('prefix: a change of another machine is not sent to the list', async () => {
  const n = rules({ id: 'one-e', rules: [over('E/T1/Ox'), over('E/T2/Ox')] });
  const one = list({ source: 'one-e', prefix: 'E/T1' });
  const sent = [];
  const real = hub.broadcast;
  hub.broadcast = (m, ...rest) => (sent.push(m.id), real.call(hub, m, ...rest));
  try {
    tag('E/T2/Ox', 5);
    assert.equal(sent.filter((id) => id === one.id).length, 0);
    tag('E/T1/Ox', 5);
    assert.equal(sent.filter((id) => id === one.id).length, 1);
  } finally {
    hub.broadcast = real;
  }
  for (const x of [one, n]) await close(x, true);
});

test('prefix: with no rule under it the list and the node say so; it does nothing without a Source', async () => {
  const n = rules({ id: 'one-f', rules: [over('F/T1/Ox')] });
  const wrong = list({ source: 'one-f', prefix: 'F/T9' });
  assert.equal(view(wrong).unruled, 'F/T9');
  assert.match(wrong.lastStatus.text, /no alarm rule has a tag under "F\/T9"/);
  await close(n, true);
  assert.match(wrong.lastStatus.text, /not an alarm rules node/);
  const fed = list({ prefix: 'F/T9' });
  widget(fed).receive({ payload: { id: 'X', text: 'x' } });
  widget(fed).onEvent('ack', '*', 'c1');
  assert.equal(fed.sent.length, 1);
  for (const x of [wrong, fed]) await close(x, true);
});

// ------------------------------------------------------------------ runtime adjustment (#322)
const adjust = (node, payload, client) =>
  new Promise((resolve) => node.emit('input', { payload, ...(client && { _client: { id: client } }) }, null, resolve));
const adjusted = (n) => n.sent.filter((m) => m.payload.state === 'adjusted');
const states = (n) => n.sent.map((m) => m.payload.state);

test('cleanRules: adjustable is true only when set to true', () => {
  const { rules: r } = cleanRules([
    { tag: 'a', when: '>', limit: 1, adjustable: true },
    { tag: 'b', when: '>', limit: 1, adjustable: 'yes' },
    { tag: 'c', when: '>', limit: 1 },
  ]);
  assert.deepEqual(
    r.map((x) => x.adjustable),
    [true, undefined, undefined],
  );
});

test('adjust: a new limit judges the tag again at once, keeps the rule id and updates the default text', async () => {
  const n = rules({ rules: [{ tag: 'AJ/L', when: '>', limit: 80, priority: 3, adjustable: true }] });
  tag('AJ/L', 85);
  assert.deepEqual(states(n), ['raised']);
  const err = await adjust(n, { rule: 'AJ/L:>80', limit: 90 });
  assert.equal(err, undefined);
  assert.deepEqual(states(n), ['raised', 'adjusted', 'cleared']);
  const a = adjusted(n)[0].payload;
  assert.deepEqual(
    { rule: a.rule, tag: a.tag, limit: a.limit, onDelay: a.onDelay, enabled: a.enabled, text: a.text, user: a.user },
    { rule: 'AJ/L:>80', tag: 'AJ/L', limit: 90, onDelay: 0, enabled: true, text: 'AJ/L > 90', user: null },
  );
  tag('AJ/L', 89);
  assert.equal(n.sent.length, 3); // under the new limit: nothing
  tag('AJ/L', 95);
  const raised = n.sent.at(-1).payload;
  assert.deepEqual([raised.state, raised.rule, raised.text], ['raised', 'AJ/L:>80', 'AJ/L > 90']);
  await close(n, true);
});

test('adjust: a rule that is not adjustable, an unknown rule or a bad value is refused and changes nothing', async () => {
  const n = rules({
    rules: [
      { tag: 'AJ/R', when: '>', limit: 10, adjustable: true },
      { tag: 'AJ/R', when: '<', limit: 0 },
    ],
  });
  const refused = [
    [{ rule: 'AJ/R:<0', limit: -5 }, /not adjustable/],
    [{ rule: 'AJ/R:>99', limit: 5 }, /no rule/],
    [{ limit: 5 }, /no rule/],
    [{ rule: 'AJ/R:>10', limit: 'abc' }, /limit/],
    [{ rule: 'AJ/R:>10', limit: '' }, /limit/],
    [{ rule: 'AJ/R:>10', limit: 20, onDelay: -1 }, /delay/],
    [{ rule: 'AJ/R:>10', enabled: 'no' }, /enabled/],
  ];
  for (const [payload, why] of refused) {
    const err = await adjust(n, payload);
    assert.match(String(err && err.message), why, JSON.stringify(payload));
  }
  assert.equal(n.sent.length, 0);
  tag('AJ/R', 15); // still judged with the configured limit 10 (the refused limit 20 was not kept)
  assert.deepEqual(states(n), ['raised']);
  await close(n, true);
});

test('adjust: enabled false clears an active alarm and stops judging; true judges again', async () => {
  const n = rules({ rules: [{ tag: 'AJ/E', when: 'true', adjustable: true }] });
  tag('AJ/E', true);
  await adjust(n, { rule: 'AJ/E:true', enabled: false });
  assert.deepEqual(states(n), ['raised', 'adjusted', 'cleared']);
  tag('AJ/E', false);
  tag('AJ/E', true);
  assert.equal(n.sent.length, 3); // disabled: not judged
  await adjust(n, { rule: 'AJ/E:true', enabled: true });
  assert.deepEqual(states(n).slice(3), ['adjusted', 'raised']);
  await close(n, true);
});

test('adjust: a new delay applies to a pending alarm, and a rule with only `rule` reports its values', async () => {
  const n = rules({ rules: [{ tag: 'AJ/D', when: '>', limit: 1, onDelay: 60, adjustable: true }] });
  tag('AJ/D', 5);
  assert.equal(n.sent.length, 0); // pending for 60 s
  await adjust(n, { rule: 'AJ/D:>1', onDelay: 0 });
  assert.deepEqual(states(n), ['adjusted', 'raised']);
  await adjust(n, { rule: 'AJ/D:>1' });
  const last = n.sent.at(-1).payload;
  assert.deepEqual([last.state, last.limit, last.onDelay, last.enabled], ['adjusted', 1, 0, true]);
  assert.equal(n.sent.length, 3);
  await close(n, true);
});

test('adjust: the user who sent it, and the values are kept across a redeploy', async () => {
  hub.clients.set('aj-c1', { user: { name: 'ana' } });
  try {
    const n = rules({
      id: 'aj-keep',
      persist: 'yes',
      rules: [{ tag: 'AJ/K', when: '>', limit: 50, adjustable: true }],
    });
    await adjust(n, { rule: 'AJ/K:>50', limit: 70, onDelay: 2 }, 'aj-c1');
    assert.equal(adjusted(n)[0].payload.user, 'ana');
    assert.equal(adjusted(n)[0]._client, undefined); // not a message for one browser
    await close(n);
    const again = rules({
      id: 'aj-keep',
      persist: 'yes',
      rules: [{ tag: 'AJ/K', when: '>', limit: 50, adjustable: true }],
    });
    await adjust(again, { rule: 'AJ/K:>50' });
    const p = adjusted(again)[0].payload;
    assert.deepEqual([p.limit, p.onDelay, p.text], [70, 2, 'AJ/K > 70']);
    await close(again, true);
    // the rule is no longer adjustable: what was kept is dropped
    const fixed = rules({ id: 'aj-keep', persist: 'yes', rules: [{ tag: 'AJ/K', when: '>', limit: 50 }] });
    tag('AJ/K', 60);
    assert.deepEqual(states(fixed), ['raised']);
    await close(fixed, true);
  } finally {
    hub.clients.delete('aj-c1');
  }
});

test('adjust: the list gets the limit in force (cond) of every rule, also in an active alarm; a cleared one keeps its own', async () => {
  const n = rules({
    id: 'aj-cond',
    rules: [
      { tag: 'AJ/C', when: '>', limit: 70, text: 'Level high', adjustable: true },
      { tag: 'AJ/C', when: '>=', limit: 70, adjustable: true },
      { tag: 'AJ/C', when: '>', limit: 10 },
    ],
  });
  const shown = () => hub.alarmRules.get('aj-cond').state.active.map((a) => [a.id, a.text, a.cond]);
  await adjust(n, { rule: 'AJ/C:>70', limit: 40 });
  tag('AJ/C', 75);
  assert.deepEqual(shown(), [
    ['AJ/C:>70', 'Level high', 'AJ/C > 40'],
    ['AJ/C:>=70', 'AJ/C >= 70', 'AJ/C >= 70'],
    ['AJ/C:>10', 'AJ/C > 10', 'AJ/C > 10'], // not adjustable: its condition too, so every row reads the same
  ]);
  const { time } = hub.alarmRules.get('aj-cond').state.active[0];
  await adjust(n, { rule: 'AJ/C:>70', limit: 50 }); // still up: the same occurrence, with the new limit
  await adjust(n, { rule: 'AJ/C:>=70', limit: 60 });
  assert.deepEqual(shown().slice(0, 2), [
    ['AJ/C:>70', 'Level high', 'AJ/C > 50'],
    ['AJ/C:>=70', 'AJ/C >= 60', 'AJ/C >= 60'],
  ]);
  assert.equal(hub.alarmRules.get('aj-cond').state.active[0].time, time);
  assert.equal(states(n).filter((s) => s === 'raised').length, 3);
  await adjust(n, { rule: 'AJ/C:>70', limit: 90 }); // clears it: it was raised with 50, not with 90
  const a = hub.alarmRules.get('aj-cond').state.active[0];
  assert.deepEqual([a.cleared, a.cond], [true, 'AJ/C > 50']);
  await close(n, true);
});

test('adjust: a kept alarm whose rule is no longer adjustable loses the adjusted limit', async () => {
  const row = { tag: 'AJ/N', when: '>', limit: 50 };
  const n = rules({ id: 'aj-nocond', persist: 'yes', rules: [{ ...row, adjustable: true }] });
  await adjust(n, { rule: 'AJ/N:>50', limit: 40 });
  tag('AJ/N', 60);
  assert.equal(hub.alarmRules.get('aj-nocond').state.active[0].text, 'AJ/N > 40');
  await close(n);
  const again = rules({ id: 'aj-nocond', persist: 'yes', rules: [row] });
  const [a] = hub.alarmRules.get('aj-nocond').state.active;
  assert.deepEqual([a.text, a.cond, a.cleared], ['AJ/N > 50', 'AJ/N > 50', false]); // the editor's limit again
  await close(again, true);
});

// ------------------------------------------------------------------ #380: "Only while" conditions on other tags (AND)
test('cleanRules (#380): conditions are cleaned, kept only when there are some, and do not change the id', () => {
  const { rules, rejected } = cleanRules([
    {
      tag: 'W/P',
      when: '<',
      limit: '2',
      while: [
        { tag: ' W/Run ', when: 'true', limit: '9', delay: '30' },
        { tag: 'W/Speed', when: '>', limit: '100', delay: '' },
      ],
    },
    { tag: 'W/T', when: '<', limit: 5, while: [] },
  ]);
  assert.equal(rejected.length, 0);
  assert.equal(rules[0].id, 'W/P:<2');
  assert.deepEqual(rules[0].while, [
    { tag: 'W/Run', when: 'true', limit: null, delay: 30 },
    { tag: 'W/Speed', when: '>', limit: 100, delay: 0 },
  ]);
  assert.equal('while' in rules[1], false);
});

test('cleanRules (#380): a wrong condition rejects its rule, naming the condition', () => {
  const row = (c) => ({ tag: 'W/P', when: '<', limit: 2, while: [{ tag: 'W/Run', when: 'true' }, c] });
  const { rules, rejected } = cleanRules([
    row({ tag: '', when: 'true' }),
    row({ tag: 'X', when: '==' }),
    row({ tag: 'X', when: '>', limit: 'high' }),
    row({ tag: 'X', when: 'true', delay: -1 }),
    row(null),
    { tag: 'W/Q', when: '<', limit: 2, while: 'W/Run' },
  ]);
  assert.equal(rules.length, 0);
  assert.deepEqual(
    rejected.map((r) => r.reason),
    [
      'condition 2: no tag',
      'condition 2: unknown comparison "=="',
      'condition 2: the limit is not a number',
      'condition 2: the delay is not a number ≥ 0',
      'condition 2: not a condition',
      'the conditions are not a list',
    ],
  );
});

test('node (#380): a rule raises only while its condition holds; the condition going off clears it', async () => {
  const n = rules({
    rules: [{ tag: 'W1/P', when: '<', limit: 2, priority: 1, while: [{ tag: 'W1/Run', when: 'true' }] }],
  });
  const sent = () => n.sent.map((m) => [m.payload.rule, m.payload.state, m.payload.value]);
  tag('W1/Run', false);
  tag('W1/P', 1); // low, but the machine is stopped: normal
  assert.deepEqual(sent(), []);
  tag('W1/Run', true); // it starts: the low pressure is an alarm now, with the pressure as its value
  assert.deepEqual(sent(), [['W1/P:<2', 'raised', 1]]);
  tag('W1/Run', false); // it stops: the alarm clears
  assert.deepEqual(sent().slice(1), [['W1/P:<2', 'cleared', 1]]);
  tag('W1/Run', true);
  tag('W1/P', 3); // the main condition back to normal clears it too
  assert.deepEqual(
    sent()
      .slice(2)
      .map((s) => s[1]),
    ['raised', 'cleared'],
  );
  await close(n, true);
  assert.equal(hub.tagWatchers.has('W1/Run'), false); // no watcher left behind on the condition's tag
});

test('node (#380): every condition must hold (AND); a comparison condition works like a rule', async () => {
  const n = rules({
    rules: [
      {
        tag: 'W2/T',
        when: '>',
        limit: 80,
        while: [
          { tag: 'W2/Run', when: 'true' },
          { tag: 'W2/Speed', when: '>=', limit: 100 },
        ],
      },
    ],
  });
  tag('W2/T', 90);
  tag('W2/Run', true);
  tag('W2/Speed', 50);
  assert.equal(n.sent.length, 0);
  tag('W2/Speed', 100);
  assert.deepEqual(
    n.sent.map((m) => m.payload.state),
    ['raised'],
  );
  await close(n, true);
});

test('node (#380): a condition counts after its own delay; off before it, nothing is raised', async () => {
  const n = rules({
    rules: [{ tag: 'W3/P', when: '<', limit: 2, while: [{ tag: 'W3/Run', when: 'true', delay: 0.08 }] }],
  });
  tag('W3/P', 1);
  tag('W3/Run', true);
  await sleep(40);
  tag('W3/Run', false); // stopped before its delay: never raised
  await sleep(80);
  assert.equal(n.sent.length, 0);
  tag('W3/Run', true);
  await sleep(40);
  assert.equal(n.sent.length, 0);
  await sleep(80); // raised once the machine has run for the delay, with no new value
  assert.deepEqual(
    n.sent.map((m) => m.payload.state),
    ['raised'],
  );
  await close(n, true);
});

test('node (#380): the rule on-delay counts once the conditions hold; a condition going off cancels it', async () => {
  const n = rules({
    rules: [{ tag: 'W4/P', when: '<', limit: 2, onDelay: 0.06, while: [{ tag: 'W4/Run', when: 'true' }] }],
  });
  tag('W4/Run', true);
  tag('W4/P', 1);
  await sleep(30);
  tag('W4/Run', false);
  await sleep(60);
  assert.equal(n.sent.length, 0);
  tag('W4/Run', true);
  await sleep(90);
  assert.deepEqual(
    n.sent.map((m) => m.payload.state),
    ['raised'],
  );
  await close(n, true);
});

test('node (#380): a bad, stale or missing condition holds the state; it raises no comm alarm of its own', async () => {
  const n = rules({
    rules: [{ tag: 'W5/P', when: '<', limit: 2, while: [{ tag: 'W5/Run', when: 'true' }] }],
  });
  const states = () => n.sent.map((m) => [m.payload.rule, m.payload.state]);
  tag('W5/P', 1); // no value for the condition yet: not raised
  assert.deepEqual(states(), []);
  tag('W5/Run', true);
  assert.deepEqual(states(), [['W5/P:<2', 'raised']]);
  tag('W5/Run', false, 'bad'); // not known: the alarm stays
  hub.markStale('W5/Run', hub.tags.get('W5/Run'));
  assert.deepEqual(states(), [['W5/P:<2', 'raised']]);
  tag('W5/P', 3); // the main condition back to normal still clears it
  assert.deepEqual(states().slice(1), [['W5/P:<2', 'cleared']]);
  tag('W5/P', 1); // and while the condition is not known, nothing new is raised
  assert.equal(n.sent.length, 2);
  tag('W5/Run', true); // known again
  assert.deepEqual(states().slice(2), [['W5/P:<2', 'raised']]);
  await close(n, true);
});

test('node (#380): the condition line names the conditions; the main tag may also be a condition of another rule', async () => {
  const n = rules({
    id: 'w6',
    rules: [
      {
        tag: 'W6/P',
        when: '<',
        limit: 2,
        adjustable: true,
        while: [
          { tag: 'W6/Run', when: 'true', delay: 30 },
          { tag: 'W6/Speed', when: '>', limit: 100 },
        ],
      },
      { tag: 'W6/Run', when: 'false', while: [{ tag: 'W6/Speed', when: '>', limit: 100 }] },
    ],
  });
  tag('W6/Speed', 120);
  tag('W6/Run', false);
  const [a] = engine(n).state.active;
  assert.deepEqual([a.id, a.cond], ['W6/Run:false', 'W6/Run false · while W6/Speed > 100']);
  assert.equal(engine(n).state.active.length, 1);
  await close(n, true);
  for (const t of ['W6/P', 'W6/Run', 'W6/Speed']) assert.equal(hub.tagWatchers.has(t), false);
});

test('adjust (#380): only the main limit is adjustable; the condition line follows it', async () => {
  const n = rules({
    id: 'w7',
    rules: [{ tag: 'W7/P', when: '<', limit: 2, adjustable: true, while: [{ tag: 'W7/Run', when: 'true', delay: 0 }] }],
  });
  tag('W7/Run', true);
  tag('W7/P', 2.5);
  await new Promise((r) => n.emit('input', { payload: { rule: 'W7/P:<2', limit: 3 } }, () => {}, r));
  const [a] = engine(n).state.active;
  assert.deepEqual([a.id, a.text, a.cond], ['W7/P:<2', 'W7/P < 3', 'W7/P < 3 · while W7/Run true']);
  await close(n, true);
});

test('node (#380): after a restart an active alarm is held, not cleared, while a delayed condition counts again', async () => {
  const cfg = {
    id: 'rs380',
    rules: [{ tag: 'RS3/P', when: '<', limit: 2, while: [{ tag: 'RS3/Run', when: 'true', delay: 0.1 }] }],
  };
  const n = rules(cfg);
  tag('RS3/Run', true);
  await sleep(150);
  tag('RS3/P', 1);
  assert.equal(engine(n).state.active[0].cleared, false);
  await close(n, false);
  hub.tags.delete('RS3/P');
  hub.tags.delete('RS3/Run'); // a restart: the tag table is empty
  const m = rules(cfg);
  tag('RS3/P', 1);
  tag('RS3/Run', true);
  await sleep(150); // the delay passes: still the same alarm, never cleared or raised again
  assert.deepEqual(
    m.sent.map((x) => x.payload.state),
    [],
  );
  assert.equal(engine(m).state.active[0].cleared, false);
  tag('RS3/Run', false); // the condition off still clears it
  assert.deepEqual(
    m.sent.map((x) => x.payload.state),
    ['cleared'],
  );
  await close(m, true);
});
