'use strict';
// Browser side of the panel doctor (#305, odd/tasks/panel-doctor.md D5): the pure helpers and the store sending `diag`.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const LIB = path.join(__dirname, '..', 'ui', 'src', 'lib');
const load = (src) => import(`data:text/javascript,${encodeURIComponent(src)}`);
const local = (f) => fs.readFileSync(path.join(LIB, f), 'utf8');

test('D5: p95 is the integer 95th percentile of the window', async () => {
  const { p95 } = await load(local('diag.js'));
  assert.equal(p95([]), null);
  assert.equal(p95([7.4]), 7);
  assert.equal(p95(Array.from({ length: 100 }, (_, i) => 100 - i)), 95); // unsorted input
  assert.equal(p95([1, 1, 1, 1, 1, 1, 1, 1, 1, 400]), 400);
});

test('D5: entry is the assets/….js the module script of the page runs; none without one', async () => {
  const { entryOf } = await load(local('diag.js'));
  const doc = (src) => ({ querySelector: (sel) => (sel === 'script[type="module"][src]' && src ? { src } : null) });
  assert.equal(entryOf(doc('http://h/tessera/assets/index-Bw3.js')), 'assets/index-Bw3.js');
  assert.equal(entryOf(doc('./assets/index-Bw3.js?x=1')), 'assets/index-Bw3.js');
  assert.equal(entryOf(doc('/src/main.js')), null, 'dev server: not a build');
  assert.equal(entryOf(doc(null)), null);
  assert.equal(entryOf({}), null);
});

// the store, as in store-heartbeat.test.js
test('D5: ~10 s after init, then every 60 s, the store sends the p95 repaint lag and the entry; nothing when nothing painted', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sent = [];
  let now = 0;
  const frames = [];
  globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
  globalThis.window = { addEventListener() {} };
  globalThis.document = {
    hidden: false,
    querySelector: () => ({ src: 'http://h/tessera/assets/index-Bw3.js' }),
  };
  globalThis.location = { hash: '#/a', search: '', protocol: 'http:', host: 'h', pathname: '/tessera/' };
  globalThis.performance = { now: () => now };
  globalThis.requestAnimationFrame = (fn) => frames.push(fn);
  const src = local('store.svelte.js')
    .replace('import.meta.env.DEV', 'false')
    .replace(/from '\.\/([^']+)'/g, (_, f) => `from '${pathToFileURL(path.join(LIB, f))}'`);
  const S = await load(src);
  const sock = { readyState: 1, send: (s) => sent.push(JSON.parse(s)), close() {} };
  S.attach(sock);
  const recv = (m) => sock.onmessage({ data: JSON.stringify(m) });
  const paint = (ms) => {
    now += ms; // the next animation frame comes `ms` after the message was handled
    frames.shift()();
  };
  recv({ t: 'init', app: {}, pages: [{ id: 'p', path: 'a' }], widgets: [{ id: 'w', type: 'gauge', props: {} }] });
  t.mock.timers.tick(9999);
  assert.deepEqual(sent, []);
  t.mock.timers.tick(1);
  assert.deepEqual(sent, [], 'nothing painted yet: nothing sent');
  for (const ms of [10, 20, 400]) {
    recv({ t: 'state', id: 'w', state: { value: ms } });
    paint(ms);
  }
  recv({ t: 'hb' });
  assert.equal(frames.length, 0, 'only state, append and props are timed');
  t.mock.timers.tick(59999);
  assert.deepEqual(sent, []);
  t.mock.timers.tick(1);
  assert.deepEqual(sent, [{ t: 'diag', lag: 400, entry: 'assets/index-Bw3.js' }]);
  t.mock.timers.tick(60000);
  assert.equal(sent.length, 1, 'the window was emptied: nothing painted, nothing sent');
});
