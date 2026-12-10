'use strict';
// tessera-synoptic runtime (#112 T4): cleanDiagram and its fixed limits, tags → state, per-tag quality, the
// synoptic/<id>.json route and the `command` event → output (with rejection). DESIGN.md "HMI: sinópticos" §2–§5.
// Same fake RED setup as tags-multi.test.js, with a real express app as httpNode. Run with `npm test`.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { WebSocket } = require('ws');
const { EventEmitter } = require('node:events');

const { cleanDiagram } = require('../nodes/lib/synoptic');

const types = {};
let nodeSeq = 0;
let server;
let base;
let RED;
let hub;
const adminPosts = {}; // path -> handlers of the admin POST routes

function fakeRED() {
  const app = express();
  server = http.createServer(app);
  return {
    settings: { httpNodeRoot: '/' },
    server,
    httpNode: app,
    httpAdmin: { get() {}, post: (path, ...handlers) => (adminPosts[path] ||= handlers) },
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
        node.sent = [];
        node.send = (m) => node.sent.push(m);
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
const get = (p) => fetch(base + p).then(async (r) => ({ status: r.status, headers: r.headers, body: await r.text() }));

let page, tags;

before(async () => {
  RED = fakeRED();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(RED);
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  create('tessera-base', { title: 'Test', path: 'tessera', nav: 'sidebar' });
  page = create('tessera-page', { title: 'Home', path: 'home' });
  tags = create('tessera-tags', { name: 'PLC1' });
});

after(async () => {
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
});

// The example of DESIGN.md "Esquema del diagrama (v1)"
const EXAMPLE = {
  v: 1,
  canvas: { w: 1200, h: 700, grid: 10, bg: 'media/plant.png', theme: 'isa101' },
  items: [
    {
      id: 't1',
      type: 'symbol',
      sym: 'core/tank',
      x: 80,
      y: 60,
      w: 80,
      h: 120,
      rot: 0,
      bind: {
        level: {
          tag: 'PLC1/Tank1_Level',
          span: [0, 100],
          rules: [
            { op: 'ge', v: 90, set: { color: 'alarm-1', blink: true } },
            { op: 'ge', v: 75, set: { color: 'alarm-3' } },
          ],
        },
        value: { tag: 'PLC1/Tank1_Level', fmt: { dec: 1, unit: '%' } },
      },
    },
    {
      id: 'p1',
      type: 'symbol',
      sym: 'core/pump',
      x: 220,
      y: 190,
      w: 60,
      h: 60,
      bind: { running: { tag: 'PLC1/P101_Run' } },
      cmd: { action: 'toggle', tag: 'PLC1/P101_Run', confirm: 'Stop pump P-101?' },
    },
    {
      id: 'l1',
      type: 'pipe',
      kind: 'pipe',
      from: ['t1', 'out'],
      to: ['p1', 'in'],
      pts: [
        [120, 180],
        [120, 220],
        [220, 220],
      ],
      bind: { flow: { tag: 'PLC1/P101_Run' } },
    },
    { id: 'x1', type: 'text', x: 80, y: 40, text: 'Tank 1' },
    {
      id: 'v1',
      type: 'value',
      x: 80,
      y: 200,
      bind: { value: { tag: 'PLC1/Tank1_Level', fmt: { dec: 0, unit: '%' } } },
    },
    { id: 'b1', type: 'command', x: 220, y: 270, label: 'Start', cmd: { action: 'pulse', value: true, ms: 500 } },
    { id: 'i1', type: 'image', src: 'media/pid.svg', x: 0, y: 0, w: 300, h: 200 },
  ],
};
const ex = () => structuredClone(EXAMPLE);

// ------------------------------------------------------------------ cleanDiagram

test('cleanDiagram: the DESIGN.md example is accepted unchanged, with its distinct tags', () => {
  const r = cleanDiagram(ex());
  assert.equal(r.error, undefined);
  assert.deepEqual(r.diagram, EXAMPLE);
  assert.deepEqual(r.tags.sort(), ['PLC1/P101_Run', 'PLC1/Tank1_Level']);
});

test('cleanDiagram: a new node (undefined, null or {}) is an empty diagram, not an error', () => {
  for (const raw of [undefined, null, {}]) {
    const r = cleanDiagram(raw);
    assert.deepEqual(r.diagram, { v: 1, canvas: { w: 1200, h: 700, grid: 10, theme: 'classic' }, items: [] });
    assert.deepEqual(r.tags, []);
  }
});

test('cleanDiagram: unknown keys are dropped, a pulse gets its defaults, the input is not modified', () => {
  const raw = ex();
  raw.junk = 1;
  raw.items[0].junk = 2;
  raw.items[5].cmd = { action: 'pulse', roles: ['admin'], junk: 3 };
  const copy = structuredClone(raw);
  const r = cleanDiagram(raw);
  assert.deepEqual(raw, copy);
  assert.equal('junk' in r.diagram, false);
  assert.equal('junk' in r.diagram.items[0], false);
  assert.deepEqual(r.diagram.items[5].cmd, { action: 'pulse', value: true, ms: 500, roles: ['admin'] });
});

const bad = (mutate, re) => {
  const raw = ex();
  mutate(raw);
  const r = cleanDiagram(raw);
  assert.match(r.error, re);
  assert.equal(r.diagram, undefined, 'the whole diagram is rejected, never trimmed');
  assert.equal(r.tags, undefined);
};

test('cleanDiagram: every fixed limit rejects the whole diagram and names the limit', () => {
  bad((d) => (d.junk = 'x'.repeat(300 * 1024)), /^diagram too large: \d+ KB, limit 256 KB$/);
  bad(
    (d) => (d.items = Array.from({ length: 501 }, (_, i) => ({ id: `x${i}`, type: 'text', x: 0, y: 0, text: 'a' }))),
    /^too many items: 501, limit 500$/,
  );
  bad((d) => {
    d.items[0].bind = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`p${i}`, { tag: 'A/B' }]));
  }, /^too many bindings in item t1: 9, limit 8$/);
  bad((d) => {
    d.items[0].bind.level.rules = Array.from({ length: 17 }, () => ({ op: 'ge', v: 1, set: { hide: true } }));
  }, /^too many rules in item t1 bind\.level: 17, limit 16$/);
  bad(
    (d) => (d.items[2].pts = Array.from({ length: 65 }, (_, i) => [i, i])),
    /^too many points in item l1: 65, limit 64$/,
  );
  bad((d) => {
    d.items = Array.from({ length: 70 }, (_, i) => ({
      id: `s${i}`,
      type: 'symbol',
      sym: 'core/tank',
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      bind: Object.fromEntries(Array.from({ length: 8 }, (_, j) => [`p${j}`, { tag: `D/T${i}_${j}` }])),
    }));
  }, /^too many tags: 560, limit 500$/);
  bad((d) => (d.canvas.w = 10001), /^canvas too large: 10001 × 700, limit 10000 × 10000$/);
  bad((d) => (d.canvas.h = 10001), /^canvas too large: 1200 × 10001, limit 10000 × 10000$/);
  bad((d) => (d.items[3].text = 'x'.repeat(201)), /^text too long in item x1: 201 characters, limit 200$/);
  bad((d) => (d.items[5].label = 'x'.repeat(201)), /item b1 label.*201 characters, limit 200/);
  bad((d) => (d.items[1].cmd.confirm = 'x'.repeat(201)), /item p1 cmd\.confirm.*201 characters, limit 200/);
});

test('cleanDiagram: the limits themselves are accepted (500 items, 8 bindings, 16 rules, 64 points, 500 tags, 10000 canvas, 200 chars)', () => {
  const raw = ex();
  raw.canvas.w = raw.canvas.h = 10000;
  raw.items = Array.from({ length: 500 }, (_, i) => ({
    id: `v${i}`,
    type: 'value',
    x: 0,
    y: 0,
    bind: { value: { tag: `D/T${i}` } },
  }));
  assert.equal(cleanDiagram(raw).tags.length, 500);
  const one = ex();
  one.items[0].bind = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`p${i}`, { tag: 'A/B' }]));
  one.items[0].bind.p0.rules = Array.from({ length: 16 }, () => ({ op: 'ge', v: 1, set: { hide: true } }));
  one.items[2].pts = Array.from({ length: 64 }, (_, i) => [i, i]);
  one.items[3].text = 'x'.repeat(200);
  assert.equal(cleanDiagram(one).error, undefined);
});

test('cleanDiagram (S9): a pipe `flow` is a boolean or a number scaled by k, off and span; kinds pipe, belt and signal keep it', () => {
  const raw = ex();
  const flow = { tag: 'PLC1/FT101', k: 0.1, off: 2, span: [0, 160], fmt: { dec: 0, unit: 'm³/h' } };
  raw.items[2].bind = { flow };
  raw.items.push({
    id: 'l2',
    type: 'pipe',
    kind: 'belt',
    pts: [
      [0, 0],
      [10, 0],
    ],
    bind: { flow: { tag: 'PLC1/B1' } },
  });
  raw.items.push({
    id: 'l3',
    type: 'pipe',
    kind: 'signal',
    pts: [
      [0, 0],
      [10, 0],
    ],
    bind: { flow: { tag: 'PLC1/B2' } },
  });
  const r = cleanDiagram(raw);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.diagram.items[2].bind, { flow });
  assert.deepEqual(
    r.diagram.items.slice(-2).map((i) => [i.kind, Object.keys(i.bind)]),
    [
      ['belt', ['flow']],
      ['signal', ['flow']],
    ],
  );
  assert.ok(r.tags.includes('PLC1/FT101') && r.tags.includes('PLC1/B1'), "its tags are the diagram's tags");
  bad((d) => (d.items[2].bind.flow.span = [160, 0]), /item l1 bind\.flow\.span needs min below max/);
  bad((d) => (d.items[2].bind.flow.span = [0]), /item l1 bind\.flow\.span must be \[min, max\]/);
  bad((d) => (d.items[2].bind.flow.k = '0.1'), /item l1 bind\.flow\.k must be a number/);
  bad((d) => (d.items[2].bind.flow.tag = ' '), /item l1 bind\.flow\.tag must not be empty/);
  bad((d) => (d.items[2].bind = { flow: 'PLC1/X' }), /item l1 bind\.flow must be an object/);
  bad((d) => (d.items[2].bind.speed = { tag: 'A/B' }), /item l1: a pipe binds only flow/);
  bad(
    (d) => (d.items[2].bind.flow.rules = Array.from({ length: 17 }, () => ({ set: { hide: true } }))),
    /too many rules in item l1 bind\.flow: 17, limit 16/,
  );
});

test('cleanDiagram: schema errors reject the diagram (version, ids, types, bindings, rules, commands)', () => {
  bad((d) => (d.v = 2), /diagram\.v must be 1/);
  bad((d) => (d.items = {}), /items must be a list/);
  bad((d) => (d.items[0].id = 'T1'), /id must match/);
  bad((d) => (d.items[0].id = 'a'.repeat(33)), /id must match/);
  bad((d) => (d.items[1].id = 't1'), /duplicate id t1/);
  bad((d) => (d.items[0].type = 'gauge'), /item t1: type must be one of/);
  bad((d) => (d.items[0].sym = 'tank'), /item t1: sym/);
  bad((d) => (d.items[0].x = '1'), /item t1: x must be a number/);
  bad((d) => (d.items[0].w = 0), /item t1: w must be/);
  bad((d) => (d.items[0].bind.level.tag = ''), /item t1 bind\.level\.tag/);
  bad((d) => (d.items[0].bind.level.span = [5, 5]), /item t1 bind\.level\.span/);
  bad((d) => (d.items[0].bind.level.rules[0].op = 'gte'), /item t1 bind\.level\.rules\[0\]\.op/);
  bad((d) => (d.items[0].bind.level.rules[0].set.color = '#ff0000'), /set\.color/);
  bad((d) => (d.items[0].bind.value.fmt.dec = 1.5), /fmt\.dec/);
  bad((d) => (d.items[0].bind['Bad Prop'] = { tag: 'A/B' }), /bind property/);
  bad((d) => (d.items[2].bind.speed = { tag: 'A/B' }), /item l1: a pipe binds only/);
  bad((d) => (d.items[2].pts = [[0, 0]]), /item l1: pts/);
  bad((d) => (d.items[2].kind = 'wire'), /item l1: kind/);
  bad((d) => (d.items[6].src = 'http://example.com/x.png'), /item i1: src/);
  bad((d) => (d.canvas.bg = '../x.png'), /canvas\.bg/);
  for (const v of ['media/..', 'media/a"b)', 'media/', 'media/a/b.png', 'media/plant', 'media/.png', 'media/a b.png'])
    bad((d) => (d.canvas.bg = v), /canvas\.bg must be media\/<name>/);
  for (const v of ['media/..', 'media/a"b)', 'media/a/b.png', 'media/pid'])
    bad((d) => (d.items[6].src = v), /item i1: src must be media\/<name>/);
  bad((d) => (d.canvas.theme = 'neon'), /canvas\.theme/);
  bad((d) => (d.items[1].cmd.action = 'delete'), /item p1 cmd\.action/);
  bad((d) => delete d.items[1].cmd.tag, /item p1 cmd\.tag is required for toggle/);
  bad((d) => (d.items[5].cmd.ms = 10001), /item b1 cmd\.ms/);
  bad((d) => (d.items[5].cmd = { action: 'set' }), /item b1 cmd\.value/);
  bad((d) => (d.items[5].cmd = { action: 'set', ask: 'text' }), /item b1 cmd\.ask/);
  for (const cmd of [
    { action: 'set', ask: 'number' },
    { action: 'set', ask: 'number', min: 0 },
    { action: 'set', ask: 'number', max: 9 },
    { action: 'set', ask: 'number', min: 5, max: 1 },
    { action: 'set', ask: 'number', min: 0, max: Infinity },
    { action: 'set', ask: 'number', min: '0', max: 9 },
  ])
    bad((d) => (d.items[5].cmd = cmd), /item b1 cmd\.(min|max)/);
  bad((d) => (d.items[5].cmd = { action: 'goto' }), /item b1 cmd\.page/);
  bad((d) => (d.items[3].cmd = { action: 'goto', page: 'home' }), /item x1: cmd/);
  const r = cleanDiagram('nope');
  assert.match(r.error, /must be an object/);
});

// ------------------------------------------------------------------ the node

const diagramOf = (items, extra = {}) => ({ v: 1, canvas: { w: 400, h: 300 }, items, ...extra });
const syn = (diagram, extra = {}) =>
  create('tessera-synoptic', { page: page.id, label: 'Plant', topic: 'plant', diagram, ...extra });
const stateOf = (node) => hub.widgets.get(node.id).state;
const propsOf = (node) => hub.widgets.get(node.id).def.props;
const bound = (name) => hub.tagBindings.get(name);

test('node: binds the tags of its diagram (bind and cmd), with no `tag` of its own', () => {
  const n = syn(
    diagramOf([
      { id: 'a', type: 'value', x: 0, y: 0, bind: { value: { tag: 'PLC1/Bind1' } } },
      { id: 'b', type: 'command', x: 0, y: 0, cmd: { action: 'toggle', tag: 'PLC1/Cmd1' } },
      { id: 'c', type: 'value', x: 0, y: 0, bind: { value: { tag: 'PLC1/Bind1' } } },
    ]),
    { tag: 'PLC1/Ignored' },
  );
  assert.equal(bound('PLC1/Bind1').size, 1);
  assert.equal(bound('PLC1/Cmd1').size, 1);
  assert.equal(bound('PLC1/Ignored'), undefined);
  n.emit('close');
  assert.equal(bound('PLC1/Bind1'), undefined);
  assert.equal(bound('PLC1/Cmd1'), undefined);
});

test('node: tag values go to state { tags: { name: { v } } }, merged, and per-tag quality sets and clears q', async () => {
  const n = syn(
    diagramOf([
      { id: 'a', type: 'value', x: 0, y: 0, bind: { value: { tag: 'PLC1/S1' } } },
      { id: 'b', type: 'value', x: 0, y: 0, bind: { value: { tag: 'PLC1/S2' } } },
    ]),
  );
  assert.deepEqual(stateOf(n), { tags: {} });
  await input(tags, { payload: { S1: 62.3, S2: true, Other: 1 } });
  assert.deepEqual(stateOf(n), { tags: { 'PLC1/S1': { v: 62.3 }, 'PLC1/S2': { v: true } } });
  await input(tags, { payload: { S1: 70 }, quality: 'bad' });
  assert.deepEqual(stateOf(n).tags, { 'PLC1/S1': { v: 70, q: 'bad' }, 'PLC1/S2': { v: true } });
  assert.equal('quality' in propsOf(n), false, 'no veil over the whole tile');
  await input(tags, { payload: { S1: 71 }, quality: 'good' });
  assert.deepEqual(stateOf(n).tags['PLC1/S1'], { v: 71 });
  n.emit('close');
});

test('node: a stale tag gets q "stale" and a fresh value clears it; the other tag is untouched', async () => {
  const src = create('tessera-tags', { name: 'SY', staleTimeout: 0.15 });
  const n = syn(
    diagramOf([
      { id: 'a', type: 'value', x: 0, y: 0, bind: { value: { tag: 'SY/X' } } },
      { id: 'b', type: 'value', x: 0, y: 0, bind: { value: { tag: 'SY/Y' } } },
    ]),
  );
  await input(src, { payload: { X: 1, Y: 1 } });
  await sleep(450);
  assert.deepEqual(stateOf(n).tags, { 'SY/X': { v: 1, q: 'stale' }, 'SY/Y': { v: 1, q: 'stale' } });
  await input(src, { payload: { X: 2 } });
  assert.deepEqual(stateOf(n).tags, { 'SY/X': { v: 2 }, 'SY/Y': { v: 1, q: 'stale' } });
  src.emit('close', false, () => {});
  n.emit('close');
});

test('node: a listed tag without a value is { q: "stale" } with no v, and a value fills it in', async () => {
  const src = create('tessera-tags', { name: 'LT', tagList: [{ name: 'Empty' }] });
  const n = syn(diagramOf([{ id: 'a', type: 'value', x: 0, y: 0, bind: { value: { tag: 'LT/Empty' } } }]));
  assert.deepEqual(stateOf(n).tags, { 'LT/Empty': { q: 'stale' } });
  await input(src, { payload: { Empty: 5 } });
  assert.deepEqual(stateOf(n).tags, { 'LT/Empty': { v: 5 } });
  n.emit('close');
  src.emit('close', false, () => {});
});

test('node: a value already in the table is in the state at creation; msg.payload on the wire is not data, msg.ui is', async () => {
  await input(tags, { payload: { Early: 9 } });
  const n = syn(diagramOf([{ id: 'a', type: 'value', x: 0, y: 0, bind: { value: { tag: 'PLC1/Early' } } }]));
  assert.deepEqual(stateOf(n).tags, { 'PLC1/Early': { v: 9 } });
  await input(n, { payload: 123, topic: 'PLC1/Early' });
  await input(n, { payload: { tags: { evil: { v: 1 } } } });
  assert.deepEqual(stateOf(n).tags, { 'PLC1/Early': { v: 9 } });
  await input(n, { ui: { label: 'Renamed' } });
  assert.equal(propsOf(n).label, 'Renamed');
  n.emit('close');
});

// S4 (HMI alignment): the zoom and pan controls are a per-node option, off by default (also for a node saved before it)
test('node: `zoom` is a prop, false unless the config says true, and msg.ui overrides it', async () => {
  const off = syn(diagramOf([]));
  assert.equal(propsOf(off).zoom, false);
  assert.equal(propsOf(syn(diagramOf([]), { zoom: false })).zoom, false);
  assert.equal(propsOf(syn(diagramOf([]), { zoom: 'true' })).zoom, false, 'only a real true turns it on');
  const on = syn(diagramOf([]), { zoom: true });
  assert.equal(propsOf(on).zoom, true);
  await input(off, { ui: { zoom: true } });
  assert.equal(propsOf(off).zoom, true);
  assert.equal(propsOf(off).label, 'Plant', 'the other props stay');
});

test('node: props carry the label and the diagram URL synoptic/<id>.json?v=<hash>; a new node has an empty diagram', () => {
  const a = syn(diagramOf([{ id: 'a', type: 'text', x: 0, y: 0, text: 'A' }]));
  const b = syn(diagramOf([{ id: 'a', type: 'text', x: 0, y: 0, text: 'B' }]));
  assert.match(propsOf(a).diagram, new RegExp(`^synoptic/${a.id}\\.json\\?v=[0-9a-f]{8,}$`));
  assert.equal(propsOf(a).label, 'Plant');
  assert.equal(propsOf(a).error, '');
  assert.notEqual(
    propsOf(a).diagram.split('?v=')[1],
    propsOf(b).diagram.split('?v=')[1],
    'the hash follows the content',
  );
  const empty = syn({});
  assert.match(propsOf(empty).diagram, /^synoptic\//);
  assert.equal(empty.lastStatus, undefined);
  for (const n of [a, b, empty]) n.emit('close');
});

test('node: an invalid or over-limit diagram is rejected whole: red status, the error in props, no tags, nothing served', async () => {
  const items = [{ id: 'a', type: 'value', x: 0, y: 0, bind: { value: { tag: 'PLC1/Rej' } } }];
  const n = syn(diagramOf(items, { junk: 'x'.repeat(300 * 1024) }));
  assert.equal(n.lastStatus.fill, 'red');
  assert.match(n.lastStatus.text, /^diagram too large: \d+ KB, limit 256 KB$/);
  assert.equal(propsOf(n).error, n.lastStatus.text);
  assert.equal(propsOf(n).diagram, '');
  assert.equal(bound('PLC1/Rej'), undefined);
  assert.deepEqual(stateOf(n), { tags: {} });
  assert.equal((await get(`/tessera/synoptic/${n.id}.json`)).status, 404);
  const m = syn(diagramOf([{ id: 'Bad', type: 'text', x: 0, y: 0, text: 'x' }]));
  assert.match(m.lastStatus.text, /id must match/);
  n.emit('close');
  m.emit('close');
});

test('route: GET synoptic/<id>.json serves the cleaned diagram from memory, cacheable by its hash', async () => {
  const raw = diagramOf([{ id: 'a', type: 'text', x: 0, y: 0, text: 'A', junk: 1 }]);
  const n = syn(raw);
  const url = `/tessera/${propsOf(n).diagram}`;
  const r = await get(url);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^application\/json/);
  assert.deepEqual(JSON.parse(r.body), cleanDiagram(raw).diagram);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.match(r.headers.get('cache-control'), /immutable/);
  const stale = await get(`/tessera/synoptic/${n.id}.json?v=old`);
  assert.equal(stale.status, 200);
  assert.doesNotMatch(stale.headers.get('cache-control'), /immutable/);
  n.emit('close');
  assert.equal((await get(url)).status, 404, 'a closed node is gone');
});

test('route: unknown ids, ids that fail the pattern and widgets that are not synoptics are 404', async () => {
  const other = create('tessera-status', { page: page.id, label: 'S' });
  for (const id of ['nope', other.id, '..%2Fpackage', 'a%20b', '%2e%2e', 'x'.repeat(100), 'constructor', '__proto__'])
    assert.equal((await get(`/tessera/synoptic/${id}.json`)).status, 404, id);
  other.emit('close');
});

test('admin check route: the editor validates against the same limits and reports the size', async () => {
  const [perm, handler] = adminPosts['/tessera/synoptic/check'];
  assert.equal(perm.perm, 'flows.write');
  const call = (body) => new Promise((resolve) => handler({ body }, { json: resolve }));
  const ok = await call({ diagram: ex() });
  assert.equal(ok.error, null);
  assert.equal(ok.items, 7);
  assert.equal(ok.tags, 2);
  assert.ok(ok.bytes > 1000 && ok.bytes < 262144);
  assert.match((await call({ diagram: { ...ex(), junk: 'x'.repeat(300 * 1024) } })).error, /^diagram too large/);
  assert.equal((await call({})).error, null, 'no diagram is the empty one');
  assert.match((await call({ diagram: 5 })).error, /must be an object/);
});

test('cleanDiagram: exactly 262144 bytes is accepted, 262145 is rejected with the size in KB', () => {
  const at = (n) => {
    const raw = { v: 1, junk: '' };
    raw.junk = 'x'.repeat(n - Buffer.byteLength(JSON.stringify(raw)));
    assert.equal(Buffer.byteLength(JSON.stringify(raw)), n);
    return cleanDiagram(raw);
  };
  assert.equal(at(262144).error, undefined);
  assert.equal(at(262145).error, 'diagram too large: 257 KB, limit 256 KB');
});

test('cleanDiagram: hostile __proto__ keys from JSON.parse give only the legitimate output and pollute nothing', () => {
  const legit = { v: 1, canvas: { w: 400, h: 300, grid: 10, theme: 'classic' }, items: [] };
  const item = '{"id":"a","type":"value","x":0,"y":0,"bind":{"value":{"tag":"A/B","__proto__":{"polluted":1}}}';
  const hostile = [
    '{"v":1,"canvas":{"w":400,"h":300,"__proto__":{"polluted":1}},"items":[],"__proto__":{"polluted":1}}',
    `{"v":1,"canvas":{"w":400,"h":300},"items":[${item},"__proto__":{"polluted":1}}]}`,
    '{"v":1,"canvas":{"w":400,"h":300},"items":[{"id":"a","type":"command","x":0,"y":0,"cmd":{"action":"pulse","__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}}}}]}',
  ];
  const r0 = cleanDiagram(JSON.parse(hostile[0]));
  assert.deepEqual(r0.diagram, legit);
  const r1 = cleanDiagram(JSON.parse(hostile[1]));
  assert.deepEqual(r1.diagram.items[0].bind, { value: { tag: 'A/B' } });
  const r2 = cleanDiagram(JSON.parse(hostile[2]));
  assert.deepEqual(r2.diagram.items[0].cmd, { action: 'pulse', value: true, ms: 500 });
  // a __proto__ bind property is not a valid name: the whole diagram is rejected
  const r3 = cleanDiagram(
    JSON.parse(
      `{"v":1,"items":[{"id":"a","type":"symbol","sym":"core/tank","x":0,"y":0,"w":1,"h":1,"bind":{"__proto__":{"tag":"A/B"}}}]}`,
    ),
  );
  assert.match(r3.error, /bind property "__proto__" is not a valid name/);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
});

test('node: a diagram near the 256 KB limit works end to end (size reported on stdout)', async () => {
  const sym = (i) => ({
    id: `s${i}`,
    type: 'symbol',
    sym: 'core/tank',
    x: 0,
    y: 0,
    w: 10,
    h: 10,
    bind: Object.fromEntries(
      Array.from({ length: 8 }, (_, j) => [
        `p${j}`,
        {
          tag: `PLC1/Big${i}_${j}`,
          rules: Array.from({ length: 16 }, () => ({ op: 'ge', v: 90, set: { color: 'alarm-1', blink: true } })),
        },
      ]),
    ),
  });
  const items = [];
  let raw = diagramOf(items);
  const bytes = (d) => Buffer.byteLength(JSON.stringify(d));
  while (bytes({ ...raw, items: [...items, sym(items.length)] }) <= 262144) items.push(sym(items.length));
  raw = diagramOf(items);
  console.log(
    `# near-limit diagram: ${items.length} items, ${bytes(raw)} bytes (${(bytes(raw) / 1024).toFixed(1)} KB)`,
  );
  assert.ok(bytes(raw) > 240 * 1024 && bytes(raw) <= 262144);
  const n = syn(raw);
  assert.equal(n.lastStatus, undefined);
  assert.equal(JSON.parse((await get(`/tessera/${propsOf(n).diagram}`)).body).items.length, items.length);
  assert.equal(JSON.stringify({ id: n.id, diagram: raw }).length < 262144 + 100, true);
  n.emit('close');
  const over = syn(diagramOf([...items, sym(items.length)]));
  assert.match(over.lastStatus.text, /^diagram too large: \d+ KB, limit 256 KB$/);
  over.emit('close');
});

// ------------------------------------------------------------------ commands

const CMDS = diagramOf([
  { id: 'set1', type: 'command', x: 0, y: 0, label: 'Auto', cmd: { action: 'set', value: 'auto' } },
  { id: 'ask1', type: 'command', x: 0, y: 0, label: 'SP', cmd: { action: 'set', ask: 'number', min: 10, max: 90 } },
  {
    id: 'tog1',
    type: 'symbol',
    sym: 'core/pump',
    x: 0,
    y: 0,
    w: 60,
    h: 60,
    cmd: { action: 'toggle', tag: 'PLC1/CmdTog' },
  },
  {
    id: 'pul1',
    type: 'command',
    x: 0,
    y: 0,
    label: 'Start',
    cmd: { action: 'pulse', value: true, ms: 40, roles: ['admin'] },
  },
  { id: 'pul2', type: 'command', x: 0, y: 0, label: 'Off pulse', cmd: { action: 'pulse', value: false, ms: 40 } },
  { id: 'go1', type: 'command', x: 0, y: 0, label: 'Go', cmd: { action: 'goto', page: 'overview' } },
  { id: 'nocmd', type: 'symbol', sym: 'core/tank', x: 0, y: 0, w: 80, h: 120 },
]);
const command = (n, value, client = 'c1') => hub.widgets.get(n.id).onEvent('command', value, client);

test('command set: the fixed value comes from the stored diagram, never from the browser; output carries topic and _client', () => {
  const n = syn(CMDS);
  command(n, { item: 'set1', value: 'evil' });
  assert.deepEqual(n.sent, [
    { payload: { item: 'set1', action: 'set', value: 'auto' }, topic: 'plant', _client: { id: 'c1' } },
  ]);
  n.emit('close');
});

test('command set with ask: "number": the typed value is validated against min/max', () => {
  const n = syn(CMDS);
  command(n, { item: 'ask1', value: 42 }, 'c7');
  command(n, { item: 'ask1', value: '15.5' }, 'c7');
  command(n, { item: 'ask1', value: 10 }, 'c7');
  command(n, { item: 'ask1', value: 90 }, 'c7');
  assert.deepEqual(
    n.sent.map((m) => [m.payload.value, m._client.id]),
    [
      [42, 'c7'],
      [15.5, 'c7'],
      [10, 'c7'],
      [90, 'c7'],
    ],
  );
  n.sent.length = 0;
  for (const value of [9.99, 90.01, 'x', '', null, undefined, true, NaN, Infinity, {}, [], '12abc'])
    command(n, { item: 'ask1', value });
  command(n, { item: 'ask1' });
  assert.deepEqual(n.sent, [], 'rejected values produce no output');
  n.emit('close');
});

test('cleanDiagram: ask "number" with min = max is accepted and keeps its bounds', () => {
  const raw = ex();
  raw.items[5].cmd = { action: 'set', ask: 'number', min: 3, max: 3 };
  assert.deepEqual(cleanDiagram(raw).diagram.items[5].cmd, { action: 'set', ask: 'number', min: 3, max: 3 });
});

test('command toggle: !x of the server tag; no data, bad or stale are rejected (no blind toggle)', async () => {
  const src = create('tessera-tags', { name: 'TG', staleTimeout: 0.15 });
  const n = syn(
    diagramOf([
      {
        id: 'tog',
        type: 'symbol',
        sym: 'core/pump',
        x: 0,
        y: 0,
        w: 60,
        h: 60,
        cmd: { action: 'toggle', tag: 'TG/Run' },
      },
      {
        id: 'ghost',
        type: 'symbol',
        sym: 'core/pump',
        x: 0,
        y: 0,
        w: 60,
        h: 60,
        cmd: { action: 'toggle', tag: 'TG/Ghost' },
      },
    ]),
  );
  command(n, { item: 'tog' });
  command(n, { item: 'ghost' });
  assert.deepEqual(n.sent, [], 'no data yet');
  await input(src, { payload: { Run: false } });
  command(n, { item: 'tog' });
  assert.deepEqual(n.sent.pop().payload, { item: 'tog', action: 'toggle', value: true });
  await input(src, { payload: { Run: true } });
  command(n, { item: 'tog' });
  assert.equal(n.sent.pop().payload.value, false);
  await input(src, { payload: { Run: true }, quality: 'bad' });
  command(n, { item: 'tog', value: false });
  assert.deepEqual(n.sent, [], 'bad quality');
  await input(src, { payload: { Run: true } });
  await sleep(450);
  command(n, { item: 'tog' });
  assert.deepEqual(n.sent, [], 'stale');
  await input(src, { payload: { Run: true } });
  command(n, { item: 'tog' });
  assert.equal(n.sent.length, 1, 'fresh again');
  src.emit('close', false, () => {});
  n.emit('close');
});

test('command pulse: both edges (value, then !value after ms), each to the sender; a false pulse ends true', async () => {
  const n = syn(CMDS);
  command(n, { item: 'pul1' }, 'c3');
  assert.deepEqual(
    n.sent.map((m) => m.payload),
    [{ item: 'pul1', action: 'pulse', value: true }],
  );
  await sleep(150);
  assert.deepEqual(
    n.sent.map((m) => [m.payload.value, m._client.id, m.topic]),
    [
      [true, 'c3', 'plant'],
      [false, 'c3', 'plant'],
    ],
  );
  n.sent.length = 0;
  command(n, { item: 'pul2' });
  await sleep(150);
  assert.deepEqual(
    n.sent.map((m) => m.payload.value),
    [false, true],
  );
  n.emit('close');
});

test('command pulse: a new pulse of the same item while one is pending is ignored (warn); other items and later pulses work', async () => {
  const n = syn(CMDS);
  command(n, { item: 'pul1' }, 'c1');
  command(n, { item: 'pul1' }, 'c2');
  command(n, { item: 'pul2' }, 'c1'); // another item is independent
  assert.equal(n.warnings.length, 1);
  assert.match(n.warnings[0], /command refused \(pulse already running\): pul1/);
  await sleep(150);
  assert.deepEqual(
    n.sent.map((m) => [m.payload.item, m.payload.value, m._client.id]),
    [
      ['pul1', true, 'c1'],
      ['pul2', false, 'c1'],
      ['pul1', false, 'c1'],
      ['pul2', true, 'c1'],
    ],
  );
  n.sent.length = 0;
  command(n, { item: 'pul1' }); // the edge was sent: free again
  assert.equal(n.sent.length, 1);
  n.emit('close');
});

test('command pulse: close and a new node with the same id mid-pulse cancels the old second edge', async () => {
  const a = syn(CMDS, { id: 'samepulse' });
  command(a, { item: 'pul1' });
  a.emit('close');
  const b = syn(CMDS, { id: 'samepulse' });
  await sleep(150);
  assert.equal(a.sent.length, 1, 'only the first edge was sent');
  assert.equal(b.sent.length, 0, 'the new node sends nothing it did not ask for');
  b.emit('close');
});

test('command pulse: closing the node cancels the pending second edge', async () => {
  const n = syn(CMDS);
  command(n, { item: 'pul1' });
  n.emit('close');
  await sleep(150);
  assert.equal(n.sent.length, 1, 'only the first edge was sent');
});

test('command goto and rejections: no output (goto is browser-only; unknown item, item without cmd, bad shapes)', () => {
  const n = syn(CMDS);
  command(n, { item: 'go1' });
  command(n, { item: 'nocmd' });
  command(n, { item: 'missing' });
  command(n, { item: 'constructor' });
  command(n, { item: '__proto__' });
  for (const value of [null, undefined, 5, 'set1', [], {}, { item: 5 }, { item: { id: 'set1' } }]) command(n, value);
  hub.widgets.get(n.id).onEvent('click', { item: 'set1' }, 'c1'); // not the command event
  assert.deepEqual(n.sent, []);
  n.emit('close');
});

test('command: an invalid diagram has no commands; roles in cmd are ignored (reserved for #84)', () => {
  const n = syn(diagramOf([{ id: 'a', type: 'text', x: 0, y: 0, text: 'x'.repeat(201) }]));
  command(n, { item: 'a' });
  assert.deepEqual(n.sent, []);
  const m = syn(CMDS);
  command(m, { item: 'pul1' }); // has roles: ['admin'] and the sender has none
  assert.equal(m.sent.length, 1);
  n.emit('close');
  m.emit('close');
});

test('command over the WebSocket: init carries the props and state, an event produces the output for that client', async () => {
  const n = syn(CMDS);
  const ws = new WebSocket(`${base.replace('http', 'ws')}/tessera/ws`);
  const init = await new Promise((resolve, reject) => {
    ws.once('message', (m) => resolve(JSON.parse(m)));
    ws.once('error', reject);
  });
  const w = init.widgets.find((x) => x.id === n.id);
  assert.equal(w.type, 'synoptic');
  assert.match(w.props.diagram, /^synoptic\/.*\.json\?v=/);
  assert.deepEqual(w.state, { tags: {} });
  assert.equal('items' in w.props, false);
  ws.send(JSON.stringify({ t: 'event', id: n.id, event: 'command', value: { item: 'set1' } }));
  for (let i = 0; i < 50 && !n.sent.length; i++) await sleep(10);
  assert.deepEqual(n.sent, [
    { payload: { item: 'set1', action: 'set', value: 'auto' }, topic: 'plant', _client: { id: init.clientId } },
  ]);
  ws.close();
  n.emit('close');
});

// #113 T1c (S10): `manual` and `locked` are bindings any symbol may have (they set `is-manual` / `is-locked`, which the
// signature chunk draws); nothing else changes in the schema, and other item types still bind only their fixed property.
test('cleanDiagram: a symbol may bind manual and locked; a pipe, value, text or command may not', () => {
  const sym = { id: 'p', type: 'symbol', sym: 'core/pump', x: 0, y: 0, w: 80, h: 90 };
  const bind = { manual: { tag: 'PLC/Man' }, locked: { tag: 'PLC/Lock' } };
  const ok = cleanDiagram({ v: 1, items: [{ ...sym, bind }] });
  assert.equal(ok.error, undefined);
  assert.deepEqual(ok.diagram.items[0].bind, bind);
  assert.deepEqual(ok.tags.sort(), ['PLC/Lock', 'PLC/Man']);
  const pipe = {
    id: 'l',
    type: 'pipe',
    pts: [
      [0, 0],
      [10, 0],
    ],
    bind: { manual: { tag: 'PLC/Man' } },
  };
  assert.match(cleanDiagram({ v: 1, items: [pipe] }).error, /a pipe binds only flow/);
  const cmd = { id: 'b', type: 'command', x: 0, y: 0, bind: { locked: { tag: 'PLC/Lock' } } };
  assert.match(cleanDiagram({ v: 1, items: [cmd] }).error, /a command has no bindings/);
});

test('cleanDiagram (#114): a symbol may carry flip "h", "v" or "hv"; anything else rejects the diagram, other items drop it', () => {
  const sym = { id: 'p', type: 'symbol', sym: 'core/pump', x: 0, y: 0, w: 80, h: 90 };
  assert.equal('flip' in cleanDiagram({ v: 1, items: [sym] }).diagram.items[0], false, 'optional: absent stays absent');
  for (const flip of ['h', 'v', 'hv']) {
    const r = cleanDiagram({ v: 1, items: [{ ...sym, flip }] });
    assert.equal(r.error, undefined);
    assert.equal(r.diagram.items[0].flip, flip);
  }
  for (const flip of ['', 'vh', 'H', 'x', true, 1, null, ['h'], {}])
    assert.match(cleanDiagram({ v: 1, items: [{ ...sym, flip }] }).error, /item p: flip must be one of h, v, hv/);
  const text = { id: 't', type: 'text', x: 0, y: 0, text: 'a', flip: 'h' };
  assert.equal('flip' in cleanDiagram({ v: 1, items: [text] }).diagram.items[0], false);
});

test('cleanDiagram (#114): a pipe may carry pin true or false; anything else rejects the diagram, other items drop it', () => {
  const pts = [
    [0, 0],
    [10, 0],
  ];
  const pipe = { id: 'l', type: 'pipe', pts };
  assert.equal('pin' in cleanDiagram({ v: 1, items: [pipe] }).diagram.items[0], false, 'optional: absent stays absent');
  for (const pin of [true, false]) {
    const r = cleanDiagram({ v: 1, items: [{ ...pipe, pin }] });
    assert.equal(r.error, undefined);
    assert.deepEqual(r.diagram.items[0], { id: 'l', type: 'pipe', kind: 'pipe', pts, pin });
  }
  for (const pin of ['true', 1, 0, null, [], {}])
    assert.match(cleanDiagram({ v: 1, items: [{ ...pipe, pin }] }).error, /item l: pin must be true or false/);
  const sym = { id: 'p', type: 'symbol', sym: 'core/pump', x: 0, y: 0, w: 8, h: 9, pin: true };
  assert.equal('pin' in cleanDiagram({ v: 1, items: [sym] }).diagram.items[0], false);
});

// ------------------------------------------------------------------ #115: an image item with `parts` (an imported SVG)
// S6–S9: `parts: { "<element id of the SVG>": { bind, cmd } }`, the same bindings and commands as symbols, validated by the
// same schema; the runtime keeps only the ids the sanitised media file really has and resolves a part's click from the
// stored diagram, never from the browser.

const IMG = (extra = {}) => ({ id: 'img', type: 'image', src: 'media/pid.svg', x: 0, y: 0, w: 300, h: 200, ...extra });
const PARTS = {
  'tank-body': { bind: { fill: { tag: 'PLC1/Level', rules: [{ op: 'ge', v: 90, set: { color: 'alarm' } }] } } },
  'valve.1': {
    bind: { show: { tag: 'PLC1/Open' }, rotate: { tag: 'PLC1/Angle', span: [0, 90] } },
    cmd: { action: 'toggle', tag: 'PLC1/Open', confirm: 'Move the valve?' },
  },
  label_1: { bind: { text: { tag: 'PLC1/Label', fmt: { unit: '%' } }, level: { tag: 'PLC1/Level', span: [0, 100] } } },
};

test('cleanDiagram (#115 S6): an image may carry parts with symbol-style bindings and commands; tags are counted', () => {
  const r = cleanDiagram({ v: 1, items: [IMG({ parts: structuredClone(PARTS) })] });
  assert.equal(r.error, undefined);
  assert.deepEqual(r.diagram.items[0].parts, PARTS);
  assert.deepEqual(r.tags.sort(), ['PLC1/Angle', 'PLC1/Label', 'PLC1/Level', 'PLC1/Open']);
  // without parts the item is what it always was
  assert.deepEqual(cleanDiagram({ v: 1, items: [IMG()] }).diagram.items[0], IMG());
  assert.deepEqual(
    cleanDiagram({ v: 1, items: [IMG({ parts: {} })] }).diagram.items[0],
    IMG(),
    'no parts is not stored',
  );
  // a part with nothing in it is not stored either; unknown keys are dropped, the input is not modified
  const raw = { v: 1, items: [IMG({ parts: { a: { junk: 1 }, b: { bind: { fill: { tag: 'A/B' } }, junk: 2 } } })] };
  const copy = structuredClone(raw);
  assert.deepEqual(cleanDiagram(raw).diagram.items[0].parts, { b: { bind: { fill: { tag: 'A/B' } } } });
  assert.deepEqual(raw, copy);
});

test('cleanDiagram (#115 S7): part ids, properties, bindings and commands are validated; the whole diagram is rejected', () => {
  const one = (part, id = 'a') => cleanDiagram({ v: 1, items: [IMG({ parts: { [id]: part } })] });
  for (const id of ['', '1a', 'a b', 'a"b', 'a<b', 'a#b', 'a:b', 'x'.repeat(65), '__proto__'])
    assert.match(one({ bind: { fill: { tag: 'A/B' } } }, id).error, /item img: part id/, JSON.stringify(id));
  for (const id of ['a', 'A1', '_x31_', 'path1234', 'g-4', 'tank.body', 'x'.repeat(64)])
    assert.equal(one({ bind: { fill: { tag: 'A/B' } } }, id).error, undefined, id);
  for (const p of ['colour', 'Fill', 'value', 'running', 'flow', '__proto__'])
    assert.match(
      one({ bind: { [p]: { tag: 'A/B' } } }).error,
      /item img: part a binds only fill, stroke, show, text, rotate, level/,
    );
  for (const p of ['fill', 'stroke', 'show', 'text', 'rotate', 'level'])
    assert.equal(one({ bind: { [p]: { tag: 'A/B' } } }).error, undefined, p);
  assert.match(one({ bind: { fill: { tag: '' } } }).error, /item img part a bind\.fill\.tag/);
  assert.match(one({ bind: { level: { tag: 'A/B', span: [5, 5] } } }).error, /bind\.level\.span/);
  assert.match(one({ bind: { fill: { tag: 'A/B', rules: [{ op: 'gte', v: 1, set: {} }] } } }).error, /rules\[0\]\.op/);
  assert.match(one({ bind: { fill: { tag: 'A/B', rules: [{ set: { color: '#f00' } }] } } }).error, /set\.color/);
  assert.match(one({ cmd: { action: 'toggle' } }).error, /item img part a cmd\.tag is required for toggle/);
  assert.match(one({ cmd: { action: 'explode' } }).error, /part a cmd\.action/);
  assert.match(one('x').error, /item img: part a must be an object/);
  assert.match(one(null).error, /item img: part a must be an object/);
  assert.match(cleanDiagram({ v: 1, items: [IMG({ parts: [] })] }).error, /item img: parts must be an object/);
  assert.match(cleanDiagram({ v: 1, items: [IMG({ parts: 'a' })] }).error, /item img: parts must be an object/);
  const nine = Object.fromEntries(
    ['fill', 'stroke', 'show', 'text', 'rotate', 'level'].map((p) => [p, { tag: 'A/B' }]),
  );
  assert.equal(one({ bind: nine }).error, undefined);
  // a command with the same rules as a symbol's: the number to ask for needs its bounds
  assert.match(one({ cmd: { action: 'set', ask: 'number' } }).error, /cmd\.min must be a number/);
});

test('cleanDiagram (#115 S6): parts are only for SVG images; the item keeps its own rules', () => {
  assert.match(
    cleanDiagram({ v: 1, items: [IMG({ src: 'media/photo.png', parts: { a: { bind: { fill: { tag: 'A/B' } } } } })] })
      .error,
    /item img: parts are only for SVG images/,
  );
  assert.equal(
    cleanDiagram({ v: 1, items: [IMG({ src: 'media/PID.SVG', parts: { a: { cmd: { action: 'pulse' } } } })] }).error,
    undefined,
  );
  // other item types do not carry parts: dropped like any unknown key
  const text = { id: 't', type: 'text', x: 0, y: 0, text: 'a', parts: { a: { bind: { fill: { tag: 'A/B' } } } } };
  assert.equal('parts' in cleanDiagram({ v: 1, items: [text] }).diagram.items[0], false);
  // preserve: the image itself still binds nothing and has no command or click
  assert.match(
    cleanDiagram({ v: 1, items: [IMG({ bind: { fill: { tag: 'A/B' } } })] }).error,
    /a image has no bindings/,
  );
  assert.match(
    cleanDiagram({ v: 1, items: [IMG({ cmd: { action: 'pulse' } })] }).error,
    /cmd is only for symbols and commands/,
  );
  assert.match(cleanDiagram({ v: 1, items: [IMG({ click: 'faceplate' })] }).error, /click is only for symbols/);
});

test('cleanDiagram (#115): parts count toward the item limit and their tags toward the tag limit', () => {
  const parts = (n, tag = (i) => `A/T${i}`) =>
    Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, { bind: { fill: { tag: tag(i) } } }]));
  assert.equal(
    cleanDiagram({ v: 1, items: [IMG({ parts: parts(499) })] }).error,
    undefined,
    '1 item + 499 parts = 500',
  );
  assert.match(
    cleanDiagram({ v: 1, items: [IMG({ parts: parts(500) })] }).error,
    /^too many items: 501, limit 500 \(each part of an image counts as an item\)$/,
  );
  assert.match(
    cleanDiagram({
      v: 1,
      items: [IMG(), ...Array.from({ length: 499 }, (_, i) => ({ id: `t${i}`, type: 'text', x: 0, y: 0, text: 'a' }))],
    }).error ?? '',
    /^$/,
    'items alone: 500 is fine',
  );
  assert.match(
    cleanDiagram({
      v: 1,
      items: [IMG({ parts: parts(250) }), IMG({ id: 'img2', parts: parts(250, (i) => `B/T${i}`) })],
    }).error,
    /too many items: 502, limit 500/,
  );
  // the same limits as everything else: the diagram size and a part's rules
  assert.match(
    cleanDiagram({
      v: 1,
      items: [
        IMG({
          parts: {
            a: {
              bind: {
                fill: {
                  tag: 'A/B',
                  rules: Array.from({ length: 17 }, () => ({ op: 'ge', v: 1, set: { hide: true } })),
                },
              },
            },
          },
        }),
      ],
    }).error,
    /^too many rules in item img part a bind\.fill: 17, limit 16$/,
  );
});

test('cleanDiagram (#115): partIds keeps only the parts the SVG has, reports the others and does not count their tags', () => {
  const raw = {
    v: 1,
    items: [IMG({ parts: { ...structuredClone(PARTS), ghost: { bind: { fill: { tag: 'PLC1/Ghost' } } } } })],
  };
  const calls = [];
  const r = cleanDiagram(raw, {
    partIds: (src) => (calls.push(src), new Set(['tank-body', 'valve.1', 'label_1', 'unbound'])),
  });
  assert.deepEqual(calls, ['media/pid.svg']);
  assert.deepEqual(Object.keys(r.diagram.items[0].parts), ['tank-body', 'valve.1', 'label_1']);
  assert.deepEqual(r.dropped, [{ item: 'img', part: 'ghost' }]);
  assert.equal(r.tags.includes('PLC1/Ghost'), false);
  // the file is missing or unreadable (an empty set): every part goes, the image stays
  const none = cleanDiagram(raw, { partIds: () => new Set() });
  assert.equal('parts' in none.diagram.items[0], false);
  assert.equal(none.dropped.length, 4);
  assert.deepEqual(none.tags, []);
  // nothing dropped: no `dropped` key; no option: no filtering (the editor's own validation)
  assert.equal('dropped' in cleanDiagram(ex(), { partIds: () => new Set() }), false);
  assert.equal('dropped' in cleanDiagram(raw), false);
  assert.equal(Object.keys(cleanDiagram(raw).diagram.items[0].parts).length, 4);
});

test('cleanDiagram (#115): hostile __proto__ in parts pollutes nothing', () => {
  const r = cleanDiagram(
    JSON.parse(
      `{"v":1,"items":[{"id":"i","type":"image","src":"media/a.svg","x":0,"y":0,"w":1,"h":1,"parts":{"__proto__":{"bind":{"fill":{"tag":"A/B"}}}}}]}`,
    ),
  );
  assert.match(r.error, /part id/);
  const ok = cleanDiagram(
    JSON.parse(
      `{"v":1,"items":[{"id":"i","type":"image","src":"media/a.svg","x":0,"y":0,"w":1,"h":1,"parts":{"a":{"bind":{"fill":{"tag":"A/B","__proto__":{"polluted":1}}},"__proto__":{"polluted":1}}}}]}`,
    ),
  );
  assert.deepEqual(ok.diagram.items[0].parts, { a: { bind: { fill: { tag: 'A/B' } } } });
  assert.equal({}.polluted, undefined);
});

// the runtime: a sanitised file in the media store, a node with parts bound to it
const fs = require('node:fs');
const os = require('node:os');
const pathMod = require('node:path');
const { sanitizeSvg } = require('../nodes/lib/svg-sanitize');
let userDir;
function putSvg(name, svg) {
  userDir ??= fs.mkdtempSync(pathMod.join(os.tmpdir(), 'tessera-parts-'));
  RED.settings.userDir = userDir;
  fs.mkdirSync(pathMod.join(userDir, 'tessera-media'), { recursive: true });
  fs.writeFileSync(pathMod.join(userDir, 'tessera-media', name), sanitizeSvg(svg));
}
after(() => userDir && fs.rmSync(userDir, { recursive: true, force: true }));
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g id="tank-body"><rect id="r1" width="5" height="5"/></g><path id="valve.1" d="M0 0"/><text id="label_1">x</text></svg>';
const withParts = (extra) => ({ ...PARTS, ...extra });

test('node (#115 S6/S9): parts whose id is not in the sanitised media file are dropped, with a warning; their tags are not bound', () => {
  putSvg('pid.svg', SVG);
  const n = syn(diagramOf([IMG({ parts: withParts({ ghost: { bind: { fill: { tag: 'PLC1/Ghost' } } } }) })]));
  const served = hub.widgets.get(n.id).synoptic;
  assert.deepEqual(Object.keys(JSON.parse(served.json).items[0].parts), ['tank-body', 'valve.1', 'label_1']);
  assert.equal(bound('PLC1/Ghost'), undefined);
  assert.ok(bound('PLC1/Level'));
  assert.equal(n.warnings.length, 1);
  assert.match(n.warnings[0], /image img: parts dropped, no element with that id in media\/pid\.svg: ghost$/);
  assert.equal(n.lastStatus, undefined, 'a dropped part is a warning, not an error status');
  n.emit('close');
});

test('node (#115): the file is missing (not uploaded yet): the image is served with no parts', () => {
  const n = syn(diagramOf([IMG({ src: 'media/missing.svg', parts: PARTS })]));
  const d = JSON.parse(hub.widgets.get(n.id).synoptic.json);
  assert.equal('parts' in d.items[0], false);
  assert.match(n.warnings[0], /missing\.svg/);
  n.emit('close');
});

test('node (#115): a diagram with no parts reads no file and is served exactly as before', () => {
  const n = syn(diagramOf([IMG()]));
  assert.equal(n.warnings, undefined);
  assert.deepEqual(JSON.parse(hub.widgets.get(n.id).synoptic.json).items[0], IMG());
  n.emit('close');
});

test('command on a part (#115 S7): the stored command is sent, with the item and the part; nothing comes from the browser', async () => {
  putSvg('pid.svg', SVG);
  await input(tags, { payload: { Open: true } });
  const n = syn(diagramOf([IMG({ parts: PARTS })]));
  command(n, { item: 'img/valve.1', value: 'evil', action: 'set', part: 'tank-body' }, 'c9');
  assert.deepEqual(n.sent, [
    {
      payload: { item: 'img', part: 'valve.1', action: 'toggle', value: false },
      topic: 'plant',
      _client: { id: 'c9' },
    },
  ]);
  n.emit('close');
});

test('command on a part (#115): unknown part, part without a command, inherited names and a missing part are refused', () => {
  putSvg('pid.svg', SVG);
  const n = syn(diagramOf([IMG({ parts: PARTS })]));
  for (const part of ['ghost', 'tank-body', 'constructor', '__proto__', 'toString', '', 'valve.1/x', 'valve.1/'])
    command(n, { item: `img/${part}` });
  command(n, { item: '/valve.1' });
  command(n, { item: 'nope/valve.1' });
  command(n, { item: 'img' }); // the image itself has no command
  assert.deepEqual(n.sent, []);
  assert.equal(n.warnings.length, 11);
  assert.match(n.warnings[0], /command refused \(unknown part\): img\/ghost/);
  assert.match(n.warnings[1], /command refused \(the part has no command\): img\/tank-body/);
  assert.match(n.warnings[9], /command refused \(unknown item\): nope\/valve\.1/);
  assert.match(n.warnings[10], /command refused \(the item has no command\): img$/);
  n.emit('close');
});

test('command on a part (#115): a part dropped because the SVG has no such id cannot be commanded', () => {
  putSvg('pid.svg', SVG);
  const n = syn(diagramOf([IMG({ parts: withParts({ ghost: { cmd: { action: 'pulse', ms: 10 } } }) })]));
  command(n, { item: 'img', part: 'ghost' });
  assert.deepEqual(n.sent, []);
  n.emit('close');
});

test('command (#115 preserve): symbols and command buttons work as before; a `/` in the name of one is refused', () => {
  const n = syn(CMDS);
  command(n, { item: 'set1', part: 'x', value: 'evil' });
  assert.equal(n.sent.length, 1);
  assert.deepEqual(n.sent[0].payload, { item: 'set1', action: 'set', value: 'auto' });
  command(n, { item: 'set1/x' });
  command(n, { item: 'tog1/x' });
  assert.equal(n.sent.length, 1);
  n.emit('close');
});
