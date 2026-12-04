'use strict';
// Several tags per widget (#112 T1): defineWidget's `tags(config)` and per-tag `quality()`.
// Same fake RED setup as tags.test.js. Run with `npm test`.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');

const types = {};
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

const calls = {}; // widget id -> { inputs: [msg], quality: [[name, q]] }
const rec = (w) => (calls[w.node.id] ||= { inputs: [], quality: [] });
let page, tags;

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  // a widget with several tags and per-tag quality, and one with tags() but no quality()
  const { defineWidget } = require('../nodes/lib/hub')(fakeRED());
  defineWidget('tessera-multi', {
    props: () => ({}),
    initial: () => ({ tags: {} }),
    tags: (config) => config.names,
    input(msg, w) {
      rec(w).inputs.push({ payload: msg.payload, topic: msg.topic });
      w.setState({ tags: { ...w.state.tags, [msg.topic]: msg.payload } }, msg);
    },
    quality: (w, name, q) => rec(w).quality.push([name, q]),
  });
  defineWidget('tessera-multi-throwq', {
    props: () => ({}),
    initial: () => null,
    tags: (config) => config.names,
    input: () => {},
    quality() {
      throw new Error('bad quality()');
    },
  });
  defineWidget('tessera-multi-throwtags', {
    props: () => ({}),
    initial: () => null,
    tags() {
      throw new Error('bad tags()');
    },
    input: () => {},
  });
  defineWidget('tessera-multi-nq', {
    props: () => ({}),
    initial: () => ({ tags: {} }),
    tags: (config) => config.names,
    input: (msg, w) => rec(w).inputs.push({ payload: msg.payload, topic: msg.topic }),
  });
  hubRef = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  create('tessera-base', { title: 'Test', path: 'tessera', nav: 'sidebar' });
  page = create('tessera-page', { title: 'Home', path: 'home' });
  tags = create('tessera-tags', { name: 'PLC1' });
});

after(async () => {
  await new Promise((r) => server.close(r));
});

const multi = (names, type = 'tessera-multi') => create(type, { page: page.id, names });
const propsOf = (id) => hubRef.widgets.get(id).def.props;
const bound = (name) => hubRef.tagBindings.get(name);

test('multi-tag: every listed tag reaches input() as { payload, topic: name }, and only the listed ones', async () => {
  const w = multi(['PLC1/A', 'PLC1/B']);
  await input(tags, { payload: { A: 1, B: 'x', C: 3 } });
  assert.deepEqual(
    calls[w.id].inputs.sort((a, b) => a.topic.localeCompare(b.topic)),
    [
      { payload: 1, topic: 'PLC1/A' },
      { payload: 'x', topic: 'PLC1/B' },
    ],
  );
  assert.deepEqual(hubRef.widgets.get(w.id).state, { tags: { 'PLC1/A': 1, 'PLC1/B': 'x' } });
});

test('multi-tag: values already in the table are fed at creation; names are trimmed, duplicates and junk ignored', async () => {
  await input(tags, { payload: { D: 4 } });
  const w = multi([' PLC1/D ', 'PLC1/D', '', 7, null, 'PLC1/Unknown']);
  assert.deepEqual(calls[w.id].inputs, [{ payload: 4, topic: 'PLC1/D' }]);
  await input(tags, { payload: { D: 5 } });
  assert.equal(calls[w.id].inputs.length, 2); // a duplicate name does not feed twice
  assert.equal(bound(7), undefined);
  assert.equal(bound(''), undefined);
});

test('multi-tag: a missing or non-array tags() result binds nothing and does not throw', () => {
  const a = multi(undefined);
  const b = multi('PLC1/A');
  assert.deepEqual(calls[a.id], undefined);
  assert.deepEqual(calls[b.id], undefined);
});

test('multi-tag: quality goes to quality(w, name, q) per tag, never to props.quality', async () => {
  const w = multi(['PLC1/Q1', 'PLC1/Q2']);
  await input(tags, { payload: { Q1: 1, Q2: 2 } });
  await input(tags, { payload: { Q1: 1 }, quality: 'bad' });
  assert.deepEqual(calls[w.id].quality, [['PLC1/Q1', 'bad']]);
  await input(tags, { payload: { Q1: 1 }, quality: 'good' });
  assert.deepEqual(calls[w.id].quality, [
    ['PLC1/Q1', 'bad'],
    ['PLC1/Q1', null],
  ]);
  assert.equal('quality' in propsOf(w.id), false);
});

test('multi-tag: a stale tag calls quality(w, name, "stale"), a fresh value clears it; the other tag is untouched', async () => {
  const name = 'MS';
  const src = create('tessera-tags', { name, staleTimeout: 0.15 });
  const w = multi([`${name}/X`, `${name}/Y`]);
  await input(src, { payload: { X: 1, Y: 1 } });
  await sleep(450);
  assert.deepEqual(calls[w.id].quality.sort(), [
    [`${name}/X`, 'stale'],
    [`${name}/Y`, 'stale'],
  ]);
  await input(src, { payload: { X: 2 } });
  assert.deepEqual(calls[w.id].quality.filter(([n]) => n === `${name}/X`).pop(), [`${name}/X`, null]);
  assert.equal(calls[w.id].quality.filter(([n]) => n === `${name}/Y`).length, 1);
  assert.equal('quality' in propsOf(w.id), false);
  src.emit('close', false, () => {});
});

test('multi-tag: a tag already bad or stale at creation calls quality() once; a good one does not', async () => {
  await input(tags, { payload: { Dead: 1 }, quality: 'bad' });
  await input(tags, { payload: { Fine: 1 } });
  const w = multi(['PLC1/Dead', 'PLC1/Fine']);
  assert.deepEqual(calls[w.id].quality, [['PLC1/Dead', 'bad']]);
  assert.equal('quality' in propsOf(w.id), false);
});

test('multi-tag: tags() without quality() ignores quality changes (no veil, no throw)', async () => {
  const w = multi(['PLC1/NQ'], 'tessera-multi-nq');
  await input(tags, { payload: { NQ: 1 } });
  await input(tags, { payload: { NQ: 1 }, quality: 'bad' });
  assert.equal(calls[w.id].inputs.length, 1);
  assert.equal('quality' in propsOf(w.id), false);
});

test('multi-tag: close unbinds every name and stops the feed', async () => {
  const w = multi(['PLC1/U1', 'PLC1/U2', 'PLC1/U1']);
  assert.equal(bound('PLC1/U1').size, 1);
  assert.equal(bound('PLC1/U2').size, 1);
  w.emit('close');
  assert.equal(bound('PLC1/U1'), undefined);
  assert.equal(bound('PLC1/U2'), undefined);
  await input(tags, { payload: { U1: 1, U2: 1 }, quality: 'bad' });
  assert.deepEqual(calls[w.id], undefined);
});

test('multi-tag: a throwing quality() is reported on its node and does not stop the update for the other widgets', async () => {
  const bad = multi(['PLC1/TQ'], 'tessera-multi-throwq');
  const errors = [];
  bad.error = (e) => errors.push(e.message); // the fake node.error rethrows; a real one logs
  const ok = multi(['PLC1/TQ']);
  await input(tags, { payload: { TQ: 1 } });
  await input(tags, { payload: { TQ: 1 }, quality: 'bad' }); // must not reject
  assert.deepEqual(calls[ok.id].quality, [['PLC1/TQ', 'bad']]);
  assert.deepEqual(errors, ['bad quality()']);
  await input(tags, { payload: { TQ: 1 }, quality: 'good' });
  assert.deepEqual(calls[ok.id].quality.pop(), ['PLC1/TQ', null]);
});

test('multi-tag: a throwing tags() fails the creation and leaves nothing registered', () => {
  const before = hubRef.widgets.size;
  assert.throws(() => multi(['PLC1/TT'], 'tessera-multi-throwtags'), /bad tags\(\)/);
  assert.equal(hubRef.widgets.size, before);
  assert.equal(bound('PLC1/TT'), undefined);
});

test('PRESERVE: a widget with the single config.tag keeps the state and the whole-tile props.quality', async () => {
  const w = create('tessera-status', { page: page.id, label: 'Pump', tag: 'PLC1/Single' });
  await input(tags, { payload: { Single: 'run' } });
  assert.equal(hubRef.widgets.get(w.id).state.value, 'run');
  assert.equal(bound('PLC1/Single').size, 1);
  await input(tags, { payload: { Single: 'run' }, quality: 'bad' });
  assert.equal(propsOf(w.id).quality, 'bad');
  await input(tags, { payload: { Single: 'run' }, quality: 'good' });
  assert.equal(propsOf(w.id).quality, null);
  w.emit('close');
  assert.equal(bound('PLC1/Single'), undefined);
});
