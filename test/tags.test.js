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
const adminPosts = {}; // and of the POST routes

function fakeRED() {
  return {
    settings: { httpNodeRoot: '/' },
    server,
    httpNode: { use() {}, get() {} },
    httpAdmin: {
      get: (path, ...handlers) => (adminGets[path] ||= handlers),
      post: (path, ...handlers) => (adminPosts[path] ||= handlers),
    },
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
        node.status = (s) => {
          node.lastStatus = s;
        };
        node.warn = (w) => (node.warnings ||= []).push(String(w));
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

/** Connect a client; resolves once the first `init` arrives. `legacy` opens the socket without `?v=2` (#203). */
function client({ legacy = false } = {}) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/tessera/ws${legacy ? '' : '?v=2'}`);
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
  let status = 200;
  const res = { json: (b) => (body = b), status: (c) => ((status = c), res) };
  handler({ query }, res);
  return { guard, body, status };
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
  s.node.emit('close', false, () => {});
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
  // #461: the tags of the instance being edited first, the rest in their order, over the pages too
  const order = listTags({ q: 'ep/' }).body.tags.map((t) => t.name);
  const first = order.at(-1);
  assert.deepEqual(
    listTags({ q: 'ep/', first }).body.tags.map((t) => t.name),
    [first, ...order.slice(0, -1)],
  );
  assert.equal(listTags({ q: 'ep/', first, offset: '1', limit: '1' }).body.tags[0].name, order[0]);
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
  // #203 §Decision.6: the pending flush is drained before the init of a connecting client, so that client
  // gets the latest value once (in its init above) instead of twice. Existing clients still get the flush.
  assert.deepEqual(states(late, w.id), [], 'its init already carried it: the drained flush does not repeat it');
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

test('coalescing: a stat bound to a tag sends one sample per window with every sample of the burst', async () => {
  const stat = create('tessera-stat', { page: page.id, label: 'Flow', tag: 'PLC1/StatV' });
  const ws = await client();
  const t0 = Date.now();
  for (let i = 0; i < 10; i++) await input(tags, { payload: { StatV: i } });
  await settle();
  await sleep(hubRef.coalesceMs); // a slow machine may split the burst: the bound follows the elapsed windows
  const windows = Math.ceil((Date.now() - t0) / hubRef.coalesceMs);
  const samples = ws.inbox.filter((m) => m.t === 'sample' && m.id === stat.id);
  assert.ok(samples.length >= 1, 'the burst is sent');
  assert.ok(samples.length <= windows, `${samples.length} sample messages in ${windows} windows`);
  assert.deepEqual(
    samples.flatMap((m) => m.samples),
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    'no sample of the burst is lost',
  );
  assert.equal(samples.at(-1).value, 9);
  // the runtime still stores the whole ring: `init` replays it
  assert.equal(hubRef.widgets.get(stat.id).state.history.length, 10);
});

test('coalescing: a client connecting inside the window gets the pending sample in init, not twice', async () => {
  const stat = create('tessera-stat', { page: page.id, label: 'Window', tag: 'PLC1/WindowV' });
  const a = await client();
  await input(tags, { payload: { WindowV: 7 } });
  const b = await client(); // inside the 100 ms window: its `init` already carries the sample
  await settle();
  const init = b.init.widgets.find((w) => w.id === stat.id);
  assert.deepEqual(init.state.history, [7], 'init already carries the pending sample');
  assert.equal(
    b.inbox.filter((m) => m.t === 'sample' && m.id === stat.id).length,
    0,
    'the drained flush must not send it to the new client as well',
  );
  const samples = a.inbox.filter((m) => m.t === 'sample' && m.id === stat.id);
  assert.equal(samples.length, 1, 'an existing client still gets the burst, once');
  assert.deepEqual(samples[0].samples, [7]);
  a.close();
  b.close();
});

test('coalescing: a legacy socket gets the burst as one full state, a v2 socket as one sample', async () => {
  const stat = create('tessera-stat', { page: page.id, label: 'Legacy', tag: 'PLC1/LegacyV' });
  const legacy = await client({ legacy: true });
  const v2 = await client();
  for (let i = 0; i < 5; i++) await input(tags, { payload: { LegacyV: i } });
  await settle();
  const states = legacy.inbox.filter((m) => m.t === 'state' && m.id === stat.id);
  assert.ok(states.length >= 1, 'the legacy bundle gets the burst');
  assert.equal(states.at(-1).state.value, 4);
  assert.deepEqual(states.at(-1).state.history, [0, 1, 2, 3, 4]);
  const samples = v2.inbox.filter((m) => m.t === 'sample' && m.id === stat.id);
  assert.deepEqual(
    samples.flatMap((m) => m.samples),
    [0, 1, 2, 3, 4],
    'no sample of the burst is lost',
  );
  assert.equal(
    v2.inbox.some((m) => m.t === 'state' && m.id === stat.id),
    false,
  );
  legacy.close();
  v2.close();
});

test('coalescing: a wire value on a tag-bound stat goes after the pending tag burst', async () => {
  const stat = create('tessera-stat', { page: page.id, label: 'Order', tag: 'PLC1/OrderV' });
  const ws = await client();
  await input(tags, { payload: { OrderV: 1 } });
  await input(tags, { payload: { OrderV: 2 } });
  await input(stat, { payload: 3 }); // a wire value, still inside the window
  await settle();
  const samples = ws.inbox.filter((m) => m.t === 'sample' && m.id === stat.id);
  assert.deepEqual(
    samples.flatMap((m) => m.samples),
    [1, 2, 3],
    'the ring keeps chronological order: the burst first, then the wire value',
  );
  assert.equal(samples.at(-1).value, 3);
  ws.close();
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

// ------------------------------------------------------------------ aliases, known tags, lifecycle (T6)
const importList = (text) => {
  const [guard, handler] = adminPosts['/tessera/tags/import'];
  let body;
  handler({ body: { text } }, { json: (b) => (body = b) });
  return { guard, body };
};
const parse = (text) => importList(text).body;
const close = (node, removed) => node.emit('close', removed, () => {});

test('aliases: an aliased msg.topic and an aliased object key become <node name>/<alias>; others are unchanged', async () => {
  const n = create('tessera-tags', {
    name: 'AL',
    aliases: [
      { topic: 'ns=2;s=Pump1.Run', name: 'P101_Run' },
      { topic: 'plant/tank1/level', name: 'Tank1_Level' },
    ],
  });
  const a = led('AL/P101_Run');
  const ws = await client();
  await input(n, { topic: 'ns=2;s=Pump1.Run', payload: true });
  await input(n, { payload: { 'plant/tank1/level': 62.3, Plain: 1 } });
  await settle();
  assert.equal(hubRef.tags.get('AL/P101_Run').value, true);
  assert.equal(hubRef.tags.get('AL/Tank1_Level').value, 62.3);
  assert.equal(hubRef.tags.get('AL/Plain').value, 1);
  assert.equal(hubRef.tags.has('AL/ns=2;s=Pump1.Run'), false);
  assert.equal(hubRef.tags.has('AL/plant/tank1/level'), false);
  assert.deepEqual(states(ws, a.id), [{ t: 'state', id: a.id, state: { value: true } }]);
});

test('aliases: a duplicate topic is last-wins; rows with a non-string or empty topic or name are skipped with one warning', async () => {
  const n = create('tessera-tags', {
    name: 'AD',
    aliases: [
      { topic: 'x', name: 'First' },
      { topic: 'x', name: 'Second' },
      { topic: '', name: 'Empty' },
      { topic: 'y', name: '  ' },
      { topic: 5, name: 'Num' },
      { topic: 'z' },
      null,
      'text',
      { topic: '__proto__', name: 'Proto' },
    ],
  });
  await input(n, { payload: { x: 1, y: 2, z: 3, 5: 4 } });
  assert.equal(hubRef.tags.get('AD/Second').value, 1);
  assert.equal(hubRef.tags.has('AD/First'), false);
  for (const k of ['y', 'z', '5']) assert.ok(hubRef.tags.has(`AD/${k}`), `${k} is not aliased`);
  assert.equal(n.warnings.length, 1);
  assert.match(n.warnings[0], /6 aliases/);
  await input(n, { topic: '__proto__', payload: 7 });
  assert.equal(hubRef.tags.get('AD/Proto').value, 7);
  const bad = create('tessera-tags', { name: 'AB', aliases: 'nope' }); // not a list: no aliases, no crash
  await input(bad, { topic: 'x', payload: 1 });
  assert.ok(hubRef.tags.has('AB/x'));
});

test('import CSV: header in any order and case, quoted fields (comma, escaped quote, newline), CRLF, BOM', () => {
  const csv =
    '\uFEFFType,NAME,Unit,Description\r\n' +
    'boolean,P101_Run,,"Pump 101, running"\r\n' +
    'number,Tank1_Level,%,"The ""main"" tank\nlevel"\r\n' +
    '\r\n' +
    ',Mode,,\r\n';
  const r = parse(csv);
  assert.equal(r.error, null);
  assert.deepEqual(r.rejected, []);
  assert.deepEqual(r.tags, [
    { name: 'P101_Run', type: 'boolean', unit: '', description: 'Pump 101, running' },
    { name: 'Tank1_Level', type: 'number', unit: '%', description: 'The "main" tank\nlevel' },
    { name: 'Mode', type: '', unit: '', description: '' },
  ]);
  assert.equal(importList(csv).guard.perm, 'flows.write');
});

test('import CSV: only name is required; extra columns are ignored', () => {
  assert.deepEqual(
    parse('name,extra\nA,1\nB,2').tags.map((t) => t.name),
    ['A', 'B'],
  );
});

test('import JSON: an array of objects; missing fields are empty', () => {
  const r = parse('[{"name":"A","type":"number","unit":"bar"},{"name":"B","description":"d"}]');
  assert.equal(r.error, null);
  assert.deepEqual(r.tags, [
    { name: 'A', type: 'number', unit: 'bar', description: '' },
    { name: 'B', type: '', unit: '', description: 'd' },
  ]);
});

test('import: bad rows are rejected with their row number and the good ones are kept', () => {
  const r = parse(
    [
      'name,type',
      'Good,number',
      ',number', // empty name
      'Good,boolean', // duplicate
      'TooMany,number,extra', // wrong number of columns
      `${'x'.repeat(201)},number`, // name too long
      'Last,boolean',
    ].join('\n'),
  );
  assert.deepEqual(
    r.tags.map((t) => t.name),
    ['Good', 'Last'],
  );
  assert.deepEqual(
    r.rejected.map((x) => x.row),
    [2, 3, 4, 5],
  );
  assert.match(r.rejected[0].reason, /name is empty/);
  assert.match(r.rejected[1].reason, /duplicate/);
  assert.match(r.rejected[2].reason, /columns/);
  assert.match(r.rejected[3].reason, /longer/);
  const j = parse('[{"name":"A"},{"name":5},{"type":"x"},[1],null,"s",{"name":"B","unit":3}]');
  assert.deepEqual(
    j.tags.map((t) => t.name),
    ['A'],
  );
  assert.deepEqual(
    j.rejected.map((x) => x.row),
    [2, 3, 4, 5, 6, 7],
  );
});

test('import: input that cannot be read is an error and no tags, never a throw', () => {
  const fail = (text, re) => {
    const r = parse(text);
    assert.match(r.error, re, String(text).slice(0, 30));
    assert.deepEqual(r.tags, []);
  };
  fail(undefined, /text/);
  fail(42, /text/);
  fail('   ', /empty/);
  fail('[{"name":', /JSON/);
  fail('type,unit\nnumber,%', /name/); // no name column
  fail('name,name\nA,B', /name/); // twice
  fail('name\n"open', /quote/);
  fail('name\nA"b', /quote/);
  fail('name\n"a"b', /quote/);
  fail('x'.repeat(1_000_001), /larger/);
  fail(`[${'{"name":"a"},'.repeat(5000)}{"name":"b"}]`, /5000/);
  fail('name\n' + 'a\n'.repeat(5001), /5000/);
  let body;
  adminPosts['/tessera/tags/import'][1]({}, { json: (b) => (body = b) }); // no body at all
  assert.match(body.error, /text/);
});

test('known tags: listed tags exist before the first value with no value, meta and the No data overlay', async () => {
  const n = create('tessera-tags', {
    name: 'KN',
    tagList: [
      { name: 'Run', type: 'boolean', unit: '', description: 'Pump running' },
      { name: 'Level', type: 'number', unit: '%', description: '' },
      { name: 'Run', type: 'string' }, // duplicate in the config: ignored
      { name: '' },
      { name: 7 },
    ],
  });
  assert.equal(n.warnings.length, 1);
  assert.match(n.warnings[0], /3 tags/);
  assert.equal(hubRef.tags.get('KN/Run').value, undefined);
  assert.equal(hubRef.tags.get('KN/Run').quality, 'uncertain');
  assert.deepEqual(hubRef.tags.get('KN/Run').meta, { type: 'boolean', description: 'Pump running' });
  assert.deepEqual(hubRef.tags.get('KN/Level').meta, { type: 'number', unit: '%' });
  // listed by the endpoint, with meta, and the type from meta while there is no value
  const { body } = listTags({ q: 'kn/' });
  assert.deepEqual(
    body.tags.map((t) => [t.name, t.type, t.quality]),
    [
      ['KN/Level', 'number', 'stale'],
      ['KN/Run', 'boolean', 'stale'],
    ],
  );
  assert.deepEqual(body.tags[1].meta, { type: 'boolean', description: 'Pump running' });
  // a widget bound before the first value: No data, no value, until it arrives
  const early = led('KN/Run');
  assert.equal(propsOf(early.id).quality, 'stale');
  const ws = await client();
  assert.equal(ws.init.widgets.find((w) => w.id === early.id).props.quality, 'stale');
  assert.equal(valueOf(ws.init, early.id), null);
  assert.deepEqual(states(ws, early.id), []);
  await input(n, { payload: { Run: true } });
  await settle();
  assert.deepEqual(quality(ws, early.id), [null]);
  assert.equal(propsOf(early.id).quality, null);
  assert.deepEqual(states(ws, early.id), [{ t: 'state', id: early.id, state: { value: true } }]);
  // a redeploy keeps the value and takes the new meta
  const again = create('tessera-tags', { name: 'KN', tagList: [{ name: 'Run', type: 'boolean', unit: 'x' }] });
  assert.equal(hubRef.tags.get('KN/Run').value, true);
  assert.equal(hubRef.tags.get('KN/Run').quality, 'good');
  assert.deepEqual(hubRef.tags.get('KN/Run').meta, { type: 'boolean', unit: 'x' });
  close(again, false);
});

test('known tags: a first value with quality uncertain also clears the overlay; the stale timeout applies afterwards', async () => {
  const n = create('tessera-tags', { name: 'KU', staleTimeout: 0.15, tagList: [{ name: 'V' }] });
  const w = led('KU/V');
  const ws = await client();
  await input(n, { topic: 'V', payload: 1, quality: 'uncertain' });
  await sleep(50);
  assert.deepEqual(quality(ws, w.id), [null]);
  await sleep(350);
  assert.deepEqual(quality(ws, w.id), [null, 'stale']);
  close(n, false);
});

test('known tags: a name in the list is the key after the alias', async () => {
  const n = create('tessera-tags', {
    name: 'KA',
    aliases: [{ topic: 'ns=2;s=A', name: 'Pump' }],
    tagList: [{ name: 'Pump', type: 'boolean' }],
  });
  await input(n, { topic: 'ns=2;s=A', payload: true });
  assert.equal(hubRef.tags.get('KA/Pump').value, true);
  assert.equal(hubRef.tags.get('KA/Pump').meta.type, 'boolean');
  assert.equal(hubRef.tags.has('KA/ns=2;s=A'), false);
});

test('removed node: its tags (its prefix only) go stale and stay in the table; a redeploy does not', async () => {
  const a = create('tessera-tags', { name: 'RM' });
  const b = create('tessera-tags', { name: 'RM2' });
  const wa = led('RM/Run');
  const wb = led('RM2/Run');
  const ws = await client();
  await input(a, { payload: { Run: true, Other: 1 } });
  await input(b, { payload: { Run: true } });
  close(a, false); // redeploy
  await sleep(50);
  assert.deepEqual(quality(ws, wa.id), []);
  assert.equal(hubRef.tags.get('RM/Run').stale, false);
  const a2 = create('tessera-tags', { name: 'RM' }); // the redeployed node
  close(a2, true); // deleted
  await sleep(50);
  assert.deepEqual(quality(ws, wa.id), ['stale']);
  assert.equal(propsOf(wa.id).quality, 'stale');
  assert.equal(hubRef.tags.get('RM/Run').value, true, 'kept in the table, not shown');
  assert.equal(hubRef.tags.get('RM/Other').stale, true);
  assert.deepEqual(quality(ws, wb.id), [], 'RM2 is not RM');
  const a3 = create('tessera-tags', { name: 'RM' }); // a new node with that name brings them back
  await input(a3, { payload: { Run: true } });
  await sleep(50);
  assert.deepEqual(quality(ws, wa.id), ['stale', null]);
});

test('removed node: not while another node with the same name is alive', async () => {
  const a = create('tessera-tags', { name: 'RS' });
  const b = create('tessera-tags', { name: 'RS' });
  await input(a, { payload: { Run: true } });
  close(b, true);
  assert.equal(hubRef.tags.get('RS/Run').stale, false);
  close(a, true);
  assert.equal(hubRef.tags.get('RS/Run').stale, true);
});

test('two nodes with the same name: a yellow status on both, cleared when one goes; the tags are shared', async () => {
  const a = create('tessera-tags', { name: 'DUP' });
  assert.equal(a.lastStatus, undefined);
  const b = create('tessera-tags', { name: 'DUP' });
  for (const n of [a, b]) {
    assert.equal(n.lastStatus.fill, 'yellow');
    assert.equal(n.lastStatus.shape, 'ring');
    assert.match(n.lastStatus.text, /DUP.*another tags node/);
  }
  await input(a, { payload: { Run: 1 } });
  await input(b, { payload: { Run: 2 } });
  assert.equal(hubRef.tags.get('DUP/Run').value, 2);
  assert.equal(create('tessera-tags', { name: 'DUP2' }).lastStatus, undefined, 'a longer name is another name');
  close(b, false);
  assert.deepEqual(a.lastStatus, {});
  const c = create('tessera-tags', { name: 'DUP' }); // the redeploy of b
  assert.equal(a.lastStatus.fill, 'yellow');
  close(c, false);
  close(a, false);
});

test('deadband: Infinity is off, not "everything is small"', async () => {
  for (const [i, deadband] of [Infinity, '1e999'].entries()) {
    const n = create('tessera-tags', { name: `DI${i}`, deadband });
    await input(n, { payload: { V: 1 } });
    await input(n, { payload: { V: 1000 } });
    assert.equal(hubRef.tags.get(`DI${i}/V`).value, 1000, String(deadband));
  }
  hubRef.setTag('DIX/V', 1);
  hubRef.setTag('DIX/V', NaN, 'good', NaN);
  hubRef.setTag('DIX/V', 5, 'good', Infinity); // the hub too
  assert.equal(hubRef.tags.get('DIX/V').value, 5);
});

// ------------------------------------------------------------------ T6 verifier follow-up
const tagsOf = (prefix) => [...hubRef.tags.keys()].filter((k) => k.startsWith(prefix));

test('config tagList: the same caps as an import: 5000 rows, one warning for the rest, field caps', () => {
  const rows = Array.from({ length: 6000 }, (_, i) => ({ name: `T${i}` }));
  const n = create('tessera-tags', { name: 'CAP', tagList: rows });
  assert.equal(tagsOf('CAP/').length, 5000);
  assert.equal(hubRef.tags.has('CAP/T5000'), false);
  assert.equal(n.warnings.length, 1);
  assert.match(n.warnings[0], /1000 tags ignored.*cap/);
  const f = create('tessera-tags', {
    name: 'CAPF',
    tagList: [
      { name: 'ok' },
      { name: 'x'.repeat(201) },
      { name: 'a', type: 'x'.repeat(33) },
      { name: 'b', unit: 'x'.repeat(33) },
      { name: 'c', description: 'x'.repeat(501) },
    ],
  });
  assert.deepEqual(tagsOf('CAPF/'), ['CAPF/ok']);
  assert.match(f.warnings[0], /4 tags ignored/);
  close(n, false);
  close(f, false);
});

test('hostile import text never throws or pollutes: prototype names, deep JSON, huge rows', () => {
  const texts = [
    '[{"__proto__":{"name":"x"}},{"name":"__proto__"},{"name":"constructor","type":"prototype"}]',
    '__proto__,name\n{"polluted":1},a\nb,__proto__',
    'name,__proto__\nconstructor,{}',
    '['.repeat(200000),
    `[${'['.repeat(100000)}${']'.repeat(100000)}]`,
    `name\n${',,,,'.repeat(100000)}`,
    'name,type\n' + '"'.repeat(999),
    '\u0000\u0001,\n"\n"',
  ];
  for (const text of texts) {
    const r = parse(text);
    assert.ok(Array.isArray(r.tags) && Array.isArray(r.rejected), text.slice(0, 20));
  }
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.name, undefined);
  assert.deepEqual(
    parse(texts[0]).tags.map((t) => t.name),
    ['__proto__', 'constructor'],
  );
});

test('hostile config neither throws nor pollutes: not a list, rows of every shape, prototype names', () => {
  for (const tagList of ['x', 5, null, {}, { length: 3 }, [null, 5, 'x', [], [1], true, { name: { toString: 1 } }]]) {
    const n = create('tessera-tags', { name: 'HC', tagList });
    close(n, false);
  }
  const n = create('tessera-tags', {
    name: 'HP',
    tagList: [{ name: '__proto__' }, { name: 'constructor', type: '__proto__' }],
  });
  assert.deepEqual(tagsOf('HP/'), ['HP/__proto__', 'HP/constructor']);
  assert.equal(Object.prototype.type, undefined);
  close(n, false);
});

test('import CSV: empty header columns are ignored (trailing commas from a spreadsheet)', () => {
  const r = parse('name,type,,\nA,number,,\nB,,x,y');
  assert.equal(r.error, null);
  assert.deepEqual(
    r.tags.map((t) => [t.name, t.type]),
    [
      ['A', 'number'],
      ['B', ''],
    ],
  );
});

test('import CSV: a semicolon or tab separated file is a clear error that names the comma', () => {
  for (const text of ['name;type;unit\nA;number;%', 'name\ttype\nA\tnumber']) {
    const r = parse(text);
    assert.match(r.error, /separated by commas/);
    assert.deepEqual(r.tags, []);
  }
});

test('import JSON: a row that is text is rejected as "not an object" and never echoed', () => {
  const r = parse('["secret-text",{"name":"A"}]');
  assert.deepEqual(r.rejected, [{ row: 1, reason: 'not an object' }]);
  assert.deepEqual(
    r.tags.map((t) => t.name),
    ['A'],
  );
});

test('editor endpoint: a listed tag without a type has no type (never the text "undefined")', () => {
  create('tessera-tags', { name: 'UT', tagList: [{ name: 'Plain' }, { name: 'Typed', type: 'number' }] });
  const body = JSON.parse(JSON.stringify(listTags({ q: 'ut/' }).body)); // what the editor receives
  const plain = body.tags.find((t) => t.name === 'UT/Plain');
  assert.equal('type' in plain, false);
  assert.equal(body.tags.find((t) => t.name === 'UT/Typed').type, 'number');
  assert.equal(JSON.stringify(body).includes('undefined'), false);
});

test('known tags: a leading <node name>/ in a listed name is removed, so a full name is the same tag', () => {
  const n = create('tessera-tags', {
    name: 'FN',
    tagList: [{ name: 'FN/Run', type: 'boolean' }, { name: 'Level' }, { name: 'FN/' }, { name: 'FN/Level' }],
  });
  assert.deepEqual(tagsOf('FN/').sort(), ['FN/Level', 'FN/Run']);
  assert.equal(hubRef.tags.get('FN/Run').meta.type, 'boolean');
  close(n, false);
});

test('close: done is called even when the removed-node sweep throws', () => {
  const n = create('tessera-tags', { name: 'CD' });
  const real = hubRef.staleAll;
  hubRef.staleAll = () => {
    throw new Error('boom');
  };
  let done = 0;
  try {
    assert.throws(() => n.emit('close', true, () => done++), /boom/);
  } finally {
    hubRef.staleAll = real;
  }
  assert.equal(done, 1);
});

// ------------------------------------------------------------------ T6 review follow-up
test('a widget bound before its tag is listed gets the No data overlay when the list arrives', async () => {
  const w = led('DL/Run'); // the widget starts before the tags node (a full deploy, or a list imported into a running node)
  const ws = await client();
  const n = create('tessera-tags', { name: 'DL', tagList: [{ name: 'Run' }] });
  await sleep(50);
  assert.equal(propsOf(w.id).quality, 'stale');
  assert.deepEqual(quality(ws, w.id), ['stale']);
  await input(n, { payload: { Run: true } });
  await sleep(50);
  assert.deepEqual(quality(ws, w.id), ['stale', null]);
  const again = create('tessera-tags', { name: 'DL', tagList: [{ name: 'Run' }] }); // a redeploy: a tag that has its value stays good
  assert.equal(propsOf(w.id).quality, null);
  close(again, false);
  close(n, false);
});

test('removed node: a node whose name is the prefix of another one ("plant" and "plant/PLC1") only stales its own tags', async () => {
  const outer = create('tessera-tags', { name: 'plant' });
  const inner = create('tessera-tags', { name: 'plant/PLC1' });
  const wOuter = led('plant/x');
  const wInner = led('plant/PLC1/Run');
  const ws = await client();
  await input(outer, { payload: { x: 1 } });
  await input(inner, { payload: { Run: true } });
  close(outer, true);
  await sleep(50);
  assert.deepEqual(quality(ws, wOuter.id), ['stale']);
  assert.deepEqual(quality(ws, wInner.id), []);
  assert.equal(hubRef.tags.get('plant/PLC1/Run').stale, false);
  close(inner, true);
  await sleep(50);
  assert.deepEqual(quality(ws, wInner.id), ['stale']);
});

test('stale timeout: a node only expires its own tags, not those of a node whose name starts with its own plus a slash', async () => {
  const outer = create('tessera-tags', { name: 'pl2', staleTimeout: 0.1 });
  const inner = create('tessera-tags', { name: 'pl2/PLC1', staleTimeout: 0 });
  const wOuter = led('pl2/x');
  const wInner = led('pl2/PLC1/Run');
  const ws = await client();
  await input(outer, { payload: { x: 1 } });
  await input(inner, { payload: { Run: true } });
  await sleep(350);
  assert.deepEqual(quality(ws, wOuter.id), ['stale']);
  assert.deepEqual(quality(ws, wInner.id), []);
  close(outer, false);
  close(inner, false);
});

test('rename: the old name no longer has a live node, so its tags go stale (a rename is a close without removed)', async () => {
  const old = create('tessera-tags', { id: 'ren1', name: 'OLDN' });
  const w = led('OLDN/Run');
  const ws = await client();
  await input(old, { payload: { Run: true } });
  close(old, false);
  await sleep(50);
  assert.deepEqual(quality(ws, w.id), [], 'a plain redeploy keeps it');
  const same = create('tessera-tags', { id: 'ren1', name: 'OLDN' });
  close(same, false);
  const renamed = create('tessera-tags', { id: 'ren1', name: 'NEWN' });
  await sleep(50);
  assert.deepEqual(quality(ws, w.id), ['stale']);
  assert.equal(hubRef.tags.get('OLDN/Run').stale, true);
  await input(renamed, { payload: { Run: 1 } });
  assert.equal(hubRef.tags.get('NEWN/Run').stale, false);
  close(renamed, false);
});

test('rename: not stale while another live node still uses the old name; a blank new name stales it too', async () => {
  const keep = create('tessera-tags', { name: 'KEEPN' });
  const a = create('tessera-tags', { id: 'ren2', name: 'KEEPN' });
  await input(keep, { payload: { Run: true } });
  close(a, false);
  create('tessera-tags', { id: 'ren2', name: 'OTHERN' });
  assert.equal(hubRef.tags.get('KEEPN/Run').stale, false);
  const b = create('tessera-tags', { id: 'ren3', name: 'BLANKN' });
  await input(b, { payload: { Run: true } });
  close(b, false);
  create('tessera-tags', { id: 'ren3', name: ' ' });
  assert.equal(hubRef.tags.get('BLANKN/Run').stale, true);
  close(keep, false);
});

test('known tags: a listed name and the same name with the node prefix are duplicates; the first wins; a bare prefix is rejected', () => {
  const rows = [
    { name: 'Level', type: 'number' },
    { name: 'FN2/Level', type: 'string' },
    { name: 'FN2/' },
    { name: 'FN2/Run' },
  ];
  const r = hubRef.cleanTagList(rows, 'FN2');
  assert.deepEqual(
    r.tags.map((t) => [t.name, t.type]),
    [
      ['Level', 'number'],
      ['Run', ''],
    ],
  );
  assert.deepEqual(
    r.rejected.map((x) => x.row),
    [2, 3],
  );
  assert.match(r.rejected[0].reason, /duplicate/);
  assert.match(r.rejected[1].reason, /only the node name/);
  const n = create('tessera-tags', {
    name: 'FN2',
    tagList: [
      { name: 'FN2/Level', type: 'string' },
      { name: 'Level', type: 'number' },
    ],
  });
  assert.equal(hubRef.tags.get('FN2/Level').meta.type, 'string');
  assert.match(n.warnings[0], /1 tags ignored.*duplicate/);
  close(n, false);
});

// #158 S17: a widget that ignores msg.payload (no spec.input) has nothing to show a tag with: the hub does not bind it
// (a hand-edited flow with `tag` on a button still loads, and the button never gets the "No data" overlay).
test('a widget without input() ignores `tag`: the button and the section (and the synoptic and the equipment widget, whose tags come from its diagram and its prefix)', async () => {
  const unbound = [];
  for (const type of Object.keys(types).filter((t) => /^tessera-/.test(t))) {
    const w = create(type, { page: page.id, label: 'x', tag: 'Probe/X' });
    if (hubRef.widgets.has(w.id) && !hubRef.tagBindings.get('Probe/X')?.has(hubRef.widgets.get(w.id)))
      unbound.push(type);
    w.emit('close');
  }
  assert.deepEqual(unbound.sort(), [
    'tessera-button',
    'tessera-equipment',
    'tessera-file-input',
    'tessera-section',
    'tessera-synoptic',
  ]);
  const button = create('tessera-button', { page: page.id, tag: 'PLC1/Btn' });
  await input(tags, { payload: { Btn: 1 }, quality: 'bad' });
  assert.equal(hubRef.tagBindings.has('PLC1/Btn'), false);
  assert.equal(propsOf(button.id).quality, undefined, 'no overlay on a button');
  button.emit('close'); // closing a never-bound widget must not throw
});

test('editor endpoint: ?offset pages the sorted list, 50 at a time, with a stable order and the same total', () => {
  const all = listTags({ q: 'many/' }).body.tags.map((t) => t.name); // no offset: the first 100, as before
  const sorted = [...hubRef.tags.keys()].filter((n) => n.startsWith('MANY/')).sort((a, b) => a.localeCompare(b));
  assert.deepEqual(all, sorted.slice(0, 100));
  const names = (query) => listTags({ q: 'many/', ...query }).body.tags.map((t) => t.name);
  assert.deepEqual(names({ offset: '0' }), sorted.slice(0, 50), 'with an offset the page is 50');
  assert.deepEqual(names({ offset: '50' }), sorted.slice(50, 100));
  assert.deepEqual(names({ offset: '100' }), sorted.slice(100, 150), 'the last page is shorter');
  assert.deepEqual(names({ offset: '140' }), sorted.slice(140));
  assert.deepEqual(names({ offset: '150' }), [], 'past the end: nothing');
  assert.equal(listTags({ q: 'many/', offset: '900' }).body.total, 150, 'the total is the matches, not the page');
  assert.deepEqual(names({ offset: '5', limit: '10' }), sorted.slice(5, 15));
  assert.deepEqual(names({ limit: '3' }), sorted.slice(0, 3));
  assert.deepEqual(names({ limit: '0' }), [], 'limit 0 only counts');
  assert.deepEqual(names({ limit: '5000' }), sorted.slice(0, 100), 'a limit is capped at 100');
  assert.deepEqual(names({ offset: '10', limit: '5000' }), sorted.slice(10, 110));
  const paged = [0, 50, 100].flatMap((offset) => names({ offset: String(offset) }));
  assert.deepEqual(paged, sorted, 'the pages add up to the list, nothing repeated or lost');
  assert.equal(
    listTags({ q: 'many/', offset: '50', value: '1' }).body.tags[0].value,
    hubRef.tags.get(sorted[50]).value,
  );
});

test('editor endpoint: offset and limit are non-negative integers, or the request is refused and nothing is listed', () => {
  for (const query of [
    { offset: '-1' },
    { offset: '1.5' },
    { offset: 'abc' },
    { offset: '' },
    { offset: '1e2' },
    { offset: ['1', '2'] },
    { limit: '-5' },
    { limit: '2.5' },
    { limit: 'x' },
    { limit: '' },
    { offset: '0', limit: 'NaN' },
  ]) {
    const { body, status } = listTags({ q: 'many/', ...query });
    assert.equal(status, 400, JSON.stringify(query));
    assert.equal(typeof body.error, 'string', JSON.stringify(query));
    assert.equal('tags' in body, false, JSON.stringify(query));
  }
  assert.equal(listTags({ q: 'many/', offset: '0', limit: '50' }).status, 200);
});

test('editor endpoint: a one-element array is not an integer (S16)', () => {
  assert.equal(listTags({ q: 'many/', offset: ['1'] }).status, 400);
  assert.equal(listTags({ q: 'many/', limit: ['1'] }).status, 400);
});

// ------------------------------------------------------------------ source column (T10, #158 S18)
test('source: a CSV row with a source acts as an alias for msg.topic and for payload keys; other keys are unchanged', async () => {
  const csv = [
    'name,source,type,unit,description',
    'Tank1_Level,ns=2;s=Tank1.Level,number,%,Main tank',
    'Furnace_Temp,planta/horno1/temp,number,C,',
    'Reg1,40001,number,,',
    'P101_Run,,boolean,,', // no source: not mapped
  ].join('\n');
  const r = parse(csv);
  assert.equal(r.error, null);
  assert.deepEqual(r.rejected, []);
  assert.deepEqual(
    r.tags.map((t) => [t.name, t.source ?? null]),
    [
      ['Tank1_Level', 'ns=2;s=Tank1.Level'],
      ['Furnace_Temp', 'planta/horno1/temp'],
      ['Reg1', '40001'],
      ['P101_Run', null],
    ],
  );
  const n = create('tessera-tags', { name: 'SRC', tagList: r.tags });
  await input(n, { topic: 'ns=2;s=Tank1.Level', payload: 62.3 });
  await input(n, { payload: { 'planta/horno1/temp': 810, 40001: 7, Plain: 1, P101_Run: true } });
  assert.equal(hubRef.tags.get('SRC/Tank1_Level').value, 62.3);
  assert.equal(hubRef.tags.get('SRC/Furnace_Temp').value, 810);
  assert.equal(hubRef.tags.get('SRC/Reg1').value, 7);
  assert.equal(hubRef.tags.get('SRC/Plain').value, 1); // unmapped keys keep their own name
  assert.equal(hubRef.tags.get('SRC/P101_Run').value, true);
  for (const k of ['ns=2;s=Tank1.Level', 'planta/horno1/temp', '40001'])
    assert.equal(hubRef.tags.has(`SRC/${k}`), false);
  assert.equal(n.warnings, undefined); // nothing was rejected
  close(n, false);
});

test('source: the endpoint returns it in meta; a tag without one has none', () => {
  const n = create('tessera-tags', {
    name: 'SM',
    tagList: [{ name: 'A', source: 'ns=2;s=A', type: 'number' }, { name: 'B' }],
  });
  const { body } = listTags({ q: 'sm/' });
  assert.deepEqual(body.tags[0].meta, { source: 'ns=2;s=A', type: 'number' });
  assert.equal('meta' in body.tags[1], false);
  close(n, false);
});

test('source: JSON array with source; a row without one has no source key (the old shape is unchanged)', () => {
  const r = parse('[{"name":"A","source":" plant/a "},{"name":"B","type":"number"}]');
  assert.equal(r.error, null);
  assert.deepEqual(r.tags, [
    { name: 'A', source: 'plant/a', type: '', unit: '', description: '' },
    { name: 'B', type: 'number', unit: '', description: '' },
  ]);
});

test('source: the Aliases table wins over a list source for the same topic, for topics and for object keys', async () => {
  const n = create('tessera-tags', {
    name: 'SP',
    aliases: [{ topic: 'ns=2;s=X', name: 'ByAlias' }],
    tagList: [
      { name: 'ByList', source: 'ns=2;s=X' },
      { name: 'Other', source: 'ns=2;s=Y' },
    ],
  });
  await input(n, { topic: 'ns=2;s=X', payload: 1 });
  await input(n, { payload: { 'ns=2;s=X': 2, 'ns=2;s=Y': 3 } });
  assert.equal(hubRef.tags.get('SP/ByAlias').value, 2);
  assert.equal(hubRef.tags.get('SP/ByList').value, undefined); // still only listed
  assert.equal(hubRef.tags.get('SP/Other').value, 3);
  close(n, false);
});

test('source: two rows with one source: the first wins and the other is reported; names stay unique too', async () => {
  const r = parse('name,source\nA,s1\nB,s1\nC,s2\nA,s3');
  assert.deepEqual(
    r.tags.map((t) => [t.name, t.source]),
    [
      ['A', 's1'],
      ['C', 's2'],
    ],
  );
  assert.deepEqual(
    r.rejected.map((x) => x.row),
    [2, 4],
  );
  assert.match(r.rejected[0].reason, /duplicate source s1/);
  assert.match(r.rejected[1].reason, /duplicate name/);
  const n = create('tessera-tags', {
    name: 'SD',
    tagList: [
      { name: 'A', source: 's1' },
      { name: 'B', source: 's1' },
    ],
  });
  assert.equal(n.warnings.length, 1);
  assert.match(n.warnings[0], /duplicate source s1/);
  await input(n, { topic: 's1', payload: 1 });
  assert.equal(hubRef.tags.get('SD/A').value, 1);
  assert.equal(hubRef.tags.has('SD/B'), false);
  close(n, false);
});

test('source: validated like the other fields; control characters and 501 characters are rejected', () => {
  const r = parse(
    [
      'name,source',
      `A,${'x'.repeat(500)}`, // the cap is 500
      `B,${'x'.repeat(501)}`,
      'C,"line\nbreak"',
      'D,tab\there',
      'E,ok',
    ].join('\n'),
  );
  assert.deepEqual(
    r.tags.map((t) => t.name),
    ['A', 'E'],
  );
  assert.deepEqual(
    r.rejected.map((x) => x.row),
    [2, 3, 4],
  );
  assert.match(r.rejected[0].reason, /source is longer than 500/);
  assert.match(r.rejected[1].reason, /source has control characters/);
  assert.match(r.rejected[2].reason, /source has control characters/);
  const j = parse('[{"name":"A","source":5},{"name":"B","source":"\\u0000"}]');
  assert.deepEqual(
    j.rejected.map((x) => x.row),
    [1, 2],
  );
  assert.match(j.rejected[0].reason, /source must be text/);
});

test('source: a hand-edited tagList in the flow goes through the same validation, with one warning', async () => {
  const n = create('tessera-tags', {
    name: 'SH',
    tagList: [
      { name: 'Ok', source: 'good/topic' },
      { name: 'Long', source: 'x'.repeat(501) },
      { name: 'Ctl', source: 'a\nb' },
      { name: 'Num', source: 7 },
    ],
  });
  assert.equal(n.warnings.length, 1);
  assert.match(n.warnings[0], /3 tags ignored/);
  await input(n, { payload: { 'good/topic': 1, 7: 2 } });
  assert.equal(hubRef.tags.get('SH/Ok').value, 1);
  assert.equal(hubRef.tags.get('SH/7').value, 2); // the rejected row mapped nothing
  assert.equal(hubRef.tags.has('SH/Num'), false);
  close(n, false);
});
