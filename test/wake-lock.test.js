'use strict';
// Keep screen awake (#234): the client logic with a mocked navigator.wakeLock and document.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let create;
test.before(async () => {
  ({ createWakeLock: create } = await import('../ui/src/lib/wake-lock.js'));
});

function env({ api = true, reject = false, visible = true } = {}) {
  const doc = new EventTarget();
  doc.visibilityState = visible ? 'visible' : 'hidden';
  const sentinels = [];
  const nav = api
    ? {
        wakeLock: {
          request: async (type) => {
            if (reject) throw new Error('NotAllowedError');
            const s = { type, released: false, release: async () => (s.released = true) };
            sentinels.push(s);
            return s;
          },
        },
      }
    : {};
  const show = (v) => {
    doc.visibilityState = v ? 'visible' : 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
  };
  return { nav, doc, sentinels, show, sync: create(nav, doc) };
}
const tick = () => new Promise((r) => setImmediate(r));

test('on: a screen wake lock is requested on load, once', async () => {
  const e = env();
  e.sync(true);
  e.sync(true);
  await tick();
  assert.deepEqual(
    e.sentinels.map((s) => s.type),
    ['screen'],
  );
});

test('on: re-requested when the tab turns visible again after being hidden', async () => {
  const e = env();
  e.sync(true);
  await tick();
  e.show(false); // the browser releases the lock itself
  await tick();
  assert.equal(e.sentinels.length, 1);
  e.show(true);
  await tick();
  assert.equal(e.sentinels.length, 2);
});

test('on but hidden: nothing is requested until visible', async () => {
  const e = env({ visible: false });
  e.sync(true);
  await tick();
  assert.equal(e.sentinels.length, 0);
  e.show(true);
  await tick();
  assert.equal(e.sentinels.length, 1);
});

test('off: navigator.wakeLock is never touched, not even on visibility changes', async () => {
  const e = env();
  let touched = 0;
  Object.defineProperty(e.nav, 'wakeLock', { get: () => (touched++, undefined) });
  e.sync(false);
  e.show(false);
  e.show(true);
  await tick();
  assert.equal(touched, 0);
});

test('turning off releases the lock and stops re-acquiring', async () => {
  const e = env();
  e.sync(true);
  await tick();
  e.sync(false);
  await tick();
  assert.equal(e.sentinels[0].released, true);
  e.show(false);
  e.show(true);
  await tick();
  assert.equal(e.sentinels.length, 1);
});

test('turning off while the request is pending releases the lock when it arrives', async () => {
  const e = env();
  e.sync(true);
  e.sync(false);
  await tick();
  assert.equal(e.sentinels[0]?.released, true);
});

test('silent when the API is missing (old browser, insecure context)', async () => {
  const e = env({ api: false });
  e.sync(true);
  e.show(false);
  e.show(true);
  await tick();
  assert.equal(e.sentinels.length, 0);
});

test('silent when the request rejects: no unhandled rejection, tries again on the next visibility change', async () => {
  const bad = [];
  const onBad = (err) => bad.push(err);
  process.on('unhandledRejection', onBad);
  const e = env({ reject: true });
  e.sync(true);
  await tick();
  e.show(false);
  e.show(true);
  await tick();
  await tick();
  process.off('unhandledRejection', onBad);
  assert.deepEqual(bad, []);
});
