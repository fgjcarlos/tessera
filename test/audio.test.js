'use strict';
// #287: tessera-audio. One-off sounds from a message (never stored) and the alarm-bound loop (state), through the
// real hub and the alarm rules node, as the alarm list's Source tests do (alarm-rules.test.js).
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
const audio = (config = {}) => new types['tessera-audio']({ id: `a${++seq}`, page: 'p', ...config });
const alarmList = (config = {}) => new types['tessera-alarms']({ id: `l${++seq}`, page: 'p', ...config });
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
const RULES = [
  { tag: 'AU/Crit', when: '>', limit: 1, priority: 1 },
  { tag: 'AU/Major', when: '>', limit: 1, priority: 2 },
  { tag: 'AU/Minor', when: '>', limit: 1, priority: 3 },
];

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  new types['tessera-base']({ id: 'base', title: 'Test', path: 'tessera', nav: 'sidebar' });
});
after(() => new Promise((r) => server.close(r)));

test('S1: a tone name, a URL and a stop go out as a one-off cue; the props are the widget geometry and options', async () => {
  const a = audio({ label: 'Horn' });
  assert.equal(widget(a).def.type, 'audio');
  assert.deepEqual(
    [widget(a).def.props.label, widget(a).def.props.repeat, widget(a).def.props.volume, widget(a).def.props.muted],
    ['Horn', 1, 1, false],
  );
  const cues = (msg) => sniff(() => widget(a).receive(msg)).map((m) => [m.t, m.id, m.state.cue]);
  assert.deepEqual(cues({ payload: 'critical' }), [['state', a.id, { sound: 'critical', repeat: 1 }]]);
  assert.deepEqual(cues({ payload: '/sounds/sirena.mp3' }), [
    ['state', a.id, { sound: '/sounds/sirena.mp3', repeat: 1 }],
  ]);
  assert.deepEqual(cues({ payload: false }), [['state', a.id, { stop: true }]]);
  assert.deepEqual(cues({ payload: 'stop' }), [['state', a.id, { stop: true }]]);
  assert.deepEqual(cues({ payload: 42 }), [], 'not a sound: nothing goes out');
  assert.deepEqual(cues({ payload: { a: 1 } }), []);
  assert.deepEqual(cues({ payload: '' }), []);
  await close(a);
});

test('S1: msg.ui sets volume and muted (props message), and a per-browser message goes to that browser only', async () => {
  const a = audio();
  const out = sniff(() => widget(a).receive({ ui: { volume: 0.4, muted: true } }));
  assert.deepEqual(out, [{ t: 'props', id: a.id, props: { volume: 0.4, muted: true } }]);
  assert.deepEqual([widget(a).def.props.volume, widget(a).def.props.muted], [0.4, true]);
  const sent = [];
  const real = hub.deliver;
  hub.deliver = (msg, obj) => sent.push([msg._client && msg._client.id, obj]);
  try {
    widget(a).receive({ payload: 'chime', _client: { id: 'c9' } });
  } finally {
    hub.deliver = real;
  }
  assert.deepEqual(sent, [
    ['c9', { t: 'state', id: a.id, state: { alarm: null, cue: { sound: 'chime', repeat: 1 } } }],
  ]);
  await close(a);
});

test('S5: repeat comes from the config, msg.ui.repeat overrides it, and it stays a whole number of 1 to 20', async () => {
  const a = audio({ repeat: '3' });
  const repeat = (msg) => sniff(() => widget(a).receive(msg)).find((m) => m.t === 'state').state.cue.repeat;
  assert.equal(widget(a).def.props.repeat, 3);
  assert.equal(repeat({ payload: 'minor' }), 3);
  assert.equal(repeat({ payload: 'minor', ui: { repeat: 5 } }), 5);
  assert.equal(repeat({ payload: 'minor', ui: { repeat: 99 } }), 20);
  assert.equal(repeat({ payload: 'minor', ui: { repeat: 0 } }), 1);
  assert.equal(repeat({ payload: 'minor', ui: { repeat: 'x' } }), 1);
  assert.equal(widget(audio({ repeat: 'x' })).def.props.repeat, 1);
  await close(a);
});

test('S4: a one-off sound is never stored (a new browser gets no cue); nothing goes to the context store', async () => {
  const writes = [];
  const proto = Object.create(types['tessera-audio'].prototype);
  proto.context = () => ({ get: () => null, set: (k, v) => writes.push([k, v]) });
  const a = Object.create(proto);
  types['tessera-audio'].call(a, { id: 'a-store', page: 'p', persist: 'yes' });
  widget(a).receive({ payload: 'critical' });
  widget(a).receive({ payload: '/sounds/x.mp3' });
  await new Promise((r) => a.emit('close', false, r)); // a pending throttled write would be flushed here
  assert.deepEqual(writes, []);
  const a2 = audio({ id: 'a-store' });
  widget(a2).receive({ payload: 'critical' });
  assert.deepEqual(widget(a).state, { alarm: null });
  assert.deepEqual(hub.pageReply('p').states['a-store'], { alarm: null });
  await close(a2);
});

test('S3: sounds while an unacknowledged alarm of priority ≤ N is active, with the tone of the most severe one', async () => {
  const n = rules({ id: 'au-a', rules: RULES });
  const a = audio({ source: 'au-a', fromPriority: '2' });
  assert.equal(widget(a).def.props.fromPriority, 2);
  assert.equal(widget(a).def.props.bound, true);
  assert.equal(widget(a).state.alarm, null);
  tag('AU/Minor', 5); // priority 3: below the threshold
  assert.equal(widget(a).state.alarm, null);
  const out = sniff(() => tag('AU/Major', 5));
  assert.deepEqual(
    out.filter((m) => m.id === a.id).map((m) => m.state),
    [{ alarm: 'major' }],
  );
  assert.equal(widget(a).state.alarm, 'major');
  tag('AU/Crit', 5);
  assert.equal(widget(a).state.alarm, 'critical', 'the most severe one wins');
  engine(n).ack('AU/Crit:>1');
  assert.equal(widget(a).state.alarm, 'major', 'acknowledged: the next one sounds');
  engine(n).ack('*');
  assert.equal(widget(a).state.alarm, null, 'all acknowledged: silent');
  for (const t of ['AU/Crit', 'AU/Major', 'AU/Minor']) tag(t, 0);
  await close(a);
  await close(n);
});

test('S3: an alarm that clears before anyone acknowledges it stops sounding; raising it again sounds again', async () => {
  const n = rules({ id: 'au-b', rules: RULES });
  const a = audio({ source: 'au-b', fromPriority: '1' });
  tag('AU/Crit', 5);
  assert.equal(widget(a).state.alarm, 'critical');
  tag('AU/Crit', 0); // cleared, still unacknowledged
  assert.equal(widget(a).state.alarm, null);
  tag('AU/Crit', 5);
  assert.equal(widget(a).state.alarm, 'critical');
  tag('AU/Major', 5); // priority 2 > 1: never sounds
  engine(n).ack('AU/Crit:>1');
  assert.equal(widget(a).state.alarm, null);
  for (const t of ['AU/Crit', 'AU/Major']) tag(t, 0);
  await close(a);
  await close(n);
});

test('S4: the alarm condition is state: a browser that connects while it holds gets it in the snapshot', async () => {
  const n = rules({ id: 'au-c', rules: RULES });
  const a = audio({ id: 'a-cond', source: 'au-c' });
  tag('AU/Crit', 5);
  widget(a).receive({ payload: 'chime' }); // one-off on top: not part of the state
  assert.deepEqual(hub.pageReply('p').states['a-cond'], { alarm: 'critical' });
  tag('AU/Crit', 0);
  engine(n).ack('*');
  await close(a);
  await close(n);
});

test('S3: deploy order does not matter, a rules node that is gone silences it, and a missing source warns', async () => {
  const early = audio({ source: 'au-d' }); // before the rules node
  assert.equal(early.lastStatus.fill, 'yellow');
  assert.equal(widget(early).state.alarm, null);
  const n = rules({ id: 'au-d', rules: RULES });
  assert.deepEqual(early.lastStatus, {});
  tag('AU/Major', 5);
  assert.equal(widget(early).state.alarm, 'major');
  const late = audio({ source: 'au-d' }); // after: sounds at once
  assert.equal(widget(late).state.alarm, 'major');
  await close(n); // redeployed alone: the same state is rebuilt by the new node
  const again = rules({ id: 'au-d', rules: RULES });
  assert.equal(widget(early).state.alarm, 'major');
  tag('AU/Major', 0);
  await close(again); // deleted: silent, with the reason
  assert.equal(widget(early).state.alarm, null);
  assert.equal(early.lastStatus.fill, 'yellow');
  await close(early);
  await close(late);
});

test('S3: without a source the widget only plays what the flow sends', async () => {
  const n = rules({ id: 'au-e', rules: RULES });
  const a = audio();
  tag('AU/Crit', 5);
  assert.equal(widget(a).state.alarm, null);
  assert.equal(a.lastStatus, undefined);
  assert.equal(widget(a).def.props.bound, false);
  engine(n).ack('*');
  tag('AU/Crit', 0);
  await close(a);
  await close(n);
});

test('alarm list: a bound list still gets what it got, and an audio widget does not change the history the rules node keeps', async () => {
  const n = rules({ id: 'au-f', rules: RULES });
  const a = audio({ source: 'au-f' });
  const l = alarmList({ source: 'au-f', maxHistory: 3 });
  tag('AU/Crit', 5);
  assert.deepEqual(widget(l).state.active, engine(n).state.active);
  assert.equal(widget(l).state.active[0].id, 'AU/Crit:>1');
  for (let i = 0; i < 5; i++) {
    engine(n).ack('*');
    tag('AU/Crit', 0);
    tag('AU/Crit', 5);
  }
  assert.equal(engine(n).state.history.length, 3, 'the largest maxHistory of the lists, not of the audio widget');
  assert.equal(widget(l).state.history.length, 3);
  widget(l).onEvent('ack', '*', 'c1');
  assert.equal(widget(a).state.alarm, null);
  assert.equal(n.sent.at(-1).payload.state, 'acknowledged');
  tag('AU/Crit', 0);
  for (const x of [a, l, n]) await close(x);
});

test('prefix (#461): sounds for the alarms of its machine only, and the node says when no rule is there', async () => {
  const rule = (name) => ({ tag: name, when: '>', limit: 1, priority: 1 });
  const n = rules({ id: 'au-one', rules: [rule('AU/T1/Ox'), rule('AU/T2/Ox')] });
  const one = audio({ source: 'au-one', prefix: 'AU/T1' });
  const all = audio({ source: 'au-one' });
  const none = audio({ source: 'au-one', prefix: 'AU/T9' });
  tag('AU/T2/Ox', 5);
  assert.deepEqual([widget(one).state.alarm, widget(all).state.alarm], [null, 'critical']);
  tag('AU/T1/Ox', 5);
  assert.deepEqual([widget(one).state.alarm, widget(none).state.alarm], ['critical', null]);
  engine(n).ack('*', 'c1', 'AU/T1');
  assert.deepEqual([widget(one).state.alarm, widget(all).state.alarm], [null, 'critical']);
  assert.match(none.lastStatus.text, /no alarm rule has a tag under "AU\/T9"/);
  for (const x of [one, all, none, n]) await close(x);
});
