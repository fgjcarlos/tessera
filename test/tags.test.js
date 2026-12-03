'use strict';
// Tags (#158): tessera-tags feeds a shared tag table; widgets bound with `tag` get its values through input().
// Same fake RED / WebSocket setup as runtime.test.js. Run with `npm test`.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');

const types = {};
const sockets = new Set();
let nodeSeq = 0;
let server;
let port;
let hubRef;
const adminGets = {}; // path -> handlers of the admin GET routes

function fakeRED() {
  return {
    settings: { httpNodeRoot: '/' },
    server,
    httpNode: { use() {}, get() {} },
    httpAdmin: { get: (path, ...handlers) => (adminGets[path] ||= handlers), post() {} },
    auth: { needsPermission: (perm) => Object.assign((_req, _res, next) => next(), { perm }) },
    log: { warn() {} },
    util: { cloneMessage: (m) => structuredClone(m) },
    nodes: {
      registerType: (name, ctor) => (types[name] = ctor),
      getNode: () => undefined,
      createNode(node, config) {
        EventEmitter.call(node);
        for (const k of ['on', 'emit', 'once', 'removeAllListeners', 'listeners']) node[k] = EventEmitter.prototype[k];
        node.id = config.id;
        node.send = () => {};
        node.status = () => {};
        node.error = (e) => {
          throw e;
        };
      },
    },
  };
}

const create = (type, config) => new types[type]({ id: `n${++nodeSeq}`, ...config });
const input = (node, msg) =>
  new Promise((resolve, reject) => node.emit('input', msg, node.send, (err) => (err ? reject(err) : resolve())));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Connect a client; resolves once the first `init` arrives. */
function client() {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/tessera/ws`);
    sockets.add(ws);
    ws.inbox = [];
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      ws.inbox.push(m);
      if (m.t === 'init' && !ws.init) {
        ws.init = m;
        resolve(ws);
      }
    });
  });
}

/** Wait until a coalesced feed (T5) has been sent. */
const settle = () => sleep(hubRef.coalesceMs + 60);
const states = (ws, id) => ws.inbox.filter((m) => m.t === 'state' && m.id === id);
const valueOf = (init, id) => init.widgets.find((w) => w.id === id).state.value;

let page, tags;

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hubRef = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  create('tessera-base', { title: 'Test', path: 'tessera', nav: 'sidebar' });
  page = create('tessera-page', { title: 'Home', path: 'home' });
  tags = create('tessera-tags', { name: 'PLC1' });
});

after(async () => {
  for (const ws of sockets) ws.terminate();
  await new Promise((r) => server.close(r));
});

const led = (tag) => create('tessera-status', { page: page.id, label: 'Pump', tag });

// the editor's Tag field (#158 S7): GET /tessera/tags?q=
const listTags = (query = {}) => {
  const [guard, handler] = adminGets['/tessera/tags'];
  let body;
  handler({ query }, { json: (b) => (body = b) });
  return { guard, body };
};

test('editor endpoint: read-only, behind flows.read, and an empty table lists nothing', () => {
  assert.equal(hubRef.tags.size, 0);
  const { guard, body } = listTags();
  assert.equal(guard.perm, 'flows.read');
  assert.deepEqual(body, { total: 0, tags: [] });
});

test('a widget bound before the first value gets it; a browser sees the usual state', async () => {
  const w = led('PLC1/P101_Run');
  const ws = await client();
  assert.equal(valueOf(ws.init, w.id), null);
  await input(tags, { payload: { P101_Run: true, Tank1_Level: 62.3 } });
  await settle();
  assert.deepEqual(states(ws, w.id), [{ t: 'state', id: w.id, state: { value: true } }]);
});

test('object payload: every key is a tag named <node name>/<key>, with value, quality and timestamp', () => {
  const t = hubRef.tags;
  assert.equal(t.get('PLC1/P101_Run').value, true);
  assert.equal(t.get('PLC1/Tank1_Level').value, 62.3);
  assert.equal(t.get('PLC1/P101_Run').quality, 'good');
  assert.ok(t.get('PLC1/P101_Run').ts > 0);
});

test('topic + scalar payload sets one tag; quality is stored', async () => {
  await input(tags, { topic: 'Valve7', payload: 'open', quality: 'uncertain' });
  assert.equal(hubRef.tags.get('PLC1/Valve7').value, 'open');
  assert.equal(hubRef.tags.get('PLC1/Valve7').quality, 'uncertain');
});

test('quality: any case, missing is good, an unknown value is uncertain (a bad value never looks good)', async () => {
  const q = async (quality) => {
    await input(tags, { topic: 'Q', payload: Math.random(), ...(quality === undefined ? {} : { quality }) });
    return hubRef.tags.get('PLC1/Q').quality;
  };
  assert.equal(await q('BAD'), 'bad');
  assert.equal(await q('Good'), 'good');
  assert.equal(await q('nonsense'), 'uncertain');
  assert.equal(await q(42), 'uncertain');
  assert.equal(await q(undefined), 'good');
});

test('a Buffer payload is a scalar: it needs a topic and is never one tag per byte', async () => {
  const count = hubRef.tags.size;
  await assert.rejects(input(tags, { payload: Buffer.from('ab') }), /topic/);
  assert.equal(hubRef.tags.size, count);
  await input(tags, { topic: 'Raw', payload: Buffer.from('ab') });
  assert.equal(hubRef.tags.has('PLC1/0'), false);
  assert.ok(hubRef.tags.has('PLC1/Raw'));
  const buf = Buffer.from('cd');
  await input(tags, { payload: { Blob: buf } }); // a Buffer value is stored the way a wire message reaches the browser
  assert.deepEqual(hubRef.tags.get('PLC1/Blob').value, { type: 'Buffer', data: [99, 100] });
});

test('one bad key does not abort the rest: the others are set and the failing keys are reported once', async () => {
  const circular = {};
  circular.self = circular;
  await assert.rejects(input(tags, { payload: { Ok1: 1, Bad1: circular, Ok2: 2, Bad2: 10n } }), /Bad1, Bad2/);
  assert.equal(hubRef.tags.get('PLC1/Ok1').value, 1);
  assert.equal(hubRef.tags.get('PLC1/Ok2').value, 2);
  assert.equal(hubRef.tags.has('PLC1/Bad1'), false);
  assert.equal(hubRef.tags.has('PLC1/Bad2'), false);
});

test('a blank node name listens to nothing and creates no tag', () => {
  const blank = create('tessera-tags', { name: '  ' });
  const count = hubRef.tags.size;
  assert.equal(blank.listeners('input').length, 0);
  blank.emit(
    'input',
    { topic: 'X', payload: 1 },
    () => {},
    () => {},
  );
  assert.equal(hubRef.tags.has('/X'), false);
  assert.equal(hubRef.tags.size, count);
});

test('a message with neither an object nor a topic is an error and changes nothing', async () => {
  const count = hubRef.tags.size;
  await assert.rejects(input(tags, { payload: 5 }), /topic/);
  assert.equal(hubRef.tags.size, count);
});

test('an unchanged tag sends nothing; a changed one sends only its widget', async () => {
  const a = led('PLC1/A');
  const b = led('PLC1/B');
  const ws = await client();
  await input(tags, { payload: { A: 1, B: 1 } });
  await settle();
  ws.inbox.length = 0;
  await input(tags, { payload: { A: 1, B: 2 } });
  await settle();
  assert.equal(states(ws, a.id).length, 0);
  assert.deepEqual(
    states(ws, b.id).map((m) => m.state.value),
    [2],
  );
  // the same value again: nothing at all, and the timestamp stays
  const ts = hubRef.tags.get('PLC1/B').ts;
  await sleep(5);
  await input(tags, { payload: { B: 2 } });
  await settle();
  assert.equal(states(ws, b.id).length, 1);
  assert.equal(hubRef.tags.get('PLC1/B').ts, ts);
  // an object value that is deep-equal is unchanged too
  const o = led('PLC1/O');
  await input(tags, { payload: { O: { x: [1] } } });
  await input(tags, { payload: { O: { x: [1] } } });
  await settle();
  assert.equal(states(ws, o.id).length, 1);
});

test('late init includes the value; a widget created after the tag has a value gets it', async () => {
  await input(tags, { payload: { Late: 'run' } });
  const first = led('PLC1/Late');
  const ws = await client();
  assert.equal(valueOf(ws.init, first.id), 'run');
  // a redeploy: the widget is closed and created again, the tag table is still there
  first.emit('close');
  const again = led('PLC1/Late');
  const ws2 = await client();
  assert.equal(valueOf(ws2.init, again.id), 'run');
});

test('a closed widget unbinds', async () => {
  const w = led('PLC1/Gone');
  const ws = await client();
  await input(tags, { payload: { Gone: 1 } });
  await settle();
  assert.equal(states(ws, w.id).length, 1);
  w.emit('close');
  await input(tags, { payload: { Gone: 2 } });
  await settle();
  assert.equal(states(ws, w.id).length, 1);
});

test('PRESERVE: a widget with a wire and no tag works as before; with both, the last value received shows', async () => {
  const plain = led('');
  const both = led('PLC1/Both');
  await input(plain, { payload: 'run' });
  assert.equal(hubRef.widgets.get(plain.id).state.value, 'run');
  await input(tags, { payload: { Both: 'tag' } });
  assert.equal(hubRef.widgets.get(both.id).state.value, 'tag');
  await input(both, { payload: 'wire' });
  await sleep(30); // well inside the window
  assert.equal(hubRef.widgets.get(both.id).state.value, 'wire');
});

// ------------------------------------------------------------------ exact change detection and copies (T1 review)
test('NaN, Infinity, -Infinity, null and undefined are different values: each change is processed', async () => {
  const w = led('PLC1/Num');
  const ws = await client();
  const seq = [1, NaN, Infinity, -Infinity, null, undefined, 0, -0];
  for (const v of seq) {
    await input(tags, { payload: { Num: v } });
    assert.ok(Object.is(hubRef.tags.get('PLC1/Num').value, v), `the table holds ${String(v)}`);
    await settle(); // one window per change: they are not coalesced into one
  }
  assert.equal(states(ws, w.id).length, seq.length);
  await input(tags, { payload: { Num: -0 } }); // the same again: nothing
  await input(tags, { payload: { Num: -0 } });
  await settle();
  assert.equal(states(ws, w.id).length, seq.length);
});

test('the table keeps a copy: an object mutated in place and sent again is a change', async () => {
  const o = led('PLC1/Obj');
  const ws = await client();
  const obj = { x: [1] };
  await input(tags, { payload: { Obj: obj } });
  await settle();
  assert.notEqual(hubRef.tags.get('PLC1/Obj').value, obj);
  obj.x.push(2); // a driver that reuses its buffer
  assert.deepEqual(hubRef.tags.get('PLC1/Obj').value, { x: [1] }, 'mutating the sent object does not touch the table');
  await input(tags, { payload: { Obj: obj } });
  await settle();
  assert.deepEqual(hubRef.tags.get('PLC1/Obj').value, { x: [1, 2] });
  assert.equal(states(ws, o.id).length, 2);
});

test('a value that is not JSON is reported by key and leaves the table alone', async () => {
  await assert.rejects(input(tags, { payload: { Ok3: 3, Fn: () => 1, Sym: Symbol('x') } }), /Fn, Sym/);
  assert.equal(hubRef.tags.get('PLC1/Ok3').value, 3);
  assert.equal(hubRef.tags.has('PLC1/Fn'), false);
  assert.equal(hubRef.tags.has('PLC1/Sym'), false);
});

test('objects are stored as the browser would get them: toJSON honoured, function properties dropped', async () => {
  const when = new Date('2026-01-02T03:04:05.000Z');
  await input(tags, { payload: { Obj2: { at: when, run() {}, n: 1, custom: { toJSON: () => 'tj' } } } });
  assert.deepEqual(hubRef.tags.get('PLC1/Obj2').value, { at: '2026-01-02T03:04:05.000Z', n: 1, custom: 'tj' });
});

// ------------------------------------------------------------------ stale data and the quality overlay (S4, S13)
const quality = (ws, id) => ws.inbox.filter((m) => m.t === 'props' && m.id === id).map((m) => m.props.quality);
const propsOf = (id) => hubRef.widgets.get(id).def.props;
let nameSeq = 0;
/** A tags node (stale timeout in seconds) with a bound LED. */
const source = (staleTimeout) => {
  const name = `S${++nameSeq}`;
  return { name, node: create('tessera-tags', { name, staleTimeout }), led: led(`${name}/Run`) };
};

test('stale: a tag without updates for the timeout gets quality stale, once; a fresh value clears it', async () => {
  const s = source(0.15);
  const ws = await client();
  await input(s.node, { payload: { Run: true } });
  await sleep(80);
  assert.deepEqual(quality(ws, s.led.id), []);
  await sleep(300);
  assert.deepEqual(quality(ws, s.led.id), ['stale']);
  assert.equal(propsOf(s.led.id).quality, 'stale');
  assert.equal(hubRef.tags.get(`${s.name}/Run`).value, true);
  const late = await client(); // a browser opened now gets it in init
  assert.equal(late.init.widgets.find((w) => w.id === s.led.id).props.quality, 'stale');
  await input(s.node, { payload: { Run: false } });
  await sleep(50);
  assert.deepEqual(quality(ws, s.led.id), ['stale', null]);
  assert.equal(propsOf(s.led.id).quality, null);
  await settle();
  assert.deepEqual(
    states(ws, s.led.id).map((m) => m.state.value),
    [true, false],
  );
});

test('stale: a message with an unchanged value refreshes last seen; and clears a stale tag', async () => {
  const s = source(0.4);
  const ws = await client();
  for (let i = 0; i < 3; i++) {
    await input(s.node, { payload: { Run: true } });
    await sleep(250);
  }
  await sleep(50); // 800 ms after the first message, 300 after the last: still fresh
  assert.deepEqual(quality(ws, s.led.id), []);
  await sleep(500);
  assert.deepEqual(quality(ws, s.led.id), ['stale']);
  await input(s.node, { payload: { Run: true } }); // the same value, but alive again
  await sleep(50);
  assert.deepEqual(quality(ws, s.led.id), ['stale', null]);
});

test('stale: 0 and a node without the setting are off', async () => {
  const off = source(0);
  const none = source(undefined);
  const ws = await client();
  await input(off.node, { payload: { Run: true } });
  await input(none.node, { payload: { Run: true } });
  await sleep(300);
  assert.deepEqual(quality(ws, off.led.id), []);
  assert.deepEqual(quality(ws, none.led.id), []);
});

test('stale: closing the node clears its timer', async () => {
  const s = source(0.1);
  const ws = await client();
  await input(s.node, { payload: { Run: true } });
  s.node.emit('close');
  await sleep(300);
  assert.deepEqual(quality(ws, s.led.id), []);
});

test('quality bad: props bad on the transition only; good or uncertain clears it', async () => {
  const s = source(0);
  const ws = await client();
  const run = (value, q) => input(s.node, { payload: { Run: value }, quality: q });
  await run(true, 'bad');
  await run(true, 'bad');
  await run(false, 'bad'); // still bad, nothing new to say
  await sleep(50);
  assert.deepEqual(quality(ws, s.led.id), ['bad']);
  assert.equal(propsOf(s.led.id).quality, 'bad');
  await run(false, 'good');
  await run(false, 'good');
  await run(false, 'bad');
  await run(false, 'uncertain');
  await sleep(50);
  assert.deepEqual(quality(ws, s.led.id), ['bad', null, 'bad', null]);
});

test('a widget bound to a tag that is already bad or stale gets the quality at bind time', async () => {
  const s = source(0.1);
  await input(s.node, { payload: { Run: 1, Dead: 1 }, quality: 'bad' });
  await input(s.node, { payload: { Old: 1 } });
  await sleep(300);
  const bad = led(`${s.name}/Run`);
  const old = led(`${s.name}/Old`);
  assert.equal(propsOf(bad.id).quality, 'bad');
  assert.equal(propsOf(old.id).quality, 'stale');
  const ws = await client();
  assert.equal(ws.init.widgets.find((w) => w.id === old.id).props.quality, 'stale');
  assert.equal(propsOf(led(`${s.name}/Dead`).id).quality, 'bad');
  assert.equal('quality' in propsOf(led(`${s.name}/Never`).id), false);
});

test('stale: deadlines are per tag; a tag updated later does not go stale early', async () => {
  const s = source(0.4);
  const b = led(`${s.name}/B`);
  const ws = await client();
  await input(s.node, { payload: { Run: true } });
  await sleep(250);
  await input(s.node, { payload: { B: true } });
  await sleep(270); // 520 ms: Run is 520 old (stale), B is 270 old
  assert.deepEqual(quality(ws, s.led.id), ['stale']);
  assert.deepEqual(quality(ws, b.id), []);
  await sleep(280); // 800 ms: B is 550 old
  assert.deepEqual(quality(ws, b.id), ['stale']);
});

test('stale: a node expires only the tags of its own name, not of a name it is a prefix of', async () => {
  const a = create('tessera-tags', { name: 'Q1', staleTimeout: 0.15 });
  const aLed = led('Q1/Run');
  const a10 = create('tessera-tags', { name: 'Q10', staleTimeout: 0 });
  const a10Led = led('Q10/Run');
  const b = create('tessera-tags', { name: 'R1', staleTimeout: 0 });
  const bLed = led('R1/Run');
  const b10 = create('tessera-tags', { name: 'R10', staleTimeout: 0.15 });
  const b10Led = led('R10/Run');
  const ws = await client();
  for (const n of [a, a10, b, b10]) await input(n, { payload: { Run: true } });
  await sleep(400);
  assert.deepEqual(quality(ws, aLed.id), ['stale']);
  assert.deepEqual(quality(ws, a10Led.id), []);
  assert.deepEqual(quality(ws, bLed.id), []);
  assert.deepEqual(quality(ws, b10Led.id), ['stale']);
});

test('overlay transitions: stale to bad, a bad tag ageing stays bad, a good message clears both', async () => {
  const s = source(0.15);
  const ws = await client();
  await input(s.node, { payload: { Run: true } });
  await sleep(300);
  await input(s.node, { payload: { Run: true }, quality: 'bad' }); // stale -> bad
  await sleep(300); // the bad tag ages: it is stale too, and still shows bad: nothing to send
  assert.deepEqual(quality(ws, s.led.id), ['stale', 'bad']);
  assert.equal(propsOf(s.led.id).quality, 'bad');
  await input(s.node, { payload: { Run: true } }); // good and fresh
  await sleep(50);
  assert.deepEqual(quality(ws, s.led.id), ['stale', 'bad', null]);
});

test('editor endpoint: name, quality and value type, filtered by ?q (any case), sorted and bounded', async () => {
  const ep = create('tessera-tags', { name: 'EP' });
  await input(ep, { payload: { Run: true, Level: 62.3, Mode: 'auto', Cfg: { a: 1 }, List: [1], Nothing: null } });
  await input(ep, { topic: 'Bad', payload: 1, quality: 'bad' });
  hubRef.tags.get('EP/Mode').stale = true;
  hubRef.tags.get('EP/Cfg').meta = { type: 'object', unit: 'x' };
  const { body } = listTags({ q: 'ep/' });
  assert.equal(body.total, 7);
  assert.deepEqual(
    body.tags.map((t) => [t.name, t.type, t.quality]),
    [
      ['EP/Bad', 'number', 'bad'],
      ['EP/Cfg', 'object', 'good'],
      ['EP/Level', 'number', 'good'],
      ['EP/List', 'array', 'good'],
      ['EP/Mode', 'string', 'stale'],
      ['EP/Nothing', 'null', 'good'],
      ['EP/Run', 'boolean', 'good'],
    ],
  );
  assert.deepEqual(body.tags[1].meta, { type: 'object', unit: 'x' });
  assert.equal('meta' in body.tags[0], false, 'no meta, no key');
  assert.deepEqual(
    listTags({ q: 'EP/LEVEL' }).body.tags.map((t) => t.name),
    ['EP/Level'],
  );
  assert.deepEqual(listTags({ q: 'no-such-tag' }).body, { total: 0, tags: [] });
  assert.equal(listTags({ q: ['ep/', 'x'] }).body.total, 0, 'a repeated ?q is one string, not a crash');
  assert.equal(listTags().body.total, hubRef.tags.size, 'no q lists everything');
  // the endpoint changes nothing
  assert.equal(hubRef.tags.get('EP/Run').value, true);
});

test('editor endpoint: ?value=1 adds the current value (the builder panel); without it no value leaves', async () => {
  const [guard] = adminGets['/tessera/tags'];
  assert.equal(guard.perm, 'flows.read', 'admin only');
  assert.equal('value' in listTags({ q: 'ep/run' }).body.tags[0], false);
  const { body } = listTags({ q: 'ep/', value: '1' });
  const byName = Object.fromEntries(body.tags.map((t) => [t.name, t]));
  assert.equal(byName['EP/Run'].value, true);
  assert.equal(byName['EP/Level'].value, hubRef.tags.get('EP/Level').value);
  assert.equal(byName['EP/Nothing'].value, null);
  assert.equal(listTags({ q: 'ep/run', value: 'yes' }).body.tags[0].value, undefined, 'only value=1');
});

test('editor endpoint: at most 100 tags come back, with the real total', async () => {
  const many = create('tessera-tags', { name: 'MANY' });
  await input(many, { payload: Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`T${i}`, i])) });
  const { body } = listTags({ q: 'many/' });
  assert.equal(body.total, 150);
  assert.equal(body.tags.length, 100);
});

// ------------------------------------------------------------------ throughput: coalescing and deadband (S5, S14)
/** Resolves with how long (ms) it took for `n` state messages of widget `id` to reach `ws`. */
const waitStates = async (ws, id, n) => {
  const t0 = Date.now();
  while (states(ws, id).length < n && Date.now() - t0 < 2000) await sleep(2);
  return Date.now() - t0;
};

test('coalescing: a burst of changes within the window is one state message with the latest value', async () => {
  const w = led('PLC1/Burst');
  const ws = await client();
  for (let i = 0; i < 20; i++) await input(tags, { payload: { Burst: i } });
  assert.equal(hubRef.widgets.get(w.id).state.value, 19, 'the stored state is already the latest');
  const late = await client(); // a browser that connects while the feed is pending gets the latest in init
  assert.equal(valueOf(late.init, w.id), 19);
  await settle();
  assert.deepEqual(states(ws, w.id), [{ t: 'state', id: w.id, state: { value: 19 } }]);
  assert.deepEqual(states(late, w.id), [{ t: 'state', id: w.id, state: { value: 19 } }], 'the repeat is harmless');
  assert.equal(hubRef.tags.get('PLC1/Burst').value, 19);
});

test('coalescing: the first value after a quiet period is sent within about one window', async () => {
  const w = led('PLC1/Quiet');
  const ws = await client();
  for (const v of [1, 2]) {
    await sleep(hubRef.coalesceMs * 3); // quiet
    await input(tags, { payload: { Quiet: v } });
    const waited = await waitStates(ws, w.id, v);
    assert.ok(waited <= hubRef.coalesceMs + 80, `value ${v} took ${waited} ms`);
  }
  assert.equal(states(ws, w.id).length, 2);
});

test('coalescing: changes in separate windows are separate messages', async () => {
  const w = led('PLC1/Sep');
  const ws = await client();
  await input(tags, { payload: { Sep: 1 } });
  await settle();
  await input(tags, { payload: { Sep: 2 } });
  await settle();
  assert.deepEqual(
    states(ws, w.id).map((m) => m.state.value),
    [1, 2],
  );
});

test('coalescing: a wire message to a widget with a tag is sent at once and is not overwritten by an older feed', async () => {
  const both = led('PLC1/Mixed');
  const ws = await client();
  await input(tags, { payload: { Mixed: 'tag' } });
  await input(both, { payload: 'wire' });
  await sleep(30); // well inside the window
  assert.deepEqual(
    states(ws, both.id).map((m) => m.state.value),
    ['wire'],
    'the wire is not held back',
  );
  await settle();
  assert.equal(states(ws, both.id).at(-1).state.value, 'wire', 'the flush sends the current state');
});

test('coalescing: a chart bound to a tag keeps every point (append is never coalesced)', async () => {
  const chart = create('tessera-chart', { page: page.id, tag: 'PLC1/Trend' });
  const ws = await client();
  for (let i = 0; i < 10; i++) await input(tags, { payload: { Trend: i } });
  await settle();
  const points = ws.inbox.filter((m) => m.t === 'append' && m.id === chart.id).flatMap((m) => m.points);
  assert.deepEqual(
    points.map((p) => p[2]),
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  );
  assert.equal(hubRef.widgets.get(chart.id).state.points.length, 10);
});

test('coalescing: a widget closed while its feed is pending is not fed, and nothing throws', async () => {
  const w = led('PLC1/Closing');
  const ws = await client();
  await input(tags, { payload: { Closing: 1 } });
  w.emit('close');
  await settle();
  assert.equal(states(ws, w.id).length, 0);
  assert.equal(hubRef.widgets.has(w.id), false);
});

test('coalescing: the stale and bad overlay is not held back by a pending feed', async () => {
  const s = source(0);
  const ws = await client();
  await input(s.node, { payload: { Run: true }, quality: 'bad' });
  assert.deepEqual(quality(ws, s.led.id), [], 'broadcast is async: nothing yet in the client');
  await sleep(30); // well inside the window
  assert.deepEqual(quality(ws, s.led.id), ['bad']);
  assert.equal(states(ws, s.led.id).length, 0, 'while the value is still pending');
  await settle();
  assert.equal(states(ws, s.led.id).length, 1);
});

const deadbanded = (deadband) => {
  const name = `DB${++nameSeq}`;
  return { name, node: create('tessera-tags', { name, deadband }), led: led(`${name}/V`) };
};
const tag = (s) => hubRef.tags.get(`${s.name}/V`);

test('deadband: a small numeric move is ignored, a larger one (or exactly the deadband) passes', async () => {
  const s = deadbanded(0.5);
  const ws = await client();
  const set = async (v, q) => {
    await input(s.node, { payload: { V: v }, quality: q });
    await settle();
  };
  await set(10);
  const { ts } = tag(s);
  await sleep(5);
  await set(10.2); // 0.2 < 0.5
  assert.equal(tag(s).value, 10);
  assert.equal(tag(s).ts, ts, 'not a change');
  assert.ok(tag(s).seen > ts, 'but alive: last seen is refreshed');
  await set(9.6);
  assert.equal(tag(s).value, 10);
  await set(10.5); // exactly the deadband passes
  assert.equal(tag(s).value, 10.5);
  await set(-3);
  assert.deepEqual(
    states(ws, s.led.id).map((m) => m.state.value),
    [10, 10.5, -3],
  );
});

test('deadband compares with the last stored value, so a slow ramp cannot drift under it', async () => {
  const s = deadbanded(1);
  const ws = await client();
  for (const v of [0, 0.4, 0.8, 1.2, 1.6, 2.0, 2.4]) {
    await input(s.node, { payload: { V: v } });
    await settle();
  }
  assert.deepEqual(
    states(ws, s.led.id).map((m) => m.state.value),
    [0, 1.2, 2.4],
  );
});

test('deadband never filters a quality change or a non-numeric value, and 0 or none is off', async () => {
  const s = deadbanded(5);
  const ws = await client();
  await input(s.node, { payload: { V: 1 } });
  await input(s.node, { payload: { V: 2 }, quality: 'bad' }); // small move, new quality
  assert.equal(tag(s).value, 2);
  assert.equal(tag(s).quality, 'bad');
  await input(s.node, { payload: { V: 3 }, quality: 'good' });
  assert.equal(tag(s).value, 3);
  assert.equal(tag(s).quality, 'good');
  await input(s.node, { payload: { V: 'a' } });
  await input(s.node, { payload: { V: 'b' } });
  assert.equal(tag(s).value, 'b');
  await input(s.node, { payload: { V: 1 } });
  await input(s.node, { payload: { V: NaN } });
  assert.ok(Number.isNaN(tag(s).value));
  await settle();
  assert.deepEqual(quality(ws, s.led.id), ['bad', null]);
  for (const off of [0, undefined, -1, 'x']) {
    const o = deadbanded(off);
    await input(o.node, { payload: { V: 1 } });
    await input(o.node, { payload: { V: 1.0001 } });
    assert.equal(tag(o).value, 1.0001, `deadband ${String(off)} is off`);
  }
});

test('deadband applies to numbers only: booleans, numeric strings, null and number <-> non-number are always processed', async () => {
  const s = deadbanded(2);
  const seen = async (...values) => {
    for (const v of values) {
      await input(s.node, { payload: { V: v } });
      assert.deepEqual(tag(s).value, v, `${JSON.stringify(v)} is stored`); // an object is a copy
    }
  };
  await seen(true, false, true); // run/stop: |1 - 0| < 2 must not hide it
  await seen('10', '10.5', '10', 10, '10', 0, null, 1, [1], [2], 0, true);
  await seen(Infinity, 1, -Infinity, 1);
});

test('throughput: 500 tags updated 10 times in a burst reach a browser in a bounded number of messages', async () => {
  const names = Array.from({ length: 500 }, (_, i) => `K${i}`);
  const widgets = names.map((n) => led(`PLC1/${n}`));
  const ws = await client();
  const t0 = Date.now();
  for (let round = 0; round < 10; round++) {
    await input(tags, { payload: Object.fromEntries(names.map((n) => [n, round])) });
  }
  await settle();
  await sleep(hubRef.coalesceMs); // a slow machine may split the burst: the bound follows the elapsed windows
  const windows = Math.ceil((Date.now() - t0) / hubRef.coalesceMs);
  const total = ws.inbox.filter((m) => m.t === 'state' && widgets.some((w) => w.id === m.id)).length;
  assert.ok(total >= 500, `every widget is fed (${total})`);
  assert.ok(total <= 500 * windows, `${total} messages in ${windows} windows`);
  assert.ok(total < 5000, `${total} messages: less than one per change`);
  for (const w of widgets) assert.equal(states(ws, w.id).at(-1).state.value, 9);
  for (const w of widgets) w.emit('close');
});
