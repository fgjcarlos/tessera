'use strict';
// The equipment widget's pure logic (HMI spike #118): signal table and limits, limit evaluation, the in-browser
// history ring and the trend geometry. The runtime half (tags → state, commands) is in runtime.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/lib/equipment.js');

test('signal table: each kind lists its signals, one of them the primary, and limits override the defaults', async () => {
  const { KINDS, signalsFor } = await load();
  assert.deepEqual(Object.keys(KINDS.tank.signals), ['O2', 'Temp', 'Level', 'Feed']);
  assert.deepEqual(Object.keys(KINDS.pump.signals), ['Run', 'Fault', 'Speed', 'Current']);
  for (const k of Object.values(KINDS)) assert.ok(k.primary in k.signals && k.row.every((s) => s in k.signals));
  const d = signalsFor('tank', { O2: { lo: 7, hi: null, bogus: 1 }, Nope: { lo: 1 } });
  assert.equal(d.O2.lo, 7);
  assert.equal(d.O2.lolo, 6, 'unmentioned limits keep their default');
  assert.equal(d.Temp.hi, KINDS.tank.signals.Temp.hi);
  assert.equal('bogus' in d.O2, false);
  assert.equal('Nope' in d, false);
  assert.equal(signalsFor('nope', {}).O2.unit, 'mg/L', 'an unknown kind is a tank');
});

test('evalSignal: limits give the priority (2 beyond the second limit, 3 beyond the first), edges are normal', async () => {
  const { signalsFor, evalSignal } = await load();
  const o2 = signalsFor('tank', {}).O2; // lolo 6, lo 6.5
  const at = (v, q) => evalSignal(o2, { v, ...(q ? { q } : {}) });
  assert.deepEqual([at(8).limit, at(8).pri, at(8).status], [null, 0, 'good']);
  assert.deepEqual([at(6.5).limit, at(6.5).pri], [null, 0]);
  assert.deepEqual([at(6.4).limit, at(6.4).pri], ['lo', 3]);
  assert.deepEqual([at(6).limit, at(6).pri], ['lo', 3]);
  assert.deepEqual([at(5.9).limit, at(5.9).pri], ['lolo', 2]);
  const lvl = signalsFor('tank', {}).Level; // hi 90, hihi 95
  assert.deepEqual([evalSignal(lvl, { v: 91 }).limit, evalSignal(lvl, { v: 96 }).limit], ['hi', 'hihi']);
  assert.deepEqual([evalSignal(lvl, { v: 96 }).pri, evalSignal(lvl, { v: 96 }).dir], [2, 'high']);
  assert.equal(at(5.9).dir, 'low');
  // a limit set to null is off
  assert.equal(evalSignal(signalsFor('tank', { O2: { lo: null, lolo: null } }).O2, { v: 1 }).limit, null);
});

test('evalSignal: no tag, no value or bad quality is no data and never an alarm; stale keeps value and limit', async () => {
  const { signalsFor, evalSignal } = await load();
  const o2 = signalsFor('tank', {}).O2;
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
  const t = signalsFor('tank', {});
  let s = summarize('tank', t, { O2: { v: 9 }, Temp: { v: 14 }, Level: { v: 70 } });
  assert.deepEqual([s.kind, s.pri, s.text], ['normal', 0, 'Normal']);
  s = summarize('tank', t, { O2: { v: 6.2 }, Temp: { v: 14 }, Level: { v: 96 } });
  assert.deepEqual([s.kind, s.pri, s.key, s.text], ['alarm', 2, 'Level', 'Level high high']);
  s = summarize('tank', t, { O2: { v: 5 }, Level: { v: 96 } });
  assert.deepEqual([s.pri, s.key, s.text], [2, 'O2', 'O₂ low low'], 'the first of equal priority, in table order');
  assert.equal(s.count, 2, 'how many signals are in alarm');
  s = summarize('tank', t, { O2: { v: 6.2 } });
  assert.deepEqual([s.pri, s.text], [3, 'O₂ low']);
  s = summarize('tank', t, {});
  assert.deepEqual([s.kind, s.text], ['bad', 'No data']);
  s = summarize('tank', t, { O2: { v: 9, q: 'bad' }, Level: { v: 50 } });
  assert.deepEqual([s.kind, s.text], ['bad', 'No data']);
  s = summarize('tank', t, { O2: { v: 9, q: 'stale' } });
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
  const o2 = signalsFor('tank', {}).O2; // 4–12
  assert.equal(fmtVal(o2, 5.84), '5.8');
  assert.equal(fmtVal(o2, undefined), '—');
  assert.equal(fmtVal(o2, null), '—');
  assert.equal(fmtVal(signalsFor('tank', {}).Level, 74.4), '74');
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
  const o2 = signalsFor('tank', {}).O2;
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
  const o2 = signalsFor('tank', {}).O2; // band 7.5–10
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
    ['O2', 'Temp', 'Level'].map((k) => ink('tank', k)),
    ['var(--series-1)', 'var(--series-4)', 'var(--series-5)'],
  );
  assert.deepEqual(
    ['Speed', 'Current'].map((k) => ink('pump', k)),
    ['var(--series-2)', 'var(--series-1)'],
  );
  for (const [kind, k] of [
    ['tank', 'Feed'],
    ['pump', 'Run'],
    ['pump', 'Fault'],
  ])
    assert.equal(ink(kind, k), undefined);
  assert.equal(signalsFor('tank', { O2: { lo: 7 } }).O2.ink, 'var(--series-1)', 'the node limits do not drop it');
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
  assert.equal(tone('classic', 'tank', ok), 'var(--ok)');
  assert.equal(tone('classic', 'pump', { Run: { v: true }, Speed: { v: 60 } }), 'var(--ok)');
  assert.equal(tone('classic', 'pump', { Run: { v: false }, Speed: { v: 0 } }), 'var(--muted)');
  assert.equal(tone('classic', 'pump', { Speed: { v: 0 } }), 'var(--muted)', 'no Run tag: not running');
  // abnormal always wins over the normal colour, in both looks
  for (const theme of ['classic', 'isa101']) {
    assert.equal(tone(theme, 'pump', { Run: { v: true }, Fault: { v: true }, Speed: { v: 60 } }), priVar(1));
    assert.equal(tone(theme, 'tank', { ...ok, O2: { v: 6.2 } }), priVar(3));
    assert.equal(tone(theme, 'tank', { ...ok, Level: { v: 96 } }), priVar(2));
    assert.equal(tone(theme, 'tank', {}), 'var(--hmi-normal)', 'no data is grey');
    assert.equal(tone(theme, 'tank', { O2: { v: 9, q: 'stale' } }), 'var(--hmi-normal)', 'stale is grey');
  }
  // isa101: the grey of today whatever the state
  assert.equal(tone('isa101', 'tank', ok), 'var(--hmi-normal)');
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
    tone('tank', { O2: { v: 9 } }),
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

test('templates (S2): tank, pump, silo, blower, feeder, valve, motor and custom, each with a library equipment symbol', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { KINDS, SYMBOLS } = await import('../ui/src/lib/equipment-kinds.js');
  assert.deepEqual(Object.keys(KINDS), ['tank', 'pump', 'silo', 'blower', 'feeder', 'valve', 'motor', 'custom']);
  const dir = path.join(__dirname, '../ui/symbols/core');
  const library = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))
    .filter((m) => m.category === 'equipment')
    .map((m) => m.id);
  assert.deepEqual(Object.keys(SYMBOLS).sort(), library.sort(), 'every equipment symbol of the library is offered');
  for (const [id, k] of Object.entries(KINDS)) {
    assert.ok(k.symbol in SYMBOLS, `${id}: its symbol is in the library`);
    assert.ok(k.primary in k.signals && k.row.every((s) => s in k.signals), id);
    const inks = Object.values(k.signals)
      .map((d) => d.ink)
      .filter(Boolean);
    assert.equal(new Set(inks).size, inks.length, `${id}: one ink per quantity`);
  }
  assert.deepEqual(Object.keys(KINDS.silo.signals), ['Level', 'Weight', 'LowLevel']);
  assert.deepEqual(Object.keys(KINDS.blower.signals), ['Run', 'Fault', 'Speed', 'Pressure', 'Current']);
  assert.deepEqual(Object.keys(KINDS.feeder.signals), ['Run', 'Fault', 'Rate', 'Total']);
  assert.deepEqual(Object.keys(KINDS.valve.signals), ['Open', 'Fault', 'Position']);
  assert.deepEqual(Object.keys(KINDS.motor.signals), ['Run', 'Fault', 'Speed', 'Current']);
  assert.deepEqual(
    Object.keys(KINDS).filter((k) => Object.values(KINDS[k].signals).some((d) => d.role === 'command')),
    ['pump', 'blower', 'feeder', 'motor'],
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
  assert.equal(resolve('nope', {}).label, 'Culture tank', 'an unknown kind is a tank');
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
