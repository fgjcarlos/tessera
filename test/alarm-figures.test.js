'use strict';
// #464: the figures of the alarms of a tessera-alarm-rules node, through the nodes themselves: tags in, messages out.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { EventEmitter } = require('node:events');

const MIN = 60000;
const HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 11, 14, 6);
const types = {};
const contexts = new Map();
let server;
let hub;
let userDir;

const RED = () => ({
  settings: {
    httpNodeRoot: '/',
    get userDir() {
      return userDir;
    },
  },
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
      node.warnings = [];
      node.send = () => {};
      node.status = (s) => (node.lastStatus = s);
      node.warn = (w) => node.warnings.push(String(w));
      node.error = (e) => {
        throw e;
      };
    },
  },
});
before(() => {
  server = http.createServer();
  for (const f of Object.values(require('../package.json')['node-red'].nodes)) require(`../${f}`)(RED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
});
after(() => server.close());

function make(type, config) {
  const proto = Object.create(types[type].prototype);
  if (!contexts.has(config.id)) contexts.set(config.id, new Map());
  const store = contexts.get(config.id);
  proto.context = () => ({
    get: (k) => store.get(k),
    set: (k, v, done) => (store.set(k, structuredClone(v)), done && done()),
  });
  const node = Object.create(proto);
  types[type].call(node, config);
  return node;
}
const RULES = [
  { tag: 'F/a', when: 'true', text: 'Alarm A', priority: 1 },
  { tag: 'F/b', when: 'true', text: 'Alarm B', priority: 3 },
];
const rulesNode = (rules = RULES) => make('tessera-alarm-rules', { id: 'afr', persist: 'yes', rules });
const figuresNode = (config) =>
  make('tessera-alarm-figures', { id: 'aff', source: 'afr', hours: 24, keep: 31, ...config });
const close = (n, removed = false) => new Promise((r) => n.emit('close', removed, r));
const set = (name, value) => hub.setTag(name, value, 'good', 0, 'test');
const pulse = (name) => (set(name, true), set(name, false));
const ack = (id) => hub.alarmRules.get('afr').ack(id);
const ask = (node, payload) =>
  new Promise((resolve, reject) => {
    let sent = null;
    node.emit(
      'input',
      { payload },
      (m) => (sent = m.payload),
      (err) => (err ? reject(err) : resolve(sent)),
    );
  });
const folder = () => path.join(userDir, 'tessera-alarms');

/** Runs `fn` with an empty userDir and the clock at T0. */
const scene = (name, fn) =>
  test(name, async () => {
    userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-figures-'));
    contexts.clear();
    hub.tags.clear();
    mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: T0 });
    const nodes = new Set();
    const track = (n) => (nodes.add(n), n);
    try {
      await fn(track, (ms) => mock.timers.tick(ms));
    } finally {
      for (const n of nodes) await close(n, true);
      mock.timers.reset();
      fs.rmSync(userDir, { recursive: true, force: true });
    }
  });

scene('alarms per hour, the most frequent and the time to acknowledge', async (track, tick) => {
  track(rulesNode());
  const f = track(figuresNode());
  set('F/a', true);
  tick(10 * MIN);
  ack('F/a:true'); // waited 10
  set('F/a', false);
  tick(50 * MIN);
  set('F/a', true);
  tick(30 * MIN);
  set('F/a', false); // clearing does not stop the wait
  ack('F/a:true'); // waited 30
  set('F/b', true);
  tick(30 * MIN);

  const r = await ask(f, { from: T0, to: T0 + 2 * HOUR });
  assert.deepEqual(r, {
    from: T0,
    to: T0 + 2 * HOUR,
    raised: 3,
    perHour: 1.5,
    frequent: [
      { label: 'Alarm A', value: 2, rule: 'F/a:true', severity: 'critical' },
      { label: 'Alarm B', value: 1, rule: 'F/b:true', severity: 'minor' },
    ],
    acknowledged: { count: 2, average: 20, longest: 30 },
    waiting: { count: 1, longest: 30 },
    missed: 0,
    partial: false,
  });
});

scene('a wait belongs to the period in which it ends, and is told as waiting until then', async (track, tick) => {
  track(rulesNode());
  const f = track(figuresNode());
  tick(50 * MIN);
  set('F/a', true);
  tick(40 * MIN);
  ack('F/a:true');
  tick(30 * MIN);
  const first = await ask(f, { from: T0, to: T0 + HOUR });
  assert.equal(first.raised, 1);
  assert.deepEqual(first.acknowledged, { count: 0, average: null, longest: null });
  assert.deepEqual(first.waiting, { count: 1, longest: 10 });
  const second = await ask(f, { from: T0 + HOUR, to: T0 + 2 * HOUR });
  assert.equal(second.raised, 0);
  assert.deepEqual(second.acknowledged, { count: 1, average: 40, longest: 40 });
  assert.deepEqual(second.waiting, { count: 0, longest: null });
});

scene('raised again before anybody acknowledged it: missed, not left out', async (track, tick) => {
  track(rulesNode());
  const f = track(figuresNode());
  pulse('F/a');
  tick(5 * MIN);
  pulse('F/a');
  tick(5 * MIN);
  ack('F/a:true');
  tick(MIN);
  const r = await ask(f, { hours: 1 });
  assert.equal(r.raised, 2);
  assert.equal(r.missed, 1);
  assert.deepEqual(r.acknowledged, { count: 1, average: 5, longest: 5 });
});

scene('the time an alarm is shelved does not count', async (track, tick) => {
  track(rulesNode());
  const f = track(figuresNode());
  set('F/a', true);
  tick(5 * MIN);
  assert.equal(hub.alarmRules.get('afr').shelve('F/a:true', 15, 'repairing', null), true);
  tick(10 * MIN);
  assert.deepEqual((await ask(f, {})).waiting, { count: 1, longest: 5 });
  tick(5 * MIN); // the shelve ends by itself
  tick(3 * MIN);
  ack('F/a:true');
  tick(1);
  assert.deepEqual((await ask(f, {})).acknowledged, { count: 1, average: 8, longest: 8 });
});

scene('a restart keeps the record and the waits, and counts nothing twice', async (track, tick) => {
  let r = rulesNode();
  let f = figuresNode();
  set('F/a', true);
  tick(20 * MIN);
  await close(f);
  await close(r);
  tick(20 * MIN);
  f = track(figuresNode()); // created before its source, as Node-RED may do
  r = track(rulesNode());
  set('F/b', true);
  tick(20 * MIN);
  ack('*');
  tick(1);
  const got = await ask(f, { from: T0, to: T0 + 2 * HOUR });
  assert.equal(got.raised, 2);
  assert.equal(got.missed, 0);
  assert.deepEqual(got.acknowledged, { count: 2, average: 40, longest: 60 });
});

scene('an alarm acknowledged or forgotten while nobody recorded does not wait for ever', async (track, tick) => {
  track(rulesNode());
  const f = figuresNode();
  set('F/a', true);
  await close(f);
  ack('F/a:true');
  tick(HOUR);
  const again = track(figuresNode());
  assert.deepEqual((await ask(again, {})).waiting, { count: 0, longest: null });
});

scene('alarms from before the first record only wait, and a short record says it is partial', async (track, tick) => {
  track(rulesNode());
  set('F/a', true);
  tick(2 * HOUR);
  const f = track(figuresNode());
  tick(6 * MIN);
  set('F/b', true);
  tick(1);
  const r = await ask(f); // the last 24 hours
  assert.equal(r.partial, true);
  assert.equal(r.raised, 1);
  assert.equal(r.perHour, 1); // not 10
  assert.deepEqual(r.waiting, { count: 2, longest: 126 });
});

scene('a period over several days, with days of no alarms, and old files that go', async (track, tick) => {
  track(rulesNode());
  const f = track(figuresNode({ keep: 5 }));
  for (let day = 0; day < 9; day++) {
    if (day !== 6) pulse('F/a');
    await ask(f, {});
    tick(24 * HOUR);
  }
  const dir = path.join(folder(), 'aff');
  assert.deepEqual(
    fs.readdirSync(dir).sort(),
    ['17', '18', '19', '21', '22'].map((d) => `2026-12-${d}.jsonl`),
  );
  const r = await ask(f, { from: T0 + 5 * 24 * HOUR, to: T0 + 8 * 24 * HOUR });
  assert.equal(r.raised, 2);
  assert.equal(r.partial, false);
  assert.equal((await ask(f, { hours: 24 * 9 })).partial, true);
  // a day with no file: the wait comes from the one before
  assert.equal((await ask(f, { from: T0 + 6.1 * 24 * HOUR, to: T0 + 6.5 * 24 * HOUR })).waiting.count, 1);
});

scene('a line cut by a crash loses only itself', async (track, tick) => {
  track(rulesNode());
  let f = figuresNode();
  pulse('F/a');
  await close(f);
  fs.appendFileSync(path.join(folder(), 'aff', '2026-12-14.jsonl'), '\n{"t":17');
  f = track(figuresNode());
  tick(MIN);
  pulse('F/b');
  tick(1);
  assert.equal((await ask(f, {})).raised, 2);
});

scene('two rules with the same text are two bars', async (track, tick) => {
  track(rulesNode(RULES.map((r) => ({ ...r, text: 'Level high' }))));
  const f = track(figuresNode());
  pulse('F/a');
  pulse('F/b');
  tick(1);
  assert.deepEqual(
    (await ask(f, {})).frequent.map((x) => x.label),
    ['Level high (F/a:true)', 'Level high (F/b:true)'],
  );
});

scene(
  'the message of a schedule: the end makes the figures and keeps its fields, the start nothing',
  async (track, tick) => {
    track(rulesNode());
    const f = track(figuresNode());
    pulse('F/a');
    tick(HOUR);
    const shift = { slot: 'Morning', from: '2026-12-14T07:00:00+01:00', to: '2026-12-14T08:00:00+01:00' };
    assert.equal(await ask(f, { event: 'start', ...shift }), null);
    const r = await ask(f, { event: 'end', ...shift });
    assert.equal(r.slot, 'Morning');
    assert.equal(r.from, shift.from);
    assert.equal(r.raised, 1);
  },
);

scene('a period that is not one is an error and sends nothing', async (track) => {
  track(rulesNode());
  const f = track(figuresNode());
  for (const [payload, why] of [
    [{ from: T0 }, /from and to/],
    [{ from: 'x', to: T0 }, /from and to/],
    [{ from: T0, to: T0 }, /before/],
    [{ from: T0 + HOUR, to: T0 + 2 * HOUR }, /not started/],
    [{ hours: 0 }, /hours/],
    [{ hours: 'x' }, /hours/],
  ])
    await assert.rejects(ask(f, payload), why);
});

scene('a folder that cannot be written: it is said, and nothing is lost when it can again', async (track, tick) => {
  track(rulesNode());
  fs.writeFileSync(folder(), 'in the way');
  const f = track(figuresNode());
  pulse('F/a');
  await assert.rejects(ask(f, {}));
  assert.equal(f.lastStatus.fill, 'red');
  fs.rmSync(folder());
  tick(MIN);
  pulse('F/b');
  tick(1);
  assert.equal((await ask(f, {})).raised, 2);
  assert.deepEqual(f.lastStatus, {});
});

scene('with no figures node nothing is written; a wrong source is said', async (track, tick) => {
  track(rulesNode());
  pulse('F/a');
  assert.equal(hub.alarmWatchers.size, 0);
  assert.equal(fs.existsSync(folder()), false);
  const f = track(figuresNode({ source: 'nobody' }));
  tick(1000);
  assert.equal(f.lastStatus.fill, 'yellow');
});
