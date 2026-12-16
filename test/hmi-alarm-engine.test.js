'use strict';
// #332: equipment and synoptic bound to an alarm rules node (Source) get the engine state of the alarms on their tags.
const test = require('node:test');
const assert = require('node:assert/strict');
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
        node.warn = () => {};
        node.error = (e) => {
          throw e;
        };
      },
    },
  };
}
const rules = (config) => {
  const node = Object.create(types['tessera-alarm-rules'].prototype);
  types['tessera-alarm-rules'].call(node, { id: `r${++seq}`, ...config });
  return node;
};
const close = (node, removed = true) => new Promise((r) => node.emit('close', removed, r));
const widget = (n) => hub.widgets.get(n.id);
const engine = (n) => hub.alarmRules.get(n.id);
const tag = (name, value) => hub.setTag(name, value, 'good', 0, 'test');

// what the hub broadcast while `fn` ran
function sniff(fn) {
  const out = [];
  const real = hub.broadcast;
  hub.broadcast = (obj, ...rest) => (out.push(obj), real.call(hub, obj, ...rest));
  try {
    fn();
  } finally {
    hub.broadcast = real;
  }
  return out;
}
const equipment = (config = {}) =>
  new types['tessera-equipment']({ id: `e${++seq}`, page: 'p', kind: 'tank', prefix: 'EQ1', ...config });
const synoptic = (config = {}) =>
  new types['tessera-synoptic']({
    id: `s${++seq}`,
    page: 'p',
    diagram: {
      v: 1,
      canvas: { w: 400, h: 300, grid: 10 },
      items: [
        {
          id: 't1',
          type: 'symbol',
          sym: 'core/tank',
          x: 10,
          y: 10,
          w: 80,
          h: 120,
          bind: { level: { tag: 'SY/Level', span: [0, 100] } },
        },
      ],
    },
    ...config,
  });
const { engineView } = require('../nodes/hmi.js').engine;
const RULES = [
  { tag: 'EQ1/Level', when: '>', limit: 90, priority: 2, group: 'G' },
  { tag: 'EQ1/Temp', when: '>', limit: 50, priority: 3, group: 'G' },
  { tag: 'OTHER/X', when: '>', limit: 1, priority: 1 },
  { tag: 'SY/Level', when: '>', limit: 90, priority: 1 },
];

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  new types['tessera-base']({ id: 'base', title: 'Test', path: 'tessera', nav: 'sidebar' });
});
after(() => new Promise((r) => server.close(r)));

test('S1 S2: an equipment with a Source gets the engine state of the alarms on its own tags, in its state', async () => {
  const n = rules({ id: 'hm-a', rules: RULES });
  const e = equipment({ source: 'hm-a' });
  assert.deepEqual(widget(e).state.alarms, {}, 'bound, nothing active');
  tag('OTHER/X', 5); // not one of its tags
  assert.deepEqual(widget(e).state.alarms, {});
  tag('EQ1/Level', 95);
  assert.deepEqual(widget(e).state.alarms, {
    'EQ1/Level': [{ id: 'EQ1/Level:>90', severity: 'major', ack: false, cleared: false, firstOut: true }],
  });
  tag('EQ1/Temp', 60); // same group, after: not first-out
  assert.deepEqual(widget(e).state.alarms['EQ1/Temp'], [
    { id: 'EQ1/Temp:>50', severity: 'minor', ack: false, cleared: false },
  ]);
  assert.equal(widget(e).state.tags['EQ1/Level'].v, 95, 'the tag values stay with the engine state');
  tag('EQ1/Level', 96); // a tag update keeps the engine state
  assert.equal(widget(e).state.alarms['EQ1/Level'].length, 1);
  assert.equal(engine(n).shelve('EQ1/Temp:>50', 15, 'maintenance'), true);
  const { shelved } = widget(e).state.alarms['EQ1/Temp'][0];
  assert.deepEqual([shelved.reason, shelved.user, typeof shelved.until], ['maintenance', null, 'number']);
  engine(n).ack('EQ1/Level:>90');
  assert.equal(widget(e).state.alarms['EQ1/Level'][0].ack, true);
  tag('EQ1/Level', 0); // cleared and acknowledged: gone
  assert.equal(widget(e).state.alarms['EQ1/Level'], undefined);
  tag('EQ1/Temp', 0);
  engine(n).ack('*');
  await close(n); // deleted: nothing left, with the reason
  assert.deepEqual(widget(e).state.alarms, {});
  assert.equal(e.lastStatus.fill, 'yellow');
  await close(e);
  tag('OTHER/X', 0);
});

test('S2: a synoptic with a Source gets the alarms of its diagram tags; deploy order does not matter', async () => {
  const s = synoptic({ source: 'hm-b' }); // before the rules node
  assert.equal(s.lastStatus.fill, 'yellow');
  const n = rules({ id: 'hm-b', rules: RULES });
  assert.deepEqual(s.lastStatus, {});
  tag('SY/Level', 99);
  tag('EQ1/Level', 99); // not in the diagram
  assert.deepEqual(Object.keys(widget(s).state.alarms), ['SY/Level']);
  const out = sniff(() => engine(n).ack('*'));
  assert.ok(
    out.some((m) => m.t === 'state' && m.id === s.id && m.state.alarms['SY/Level'][0].ack === true),
    'sent in the existing state message',
  );
  for (const t of ['SY/Level', 'EQ1/Level']) tag(t, 0);
  await close(s);
  await close(n);
});

test('S2: without a Source the state has no engine part, whatever the rules nodes do', async () => {
  const n = rules({ id: 'hm-c', rules: RULES });
  const e = equipment();
  tag('EQ1/Level', 95);
  assert.equal(widget(e).state.alarms, undefined);
  assert.equal(widget(e).state.tags['EQ1/Level'].v, 95);
  tag('EQ1/Level', 0);
  engine(n).ack('*');
  await close(e);
  await close(n);
});

test('S5: engineView copies the level of an escalated alarm and only the engine fields', () => {
  const active = [
    {
      id: 'r1',
      severity: 'critical',
      text: 'x',
      time: 1,
      ack: false,
      cleared: false,
      level: 2,
      shelvedMs: 5,
      group: 'G',
    },
    { id: 'T:comm', severity: 'major', text: 'y', time: 1, ack: true, ackTime: 2, cleared: true, clearTime: 3 },
  ];
  const tagOf = (id) => ({ r1: 'A', 'T:comm': 'T' })[id];
  assert.deepEqual(engineView(active, tagOf, ['A', 'T']), {
    A: [{ id: 'r1', severity: 'critical', ack: false, cleared: false, level: 2 }],
    T: [{ id: 'T:comm', severity: 'major', ack: true, cleared: true }],
  });
  assert.deepEqual(engineView(active, tagOf, ['B']), {});
});
