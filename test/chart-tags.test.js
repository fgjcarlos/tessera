'use strict';
// A chart bound to tags (#268, part 3 of #160): the runtime side (config `tags` and `range` → props, one series per tag
// fed from the tag table through the existing `append`) and the browser's pure logic (ui/src/lib/chart-history.js:
// the history request, rows → points, history + live without duplicates). Same fake RED setup as tags-multi.test.js.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');

const types = {};
let nodeSeq = 0;
let server;
let hubRef;

function fakeRED() {
  return {
    settings: { httpNodeRoot: '/' },
    server,
    httpNode: { use() {}, get() {} },
    httpAdmin: { get() {}, post() {} },
    auth: { needsPermission: () => (_req, _res, next) => next() },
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
        node.warn = () => {};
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

let page, tags;
let sent = []; // what the hub broadcast

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hubRef = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  create('tessera-base', { title: 'Test', path: 'tessera', nav: 'sidebar' });
  page = create('tessera-page', { title: 'Home', path: 'home' });
  tags = create('tessera-tags', { name: 'PLC1' });
  hubRef.broadcast = (obj) => sent.push(obj);
});

after(async () => {
  await new Promise((r) => server.close(r));
});

const chart = (config) => create('tessera-chart', { page: page.id, ...config });
const widget = (n) => hubRef.widgets.get(n.id);
const appended = (n) => sent.filter((m) => m.t === 'append' && m.id === n.id).flatMap((m) => m.points);
const pairs = (pts) => pts.map((p) => [p[1], p[2]]);

test('tags and range reach the props: a clean list of full names, and only a known range', () => {
  const w = chart({ tags: [' PLC1/A ', 'PLC1/B', 'PLC1/A', '', 3], range: '1h' });
  assert.deepEqual(widget(w).def.props.tags, ['PLC1/A', 'PLC1/B']);
  assert.equal(widget(w).def.props.range, '1h');
  for (const range of ['24h', '8h', '7d']) assert.equal(widget(chart({ range })).def.props.range, range);
  assert.equal(widget(chart({ range: '2h' })).def.props.range, '', 'an unknown range is none');
});

test('a chart with no tags and no range keeps today’s props: no history, no tag series', () => {
  const p = widget(chart({})).def.props;
  assert.deepEqual([p.tags, p.range], [[], '']);
  assert.deepEqual(widget(chart({ tags: 'PLC1/A' })).def.props.tags, [], 'a string is not a list');
});

test('#449: the fixed range and the limit lines reach the props, clean; without them the axis is automatic', async () => {
  const p = widget(chart({})).def.props;
  assert.deepEqual([p.min, p.max, p.limits, p.rightSeries, p.rightMin], [null, null, [], '', null]);
  const two = widget(chart({ rightSeries: 'Pressure', rightUnit: 'bar', rightMin: '0', rightMax: 10 })).def.props;
  assert.deepEqual([two.rightSeries, two.rightUnit, two.rightMin, two.rightMax], ['Pressure', 'bar', 0, 10]);
  const w = chart({ min: '0', max: 100, limits: [{ value: 80, label: 'High', color: 'danger' }, { value: '' }] });
  const { min, max, limits } = widget(w).def.props;
  assert.deepEqual([min, max, limits], [0, 100, [{ value: 80, label: 'High', color: 'danger' }]]);
  sent = [];
  await input(w, { ui: { max: 120, limits: [{ value: 90 }] } });
  assert.deepEqual(sent, [{ t: 'props', id: w.id, props: { max: 120, limits: [{ value: 90 }] } }]);
  assert.equal(widget(w).def.props.max, 120, 'kept: a browser opened later gets it');
});

test('every tag of the list feeds its own series, named by the tag, through the existing append', async () => {
  const w = chart({ tags: ['PLC1/Level', 'PLC1/Temp'], range: '1h' });
  sent = [];
  await input(tags, { payload: { Level: 4.5, Temp: 20, Other: 9 } });
  const pts = appended(w);
  assert.deepEqual(pairs(pts).sort(), [
    ['PLC1/Level', 4.5],
    ['PLC1/Temp', 20],
  ]);
  assert.ok(
    pts.every((p) => Number.isFinite(p[0]) && p[0] > 1e12),
    'a server timestamp in ms',
  );
  assert.deepEqual(
    widget(w)
      .state.points.map((p) => p[1])
      .sort(),
    ['PLC1/Level', 'PLC1/Temp'],
    'kept in the state: a browser opened later gets them in `init`',
  );
  assert.equal(
    sent.some((m) => m.id === w.id && m.t !== 'append'),
    false,
    'no other message type for a tag-fed chart',
  );
});

test('a tag that already has a value seeds the series when the chart is created', async () => {
  await input(tags, { payload: { Seed: 7 } });
  const w = chart({ tags: ['PLC1/Seed'] });
  assert.deepEqual(pairs(widget(w).state.points), [['PLC1/Seed', 7]]);
});

test('PRESERVE: the single `tag` still feeds the chart, next to the list', async () => {
  const w = chart({ tag: 'PLC1/One', tags: ['PLC1/Two'] });
  assert.deepEqual(widget(w).def.props.tags, ['PLC1/Two', 'PLC1/One']);
  sent = [];
  await input(tags, { payload: { One: 1, Two: 2 } });
  assert.deepEqual(pairs(appended(w)).sort(), [
    ['PLC1/One', 1],
    ['PLC1/Two', 2],
  ]);
  const only = chart({ tag: 'PLC1/Solo' });
  sent = [];
  await input(tags, { payload: { Solo: 3 } });
  assert.deepEqual(pairs(appended(only)), [['PLC1/Solo', 3]]);
});

test('PRESERVE: a wire message still appends to the series named by msg.topic', async () => {
  const w = chart({ tags: ['PLC1/A'], range: '1h' });
  sent = [];
  await input(w, { payload: 5, topic: 'Wire', timestamp: 1234 });
  assert.deepEqual(appended(w), [[1234, 'Wire', 5]]);
  assert.deepEqual(widget(w).state.points, [[1234, 'Wire', 5]]);
});

test('quality: with gaps on a bad or stale tag appends one gap point (the line breaks); with gaps off, nothing', async () => {
  const on = chart({ tags: ['PLC1/Q'], gaps: true });
  const off = chart({ tags: ['PLC1/Q'], gaps: false });
  await input(tags, { payload: { Q: 1 } });
  sent = [];
  await input(tags, { payload: { Q: 1 }, quality: 'bad' });
  assert.deepEqual(pairs(appended(on)), [['PLC1/Q', null]]);
  assert.deepEqual(appended(off), []);
  await input(tags, { payload: { Q: 1 }, quality: 'bad' }); // again: no second gap
  assert.equal(appended(on).length, 1);
  await input(tags, { payload: { Q: 2 }, quality: 'good' }); // back: the value is a point again
  assert.deepEqual(
    appended(on).map((p) => p[2]),
    [null, 2],
  );
});

test('PRESERVE: a chart with only the single `tag` gets no gap on bad quality (the veil only), with gaps on or off', async () => {
  for (const gaps of [true, false]) {
    const w = chart({ tag: 'PLC1/SQ', gaps });
    await input(tags, { payload: { SQ: 1 } });
    sent = [];
    await input(tags, { payload: { SQ: 1 }, quality: 'bad' });
    assert.deepEqual(appended(w), [], `gaps ${gaps}: nothing appended`);
    assert.equal(widget(w).def.props.quality, 'bad', 'the veil of #158');
    assert.deepEqual(
      sent.filter((m) => m.id === w.id),
      [{ t: 'props', id: w.id, props: { quality: 'bad' } }],
      'one props message, nothing else',
    );
    await input(tags, { payload: { SQ: 1 }, quality: 'good' });
    assert.equal(widget(w).def.props.quality, null);
  }
});

test('quality: the gap is for a chart with a `tags` list, even when it holds one tag; the veil stays with one tag', async () => {
  const w = chart({ tags: ['PLC1/LQ'], gaps: true });
  await input(tags, { payload: { LQ: 1 } });
  sent = [];
  await input(tags, { payload: { LQ: 1 }, quality: 'bad' });
  assert.deepEqual(pairs(appended(w)), [['PLC1/LQ', null]]);
  assert.equal(widget(w).def.props.quality, 'bad');
  const both = chart({ tag: 'PLC1/LA', tags: ['PLC1/LB'], gaps: true });
  await input(tags, { payload: { LA: 1, LB: 1 } });
  sent = [];
  await input(tags, { payload: { LA: 1 }, quality: 'bad' });
  assert.deepEqual(pairs(appended(both)), [['PLC1/LA', null]], 'a list plus the single tag: gaps as for a list');
});

// ------------------------------------------------------------------ browser logic

const lib = () => import('../ui/src/lib/chart-history.js');
const ok = (body) => async () => ({ ok: true, status: 200, json: async () => body });
const fail = (status, body) => async () => ({ ok: false, status, json: async () => body });
const byTime = (a, b) => a[0] - b[0];

test('historyUrl: tag repeated, from, to, points — under the dashboard path, names encoded', async () => {
  const { historyUrl } = await lib();
  assert.equal(
    historyUrl('/tessera/', ['PLC1/A', 'B & C'], 1000, 2000, 640),
    '/tessera/history?tag=PLC1%2FA&tag=B%20%26%20C&from=1000&to=2000&points=640',
  );
});

test('pointsFor: about the plot width in pixels, at least 3 and at most 1000', async () => {
  const { pointsFor } = await lib();
  assert.deepEqual([0, 2, 640.4, 5000, NaN].map(pointsFor), [3, 3, 640, 1000, 3]);
});

test('RANGES: the four presets in seconds', async () => {
  const { RANGES } = await lib();
  assert.deepEqual(RANGES, { '1h': 3600, '8h': 28800, '24h': 86400, '7d': 604800 });
});

test('historyPoints: rows become [ts, tag, y]; bad and stale are one gap with gaps on, plain values with it off; states are skipped', async () => {
  const { historyPoints } = await lib();
  const r = [
    [1, 10, 'good'],
    [2, 11, 'bad'],
    [3, 12, 'stale'],
    [4, 13, 'good'],
    [5, 'run', 'good'],
    [6, null, 'good'],
    [7, 14, 'uncertain'],
  ];
  assert.deepEqual(historyPoints('T', r, true), [
    [1, 'T', 10],
    [2, 'T', null],
    [4, 'T', 13],
    [7, 'T', 14],
  ]);
  assert.deepEqual(historyPoints('T', r, false), [
    [1, 'T', 10],
    [2, 'T', 11],
    [3, 'T', 12],
    [4, 'T', 13],
    [7, 'T', 14],
  ]);
});

test('historyPoints: a numeric string is a reading, as on the live path; other text, empty and booleans are not', async () => {
  const { historyPoints } = await lib();
  const r = [
    [1, '12.5', 'good'],
    [2, ' 7 ', 'good'],
    [3, '', 'good'],
    [4, 'abc', 'good'],
    [5, true, 'good'],
    [6, '1e3', 'good'],
    [7, Infinity, 'good'],
  ];
  assert.deepEqual(historyPoints('T', r, true), [
    [1, 'T', 12.5],
    [2, 'T', 7],
    [6, 'T', 1000],
  ]);
});

test('axisKind: dates on the x axis only for a chart bound to history, from a day of range up', async () => {
  const { axisKind } = await lib();
  assert.equal(axisKind(false, 86400), 'time', 'a flow-fed chart with a window of a day keeps its time labels');
  assert.equal(axisKind(false, 7 * 86400), 'time');
  assert.equal(axisKind(true, 3600), 'time');
  assert.equal(axisKind(true, 28800), 'time');
  assert.equal(axisKind(true, 86400), 'date', 'a bound 24h chart');
  assert.equal(axisKind(true, 604800), 'date', 'a bound 7d chart');
  // #449: a short stretch of another day needs its date
  const now = Date.now() / 1000;
  assert.equal(axisKind(true, 3600, now), 'time');
  assert.equal(axisKind(true, 3600, now - 3 * 86400), 'date');
  assert.equal(axisKind(false, 3600, now - 3 * 86400), 'time');
});

test('customRange: both ends and From before To, else the hint to show; valid gives the range in ms', async () => {
  const { customRange } = await lib();
  const a = '2026-12-06T10:00';
  const b = '2026-12-06T11:00';
  assert.deepEqual(customRange(a, b), { range: { from: new Date(a).getTime(), to: new Date(b).getTime() } });
  for (const [from, to] of [
    ['', b],
    [a, ''],
    ['', ''],
    [b, a],
    [a, a],
    ['nonsense', b],
  ])
    assert.match(customRange(from, to).hint, /From.*before.*To/, `${from} / ${to}`);
});

test('mergeHistory (a preset follows now): history replaces live up to the fetch time, a later live point stays (and a tag answered with no rows is live), the window cuts the old', async () => {
  const { mergeHistory } = await lib();
  const hist = [
    [100, 'A', 1],
    [200, 'A', 2],
    [150, 'B', 5],
  ].sort(byTime);
  const live = [
    [50, 'A', 0], // older than the window
    [150, 'A', 99], // inside the history: the history has it
    [210, 'A', 98], // the same sample as the history's last row, stamped a few ms apart: not twice
    [300, 'A', 3], // after the history's last row: live (whatever the browser's clock says)
    [260, 'U', 8], // a tag with no history: live, whole
    [90, 'U', 7], // …also what is before the fetch
    [10, 'U', 6], // …but not what is older than the window
  ];
  const range = {
    from: 60,
    to: 220,
    loaded: new Map([
      ['A', 200],
      ['B', 150],
    ]),
    open: true,
  };
  const out = mergeHistory(hist, live, range);
  assert.deepEqual(out, [
    [90, 'U', 7],
    [100, 'A', 1],
    [150, 'B', 5],
    [200, 'A', 2],
    [260, 'U', 8],
    [300, 'A', 3],
  ]);
  assert.deepEqual(mergeHistory(hist, live, range), out, 'merging again (the next frame) is the same, nothing twice');
  assert.equal(hist.length, 3, 'the history itself is not touched');
  const empty = mergeHistory([], [[100, 'A', 1]], { ...range, loaded: new Map([['A', 0]]) });
  assert.deepEqual(empty, [[100, 'A', 1]]);
});

test('mergeHistory (a custom range is fixed): nothing after its end, live only for a tag with no history', async () => {
  const { mergeHistory } = await lib();
  const live = [
    [120, 'A', 9],
    [130, 'U', 2],
    [400, 'U', 3],
  ];
  const out = mergeHistory([[100, 'A', 1]], live, { from: 50, to: 300, loaded: new Map([['A', 100]]), open: false });
  assert.deepEqual(out, [
    [100, 'A', 1],
    [130, 'U', 2],
  ]);
});

const args = { base: '/t/', tags: ['A'], from: 0, to: 9, width: 500, gaps: true };

test('loadHistory: one request, the points of every tag, and no hint', async () => {
  const { loadHistory } = await lib();
  const urls = [];
  const fetchFn = (url) => (urls.push(url), ok({ tags: { A: [[1, 10, 'good']], B: [[2, 20, 'good']] } })());
  const r = await loadHistory({ ...args, fetch: fetchFn, tags: ['A', 'B'] });
  assert.equal(urls.length, 1);
  assert.deepEqual(r.points.sort(byTime), [
    [1, 'A', 10],
    [2, 'B', 20],
  ]);
  assert.deepEqual([...r.loaded.keys()].sort(), ['A', 'B']);
  assert.equal(r.hint, '');
});

test('loadHistory: a 404 names the tags not recorded: they are live only, the others are asked again; a hint says so', async () => {
  const { loadHistory } = await lib();
  const urls = [];
  const fetchFn = (url) => {
    urls.push(url);
    return url.includes('tag=B')
      ? fail(404, { error: 'tag: not recorded by any history node', unknown: ['B'] })()
      : ok({ tags: { A: [[1, 10, 'good']] } })();
  };
  const r = await loadHistory({ ...args, fetch: fetchFn, tags: ['A', 'B'] });
  assert.equal(urls.length, 2);
  assert.ok(!urls[1].includes('tag=B'));
  assert.deepEqual(r.points, [[1, 'A', 10]]);
  assert.deepEqual([...r.loaded.keys()], ['A']);
  assert.match(r.hint, /B/);
  const none = await loadHistory({ ...args, fetch: fail(404, { error: 'x', unknown: ['A'] }) });
  assert.deepEqual([none.points, [...none.loaded.keys()]], [[], []]);
  assert.match(none.hint, /A/);
});

test('loadHistory: a 404 that names new unknown tags again is retried, so the recorded tags still load after several', async () => {
  const { loadHistory } = await lib();
  const urls = [];
  const fetchFn = (url) => {
    urls.push(url);
    const asked = new URL(url, 'http://x').searchParams.getAll('tag');
    const unknown = ['X', 'Y', 'Z'].filter((t) => asked.includes(t));
    // one unknown tag named at a time: the endpoint may list them all, a store of another kind may not
    return unknown.length
      ? fail(404, { error: 'not recorded', unknown: [unknown[0]] })()
      : ok({ tags: { A: [[1, 10, 'good']] } })();
  };
  const r = await loadHistory({ ...args, fetch: fetchFn, tags: ['A', 'X', 'Y', 'Z'] });
  assert.equal(urls.length, 4);
  assert.deepEqual(r.points, [[1, 'A', 10]]);
  assert.deepEqual([...r.loaded.keys()], ['A']);
  assert.match(r.hint, /X, Y, Z/);
  // a 404 that names nothing new would loop for ever: it is a failure
  const stuck = await loadHistory({ ...args, fetch: fail(404, { error: 'x', unknown: ['Q'] }), tags: ['A'] });
  assert.deepEqual([stuck.points, [...stuck.loaded.keys()]], [[], []]);
  assert.ok(stuck.hint);
});

test('loadHistory: any other failure (500, a network error, junk) is a hint, never a throw', async () => {
  const { loadHistory } = await lib();
  for (const fetchFn of [
    fail(500, { error: 'the history could not be read' }),
    async () => {
      throw new TypeError('Failed to fetch');
    },
    ok('junk'),
  ]) {
    const r = await loadHistory({ ...args, fetch: fetchFn });
    assert.deepEqual([r.points, [...r.loaded.keys()]], [[], []]);
    assert.ok(r.hint);
  }
});
