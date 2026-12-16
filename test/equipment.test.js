'use strict';
// The equipment widget's pure logic (HMI spike #118): signal table and limits, limit evaluation, the in-browser
// history ring and the trend geometry. The runtime half (tags → state, commands) is in runtime.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/lib/equipment.js');

test('signal table: each kind lists its signals, one of them the primary, and limits override the defaults', async () => {
  const { KINDS, signalsFor } = await load();
  assert.deepEqual(Object.keys(KINDS['culture-tank'].signals), ['O2', 'Temp', 'Level', 'Feed']);
  assert.deepEqual(Object.keys(KINDS.pump.signals), ['Run', 'Fault', 'Speed', 'Current']);
  for (const k of Object.values(KINDS)) assert.ok(k.primary in k.signals && k.row.every((s) => s in k.signals));
  const d = signalsFor('culture-tank', { O2: { lo: 7, hi: null, bogus: 1 }, Nope: { lo: 1 } });
  assert.equal(d.O2.lo, 7);
  assert.equal(d.O2.lolo, 6, 'unmentioned limits keep their default');
  assert.equal(d.Temp.hi, KINDS['culture-tank'].signals.Temp.hi);
  assert.equal('bogus' in d.O2, false);
  assert.equal('Nope' in d, false);
  assert.equal(signalsFor('nope', {}).Level.unit, '%', 'an unknown kind is the generic tank');
  assert.equal('O2' in signalsFor('nope', {}), false);
});

test('evalSignal: limits give the priority (2 beyond the second limit, 3 beyond the first), edges are normal', async () => {
  const { signalsFor, evalSignal } = await load();
  const o2 = signalsFor('culture-tank', {}).O2; // lolo 6, lo 6.5
  const at = (v, q) => evalSignal(o2, { v, ...(q ? { q } : {}) });
  assert.deepEqual([at(8).limit, at(8).pri, at(8).status], [null, 0, 'good']);
  assert.deepEqual([at(6.5).limit, at(6.5).pri], [null, 0]);
  assert.deepEqual([at(6.4).limit, at(6.4).pri], ['lo', 3]);
  assert.deepEqual([at(6).limit, at(6).pri], ['lo', 3]);
  assert.deepEqual([at(5.9).limit, at(5.9).pri], ['lolo', 2]);
  const lvl = signalsFor('culture-tank', {}).Level; // hi 90, hihi 95
  assert.deepEqual([evalSignal(lvl, { v: 91 }).limit, evalSignal(lvl, { v: 96 }).limit], ['hi', 'hihi']);
  assert.deepEqual([evalSignal(lvl, { v: 96 }).pri, evalSignal(lvl, { v: 96 }).dir], [2, 'high']);
  assert.equal(at(5.9).dir, 'low');
  // a limit set to null is off
  assert.equal(evalSignal(signalsFor('culture-tank', { O2: { lo: null, lolo: null } }).O2, { v: 1 }).limit, null);
});

test('evalSignal: no tag, no value or bad quality is no data and never an alarm; stale keeps value and limit', async () => {
  const { signalsFor, evalSignal } = await load();
  const o2 = signalsFor('culture-tank', {}).O2;
  for (const tag of [undefined, {}, { v: null }, { v: 'x' }]) {
    const e = evalSignal(o2, tag);
    assert.deepEqual([e.status, e.v, e.limit, e.pri], ['none', undefined, null, 0]);
  }
  const bad = evalSignal(o2, { v: 1, q: 'bad' });
  assert.deepEqual([bad.status, bad.v, bad.limit, bad.pri], ['bad', undefined, null, 0]);
  const stale = evalSignal(o2, { v: 5, q: 'stale' });
  assert.deepEqual([stale.status, stale.v, stale.limit, stale.pri], ['stale', 5, 'lolo', 2]);
});

test('evalSignal: booleans; a true Fault is priority 1, a true Run or Feed is just on', async () => {
  const { signalsFor, evalSignal } = await load();
  const p = signalsFor('pump', {});
  assert.deepEqual([evalSignal(p.Fault, { v: true }).pri, evalSignal(p.Fault, { v: true }).limit], [1, 'fault']);
  assert.deepEqual([evalSignal(p.Fault, { v: false }).pri, evalSignal(p.Fault, { v: false }).on], [0, false]);
  assert.deepEqual([evalSignal(p.Run, { v: true }).pri, evalSignal(p.Run, { v: true }).on], [0, true]);
  assert.equal(evalSignal(p.Run, { v: 'x' }).status, 'none', 'a boolean signal needs a boolean');
});

test('summarize: the worst alarm wins, then quality of the primary, then the normal state text', async () => {
  const { signalsFor, summarize } = await load();
  const t = signalsFor('culture-tank', {});
  let s = summarize('culture-tank', t, { O2: { v: 9 }, Temp: { v: 14 }, Level: { v: 70 } });
  assert.deepEqual([s.kind, s.pri, s.text], ['normal', 0, 'Normal']);
  s = summarize('culture-tank', t, { O2: { v: 6.2 }, Temp: { v: 14 }, Level: { v: 96 } });
  assert.deepEqual([s.kind, s.pri, s.key, s.text], ['alarm', 2, 'Level', 'Level high high']);
  s = summarize('culture-tank', t, { O2: { v: 5 }, Level: { v: 96 } });
  assert.deepEqual([s.pri, s.key, s.text], [2, 'O2', 'O₂ low low'], 'the first of equal priority, in table order');
  assert.equal(s.count, 2, 'how many signals are in alarm');
  s = summarize('culture-tank', t, { O2: { v: 6.2 } });
  assert.deepEqual([s.pri, s.text], [3, 'O₂ low']);
  s = summarize('culture-tank', t, {});
  assert.deepEqual([s.kind, s.text], ['bad', 'No data']);
  s = summarize('culture-tank', t, { O2: { v: 9, q: 'bad' }, Level: { v: 50 } });
  assert.deepEqual([s.kind, s.text], ['bad', 'No data']);
  s = summarize('culture-tank', t, { O2: { v: 9, q: 'stale' } });
  assert.deepEqual([s.kind, s.text], ['stale', 'Stale']);
  const p = signalsFor('pump', {});
  assert.equal(summarize('pump', p, { Run: { v: true }, Speed: { v: 60 } }).text, 'Running');
  assert.equal(summarize('pump', p, { Run: { v: false }, Speed: { v: 0 } }).text, 'Stopped');
  s = summarize('pump', p, { Run: { v: true }, Fault: { v: true }, Speed: { v: 60 } });
  assert.deepEqual([s.kind, s.pri, s.text], ['alarm', 1, 'Fault']);
  s = summarize('pump', p, { Run: { v: true }, Current: { v: 53 }, Speed: { v: 60 } });
  assert.deepEqual([s.pri, s.text], [2, 'Current high high']);
});

test('fmtVal and fraction: decimals, the dash for no value, and the position on the scale clamped to 0–1', async () => {
  const { signalsFor, fmtVal, fraction } = await load();
  const o2 = signalsFor('culture-tank', {}).O2; // 4–12
  assert.equal(fmtVal(o2, 5.84), '5.8');
  assert.equal(fmtVal(o2, undefined), '—');
  assert.equal(fmtVal(o2, null), '—');
  assert.equal(fmtVal(signalsFor('culture-tank', {}).Level, 74.4), '74');
  assert.equal(fraction(o2, 8), 0.5);
  assert.equal(fraction(o2, 1), 0);
  assert.equal(fraction(o2, 99), 1);
});

test('pushSample: keeps changes and a heartbeat, ignores non-numbers, turns booleans into 1/0, keeps the newest `cap`', async () => {
  const { pushSample } = await load();
  const b = [];
  assert.equal(pushSample(b, 1000, 5), true);
  assert.equal(pushSample(b, 2000, 5), false, 'same value, soon: nothing new');
  assert.equal(pushSample(b, 40000, 5), true, 'same value after the heartbeat is a sample');
  assert.equal(pushSample(b, 41000, 6), true);
  assert.equal(pushSample(b, 42000, undefined), false);
  assert.equal(pushSample(b, 42000, 'x'), false);
  assert.equal(pushSample(b, 42000, NaN), false);
  assert.equal(pushSample(b, 43000, true), true);
  assert.deepEqual(b, [
    [1000, 5],
    [40000, 5],
    [41000, 6],
    [43000, 1],
  ]);
  const r = [];
  for (let i = 0; i < 10; i++) pushSample(r, i * 1000, i, 4);
  assert.deepEqual(
    r.map((s) => s[1]),
    [6, 7, 8, 9],
  );
});

test('trendGeometry: the last samples of the window as a path, the band and the limits inside the range, a dot at the end', async () => {
  const { signalsFor, trendGeometry } = await load();
  const o2 = signalsFor('culture-tank', {}).O2;
  const empty = trendGeometry([], o2, { now: 1000, span: 1000, w: 100, h: 40 });
  assert.deepEqual([empty.path, empty.last], ['', null]);
  const one = trendGeometry([[1000, 8]], o2, { now: 1000, span: 1000, w: 100, h: 40 });
  assert.equal(one.path, '', 'a line needs two points');
  const g = trendGeometry(
    [
      [0, 9],
      [500, 8],
      [1000, 6],
    ],
    o2,
    { now: 1000, span: 1000, w: 100, h: 40 },
  );
  assert.match(g.path, /^M[\d.]+,[\d.]+L[\d.]+,[\d.]+L[\d.]+,[\d.]+$/);
  assert.ok(g.last[0] > 90 && g.last[0] <= 100, 'the newest sample is at the right edge');
  assert.ok(
    g.last[1] > 0 && g.last[1] < 40 && g.last[1] > g.path.split('L')[1].split(',')[1] * 1,
    'lower value, lower on screen',
  );
  assert.ok(
    g.lines.some((l) => l.key === 'lo'),
    'a limit inside the range is drawn',
  );
  assert.ok(g.lines.every((l) => l.y >= 0 && l.y <= 40));
  // samples older than the window are not drawn; the last one inside is held to `now` (a steady signal is a line)
  const held = trendGeometry(
    [
      [0, 9],
      [4000, 8],
      [5500, 7],
    ],
    o2,
    { now: 6000, span: 1000, w: 100, h: 40 },
  );
  assert.match(held.path, /^M3,[\d.]+L97,[\d.]+$/);
  assert.equal(trendGeometry([[0, 9]], o2, { now: 6000, span: 1000, w: 100, h: 40 }).path, '', 'nothing in the window');
  // a flat series still has a drawable range
  const flat = trendGeometry(
    [
      [0, 9],
      [1000, 9],
    ],
    o2,
    { now: 1000, span: 1000, w: 100, h: 40 },
  );
  assert.match(flat.path, /^M[\d.]+,[\d.]+L[\d.]+,[\d.]+$/);
  assert.ok(!flat.path.includes('NaN'));
});

test('trendGeometry: a short history fills the width (the window shrinks to the data), and the normal band is in the range', async () => {
  const { signalsFor, trendGeometry } = await load();
  const o2 = signalsFor('culture-tank', {}).O2; // band 7.5–10
  const g = trendGeometry(
    [
      [9900, 8.8],
      [9950, 9],
      [10000, 9.1],
    ],
    o2,
    { now: 10000, span: 300000, w: 100, h: 40 },
  );
  assert.equal(g.path.match(/^M([\d.]+),/)[1], '3', 'the oldest sample starts at the left edge (the padding)');
  assert.deepEqual([g.last[0]], [97]);
  assert.ok(
    g.band && g.band.h > 0 && g.band.y >= 0 && g.band.y + g.band.h <= 40.01,
    'the band is drawn inside the box',
  );
  // steady values inside the band: the band is more than the line, so the range was widened to show it whole
  assert.ok(g.band.h > 20);
});

// ------------------------------------------------------------------------------------------ colour style (T2)
const tokens = () =>
  require('node:fs').readFileSync(require('node:path').join(__dirname, '../ui/src/tokens.css'), 'utf8');
// the declarations of one block of tokens.css: { '--ok': '#34d399', … }
const block = (css, selector) => {
  const body = css.slice(css.indexOf(selector)).match(/\{([^}]*)\}/)[1];
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
};
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('themeOf: classic (colour) is the default, only isa101 is the grey look; anything else is classic', async () => {
  const { themeOf } = await load();
  assert.equal(themeOf('isa101'), 'isa101');
  for (const t of ['classic', undefined, null, '', 'ISA101', 42, {}]) assert.equal(themeOf(t), 'classic');
});

test('ink: one ink per quantity, from the chart series; none for booleans, and no two quantities share one (Level and the tank water do)', async () => {
  const { KINDS, signalsFor } = await load();
  const ink = (kind, k) => signalsFor(kind, {})[k].ink;
  assert.deepEqual(
    ['O2', 'Temp', 'Level'].map((k) => ink('culture-tank', k)),
    ['var(--series-1)', 'var(--series-4)', 'var(--series-5)'],
  );
  assert.deepEqual(
    ['Speed', 'Current'].map((k) => ink('pump', k)),
    ['var(--series-2)', 'var(--series-1)'],
  );
  for (const [kind, k] of [
    ['culture-tank', 'Feed'],
    ['pump', 'Run'],
    ['pump', 'Fault'],
  ])
    assert.equal(ink(kind, k), undefined);
  assert.equal(
    signalsFor('culture-tank', { O2: { lo: 7 } }).O2.ink,
    'var(--series-1)',
    'the node limits do not drop it',
  );
  for (const k of Object.values(KINDS)) {
    const inks = Object.values(k.signals)
      .map((d) => d.ink)
      .filter(Boolean);
    assert.equal(new Set(inks).size, inks.length, 'within one equipment each quantity has its own ink');
    assert.ok(!inks.includes('var(--series-3)'), 'amber is for limits and alarms, not for a quantity');
  }
});

test('stateTone: classic colours a normal state (running and a tank in service --ok, stopped --muted); abnormal and no data keep the alarm / grey colours; isa101 is today', async () => {
  const { signalsFor, summarize, stateTone, priVar } = await load();
  const tone = (theme, kind, tags) => stateTone(theme, kind, summarize(kind, signalsFor(kind, {}), tags));
  const ok = { O2: { v: 9 }, Temp: { v: 14 }, Level: { v: 70 } };
  assert.equal(tone('classic', 'culture-tank', ok), 'var(--ok)');
  assert.equal(tone('classic', 'pump', { Run: { v: true }, Speed: { v: 60 } }), 'var(--ok)');
  assert.equal(tone('classic', 'pump', { Run: { v: false }, Speed: { v: 0 } }), 'var(--muted)');
  assert.equal(tone('classic', 'pump', { Speed: { v: 0 } }), 'var(--muted)', 'no Run tag: not running');
  // abnormal always wins over the normal colour, in both looks
  for (const theme of ['classic', 'isa101']) {
    assert.equal(tone(theme, 'pump', { Run: { v: true }, Fault: { v: true }, Speed: { v: 60 } }), priVar(1));
    assert.equal(tone(theme, 'culture-tank', { ...ok, O2: { v: 6.2 } }), priVar(3));
    assert.equal(tone(theme, 'culture-tank', { ...ok, Level: { v: 96 } }), priVar(2));
    assert.equal(tone(theme, 'culture-tank', {}), 'var(--hmi-normal)', 'no data is grey');
    assert.equal(tone(theme, 'culture-tank', { O2: { v: 9, q: 'stale' } }), 'var(--hmi-normal)', 'stale is grey');
  }
  // isa101: the grey of today whatever the state
  assert.equal(tone('isa101', 'culture-tank', ok), 'var(--hmi-normal)');
  assert.equal(tone('isa101', 'pump', { Run: { v: true }, Speed: { v: 60 } }), 'var(--hmi-normal)');
});

test('priFg: the text of a priority badge is the foreground token of its status colour (alarm on 1, warn on the rest)', async () => {
  const { priFg } = await load();
  assert.equal(priFg(1), 'var(--alarm-fg)');
  for (const p of [2, 3, 4]) assert.equal(priFg(p), 'var(--warn-fg)');
});

test('tokens: no --eq-* palette, the classic look maps onto Tessera tokens and everything it uses is legible in both themes', async () => {
  const { KINDS, stateTone, summarize, signalsFor } = await load();
  const css = tokens();
  assert.ok(!/--eq-/.test(css.replace(/@keyframes[^{]*/g, '')), 'no --eq-* custom property is left in tokens.css');
  const classic = block(css, '\n[data-eq] {');
  assert.deepEqual(
    [1, 2, 3, 4].map((p) => classic[`--hmi-alarm-${p}`]),
    ['var(--alarm)', 'var(--warn)', 'var(--warn)', 'var(--muted)'],
    'classic alarms use the status tokens; isa101 keeps the --hmi-* ones',
  );
  const themes = { dark: block(css, ':root,'), light: block(css, "[data-theme='light'] {") };
  const tokenOf = (v) => v.match(/^var\((--[\w-]+)\)$/)[1];
  const tone = (kind, tags) => tokenOf(stateTone('classic', kind, summarize(kind, signalsFor(kind, {}), tags)));
  const marks = new Set([
    tone('culture-tank', { O2: { v: 9 } }),
    tone('pump', { Run: { v: true } }),
    '--warn',
    '--alarm',
    '--ok', // the normal band
    '--series-5', // the water
  ]);
  for (const k of Object.values(KINDS)) for (const d of Object.values(k.signals)) if (d.ink) marks.add(tokenOf(d.ink));
  for (const [name, t] of Object.entries(themes)) {
    for (const m of marks) {
      assert.ok(t[m], `${m} is missing in ${name}`);
      const r = contrast(t[m], t['--surface']);
      assert.ok(r >= 3, `${m} is ${r.toFixed(2)}:1 on the ${name} card, a graphic mark needs 3`);
    }
    // quantity values and units are text: they stay in --fg / --muted, which are AA
    for (const m of ['--fg', '--muted']) assert.ok(contrast(t[m], t['--surface']) >= 4.5, `${m} text on ${name}`);
    // the badge text on its status colour
    for (const [bg, fg] of [
      ['--alarm', '--alarm-fg'],
      ['--warn', '--warn-fg'],
    ])
      assert.ok(contrast(t[fg], t[bg]) >= 3, `${fg} on ${bg} in ${name}`);
  }
});

test('colour: the equipment components and the classic CSS hardcode no colour', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const src = (f) => fs.readFileSync(path.join(__dirname, '../ui/src', f), 'utf8');
  const files = [
    'lib/equipment.js',
    'lib/EquipmentBar.svelte',
    'lib/EquipmentGlyph.svelte',
    'lib/EquipmentTrend.svelte',
    'widgets/Equipment.svelte',
    'widgets/EquipmentFaceplate.svelte',
  ];
  const hex = /(color|fill|stroke|background|shadow)[^;\n]*(#[0-9a-f]{3,8}\b|rgb\()/i;
  for (const f of files) {
    const bad = src(f)
      .split('\n')
      .filter((l) => hex.test(l) && !l.includes('0 24px 60px -16px rgb(0 0 0')); // the dialogs' shadow
    assert.deepEqual(bad, [], `${f} hardcodes a colour`);
  }
  const css = src('tokens.css');
  const classic = css.slice(css.indexOf('/* Equipment card and faceplate'), css.indexOf("[data-accent='blue']"));
  assert.ok(classic.length > 100 && !/#[0-9a-f]{3,8}\b|rgb\(/i.test(classic.replace(/\/\*[\s\S]*?\*\//g, '')));
});

test("tagFor (S1): the signal's own tag, else <prefix>/<Signal>, else none", async () => {
  const { tagFor } = await load();
  const p = { prefix: 'RAS1/T101', tags: { Temp: 'PLC1/temp_t101' } };
  assert.equal(tagFor(p, 'Temp'), 'PLC1/temp_t101', 'explicit wins');
  assert.equal(tagFor(p, 'O2'), 'RAS1/T101/O2', 'the prefix fills the empty ones');
  assert.equal(tagFor({ prefix: 'RAS1/T101' }, 'Temp'), 'RAS1/T101/Temp', 'a node saved without tags');
  assert.equal(tagFor({ prefix: '', tags: {} }, 'Temp'), '', 'no prefix, no tag: not bound');
  assert.equal(tagFor({ prefix: '', tags: { Temp: 'a/b' } }, 'Level'), '');
});

test('the Node-RED dialog (nodes/hmi.html) takes the templates from the shared module, not from a copy of its own', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '../nodes/hmi.html'), 'utf8');
  assert.ok(!html.includes('EQUIPMENT_SIGNALS'), 'the literal copy of the signal table is gone');
  assert.match(html, /TesseraEditor\.equipment/);
  const core = fs.readFileSync(path.join(__dirname, '../nodes/tessera.html'), 'utf8');
  assert.match(core, /\/\/ shared:equipmentKinds/, 'the editor copy is generated (ui/scripts/build-shared.mjs)');
  assert.ok(!/const SIGNALS = \{/.test(fs.readFileSync(path.join(__dirname, '../nodes/hmi.js'), 'utf8')));
});

test('templates (S3): general ones first (tank, pump, motor, valve, compressor, heat exchanger, conveyor, agitator, silo, blower, custom), then the aquaculture ones; each with a library equipment symbol', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { KINDS, SYMBOLS } = await import('../ui/src/lib/equipment-kinds.js');
  assert.deepEqual(Object.keys(KINDS), [
    'tank',
    'pump',
    'motor',
    'valve',
    'compressor',
    'heat-exchanger',
    'conveyor',
    'agitator',
    'silo',
    'blower',
    'custom',
    'culture-tank',
    'feeder',
  ]);
  assert.deepEqual(
    Object.entries(KINDS)
      .filter(([, k]) => k.group === 'Aquaculture')
      .map(([id]) => id),
    ['culture-tank', 'feeder'],
  );
  const groups = Object.values(KINDS).map((k) => k.group);
  assert.deepEqual([...new Set(groups)], ['General', 'Aquaculture'], 'every template has a group, General first');
  assert.deepEqual(
    groups,
    groups.slice().sort((a, b) => (a === 'General' ? -1 : 1) - (b === 'General' ? -1 : 1)),
  );
  const dir = path.join(__dirname, '../ui/symbols/core');
  const library = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))
    .filter((m) => m.category === 'equipment')
    .map((m) => m.id);
  assert.deepEqual(Object.keys(SYMBOLS).sort(), library.sort(), 'every equipment symbol of the library is offered');
  const KEY = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/; // what the runtime accepts as a signal name
  for (const [id, k] of Object.entries(KINDS)) {
    assert.ok(library.includes(k.symbol) && k.symbol in SYMBOLS, `${id}: its symbol ${k.symbol} is in ui/symbols/core`);
    assert.ok(k.primary in k.signals && k.row.every((s) => s in k.signals), id);
    assert.ok(!k.signals[k.primary].bool, `${id}: the main reading is a number`);
    for (const [key, d] of Object.entries(k.signals)) {
      assert.match(key, KEY, `${id}: signal name`);
      if (d.bool) continue;
      const [min, max] = [d.min ?? 0, d.max ?? 100];
      const lim = ['lolo', 'lo', 'hi', 'hihi'].filter((l) => d[l] != null);
      assert.ok(min < max, `${id}.${key}: a scale that is a range`);
      assert.ok(
        lim.every((l, i) => d[l] > min && d[l] < max && (!i || d[lim[i - 1]] < d[l])),
        `${id}.${key}: limits`,
      );
      if (d.band) assert.ok(d.band[0] < d.band[1] && d.band[0] >= min && d.band[1] <= max, `${id}.${key}: band`);
    }
    const inks = Object.values(k.signals)
      .map((d) => d.ink)
      .filter(Boolean);
    assert.equal(new Set(inks).size, inks.length, `${id}: one ink per quantity`);
  }
  const keys = (id) => Object.keys(KINDS[id].signals);
  assert.deepEqual(keys('tank'), ['Level', 'Temp', 'Pressure']);
  assert.deepEqual([KINDS.tank.primary, KINDS.tank.row, KINDS.tank.symbol], ['Level', ['Temp', 'Pressure'], 'tank']);
  assert.deepEqual(
    ['Level', 'Temp', 'Pressure'].map((k) => KINDS.tank.signals[k].unit),
    ['%', '°C', 'bar'],
  );
  assert.deepEqual(keys('compressor'), ['Run', 'Fault', 'Pressure', 'Temp', 'Current']);
  assert.deepEqual([KINDS.compressor.symbol, KINDS.compressor.primary], ['compressor', 'Pressure']);
  assert.deepEqual(keys('heat-exchanger'), ['TempIn', 'TempOut', 'Flow']);
  assert.equal(KINDS['heat-exchanger'].symbol, 'heat-exchanger');
  assert.deepEqual(keys('conveyor'), ['Run', 'Fault', 'Speed']);
  assert.equal(KINDS.conveyor.symbol, 'conveyor');
  assert.deepEqual(keys('agitator'), ['Run', 'Fault', 'Speed', 'Current']);
  assert.deepEqual([KINDS.agitator.symbol, KINDS.agitator.signals.Speed.unit], ['motor', 'rpm'], 'drawn as a motor');
  assert.deepEqual(keys('silo'), ['Level', 'Weight', 'LowLevel']);
  assert.deepEqual(keys('blower'), ['Run', 'Fault', 'Speed', 'Pressure', 'Current']);
  assert.deepEqual(keys('feeder'), ['Run', 'Fault', 'Rate', 'Total']);
  assert.deepEqual(keys('valve'), ['Open', 'Fault', 'Position']);
  assert.deepEqual(keys('motor'), ['Run', 'Fault', 'Speed', 'Current']);
  assert.deepEqual(
    Object.keys(KINDS).filter((k) => Object.values(KINDS[k].signals).some((d) => d.role === 'command')),
    ['pump', 'motor', 'compressor', 'conveyor', 'agitator', 'blower', 'feeder'],
    'Start and Stop only on rotating machines and the feeder',
  );
});

test('culture-tank (S3, preserved): exactly the table the aquaculture tank had, the same limits and inks', async () => {
  const { KINDS } = await import('../ui/src/lib/equipment-kinds.js');
  assert.deepEqual(KINDS['culture-tank'], {
    label: 'Culture tank',
    group: 'Aquaculture',
    symbol: 'tank',
    primary: 'O2',
    row: ['Temp', 'Level', 'Feed'],
    signals: {
      O2: {
        label: 'Dissolved O₂',
        ink: 'var(--series-1)',
        short: 'O₂',
        unit: 'mg/L',
        dec: 1,
        min: 4,
        max: 12,
        lolo: 6,
        lo: 6.5,
        band: [7.5, 10],
      },
      Temp: {
        ink: 'var(--series-4)',
        label: 'Temp',
        unit: '°C',
        dec: 1,
        min: 4,
        max: 24,
        lo: 8,
        hi: 17,
        hihi: 20,
        band: [11, 15],
      },
      Level: {
        ink: 'var(--series-5)',
        label: 'Level',
        unit: '%',
        dec: 0,
        lolo: 10,
        lo: 20,
        hi: 90,
        hihi: 95,
        band: [40, 85],
      },
      Feed: { label: 'Feeder', bool: true, texts: ['Off', 'On'] },
    },
  });
});

test('the template selects are grouped: General first, then Aquaculture (inspector options, Node-RED dialog)', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { FIELDS } = await import('../ui/src/lib/catalog.js');
  const { KINDS } = await import('../ui/src/lib/equipment-kinds.js');
  const opts = FIELDS.equipment.find((f) => f.key === 'kind').options;
  assert.deepEqual(
    opts.map((o) => [o.value, o.group]),
    Object.entries(KINDS).map(([id, k]) => [id, k.group]),
  );
  const html = fs.readFileSync(path.join(__dirname, '../nodes/hmi.html'), 'utf8');
  assert.match(html, /<optgroup/, 'the dialog builds optgroups from the template groups');
  const insp = fs.readFileSync(path.join(__dirname, '../ui/src/shell/Inspector.svelte'), 'utf8');
  assert.match(insp, /<optgroup/);
  assert.match(html, /<option value="classic">Tessera/, 'the equipment theme is labelled Tessera (value classic)');
  assert.ok(
    FIELDS.equipment.find((f) => f.key === 'theme').options.some((o) => o.value === 'classic' && o.label === 'Tessera'),
  );
});

test('resolve (S2): the template, or the node signals when it has any (limits override a template only)', async () => {
  const { resolve } = await import('../ui/src/lib/equipment-kinds.js');
  const t = resolve('blower', { Speed: { hi: 80 } });
  assert.deepEqual(
    [t.primary, t.row, t.command, t.symbol, t.label],
    ['Pressure', ['Speed', 'Current', 'Fault'], 'Run', 'fan', 'Blower'],
  );
  assert.equal(t.defs.Speed.hi, 80);
  const mine = [
    { key: 'Open', bool: true, texts: ['Shut', 'Open'] },
    { key: 'Flow', unit: 'L/s', min: 0, max: 5 },
    { key: 'Temp', type: 'number', role: 'main' },
    { key: 'Go', type: 'bool', texts: ['Off', 'On'], role: 'command' },
    { key: 'Extra' },
    { key: 'More' },
  ];
  const c = resolve('custom', { Flow: { hi: 1 } }, mine);
  assert.deepEqual(Object.keys(c.defs), ['Open', 'Flow', 'Temp', 'Go', 'Extra', 'More']);
  assert.deepEqual([c.primary, c.row, c.command], ['Temp', ['Open', 'Flow', 'Go'], 'Go'], 'role main, three more');
  assert.equal(c.defs.Open.bool, true);
  assert.equal(c.defs.Go.bool, true, 'type bool');
  assert.equal(c.defs.Flow.hi, null, 'the limits of a node with signals are the signals own');
  assert.deepEqual([c.defs.Flow.min, c.defs.Flow.max, c.defs.Flow.lo], [0, 5, null]);
  assert.equal(c.defs.Flow.ink, 'var(--series-2)', 'a quantity without an ink gets one by position');
  const first = resolve('custom', {}, [{ key: 'A', bool: true }, { key: 'B' }, { key: 'C' }]);
  assert.equal(first.primary, 'B', 'else the first number');
  assert.deepEqual(first.row, ['A', 'C']);
  assert.deepEqual(Object.keys(resolve('custom', {}).defs), ['Value'], 'custom without signals starts with one');
  assert.equal(resolve('nope', {}).label, 'Tank', 'an unknown kind is the generic tank');
});

test('headerTag (S2): the prefix, else a note that the tags are per signal, else none', async () => {
  const { headerTag } = await load();
  assert.equal(headerTag({ prefix: 'RAS1/T101', tags: {} }), 'RAS1/T101');
  assert.equal(headerTag({ prefix: '', tags: { Temp: 'a/b' } }), 'per-signal tags');
  assert.equal(headerTag({ prefix: '', tags: {} }), 'no tags');
  assert.equal(headerTag({}), 'no tags');
});

test('equipment with custom signals: summarize, tone and the text follow the signals, not the kind name', async () => {
  const { signalsFor, summarize, stateTone } = await load();
  const defs = signalsFor('custom', {}, [
    { key: 'Go', bool: true, texts: ['Off', 'On'], role: 'command' },
    { key: 'Salt', unit: 'ppt', max: 40, hi: 30 },
  ]);
  const run = (tags) => summarize('custom', defs, tags, 'Salt');
  assert.equal(run({ Go: { v: true }, Salt: { v: 10 } }).text, 'Normal');
  assert.equal(run({ Salt: { v: 31 } }).text, 'Salt high');
  const blower = signalsFor('blower', {});
  assert.equal(summarize('blower', blower, { Run: { v: true }, Pressure: { v: 300 } }).text, 'Running');
  assert.equal(summarize('blower', blower, { Run: { v: false }, Pressure: { v: 300 } }).text, 'Stopped');
  assert.equal(
    stateTone('classic', 'blower', summarize('blower', blower, { Run: { v: false }, Pressure: { v: 1 } })),
    'var(--muted)',
  );
  assert.equal(
    stateTone('classic', 'blower', summarize('blower', blower, { Run: { v: true }, Pressure: { v: 300 } })),
    'var(--ok)',
  );
  assert.equal(
    stateTone('classic', 'silo', summarize('silo', signalsFor('silo', {}), { Level: { v: 50 } })),
    'var(--ok)',
  );
});

test('generic tank and compressor (S3): their own limits raise the alarms, Level has no water-treatment bias', async () => {
  const { signalsFor, summarize } = await load();
  const t = signalsFor('tank', {});
  let s = summarize('tank', t, { Level: { v: 50 }, Temp: { v: 30 }, Pressure: { v: 3 } });
  assert.deepEqual([s.kind, s.text], ['normal', 'Normal']);
  s = summarize('tank', t, { Level: { v: 50 }, Pressure: { v: 9 } });
  assert.deepEqual([s.kind, s.pri, s.key], ['alarm', 2, 'Pressure'], 'over hihi 8.5 bar');
  s = summarize('tank', t, { Level: { v: 96 } });
  assert.deepEqual([s.pri, s.key, s.text], [2, 'Level', 'Level high high']);
  const c = signalsFor('compressor', {});
  s = summarize('compressor', c, { Pressure: { v: 7 }, Temp: { v: 105 }, Run: { v: true } });
  assert.deepEqual([s.kind, s.pri, s.key], ['alarm', 3, 'Temp'], 'over hi 100 °C');
});

// ---- #332 alarm-engine state (state.alarms: { <tag>: [{ id, severity, ack, cleared, firstOut?, shelved?, level? }] })
const eng = (id, extra = {}) => ({ id, severity: 'major', ack: false, cleared: false, ...extra });
const SHELF = { user: 'ana', reason: 'sensor drift', until: 1_900_000_000_000 };

test('engine (S4): a signal whose engine alarms are all shelved stops counting in the urgency and carries its shelf; a live one still counts', async () => {
  const { signalsFor, summarize, engineState } = await load();
  const defs = signalsFor('culture-tank', {});
  const p = { prefix: 'tank1' };
  const tags = { O2: { v: 5 }, Temp: { v: 14 }, Level: { v: 96 } }; // O2 low low (2), Level high high (2)
  const alarms = {
    'tank1/Level': [eng('a', { shelved: SHELF }), eng('b', { cleared: true })],
    'tank1/O2': [eng('c', { shelved: SHELF }), eng('d')],
  };
  const e = engineState(alarms, p, defs);
  assert.deepEqual(Object.keys(e.shelved), ['Level'], 'cleared ones do not count; O2 has a live unshelved alarm');
  assert.deepEqual(e.shelved.Level, SHELF);
  const s = summarize('culture-tank', defs, tags, undefined, e.shelved);
  assert.deepEqual([s.kind, s.pri, s.key, s.count], ['alarm', 2, 'O2', 1]);
  assert.deepEqual(s.evals.Level.shelved, SHELF);
  assert.equal(s.evals.Level.pri, 0);
  assert.equal(s.evals.Level.limit, 'hihi', 'the limit is still judged, only its weight goes');
  // everything shelved: normal, no urgency
  const all = engineState(
    { 'tank1/Level': [eng('a', { shelved: SHELF })], 'tank1/O2': [eng('c', { shelved: SHELF })] },
    p,
    defs,
  );
  const n = summarize('culture-tank', defs, tags, undefined, all.shelved);
  assert.deepEqual([n.kind, n.pri, n.count, n.text], ['normal', 0, 0, 'Normal']);
  // per-signal tags and a shelf without a user
  const own = engineState(
    { 'plant/lvl': [eng('a', { shelved: { reason: 'x', until: 1 } })] },
    { tags: { Level: 'plant/lvl' } },
    defs,
  );
  assert.deepEqual(Object.keys(own.shelved), ['Level']);
});

test('engine (S3): firstOut on any alarm of the equipment tags is the first-out mark', async () => {
  const { signalsFor, engineState } = await load();
  const defs = signalsFor('pump', {});
  const p = { prefix: 'p1' };
  assert.equal(engineState({ 'p1/Fault': [eng('a', { firstOut: true })] }, p, defs).firstOut, true);
  assert.equal(
    engineState({ 'p1/Fault': [eng('a')], 'p1/Speed': [eng('b', { firstOut: false })] }, p, defs).firstOut,
    false,
  );
  assert.equal(
    engineState({ 'other/Fault': [eng('a', { firstOut: true })] }, p, defs).firstOut,
    false,
    'a tag the equipment does not use',
  );
});

test('engine (S5): the level is the highest of the non-shelved alarms of its tags, 0 for none', async () => {
  const { signalsFor, engineState } = await load();
  const defs = signalsFor('pump', {});
  const p = { prefix: 'p1' };
  const alarms = {
    'p1/Fault': [eng('a', { level: 2 }), eng('b', { level: 3, shelved: SHELF })],
    'p1/Speed': [eng('c', { level: 1 })],
  };
  assert.equal(engineState(alarms, p, defs).level, 2);
  assert.equal(engineState({ 'p1/Fault': [eng('a')] }, p, defs).level, 0);
  assert.equal(engineState({ 'p1/Fault': [eng('a', { level: 4, shelved: SHELF })] }, p, defs).level, 0);
});

test('engine: without a source (no state.alarms) nothing changes', async () => {
  const { signalsFor, summarize, engineState } = await load();
  const defs = signalsFor('culture-tank', {});
  assert.equal(engineState(undefined, { prefix: 'tank1' }, defs), null);
  const tags = { O2: { v: 5 }, Level: { v: 96 } };
  assert.deepEqual(summarize('culture-tank', defs, tags, undefined, undefined), summarize('culture-tank', defs, tags));
  assert.deepEqual(summarize('culture-tank', defs, tags, undefined, {}), summarize('culture-tank', defs, tags));
  const s = summarize('culture-tank', defs, tags);
  assert.deepEqual([s.pri, s.count, 'shelved' in s.evals.O2], [2, 2, false]);
});
