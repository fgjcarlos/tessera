'use strict';
// Per-page subscriptions (#204): a deploy re-sends each browser its own page. Pages renamed, deleted or added while
// browsers sit on different pages: raw sockets get a paged `init` for their page (a deleted one falls back to the
// first), and the real client store ends on a page with real values, never a skeleton. Run with `npm test`.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { create, input, sleep, close, start, storeSocket, client, stop } = require('./helpers/per-page-hub');

let hub, port, S;
const W = {};
const PG = {};

before(async () => {
  ({ hub, port, S } = await start({ hash: '#/c' }));
  let order = 0;
  for (const p of ['a', 'b', 'c']) {
    PG[p] = create('tessera-page', { title: p, path: p, order: order++ });
    W[p] = create('tessera-text', { page: PG[p].id });
  }
  await sleep(300); // the debounced init
});
after(stop);
const shownPage = () => S.ui.pages.find((p) => p.path === S.ui.route) ?? S.ui.pages[0];

test('deploy: two raw browsers on different pages, one is deleted, one renamed, one page added', async () => {
  await input(W.a, { payload: 'va' });
  await input(W.b, { payload: 'vb' });
  await input(W.c, { payload: 'vc' });
  const onB = await client(port, { page: 'b' });
  const onA = await client(port, { page: 'a' });
  const onC = await client(port, { page: 'c' });
  const full = await client(port);
  // delete page c (its widget stays registered but is on no page) and rename b's path, add page d
  close(PG.c);
  hub.pages.get(PG.b.id).path = 'bb';
  const d = create('tessera-page', { title: 'd', path: 'd', order: 3 });
  const wd = create('tessera-text', { page: d.id });
  await input(wd, { payload: 'vd' });
  hub.scheduleInit();
  await sleep(500);
  const last = (ws) => ws.inbox.filter((m) => m.t === 'init').at(-1);
  assert.equal(last(onA).page, PG.a.id);
  assert.equal(last(onB).page, PG.b.id, 'renamed page keeps its id');
  assert.equal(last(onC).page, PG.a.id, 'deleted page: the first one');
  assert.equal(last(full).page, undefined);
  for (const ws of [onA, onB, onC]) {
    const init = last(ws);
    assert.ok(
      init.pages.some((p) => p.path === 'd'),
      'page added',
    );
    const stated = init.widgets.filter((w) => 'state' in w).map((w) => w.page);
    assert.deepEqual([...new Set(stated)], [init.page]);
  }
  assert.ok(last(full).widgets.every((w) => 'state' in w));
});

test('client on c when c is deleted and when its path is renamed: ends on a page with real values', async () => {
  // fresh state: path c may already be gone from the previous test; use page a/bb/d
  const ws = storeSocket(port, 'bb');
  location.hash = '#/bb';
  S.ui.route = 'bb';
  S.attach(ws);
  await sleep(300);
  assert.equal(shownPage().path, 'bb');
  assert.ok(!Object.values(S.ui.widgets).find((w) => w.page === PG.b.id).loading);
  assert.equal(Object.values(S.ui.widgets).find((w) => w.page === PG.b.id).state.value, 'vb');
  // rename bb -> b2 while the browser sits on it
  hub.pages.get(PG.b.id).path = 'b2';
  await input(W.b, { payload: 'vb2' });
  hub.scheduleInit();
  await sleep(600);
  const sh = shownPage();
  const w = Object.values(S.ui.widgets).filter((x) => x.page === sh.id);
  assert.ok(w.length && w.every((x) => !x.loading), 'no skeleton left on page ' + sh.path);
  assert.equal(w[0].state.value, hub.widgets.get(w[0].id).state.value);
  // now delete the page it shows
  close(PG.a);
  hub.scheduleInit();
  await sleep(600);
  const sh2 = shownPage();
  const w2 = Object.values(S.ui.widgets).filter((x) => x.page === sh2.id);
  assert.ok(sh2.id !== PG.a.id);
  assert.ok(w2.every((x) => !x.loading) && w2.every((x) => x.state?.value !== undefined), 'shows page ' + sh2.path);
  ws.onclose = null; // the store would reconnect
  ws.terminate();
});
