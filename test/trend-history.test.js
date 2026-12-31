'use strict';
// #481: the trends of a faceplate from the tag history. The pure part: what is asked, how the answer and the live samples
// of the browser are put together, and how a gap is drawn. The faceplates themselves are in e2e/specs/equipment-trends.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const lib = () => import('../ui/src/lib/trend-history.js');
const samples = () => import('../ui/src/lib/samples.js');

const MIN = 60_000;
const NOW = 10_000_000;

// a fetch that answers each request with the next of `answers` ([status, body], an Error, or 'html') and keeps the URLs
function server(...answers) {
  const urls = [];
  const fetch = async (url) => {
    urls.push(new URL(url, 'http://x/'));
    const a = answers.length > 1 ? answers.shift() : answers[0];
    if (a instanceof Error) throw a;
    const [status, body] = a;
    return {
      status,
      ok: status < 300,
      json: async () => {
        if (body === 'html') throw new SyntaxError('not JSON');
        return body;
      },
    };
  };
  return { fetch, urls };
}
const ask = async (s, tags, span = 60 * MIN) =>
  (await lib()).askTrends({ fetch: s.fetch, base: '/t/', tags, span, now: NOW });

test('the ranges are five minutes and the ones of the chart', async () => {
  const { TREND_RANGES, spanOf } = await lib();
  assert.deepEqual(TREND_RANGES, ['5m', '1h', '8h', '24h', '7d']);
  assert.deepEqual(TREND_RANGES.map(spanOf), [5 * MIN, 60 * MIN, 480 * MIN, 1440 * MIN, 10080 * MIN]);
});

test('one request for the signals, the window up to now, with the sample before it; bad and stale rows are gaps', async () => {
  const s = server([
    200,
    {
      tags: {
        'A/x': [
          [NOW - 3000, 2, 'good'],
          [NOW - 2000, 2, 'stale'],
          [NOW - 1500, 2, 'bad'],
          [NOW - 1000, 3, 'good'],
        ],
        'A/y': [],
      },
      before: { 'A/x': [NOW - 90 * MIN, 1, 'good'] },
    },
  ]);
  const a = await ask(s, ['A/x', 'A/y', 'A/x']);
  assert.equal(s.urls.length, 1);
  const q = s.urls[0].searchParams;
  assert.equal(s.urls[0].pathname, '/t/history');
  assert.deepEqual(q.getAll('tag'), ['A/x', 'A/y']);
  assert.deepEqual([q.get('from'), q.get('to'), q.get('before')], [String(NOW - 60 * MIN), String(NOW), '1']);
  assert.deepEqual(a.points, [
    [NOW - 90 * MIN, 'A/x', 1],
    [NOW - 3000, 'A/x', 2],
    [NOW - 2000, 'A/x', null],
    [NOW - 1000, 'A/x', 3],
  ]);
  assert.deepEqual([...a.loaded.keys()], ['A/x', 'A/y'], 'a recorded tag with no row in the window is recorded');
  assert.deepEqual([a.failed, a.span], [false, 60 * MIN]);
});

test('no more than 50 tags a request', async () => {
  const s = server([200, { tags: {} }]);
  await ask(
    s,
    Array.from({ length: 120 }, (_, i) => `A/${i}`),
  );
  assert.deepEqual(
    s.urls.map((u) => u.searchParams.getAll('tag').length),
    [50, 50, 20],
  );
});

test('a 404 is not a failure (not recorded, or no such endpoint); no network, 400 and 500 are', async () => {
  const unrecorded = [404, { unknown: ['A/x'] }];
  for (const [answers, failed] of [
    [[unrecorded], false],
    [[[404, 'html']], false],
    [[[404, { error: 'nothing' }]], false],
    [[new Error('offline')], true],
    [[[400, { error: 'from' }]], true],
    [[[500, { error: 'disk' }]], true],
    [[[502, 'html']], true],
    [[[404, { unknown: ['A/y'] }], new Error('offline')], true],
  ]) {
    const a = await ask(server(...answers), ['A/x', 'A/y'].slice(0, answers.length));
    assert.equal(a.failed, failed, JSON.stringify(answers.map((x) => x.message ?? x)));
    assert.equal(a.loaded.size, 0);
  }
});

test('the tags not recorded stay out of the answer; the others are asked again', async () => {
  const s = server([404, { unknown: ['A/y'] }], [200, { tags: { 'A/x': [[NOW - 5, 1, 'good']] } }]);
  const a = await ask(s, ['A/x', 'A/y']);
  assert.deepEqual([...a.loaded.keys()], ['A/x']);
  assert.deepEqual(s.urls[1].searchParams.getAll('tag'), ['A/x']);
  assert.equal(a.failed, false);
});

const answer = (points, last, span = 60 * MIN) => ({ points, loaded: new Map([['A/x', last]]), span, failed: false });

test('the history and the live samples are one trend with no sample twice', async () => {
  const { trendOf } = await lib();
  const a = answer(
    [
      [NOW - 30 * MIN, 'A/x', 1],
      [NOW - 10 * MIN, 'A/x', 2],
    ],
    NOW - 10 * MIN,
  );
  const live = [
    [NOW - 20 * MIN, 7], // the history has everything up to its last row
    [NOW - 10 * MIN + 20, 2], // the same sample, stamped a moment later
    [NOW - 1 * MIN, 3],
  ];
  const t = trendOf(a, 'A/x', live, NOW);
  assert.deepEqual(t.samples, [
    [NOW - 30 * MIN, 1],
    [NOW - 10 * MIN, 1], // held until the change
    [NOW - 10 * MIN, 2],
    [NOW - 1 * MIN, 2],
    [NOW - 1 * MIN, 3],
  ]);
  assert.deepEqual([t.recorded, t.span, t.fixed], [true, 60 * MIN, true]);
  assert.equal(live.length, 3, 'the live buffer is not changed');
});

test('the value the tag had when the window starts is held from there; a gap from then is a gap', async () => {
  const { trendOf } = await lib();
  const from = NOW - 60 * MIN;
  const a = answer(
    [
      [from - 99 * MIN, 'A/x', 4],
      [NOW - MIN, 'A/x', 5],
    ],
    NOW - MIN,
  );
  assert.deepEqual(trendOf(a, 'A/x', [], NOW).samples, [
    [from, 4],
    [NOW - MIN, 4],
    [NOW - MIN, 5],
  ]);
  // as the clock goes on, the rows that leave the window still say what the tag was worth
  assert.deepEqual(trendOf(a, 'A/x', [], NOW + 2 * 60 * MIN).samples, [[NOW + 60 * MIN, 5]]);
  const gap = answer([[from - MIN, 'A/x', null]], 0);
  assert.deepEqual(trendOf(gap, 'A/x', [], NOW).samples, [[from, null]]);
});

test('five minutes shrink to what there is; a signal nobody records keeps its own five minutes', async () => {
  const { trendOf } = await lib();
  const five = trendOf(answer([[NOW - MIN, 'A/x', 1]], NOW - MIN, 5 * MIN), 'A/x', [], NOW);
  assert.deepEqual([five.recorded, five.span, five.fixed], [true, 5 * MIN, false]);
  const live = [[NOW - MIN, 9]];
  for (const a of [null, answer([[NOW, 'A/x', 1]], NOW)]) {
    const t = trendOf(a, 'A/y', live, NOW);
    assert.deepEqual(t, { samples: live, span: 5 * MIN, fixed: false, recorded: false });
  }
});

test('the live part: a bad or stale tag is a gap (null), no more samples of it than of a value', async () => {
  const { pushSample, pushTag } = await samples();
  const b = [];
  pushTag(b, 1000, { v: 5 });
  assert.equal(pushTag(b, 2000, { v: 5, q: 'bad' }), true);
  assert.equal(pushTag(b, 3000, { v: 5, q: 'stale' }), false, 'still a gap');
  assert.equal(pushTag(b, 4000, { v: 5 }), true, 'the same value after a gap is a sample');
  assert.equal(pushTag(b, 5000, undefined), false);
  assert.equal(pushTag(b, 5000, { v: 6, q: 'uncertain' }), true);
  assert.equal(pushSample(b, 6000, null), true);
  assert.deepEqual(b, [
    [1000, 5],
    [2000, null],
    [4000, 5],
    [5000, 6],
    [6000, null],
  ]);
});

const def = { min: 0, max: 100 };
const geo = async (pts, more) =>
  (await samples()).trendGeometry(pts, def, { now: 1000, span: 1000, w: 106, h: 40, ...more });
const xs = (path) => [...path.matchAll(/[ML](-?[\d.]+),/g)].map((m) => Number(m[1]));

test('a gap is seen as a gap: the line is held up to it, stops, and starts again at the next value', async () => {
  const g = await geo(
    [
      [0, 10],
      [200, 20],
      [400, null],
      [500, null],
      [800, 30],
    ],
    {},
  );
  assert.equal(g.path.split('M').length - 1, 2);
  assert.equal(g.area.split('Z').length - 1, 2, 'no fill under the gap either');
  assert.deepEqual(xs(g.path), [3, 23, 43, 83, 103]);
  assert.ok(!/NaN|null/.test(g.path));
  assert.ok(g.last);
});

test('a trend that ends in a gap is not held to now and has no dot', async () => {
  const g = await geo(
    [
      [0, 10],
      [500, null],
    ],
    { fixed: true },
  );
  assert.deepEqual(xs(g.path), [3, 53]);
  assert.equal(g.last, null);
  assert.equal(
    (
      await geo([
        [0, null],
        [500, null],
      ])
    ).path,
    '',
  );
});

test('a fixed window leaves the left empty when there is less history than the range', async () => {
  const pts = [
    [750, 10],
    [900, 20],
  ];
  assert.equal(xs((await geo(pts)).path)[0], 3, 'five minutes shrink, as before');
  assert.equal(xs((await geo(pts, { fixed: true })).path)[0], 78);
});

test('a synoptic scales the samples and a gap stays a gap', async () => {
  const { faceplateOf } = await import('../ui/src/lib/synoptic-faceplate.js');
  const it = { id: 'a', type: 'symbol', sym: 'tank', bind: { value: { tag: 'A/x', k: 2, off: 1 } } };
  const hist = {
    'A/x': [
      [1, 5],
      [2, null],
    ],
  };
  const m = faceplateOf(it, { 'A/x': { v: 5 } }, hist);
  assert.equal(m.trend.tag, 'A/x');
  assert.deepEqual(m.trend.samples, [
    [1, 11],
    [2, null],
  ]);
  assert.deepEqual(m.trend.scaled([[3, 0]]), [[3, 1]]);
});

test('a value that did not change for long is held until the change, not drawn as a slope', async () => {
  const { trendOf } = await import('../ui/src/lib/trend-history.js');
  const HOUR = 3600e3;
  const now = 100 * HOUR;
  const answer = (rows) => ({
    span: 8 * HOUR,
    loaded: new Map([['T', rows.at(-1)[0]]]),
    points: rows.map(([t, v]) => [t, 'T', v]),
  });
  const at = (h) => now - h * HOUR;
  const steady = trendOf(
    answer([
      [at(7), 40],
      [at(1), 60],
    ]),
    'T',
    [],
    now,
  ).samples;
  assert.deepEqual(steady, [
    [at(7), 40],
    [at(1), 40],
    [at(1), 60],
  ]);
  // samples close together are a curve, and a gap stays a gap
  const near = [
    [at(1), 40],
    [at(1) + 60e3, 41],
    [at(1) + 120e3, 42],
  ];
  assert.deepEqual(trendOf(answer(near), 'T', [], now).samples, near);
  const gap = [
    [at(7), 40],
    [at(6), null],
    [at(1), 60],
  ];
  assert.deepEqual(trendOf(answer(gap), 'T', [], now).samples, gap);
  // the value from before the window, and a live change after the last row
  const live = trendOf(answer([[at(20), 10]]), 'T', [[at(1), 30]], now).samples;
  assert.deepEqual(live, [
    [at(8), 10],
    [at(1), 10],
    [at(1), 30],
  ]);
});
