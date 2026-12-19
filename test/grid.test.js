'use strict';
// Dashboard grid (#74): config cleaning and conversions between grids.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let G;
test.before(async () => {
  G = { ...(await import('../ui/src/lib/grid.js')), ...(await import('../ui/src/lib/grid-convert.js')) };
});

test('cleanGrid (#148): any integer 4–48 columns, rows within 16–240 px', () => {
  assert.deepEqual(G.cleanGrid(24, 48), { cols: 24, rowHeight: 48 });
  assert.deepEqual(G.cleanGrid('24', '64.4'), { cols: 24, rowHeight: 64 });
  // odd values are valid now (they used to fall back to 12); out of range is clamped
  assert.deepEqual(G.cleanGrid(16, 10), { cols: 16, rowHeight: 16 });
  assert.deepEqual(G.cleanGrid(36.4, 20), { cols: 36, rowHeight: 20 });
  assert.deepEqual(G.cleanGrid(48, 240), { cols: 48, rowHeight: 240 });
  assert.deepEqual(G.cleanGrid(4, 16), { cols: 4, rowHeight: 16 });
  assert.deepEqual(G.cleanGrid(3, 15), { cols: 4, rowHeight: 16 });
  assert.deepEqual(G.cleanGrid(100, 900), { cols: 48, rowHeight: 240 });
  // not a number: the defaults
  assert.deepEqual(G.cleanGrid(undefined, ''), { cols: 12, rowHeight: 104 });
  assert.deepEqual(G.cleanGrid('x', null), { cols: 12, rowHeight: 104 });
  assert.deepEqual(G.cleanGrid(-5, 0), { cols: 12, rowHeight: 104 });
});

test('per-device columns (#148): tablet 4–16 (0 = follow the desktop grid), phone 2–8 (default 4)', () => {
  assert.equal(G.cleanTablet(undefined), 0);
  assert.equal(G.cleanTablet(''), 0);
  assert.equal(G.cleanTablet(0), 0);
  assert.equal(G.cleanTablet('x'), 0);
  assert.equal(G.cleanTablet(8), 8);
  assert.equal(G.cleanTablet('7.6'), 8);
  assert.equal(G.cleanTablet(2), 4);
  assert.equal(G.cleanTablet(40), 16);
  assert.equal(G.cleanPhone(undefined), 4);
  assert.equal(G.cleanPhone('x'), 4);
  assert.equal(G.cleanPhone(0), 4);
  assert.equal(G.cleanPhone(6), 6);
  assert.equal(G.cleanPhone(1), 2);
  assert.equal(G.cleanPhone(30), 8);
});

test('presets and the gap rule (#148): 16 px up to 24 columns, 8 px above', () => {
  assert.deepEqual(
    Object.values(G.GRIDS).map((g) => [g.label, g.cols, g.rowHeight]),
    [
      ['Normal', 12, 104],
      ['Fine', 24, 44],
      ['Extra fine', 48, 20],
    ],
  );
  assert.deepEqual(
    [4, 12, 24, 25, 36, 48].map((c) => G.gapOf(c)),
    [16, 16, 16, 8, 8, 8],
  );
  assert.equal(G.presetOf({ cols: 48, rowHeight: 20 }), 'xfine');
  assert.equal(G.presetOf({ cols: 36, rowHeight: 20 }), null);
});

test('gapOf (#385): Normal 16/8 px, Tight half, None 0; an unknown gap is Normal; phones 12/6/0', () => {
  const cols = [4, 12, 24, 25, 36, 48];
  assert.deepEqual(
    cols.map((c) => G.gapOf(c, '')),
    [16, 16, 16, 8, 8, 8],
  );
  assert.deepEqual(
    cols.map((c) => G.gapOf(c, 'tight')),
    [8, 8, 8, 4, 4, 4],
  );
  assert.deepEqual(
    cols.map((c) => G.gapOf(c, 'none')),
    [0, 0, 0, 0, 0, 0],
  );
  for (const bad of ['wide', 'None', 0, null, 5, {}, 'toString']) assert.equal(G.gapOf(12, bad), 16, String(bad));
  assert.deepEqual(
    ['', 'tight', 'none', 'x'].map((g) => G.phoneGapOf(g)),
    [12, 6, 0, 12],
  );
  assert.deepEqual(['', 'tight', 'none', 'x'].map(G.cleanGap), ['', 'tight', 'none', '']);
  assert.equal(G.cleanGap(undefined), '');
  assert.equal(G.cleanGap('toString'), '');
});

test('cleanGridConfig (#385) carries a validated gap next to the grid keys', () => {
  assert.deepEqual(G.cleanGridConfig({}), { gridCols: 12, rowHeight: 104, tabletCols: 0, phoneCols: 4, gap: '' });
  for (const gap of ['', 'tight', 'none']) assert.equal(G.cleanGridConfig({ gap }).gap, gap);
  for (const gap of [undefined, null, 'Tight', 'wide', 1, true, [], 'toString'])
    assert.equal(G.cleanGridConfig({ gap }).gap, '', String(gap));
});

test('convert (#385): a custom gap changes the measure, Normal stays as it was; presets are exact only with Normal', () => {
  const { normal, fine, xfine } = G.GRIDS;
  const none = (g) => ({ ...g, gap: 'none' });
  const tight = (g) => ({ ...g, gap: 'tight' });
  // '' (or no gap key) is exactly the old conversion
  assert.deepEqual(G.convert({ width: 6, height: 1, col: 3, row: 2 }, { ...normal, gap: '' }, fine), {
    width: 12,
    height: 2,
    col: 6,
    row: 4,
  });
  // gap 0: a row is its own height, so 104 px = 104/44 fine rows: the round trip is no longer exact
  const g = { width: 6, height: 1, col: 3, row: 2 };
  const f = G.convert(g, none(normal), none(fine));
  assert.deepEqual(f, { width: 12, height: 2, col: 6, row: 5 }); // 2·104/44 = 4.7 → 5 rows down; 104/44 = 2.4 → 2 rows
  // and a Fine row (44 px) is 0.42 of a Normal row (104 px): there and back it is no longer the same widget
  const small = { width: 2, height: 1, col: 2, row: 3 };
  const there = G.convert(small, none(fine), none(normal));
  assert.deepEqual(there, { width: 1, height: 1, col: 1, row: 1 });
  assert.deepEqual(G.convert(there, none(normal), none(fine)), { width: 2, height: 2, col: 2, row: 2 });
  // tight (8 px, 4 above 24 columns): Normal ↔ Extra fine measure with the smaller gap, 4
  assert.deepEqual(G.convert({ width: 5, height: 1, col: 3, row: 1 }, tight(normal), tight(xfine)), {
    width: 20,
    height: 5,
    col: 12,
    row: 5,
  }); // (104+4)/(20+4) = 4.5 → 5 rows
  assert.deepEqual(G.sizeIn([3, 1], none(G.GRIDS.xfine)), [12, 5]); // 104/20 = 5.2 → 5
  assert.equal(G.rowsIn(2, none(normal), none(fine)), 5);
  // a gap that is the same on both sides never moves a widget in a same-size conversion
  for (const gap of ['', 'tight', 'none'])
    assert.deepEqual(G.convert(g, { ...normal, gap }, { ...normal, gap }), g, gap);
});

test('convert: normal → fine keeps the place on screen, and back', () => {
  const { normal, fine } = G.GRIDS;
  const g = { width: 6, height: 1, col: 3, row: 2 };
  const f = G.convert(g, normal, fine);
  assert.deepEqual(f, { width: 12, height: 2, col: 6, row: 4 }); // exact: 2 fine rows + gap = 1 normal row
  assert.deepEqual(G.convert(f, fine, normal), g);
  // unplaced widgets stay unplaced; widths stay inside the grid
  assert.deepEqual(G.convert({ width: 12, height: 3, col: null, row: null }, normal, fine), {
    width: 24,
    height: 6,
    col: null,
    row: null,
  });
  assert.deepEqual(G.convert({ width: 1, height: 1, col: 23, row: 0 }, fine, normal), {
    width: 1,
    height: 1,
    col: 11,
    row: 0,
  });
});

test('sizeIn, rowsIn and presetOf', () => {
  assert.deepEqual(G.sizeIn([3, 1], G.GRIDS.fine), [6, 2]);
  assert.deepEqual(G.sizeIn([6, 3], G.GRIDS.normal), [6, 3]);
  assert.equal(G.rowsIn(4, G.GRIDS.normal, G.GRIDS.fine), 8);
  assert.equal(G.rowsIn(undefined, G.GRIDS.normal, G.GRIDS.fine), undefined);
  assert.equal(G.presetOf({ cols: 24, rowHeight: 44 }), 'fine');
  // every size and row converts exactly both ways with the presets
  for (let h = 1; h < 10; h++)
    for (let r = 0; r < 10; r++) {
      const g = { width: 4, height: h, col: 2, row: r };
      const f = G.convert(g, G.GRIDS.normal, G.GRIDS.fine);
      assert.deepEqual([f.height, f.row], [2 * h, 2 * r]);
      assert.deepEqual(G.convert(f, G.GRIDS.fine, G.GRIDS.normal), g);
    }
  assert.equal(G.presetOf({ cols: 24, rowHeight: 60 }), null);
});

test('convert (#148): Normal ↔ Extra fine is exact (4 rows of 20 + 3 gaps of 8 = 104 px)', () => {
  const { normal, fine, xfine } = G.GRIDS;
  // Fine ↔ Extra fine: a Normal row (2 fine rows) is 4 extra fine rows, both ways
  assert.deepEqual(G.convert({ width: 8, height: 2, col: 2, row: 2 }, fine, xfine), {
    width: 16,
    height: 4,
    col: 4,
    row: 4,
  });
  assert.deepEqual(G.convert({ width: 16, height: 4, col: 4, row: 4 }, xfine, fine), {
    width: 8,
    height: 2,
    col: 2,
    row: 2,
  });
  for (let h = 1; h < 8; h++)
    for (let r = 0; r < 8; r++) {
      const g = { width: 5, height: h, col: 3, row: r };
      const x = G.convert(g, normal, xfine);
      assert.deepEqual([x.width, x.col, x.height, x.row], [20, 12, 4 * h, 4 * r]);
      assert.deepEqual(G.convert(x, xfine, normal), g);
    }
  assert.deepEqual(G.sizeIn([3, 1], G.GRIDS.xfine), [12, 4]);
  assert.equal(G.rowsIn(2, G.GRIDS.normal, G.GRIDS.xfine), 8);
});

test('convert (#148): any column count; a non-multiple (12 → 10) stays inside and resolves without overlaps', async () => {
  const P = await import('../ui/src/lib/placement.js');
  const from = G.GRIDS.normal;
  const to = { cols: 10, rowHeight: 104 };
  const items = [
    { id: 'a', col: 0, row: 0, w: 5, h: 1 },
    { id: 'b', col: 5, row: 0, w: 5, h: 1 },
    { id: 'c', col: 10, row: 0, w: 2, h: 1 },
    { id: 'd', col: 0, row: 1, w: 12, h: 2 },
  ];
  const conv = items.map((it) => {
    const c = G.convert({ width: it.w, height: it.h, col: it.col, row: it.row }, from, to);
    assert.ok(c.width >= 1 && c.col >= 0 && c.col + c.width <= 10, `${it.id} inside the grid`);
    return { id: it.id, col: c.col, row: c.row, w: c.width, h: c.height };
  });
  const done = P.resolve(conv, [], 10);
  for (const [i, a] of done.entries())
    for (const b of done.slice(i + 1))
      assert.ok(
        !(a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h),
        `${a.id} overlaps ${b.id}`,
      );
  // 4 columns: the narrowest grid
  assert.deepEqual(G.convert({ width: 12, height: 1, col: 0, row: 0 }, from, { cols: 4, rowHeight: 104 }), {
    width: 4,
    height: 1,
    col: 0,
    row: 0,
  });
});

test('tabletSpan (#148): widths scale to the tablet count (round, clamp 1..count); same count keeps them', () => {
  assert.equal(G.tabletSpan(12, 12, 8), 8);
  assert.equal(G.tabletSpan(6, 12, 8), 4);
  assert.equal(G.tabletSpan(3, 12, 8), 2);
  assert.equal(G.tabletSpan(1, 12, 4), 1); // never below one column
  assert.equal(G.tabletSpan(1, 48, 4), 1);
  assert.equal(G.tabletSpan(24, 48, 16), 8);
  assert.equal(G.tabletSpan(20, 12, 12), 12); // wider than the grid: clamped
  for (const w of [1, 4, 7, 12]) assert.equal(G.tabletSpan(w, 12, 12), w);
});

test('phoneSpan (#148): compact widgets take half the phone columns, the rest all; 4 columns = as before', () => {
  const old = (w, h, cols, row, compact) => ((w * 12) / cols <= 3 && h * (row + 16) <= 120 && compact ? 2 : 4);
  for (const cols of [12, 24])
    for (const row of [32, 44, 80, 104, 110, 240])
      for (const w of [1, 3, 4, 6, 12, 24])
        for (const h of [1, 2, 3])
          for (const compact of [true, false])
            assert.equal(G.phoneSpan({ width: w, height: h }, cols, row, 4, compact), old(w, h, cols, row, compact));
  assert.equal(G.phoneSpan({ width: 3, height: 1 }, 12, 104, 6, true), 3);
  assert.equal(G.phoneSpan({ width: 3, height: 1 }, 12, 104, 2, true), 1);
  assert.equal(G.phoneSpan({ width: 3, height: 1 }, 12, 104, 6, false), 6);
  assert.equal(G.phoneSpan({ width: 12, height: 1 }, 12, 104, 6, true), 6);
  // 48 columns: 4 rows of 20 + gaps of 8 are the 104 px of one Normal row
  assert.equal(G.phoneSpan({ width: 12, height: 4 }, 48, 20, 4, true), 2);
  assert.equal(G.phoneSpan({ width: 12, height: 5 }, 48, 20, 4, true), 4);
  // gap (#385): the 120 px limit counts rows with the dashboard's gap; no gap argument = Normal
  assert.equal(G.phoneSpan({ width: 3, height: 1 }, 12, 104, 4, true, ''), 2);
  assert.equal(G.phoneSpan({ width: 3, height: 1 }, 12, 110, 4, true), 4); // 110 + 16 > 120
  assert.equal(G.phoneSpan({ width: 3, height: 1 }, 12, 110, 4, true, 'none'), 2); // 110 + 0
  assert.equal(G.phoneSpan({ width: 3, height: 1 }, 12, 112, 4, true, 'tight'), 2); // 112 + 8
  assert.equal(G.phoneSpan({ width: 3, height: 1 }, 12, 116, 4, true, 'tight'), 4); // 116 + 8 > 120
});

test('the three cleaners (grid.js, its generated runtime copy, the generated editor copy) agree on edge values, for each of the five keys (#148, #385)', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../nodes/tessera.html'), 'utf8');
  const src = html.match(/\/\/ shared:grid\n([\s\S]*?)\/\/ \/shared:grid/)[1];
  const editor = new Function(`${src}; return cleanGridConfig;`)();
  const runtime = require('../nodes/lib/shared/grid.js').cleanGridConfig;
  const values = [
    undefined,
    null,
    '',
    'x',
    '12',
    '36.5',
    NaN,
    Infinity,
    -5,
    -0.4,
    0,
    0.4,
    0.5,
    1,
    2,
    3,
    3.5,
    4,
    15,
    16,
    24,
    25,
    48,
    49,
    99,
    240,
    241,
    true,
    [],
    {},
  ];
  for (const key of ['gridCols', 'rowHeight', 'tabletCols', 'phoneCols', 'gap'])
    for (const v of [...values, 'tight', 'none', 'Tight', 'toString']) {
      const cfg = { [key]: v };
      const one = G.cleanGrid(cfg.gridCols, cfg.rowHeight);
      const want = {
        gridCols: one.cols,
        rowHeight: one.rowHeight,
        tabletCols: G.cleanTablet(cfg.tabletCols),
        phoneCols: G.cleanPhone(cfg.phoneCols),
        gap: G.cleanGap(cfg.gap),
      };
      const label = `${key}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`;
      assert.deepEqual(runtime(cfg), want, `runtime ${label}`);
      assert.deepEqual(editor(cfg), want, `editor ${label}`);
    }
});
