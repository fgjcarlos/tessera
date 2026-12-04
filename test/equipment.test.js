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
// the declarations of one theme block of tokens.css: { '--eq-run': '#34d399', … }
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

test('ink: one ink per quantity, a token of the classic theme; none for booleans, and no two quantities share one', async () => {
  const { KINDS, signalsFor } = await load();
  const ink = (kind, k) => signalsFor(kind, {})[k].ink;
  assert.deepEqual(
    ['O2', 'Temp', 'Level'].map((k) => ink('tank', k)),
    ['var(--eq-o2)', 'var(--eq-temp)', 'var(--eq-level)'],
  );
  assert.deepEqual(
    ['Speed', 'Current'].map((k) => ink('pump', k)),
    ['var(--eq-speed)', 'var(--eq-current)'],
  );
  for (const [kind, k] of [
    ['tank', 'Feed'],
    ['pump', 'Run'],
    ['pump', 'Fault'],
  ])
    assert.equal(ink(kind, k), undefined);
  assert.equal(signalsFor('tank', { O2: { lo: 7 } }).O2.ink, 'var(--eq-o2)', 'the node limits do not drop it');
  const inks = Object.values(KINDS).flatMap((k) =>
    Object.values(k.signals)
      .map((d) => d.ink)
      .filter(Boolean),
  );
  assert.equal(new Set(inks).size, inks.length);
});

test('stateTone: classic colours a normal state (running green, stopped grey, a tank in service green); abnormal and no data keep the alarm / grey colours; isa101 is today', async () => {
  const { signalsFor, summarize, stateTone, priVar } = await load();
  const tone = (theme, kind, tags) => stateTone(theme, kind, summarize(kind, signalsFor(kind, {}), tags));
  const ok = { O2: { v: 9 }, Temp: { v: 14 }, Level: { v: 70 } };
  assert.equal(tone('classic', 'tank', ok), 'var(--eq-run)');
  assert.equal(tone('classic', 'pump', { Run: { v: true }, Speed: { v: 60 } }), 'var(--eq-run)');
  assert.equal(tone('classic', 'pump', { Run: { v: false }, Speed: { v: 0 } }), 'var(--eq-stop)');
  assert.equal(tone('classic', 'pump', { Speed: { v: 0 } }), 'var(--eq-stop)', 'no Run tag: not running');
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
  // a normal card never wears an alarm colour
  const alarms = [1, 2, 3, 4].map(priVar);
  for (const t of [tone('classic', 'tank', ok), tone('classic', 'pump', { Run: { v: false } })])
    assert.ok(!alarms.includes(t));
});

test('tokens: every --eq-* the colour style uses exists in the dark and the light theme, and the ones used as text pass AA on the card', async () => {
  const { KINDS } = await load();
  const css = tokens();
  const themes = { dark: block(css, ':root,'), light: block(css, "[data-theme='light'] {") };
  const used = new Set(['run', 'stop', 'water', 'band']);
  for (const k of Object.values(KINDS))
    for (const d of Object.values(k.signals)) if (d.ink) used.add(d.ink.match(/--eq-([\w-]+)/)[1]);
  for (const [name, t] of Object.entries(themes)) {
    for (const u of used) assert.ok(t[`--eq-${u}`], `--eq-${u} is missing in ${name}`);
    for (const u of [...used].filter((x) => x !== 'water' && x !== 'band')) {
      const r = contrast(t[`--eq-${u}`], t['--surface']);
      assert.ok(r >= 4.5, `--eq-${u} is ${r.toFixed(2)}:1 on the ${name} card, AA text needs 4.5`);
    }
  }
});
