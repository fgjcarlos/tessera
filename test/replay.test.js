// #306: the engine of a replay (ui/src/replay/engine.js) against a fake history: exact values and quality at a moment, what
// was asked for, the clock, and going back to live after ten minutes paused.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/replay/engine.js');
const MIN = 60e3;
const T0 = 1_760_000_000_000;
const settle = async (n = 20) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

// `data`: tag -> rows by time. Answers like GET /<path>/history: 404 with the unknown tags, at most 1000 rows (`reduced`)
function history(data) {
  const asked = [];
  const get = async (url, { signal } = {}) => {
    const q = new URL(url, 'http://x/').searchParams;
    const r = { tags: q.getAll('tag'), from: +q.get('from'), to: +q.get('to'), before: q.get('before') };
    asked.push(r);
    await new Promise((ok) => setImmediate(ok));
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    if (get.fail) return { ok: false, status: 500, json: async () => ({ error: 'x' }) };
    const unknown = r.tags.filter((t) => !data[t]);
    if (unknown.length) return { ok: false, status: 404, json: async () => ({ error: 'x', unknown }) };
    const body = { tags: {}, before: {}, reduced: [] };
    for (const t of r.tags) {
      const rows = data[t].filter(([ts]) => ts >= r.from && ts <= r.to);
      if (rows.length > 1000) body.reduced.push(t);
      body.tags[t] = rows.length > 1000 ? rows.filter((_, i) => i % 3 === 0) : rows;
      const last = data[t].filter(([ts]) => ts < r.from).at(-1);
      if (r.before && last) body.before[t] = last;
    }
    return { ok: true, status: 200, json: async () => body };
  };
  return { get, asked };
}
const start = async (data, options = {}) => {
  const { Engine } = await load();
  const h = history(data);
  const tags = options.tags ?? Object.keys(data);
  const e = new Engine({ fetch: h.get, base: '/t/', from: T0, to: T0 + 60 * MIN, playing: false, ...options, tags });
  await settle();
  return { e, ...h };
};
// one sample a second for an hour: the value is the second
const steady = Array.from({ length: 3601 }, (_, i) => [T0 + i * 1000, i, 'good']);

test('a moment shows the value and the quality each tag had, from before the start too', async () => {
  const { e } = await start({
    a: [
      [T0 - 5 * MIN, 1, 'good'],
      [T0 + MIN, 2, 'bad'],
      [T0 + 2 * MIN, 3, 'stale'],
      [T0 + 3 * MIN, 4, 'uncertain'],
    ],
    later: [[T0 + 2 * MIN, true, 'good']],
    never: [],
  });
  assert.deepEqual(e.frame, { a: { v: 1 } }); // nothing for a tag with no sample yet: "no data"
  e.seek(T0 + MIN);
  assert.deepEqual(e.frame, { a: { v: 2, q: 'bad' } });
  e.seek(T0 + 2 * MIN);
  assert.deepEqual(e.frame, { a: { v: 3, q: 'stale' }, later: { v: true } });
  e.seek(T0 + 3 * MIN);
  assert.deepEqual(e.frame.a, { v: 4 }); // like the live state: only bad and stale are marked
  e.close();
});

test('the values are the recorded ones over the whole range, and only the first block asks what was before', async () => {
  const { e, asked } = await start({ s: steady }, { playing: true });
  await settle();
  assert.deepEqual(
    asked.map((r) => [(r.from - T0) / MIN, r.before]),
    [
      [0, '1'],
      [15, null],
    ],
  ); // the next one is there before it is needed
  e.setSpeed(16);
  for (let i = 0; i < 1300 && e.playing; i++) {
    e.tick(200);
    if (e.loading) await settle();
    assert.equal(e.frame.s.v, Math.floor((e.t - T0) / 1000));
  }
  assert.equal(e.t, T0 + 60 * MIN);
  assert.equal(e.playing, false); // it stops at the end…
  assert.equal(asked.length, 4);
  e.play(); // …and plays from the start again
  assert.equal(e.t, T0);
  e.close();
});

test('1x, 4x and 16x', async () => {
  const { e } = await start({ s: steady }, { playing: true });
  const { SPEEDS } = await load();
  assert.deepEqual(SPEEDS, [1, 4, 16]);
  for (const n of SPEEDS) {
    e.setSpeed(n);
    const t = e.t;
    e.tick(1000);
    assert.equal(e.t - t, n * 1000);
  }
  e.close();
});

test('a tag with more samples than the answer holds is asked again in shorter ranges: no value is left out', async () => {
  const fast = Array.from({ length: 5 * 900 }, (_, i) => [T0 + i * 200, i, 'good']);
  const { e, asked } = await start({ fast, slow: [[T0, 7, 'good']] });
  await settle(60);
  assert.ok(
    asked.slice(1).every((r) => r.tags.join() === 'fast'),
    'only the tag that needs it',
  );
  for (const i of [0, 1, 1333, 2251, 4499]) {
    e.seek(T0 + i * 200 + 50);
    assert.equal(e.frame.fast.v, i);
  }
  assert.equal(e.frame.slow.v, 7);
  e.close();
});

test('tags nothing records are left out and named, and more than 50 go in several requests', async () => {
  const data = Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`t${i}`, [[T0, i, 'good']]]));
  const { e, asked } = await start(data, { tags: [...Object.keys(data), 'gone'] });
  await settle();
  assert.deepEqual([...e.unknown], ['gone']);
  assert.equal(Object.keys(e.frame).length, 70);
  assert.ok(asked.every((r) => r.tags.length <= 50));
  e.close();
});

test('while a block loads the clock and the values wait together; dragging asks once, for where the thumb rests', async () => {
  const { e, asked } = await start({ s: steady });
  const n = asked.length;
  for (const m of [16, 31, 46]) e.seek(T0 + m * MIN);
  assert.deepEqual([e.loading, e.target - T0, e.t - T0, e.frame.s.v], [true, 46 * MIN, 0, 0]);
  await new Promise((r) => setTimeout(r, 260));
  await settle();
  assert.deepEqual([e.loading, e.t - T0, e.frame.s.v], [false, 46 * MIN, 46 * 60]);
  assert.deepEqual(
    asked.slice(n).map((r) => (r.from - T0) / MIN),
    [45],
  );
  e.close();
});

test('a failure is said and can be tried again; a block fetched ahead of time only fails when it is needed', async () => {
  const { e, get } = await start({ s: steady }, { playing: true });
  get.fail = true;
  e.seek(T0 + 16 * MIN); // already there
  await settle();
  assert.equal(e.error, false);
  e.seek(T0 + 40 * MIN);
  await new Promise((r) => setTimeout(r, 260));
  await settle();
  assert.deepEqual([e.error, e.playing, e.loading], [true, false, false]);
  assert.equal(e.frame.s.v, 16 * 60); // what is drawn is still the last moment shown
  get.fail = false;
  e.retry();
  await settle();
  assert.deepEqual([e.error, e.frame.s.v], [false, 40 * 60]);
  e.close();
});

test('ten minutes paused end the replay; playing, or touching it, does not', async () => {
  let idle = 0;
  const { e } = await start({ s: steady }, { onidle: () => idle++ });
  for (let i = 0; i < 9; i++) e.tick(MIN);
  e.seek(T0 + MIN); // someone is there
  for (let i = 0; i < 9; i++) e.tick(MIN);
  assert.equal(idle, 0);
  e.play();
  for (let i = 0; i < 20; i++) e.tick(MIN);
  assert.equal(idle, 0);
  e.pause();
  for (let i = 0; i < 10; i++) e.tick(MIN);
  assert.equal(idle, 1);
  e.close();
});

test('the trend of a tag is what was recorded before the moment, across two blocks, with the value it came in with', async () => {
  const { e } = await start(
    {
      s: steady,
      b: [
        [T0 - MIN, true, 'good'],
        [T0 + 16 * MIN, false, 'good'],
        [T0 + 17 * MIN, 1, 'bad'],
      ],
    },
    { playing: true },
  );
  await settle();
  e.seek(T0 + 17 * MIN);
  const s = e.series('s', 5 * MIN);
  assert.deepEqual([s[0], s.at(-1), s.length], [[T0 + 12 * MIN, 720], [T0 + 17 * MIN, 1020], 301]);
  assert.ok(s.every(([t], i) => !i || t >= s[i - 1][0]));
  assert.deepEqual(e.series('b', 5 * MIN), [
    [T0 + 12 * MIN, 1],
    [T0 + 16 * MIN, 0],
  ]);
  assert.deepEqual(e.series('none', 5 * MIN), []);
  e.close();
});

test('the tags of a diagram: bindings, commands and the parts of an image', async () => {
  const { diagramTags } = await load();
  const items = [
    { bind: { level: { tag: 'a' }, value: { tag: 'a' } }, cmd: { action: 'toggle', tag: 'b' } },
    { parts: { p1: { bind: { fill: { tag: 'c' } }, cmd: { action: 'pulse' } } } },
    {},
  ];
  assert.deepEqual(diagramTags({ items }), ['a', 'b', 'c']);
  assert.deepEqual(diagramTags(null), []);
});

// ------------------------------------------------------------- the charts
const trend = async (data, options = {}) => {
  const { Trend } = await import('../ui/src/replay/trend.js');
  const h = history(data);
  let news = 0;
  const tr = new Trend({
    fetch: h.get,
    base: '/t/',
    tags: Object.keys(data),
    gaps: true,
    span: 60 * MIN,
    end: T0 + 180 * MIN,
    onchange: () => news++,
    ...options,
  });
  return { tr, ...h, news: () => news };
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const minutes = Array.from({ length: 300 }, (_, i) => [T0 + (i - 120) * MIN, i - 120, 'good']);

test('a chart gets the recorded points of its window, up to the moment, and its exact value there', async () => {
  const { tr, asked, news } = await trend({ m: minutes });
  const t = T0 + 30 * MIN + 5000;
  tr.points(t, {});
  await wait(20);
  assert.ok(news() >= 2 && asked.length <= 3, 'the pieces of the window and the next one');
  const points = tr.points(t, { m: { v: 30.5 } });
  assert.deepEqual(points[0], [T0 - 29 * MIN, 'm', -29]);
  assert.deepEqual(points.slice(-2), [
    [T0 + 30 * MIN, 'm', 30],
    [t, 'm', 30.5],
  ]);
  assert.equal(points.length, 61);
  assert.deepEqual(tr.points(t, { m: { v: 30, q: 'bad' } }).at(-1), [t, 'm', null]); // a gap
  const n = asked.length;
  for (let i = 0; i < 20; i++) tr.points(t + i * 1000, {});
  await wait(20);
  assert.equal(asked.length, n, 'nothing is asked for twice');
  tr.close();
});

test('a chart never asks for what is after the range, and waits for the thumb to rest', async () => {
  const { tr, asked } = await trend({ m: minutes });
  tr.points(T0, {});
  await wait(20);
  const n = asked.length;
  for (const h of [1, 2, 3]) tr.points(T0 + h * 60 * MIN, {});
  assert.equal(asked.length, n);
  await wait(260);
  assert.ok(asked.length > n);
  assert.ok(asked.every((r) => r.to <= T0 + 180 * MIN));
  assert.equal(tr.points(T0 + 180 * MIN, {}).at(-1)[2], 179);
  tr.close();
});

test('a chart fed by wires is not replayed', async () => {
  const { replayed } = await load();
  const chart = (tags) => replayed({ type: 'chart', props: { tags } });
  assert.deepEqual([chart(['a']), chart([]), chart(undefined)], [true, false, false]);
  assert.deepEqual(
    ['synoptic', 'equipment', 'stat'].map((type) => replayed({ type, props: {} })),
    [true, true, false],
  );
});
