'use strict';
// Per-page subscriptions (#204): random interleavings of page switches, updates (chart, stat, tag-bound stat, text,
// table) and deploys against the real hub, real WebSocket and the real client store (`attach()`). Whatever the order:
// a shown widget never displays an older value than before, once things settle it equals the hub's state, and no
// widget of another page is left loaded or holding chart points. Seeded, so a failure reproduces. Run with `npm test`.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { create, input, sleep, start, storeSocket, stop } = require('./helpers/per-page-hub');

let hub, port, S, go;
let n = 0;
const W = {}; // `${page}.${kind}` -> node

before(async () => {
  ({ hub, port, S, go } = await start({ hash: '#/a' }));
  let order = 0;
  for (const p of ['a', 'b', 'c']) {
    const pg = create('tessera-page', { title: p, path: p, order: order++ });
    W[`${p}.chart`] = create('tessera-chart', { page: pg.id });
    W[`${p}.stat`] = create('tessera-stat', { page: pg.id });
    W[`${p}.tagstat`] = create('tessera-stat', { page: pg.id, tag: `PP/${p}` });
    W[`${p}.text`] = create('tessera-text', { page: pg.id });
    W[`${p}.table`] = create('tessera-table', { page: pg.id, mode: 'append', columns: [{ key: 'id' }] });
  }
  await sleep(300); // the debounced init
});
after(stop);

function rng(seed) {
  let x = seed >>> 0;
  return () => (x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

// Every value fed is a fresh, larger number: a series that is not strictly ascending got a sample twice or out of order
// (e.g. a pending burst delivered after the page reply that already carries it).
const series = (w) => {
  if (w.type === 'chart') {
    let ys = [];
    S.subscribe(w.id, (pts) => (ys = pts.map((q) => q[2])))();
    return ys;
  }
  if (w.type === 'stat') return w.state?.history ?? [];
  if (w.type === 'table') return (w.state?.rows ?? []).map((r) => r.id);
  return [];
};
const ascending = (ys) => ys.every((y, i) => i === 0 || y > ys[i - 1]);

const valueOf = (w) => {
  if (w.type === 'chart') {
    let m = -1;
    S.subscribe(w.id, (pts) => pts.forEach((q) => (m = Math.max(m, q[2]))))();
    return m;
  }
  if (w.type === 'stat') return w.state?.value ?? -1;
  if (w.type === 'text') return w.state?.value ?? -1;
  if (w.type === 'table') return Math.max(-1, ...(w.state?.rows ?? []).map((r) => r.id));
};

for (const seed of [1, 2, 3]) {
  test(`fuzz seed ${seed}: ordering, no older value after a reply, convergence`, async () => {
    const R = rng(seed);
    const ws = storeSocket(port, S.ui.route);
    S.attach(ws);
    await new Promise((r) => ws.on('open', r));
    await sleep(100);
    const last = new Map(); // widget id -> last displayed value
    const problems = [];
    let msgs = 0;
    ws.on('message', () => {
      msgs++;
      const shownPage = S.ui.pages.find((p) => p.path === S.ui.route) ?? S.ui.pages[0];
      for (const w of Object.values(S.ui.widgets)) {
        if (w.page !== shownPage.id) continue;
        if (w.loading) continue;
        const v = valueOf(w);
        if (!ascending(series(w))) problems.push(`series not ascending for ${w.type} ${w.id}`);
        const prev = last.get(w.id) ?? -1;
        if (v < prev) problems.push(`older value shown for ${w.type}: ${v} < ${prev}`);
        last.set(w.id, Math.max(prev, v));
      }
    });
    const pages = ['a', 'b', 'c'];
    for (let i = 0; i < 400; i++) {
      const r = R();
      const p = pages[Math.floor(R() * 3)];
      if (r < 0.3) go(p);
      else if (r < 0.45) await input(W[`${p}.chart`], { payload: ++n });
      else if (r < 0.58) await input(W[`${p}.stat`], { payload: ++n });
      else if (r < 0.7) hub.setTag(`PP/${p}`, ++n);
      else if (r < 0.8) await input(W[`${p}.text`], { payload: ++n });
      else if (r < 0.88) await input(W[`${p}.table`], { payload: { id: ++n } });
      else if (r < 0.9) hub.scheduleInit();
      else if (r < 0.93) await sleep(Math.floor(R() * 60));
      else await new Promise((res) => setImmediate(res));
      if (R() < 0.2) await sleep(Math.floor(R() * 4));
    }
    await sleep(500); // quiesce: tag bursts flushed, deploy init landed
    const shownPage = S.ui.pages.find((p) => p.path === S.ui.route) ?? S.ui.pages[0];
    for (const w of Object.values(S.ui.widgets)) {
      const h = hub.widgets.get(w.id);
      if (w.page !== shownPage.id) {
        if (!w.loading) problems.push(`widget of another page not loading: ${w.type} ${w.id}`);
        if (w.type === 'chart') {
          let len = 0;
          S.subscribe(w.id, (pts) => (len = pts.length))();
          if (len) problems.push(`chart ${w.id} of a page left holds ${len} points`);
        }
        continue;
      }
      if (w.loading) problems.push(`shown widget still loading ${w.type} ${w.id}`);
      if (w.type === 'chart') {
        let pts;
        S.subscribe(w.id, (p2) => (pts = p2))();
        if (JSON.stringify(pts) !== JSON.stringify(h.state.points))
          problems.push(`chart diverged ${w.id} ${pts.length} vs ${h.state.points.length}`);
      } else if (w.type === 'table') {
        if (JSON.stringify(w.state?.rows) !== JSON.stringify(h.state.rows)) problems.push(`table diverged ${w.id}`);
      } else if (w.type === 'stat') {
        const a = JSON.stringify([w.state?.value, w.state?.history]);
        const b = JSON.stringify([h.state.value, h.state.history]);
        if (a !== b) problems.push(`stat diverged ${w.id}: client ${a.slice(0, 120)} hub ${b.slice(0, 120)}`);
      } else if (JSON.stringify(w.state) !== JSON.stringify(h.state)) problems.push(`state diverged ${w.id}`);
    }
    ws.onclose = null; // the store would reconnect
    ws.terminate();
    assert.deepEqual([...new Set(problems)].slice(0, 10), [], `messages: ${msgs}`);
  });
}
