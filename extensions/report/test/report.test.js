'use strict';
// The report without Node-RED: Tessera's API is replaced by a history held in memory.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { EventEmitter } = require('node:events');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const Module = require('node:module');
const data = require('../lib/data');
const { ticksOf, scaleOf } = require('../lib/pdf');
const { writer, TEXTS } = require('../lib/texts');

const H = 36e5;
const T0 = Date.parse('2026-06-24T06:00:00+02:00');
const T1 = T0 + 8 * H;
const NOW = T1 + 1000;

// ------------------------------------------------------------- helpers
let history = {}; // tag -> [[ts, value, quality]]
let dashboards = { b1: { title: 'North plant', path: 'tessera', lang: '', accent: '#0a6e66', logo: '' } };
let asked = [];
const LIMIT = 1000;
async function readHistory({ tags, from, to, before, agg }) {
  asked.push({ tags, from, to, agg });
  const out = { tags: {}, before: {}, unknown: [], reduced: [], truncated: [] };
  for (const t of tags) {
    if (!history[t]) {
      out.unknown.push(t);
      continue;
    }
    const rows = history[t].filter((r) => r[0] >= from && r[0] <= to);
    if (rows.length > LIMIT) out.reduced.push(t);
    out.tags[t] = rows.length > LIMIT ? rows.filter((_, i) => i % Math.ceil(rows.length / LIMIT) === 0) : rows;
    const last = before && history[t].findLast((r) => r[0] < from);
    if (last) out.before[t] = last;
  }
  return out;
}
let api = { readHistory, dashboard: (id) => dashboards[id] ?? null };
let settings = {};
let Report;
const load = Module._load;
Module._load = (id, ...rest) => (id === '@fgjcarlos/node-red-tessera' ? () => api : load(id, ...rest));
function create(config = {}) {
  require('../report.js')({
    settings,
    nodes: {
      createNode(node) {
        const e = new EventEmitter();
        node.on = e.on.bind(e);
        node.emit = e.emit.bind(e);
        node.warnings = [];
        node.statuses = [];
        node.warn = (w) => node.warnings.push(w);
        node.status = (s) => node.statuses.push(s);
      },
      registerType: (_type, ctor) => (Report = ctor),
    },
  });
  const node = new Report({ base: 'b1', tz: 'Europe/Madrid', ...config });
  node.ask = (payload, extra) =>
    new Promise((resolve, reject) => {
      let sent = null;
      node.emit(
        'input',
        { payload, ...extra },
        (m) => (sent = m),
        (err) => (err ? reject(err) : resolve(sent)),
      );
    });
  return node;
}
const PERIOD = { event: 'end', slot: 'Mañana', from: '2026-06-24T06:00:00+02:00', to: '2026-06-24T14:00:00+02:00' };

// The texts of a PDF: each font has a map from its glyphs to the characters (ToUnicode)
function textOf(pdf) {
  const objects = new Map();
  const raw = pdf.toString('latin1');
  const start = /(\d+) 0 obj\n/g;
  for (let m; (m = start.exec(raw));) {
    const end = raw.indexOf('endobj', m.index);
    const stream = raw.indexOf('stream\n', m.index);
    let body = raw.slice(start.lastIndex, end);
    let content = '';
    if (stream >= 0 && stream < end) {
      body = raw.slice(start.lastIndex, stream);
      // by its length: the data may end in what looks like the end of a line
      const size = Number(/\/Length (\d+)/.exec(body)[1]);
      const from = stream + 'stream\n'.length;
      const bytes = Buffer.from(raw.slice(from, from + size), 'latin1');
      content = (body.includes('/FlateDecode') ? inflate(bytes) : bytes).toString('latin1');
      start.lastIndex = from + size;
    }
    objects.set(m[1], { body, content });
  }
  const maps = {}; // font resource name -> Map(glyph -> text)
  for (const { body } of objects.values())
    for (const [, name, id] of body.matchAll(/\/(F\d+) (\d+) 0 R/g)) {
      const cmap = /\/ToUnicode (\d+) 0 R/.exec(objects.get(id)?.body ?? '');
      if (!cmap) continue;
      const glyphs = (maps[name] = new Map());
      const source = objects.get(cmap[1]).content;
      for (const [, first, , block] of source.matchAll(/<([0-9a-f]+)> <([0-9a-f]+)> \[([^\]]*)\]/gi)) {
        const list = [...block.matchAll(/<([0-9a-f ]*)>/gi)];
        list.forEach((g, i) =>
          glyphs.set(parseInt(first, 16) + i, Buffer.from(g[1].replace(/ /g, ''), 'hex').swap16().toString('utf16le')),
        );
      }
    }
  const pages = [...objects.values()].filter((o) => /\bTf\b/.test(o.content));
  return pages.map((p) => {
    let font;
    let out = '';
    for (const m of p.content.matchAll(/\/(F\d+) [\d.]+ Tf|\[([^\]]*)\] TJ/g)) {
      if (m[1]) font = maps[m[1]];
      else {
        for (const [, hex] of m[2].matchAll(/<([0-9a-f]+)>/gi))
          for (let i = 0; i < hex.length; i += 4) out += font?.get(parseInt(hex.slice(i, i + 4), 16)) ?? '?';
        out += '\n';
      }
    }
    return out;
  });
}
// an image or a font is not text; what holds text must be whole
const inflate = (bytes) => zlib.inflateSync(bytes);

// ------------------------------------------------------------- the message
test('the period: what a schedule sends, ms, and a local time of the zone', () => {
  const of = (from, to, tz = 'Europe/Madrid') => {
    const r = data.requestOf({ from, to }, { tz, now: NOW });
    return [r.from, r.to];
  };
  assert.deepEqual(of(PERIOD.from, PERIOD.to), [T0, T1]);
  assert.deepEqual(of(T0, T1), [T0, T1]);
  assert.deepEqual(of(new Date(T0), new Date(T1)), [T0, T1]);
  assert.deepEqual(of('2026-06-24T06:00', '2026-06-24 14:00:00'), [T0, T1]);
  assert.equal(data.toTime('2026-06-24T06:00', 'America/New_York'), T0 + 6 * H);
  assert.equal(data.toTime('2026-03-29T12:00', 'Europe/Madrid'), Date.parse('2026-03-29T12:00+02:00')); // the day the clock changes
});

test('a period that is wrong says why; one that has not ended goes up to now', () => {
  const of = (payload) => data.requestOf(payload, { now: NOW });
  for (const p of [undefined, null, 'x', {}, { from: T0 }, { from: 'monday', to: T1 }])
    assert.throws(() => of(p), /needs from and to/);
  assert.throws(() => of({ from: T1, to: T0 }), /before/);
  assert.throws(() => of({ from: NOW + 1, to: NOW + H }), /not started/);
  assert.throws(() => of({ from: T0 - 40 * 864e5, to: T1 }), /31 days/);
  const live = of({ from: T0, to: T1 + H });
  assert.deepEqual([live.to, live.live], [NOW, true]);
  assert.equal(of({ from: T0, to: T1 }).live, false);
});

test('the summary: a list or an object; not given is not the same as empty', () => {
  assert.equal(data.summaryOf(undefined), null);
  assert.deepEqual(data.summaryOf({ OEE: '82 %', Units: 0, None: null }), [
    { label: 'OEE', value: '82 %', unit: '' },
    { label: 'Units', value: 0, unit: '' },
  ]);
  assert.deepEqual(data.summaryOf([{ label: 'OEE', value: 82.4, unit: '%' }, null, { value: 3 }]), [
    { label: 'OEE', value: 82.4, unit: '%' },
  ]);
});

test('the alarms: the messages of the rules are paired, only those of the period count', () => {
  const of = (v) => data.alarmsOf(v, { from: T0, to: T1, tz: '' });
  const e = (rule, state, h, extra) => ({ tag: 'P/x', rule, state, ts: T0 + h * H, text: `${rule} high`, ...extra });
  assert.equal(of(undefined), null);
  assert.deepEqual(of([]), []);
  const got = of([
    e('b', 'cleared', 3, { priority: 1 }), // raised before the list starts
    e('a', 'raised', 1, { priority: 3, severity: 'minor' }),
    e('a', 'acknowledged', 1.5),
    e('a', 'cleared', 2),
    e('a', 'raised', 4),
    e('old', 'raised', -5),
    e('old', 'cleared', -4),
    e('late', 'raised', 9),
  ]);
  assert.deepEqual(
    got.map((a) => [a.text, a.from && (a.from - T0) / H, a.to && (a.to - T0) / H, a.priority]),
    [
      ['b high', null, 3, 1],
      ['a high', 1, 2, 3],
      ['a high', 4, null, 2],
    ],
  );
  const own = of([
    { text: 'Jam', severity: 'critical', time: T0 - H, clearTime: T0 + H },
    { id: 'x', kind: 'shelved', time: T0 + H, text: 'x' },
    { text: 'Over', time: T0 - 2 * H, clearTime: T0 - H },
    'junk',
  ]);
  assert.deepEqual(own, [{ from: T0 - H, to: T0 + H, priority: 1, text: 'Jam' }]);
});

// ------------------------------------------------------------- the history
test('the names of the values of a state', () => {
  const names = data.namesOf('0=Stopped:off, 1 = Running : fast:OK,2=Fault, , x');
  assert.deepEqual(
    [...names],
    [
      ['0', { label: 'Stopped', color: 'off' }],
      ['1', { label: 'Running : fast', color: 'ok' }],
      ['2', { label: 'Fault', color: undefined }],
    ],
  );
});

test('a state starts with the value it had, joins repeated ones and has no data when it is bad', async () => {
  const at = (h) => T0 + h * H;
  history = {
    m: [
      [at(-3), true, 'good'],
      [at(1), true, 'good'],
      [at(2), false, 'good'],
      [at(4), false, 'stale'],
      [at(5), true, 'good'],
      [at(9), false, 'good'],
    ],
    late: [[at(2), 1, 'good']],
    none: [],
  };
  const of = async (tag) =>
    (await data.statesOf(readHistory, tag, T0, T1)).bands.map((b) => [(b.from - T0) / H, (b.to - T0) / H, b.value]);
  assert.deepEqual(await of('m'), [
    [0, 2, 'true'],
    [2, 4, 'false'],
    [4, 5, null],
    [5, 8, 'true'],
  ]);
  assert.deepEqual(await of('late'), [
    [0, 2, null],
    [2, 8, '1'],
  ]);
  assert.deepEqual(await of('none'), []);
  assert.equal((await data.statesOf(readHistory, 'zz', T0, T1)).unknown, true);
});

test('a state with more changes than an answer holds loses none', async () => {
  history = { fast: Array.from({ length: 4800 }, (_, i) => [T0 + i * 6000, i % 3, 'good']) };
  const { bands } = await data.statesOf(readHistory, 'fast', T0, T1);
  assert.equal(bands.length, 4800);
  assert.equal(
    bands.reduce((ms, b) => ms + b.to - b.from, 0),
    T1 - T0,
  );
});

test('a trend: from the value it had to the end, with its gaps, minimum and maximum', async () => {
  const at = (h) => T0 + h * H;
  history = {
    p: [
      [at(-1), 5, 'good'],
      [at(1), 9, 'good'],
      [at(2), 9, 'bad'],
      [at(3), null, 'good'],
      [at(4), -2, 'uncertain'],
    ],
    text: [[at(1), 'run', 'good']],
  };
  asked = [];
  const r = await data.trendOf(readHistory, 'p', T0, T1);
  assert.deepEqual(
    r.points.map(([ts, v]) => [(ts - T0) / H, v]),
    [
      [0, 5],
      [1, 9],
      [2, null],
      [4, -2],
      [8, -2],
    ],
  );
  assert.deepEqual([r.min, r.max, asked[0].agg], [-2, 9, 'minmax']);
  assert.equal((await data.trendOf(readHistory, 'text', T0, T1)).other, true);
});

// ------------------------------------------------------------- the drawing
test('the axis: round times on the clock of the zone, round numbers on the scale', () => {
  const { ticks } = ticksOf(T0 + 6e4, T1, 'Asia/Kolkata', 9); // +05:30
  assert.ok(ticks.length >= 4 && ticks.length <= 9);
  const w = writer('en', 'Asia/Kolkata');
  assert.ok(
    ticks.every((t) => w.hm(t).endsWith(':00')),
    ticks.map(w.hm).join(),
  );
  assert.deepEqual(scaleOf(0, 100).ticks, [0, 50, 100]);
  for (const [a, b] of [
    [5, 5],
    [0, 0],
    [-3, 7],
    [0.001, 0.0012],
    [1e6, 3e6],
  ]) {
    const { lo, hi, ticks: marks } = scaleOf(a, b);
    assert.ok(lo <= a && hi >= b && hi > lo && marks.length >= 2 && marks.length <= 6, `${a} ${b}: ${marks}`);
  }
});

test('the texts are in the three languages', () => {
  assert.deepEqual(Object.keys(TEXTS.es), Object.keys(TEXTS.pt));
  const source =
    fs.readFileSync(path.join(__dirname, '../lib/pdf.js'), 'utf8') +
    fs.readFileSync(path.join(__dirname, '../report.js'), 'utf8');
  for (const [, , s] of source.matchAll(/\bt\((['"])(.+?)\1/g)) assert.ok(s in TEXTS.es, s);
  for (const [, s] of source.matchAll(/heading\('(.+?)'/g)) assert.ok(s in TEXTS.es, s);
  assert.equal(writer('es', '').t('Page {n} of {total}', { n: 1, total: 2 }), 'Página 1 de 2');
  assert.equal(writer('xx', '').lang, 'en');
  assert.equal(writer('en', '').duration(6 * H + 12 * 6e4), '6 h 12 min');
  assert.equal(writer('en', '').duration(59.6e3), '1 min');
});

// ------------------------------------------------------------- the node
test('the end of a shift gives a PDF with its period, sections and file name', async () => {
  history = {
    'P/run': [
      [T0 - H, true, 'good'],
      [T0 + 6 * H, false, 'good'],
    ],
    'P/level': Array.from({ length: 100 }, (_, i) => [T0 + i * 28e4, i, 'good']),
  };
  const node = create({
    lang: 'es',
    states: [{ tag: 'P/run', label: 'Bomba', names: 'true=En marcha:ok' }],
    trends: [{ tag: 'P/level', label: 'Nivel', unit: '%' }, { tag: 'P/none' }],
  });
  const alarms = [{ rule: 'r', state: 'raised', ts: T0 + H, priority: 1, text: 'Nivel ≥ 90 %' }];
  const msg = await node.ask({ ...PERIOD, summary: { OEE: '82 %' }, alarms }, { topic: 'Mañana' });
  assert.equal(msg.filename, 'informe-de-turno-2026-06-24-manana.pdf');
  assert.equal(msg.topic, 'Mañana');
  assert.ok(Buffer.isBuffer(msg.payload));
  assert.equal(msg.payload.subarray(0, 5).toString(), '%PDF-');
  const text = textOf(msg.payload).join('\n');
  for (const s of [
    'North plant',
    'Informe de turno',
    'miércoles, 24 de junio de 2026, 06:00 – 14:00 (Europe/Madrid)',
    'OEE',
    '82 %',
    'En marcha  6 h (75 %)',
    'Apagado  2 h (25 %)',
    'Nivel ≥ 90 %',
    'sigue activa',
    'P/none',
    'Ningún nodo de histórico graba este tag.',
    'Página 1 de',
  ])
    assert.ok(text.includes(s), `${s}\n---\n${text}`);
  assert.equal(node.statuses.at(-1).fill, 'green');
});

test('a section without data says so', async () => {
  const [page] = textOf((await create().ask({ from: T0, to: T1 })).payload);
  for (const s of [
    'The message has no summary.',
    'No state tags are set in the node.',
    'The message has no list of alarms.',
    'No trend tags are set in the node.',
  ])
    assert.ok(page.includes(s), s);
  const [other] = textOf((await create().ask({ from: T0, to: T1, alarms: [] })).payload);
  assert.ok(other.includes('No alarms in this period.'));
});

test('the start of a shift is ignored; what is wrong goes to done and the next one is made', async () => {
  const node = create();
  assert.equal(await node.ask({ ...PERIOD, event: 'start' }), null);
  await assert.rejects(node.ask({ from: 'x' }), /needs from and to/);
  assert.equal(node.statuses.at(-1).fill, 'red');
  assert.ok((await node.ask(PERIOD)).payload.length);
  api = { ...api, readHistory: async () => Promise.reject(new Error('disk')) };
  await assert.rejects(create({ trends: [{ tag: 'a' }] }).ask(PERIOD), /disk/);
  api = { dashboard: () => null };
  await assert.rejects(create().ask(PERIOD), /0\.17/);
  api = { readHistory, dashboard: (id) => dashboards[id] ?? null };
  await assert.rejects(create({ tz: 'Mars/Base' }).ask(PERIOD), /time zone/);
});

test('one report at a time, ten waiting at most; a closed node sends nothing', async () => {
  const node = create();
  const all = await Promise.allSettled(Array.from({ length: 12 }, () => node.ask(PERIOD)));
  assert.equal(all.filter((r) => r.status === 'fulfilled').length, 10);
  assert.match(all.at(-1).reason.message, /waiting/);
  const late = node.ask(PERIOD);
  node.emit('close');
  assert.equal(await late, null);
});

// A transparent PNG, which is decoded apart: `data` is what its pixels hold
function png(w, h, pixels) {
  const chunk = (type, body) => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(body.length);
    return Buffer.concat([size, Buffer.from(type), body, Buffer.alloc(4)]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w);
  head.writeUInt32BE(h, 4);
  [head[8], head[9]] = [8, 6];
  const start = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([start, chunk('IHDR', head), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))]);
}

test('the logo: a file of the node or of httpStatic; a damaged one is left out with one warning', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-report-'));
  try {
    const pixels = zlib.deflateSync(Buffer.alloc(40 * 161));
    const damaged = Buffer.from(pixels).fill(255, 8);
    const files = {
      'ok.png': png(40, 40, pixels),
      'bad.png': png(40, 40, damaged),
      'huge.png': png(30000, 30000, pixels),
      'logo.svg': Buffer.from('<svg/>'),
      'empty.png': Buffer.alloc(0),
    };
    for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body);
    settings = { userDir: dir };
    const has = (pdf) => pdf.includes('/Subtype /Image');
    const node = create({ logo: 'ok.png' });
    assert.ok(has((await node.ask(PERIOD)).payload));
    assert.deepEqual(node.warnings, []);
    for (const [logo, why] of [
      ['bad.png', /damaged/],
      ['huge.png', /megapixels/],
      ['logo.svg', /PNG or JPEG/],
      ['empty.png', /PNG or JPEG/],
      ['nope.png', /ENOENT/],
    ]) {
      const n = create({ logo });
      for (let i = 0; i < 2; i++) assert.ok(!has((await n.ask(PERIOD)).payload), logo);
      assert.equal(n.warnings.length, 1, logo);
      assert.match(n.warnings[0], why);
    }
    settings = { userDir: '/', httpStatic: [{ path: dir, root: '/files/' }] };
    const served = async (logo) => {
      dashboards = { b1: { ...dashboards.b1, logo } };
      const n = create();
      const { payload } = await n.ask(PERIOD);
      assert.deepEqual(n.warnings, [], logo);
      return has(payload);
    };
    assert.equal(await served('/files/ok.png?v=1'), true);
    for (const logo of ['/files/logo.svg', '/ok.png', '/files/../ok.png', 'ok.png', 'https://example.com/ok.png', '/%'])
      assert.equal(await served(logo), false, logo);
  } finally {
    settings = {};
    dashboards = { b1: { ...dashboards.b1, logo: '' } };
    fs.rmSync(dir, { recursive: true });
  }
});

test('a long report goes on several pages and never holds Node-RED for long', async () => {
  history = {};
  const trends = Array.from({ length: 10 }, (_, k) => {
    history[`t${k}`] = Array.from({ length: 1000 }, (_, i) => [T0 + i * 28800, 50 + 40 * Math.sin(i / 50 + k), 'good']);
    return { tag: `t${k}` };
  });
  history.fast = Array.from({ length: 4800 }, (_, i) => [T0 + i * 6000, i % 3, 'good']);
  const alarms = Array.from({ length: 400 }, (_, i) => ({
    text: `Alarm ${i}`,
    time: T0 + i * 6e4,
    clearTime: T0 + i * 6e4 + 5e3,
  }));
  const node = create({ trends, states: [{ tag: 'fast' }] });
  await node.ask(PERIOD); // the fonts are read the first time
  const delay = monitorEventLoopDelay({ resolution: 5 });
  delay.enable();
  const { payload } = await node.ask({ ...PERIOD, alarms });
  delay.disable();
  const pages = textOf(payload);
  assert.ok(pages.length >= 8, `${pages.length} pages`);
  assert.ok(pages.every((p, i) => p.includes(`Page ${i + 1} of ${pages.length}`)));
  assert.ok(pages.join('').includes('and 100 more'));
  assert.ok(delay.max / 1e6 < 250, `held for ${(delay.max / 1e6).toFixed(0)} ms`); // ~40 ms on a desktop; CI is slower
});

// ------------------------------------------------------------- the example
test('the example: the alarms and the figures go with the period of the shift', async () => {
  const flow = JSON.parse(fs.readFileSync(path.join(__dirname, '../examples/Shift report.json'), 'utf8'));
  const ids = new Set(flow.map((n) => n.id));
  for (const n of flow) for (const to of (n.wires ?? []).flat()) assert.ok(ids.has(to), `${n.id} -> ${to}`);
  const report = flow.find((n) => n.type === 'tessera-report');
  const listed = flow
    .filter((n) => n.type === 'tessera-tags')
    .flatMap((n) => n.tagList.map((x) => `${n.name}/${x.name}`));
  for (const r of [...report.states, ...report.trends]) assert.ok(listed.includes(r.tag), r.tag);

  const store = () => {
    const m = new Map();
    return { get: (k) => m.get(k), set: (k, v) => m.set(k, v) };
  };
  const shared = store();
  const make = (name) => {
    const run = new Function('msg', 'context', 'flow', flow.find((n) => n.name === name).func);
    const own = store();
    return (payload) => run({ payload }, own, shared);
  };
  const [line, collect] = [make('simulated line'), make('collect')];
  const now = Date.now();
  const rule = { rule: 'r', text: 'High', priority: 1 };
  assert.equal(collect({ event: 'start', slot: 'Morning' }), null);
  assert.equal(collect({ ...rule, state: 'raised', ts: now - 6e4 }), null);
  assert.equal(collect({ ...rule, state: 'cleared', ts: now - 3e4 }), null);
  for (let i = 0; i < 180; i++)
    assert.deepEqual(
      Object.keys(line().payload),
      listed.map((t) => t.split('/')[1]),
    );
  const msg = collect({ event: 'end', slot: 'Morning', from: now - 36e5, to: now });
  const asked = data.requestOf(msg.payload, { now });
  assert.deepEqual(asked.alarms, [{ from: now - 6e4, to: now - 3e4, priority: 1, text: 'High' }]);
  assert.deepEqual(
    asked.summary.map((s) => [s.label, typeof s.value]),
    [
      ['Good units', 'number'],
      ['Rejected', 'number'],
      ['Quality', 'number'],
    ],
  );
});
