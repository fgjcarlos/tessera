// #385: the gap between widgets (tessera-base `gap`: '' Normal 16 px / 12 px on phones, `tight` half, `none` 0).
// Page "Grid columns" (e2e/fixtures/grid-columns.flow.json, 12 × 104): Alpha (6 wide) and Bravo (6) on row 0, Charlie
// (a stat, 3 wide) and Delta (9) on row 1. Normal is what it was; with gap + card + radius at None the tiles touch
// edge to edge on desktop, tablet and phone; and the builder measures its drags with that gap (a 0 was read as 16).
const { test, expect } = require('@playwright/test');
const WebSocket = require('ws');
const { deployFlows, useFlow } = require('../helpers');

test.use({ viewport: { width: 1600, height: 1000 } });

const PAGE = 'grid-columns';
const cell = (page, id) => page.locator(`[data-cell="e2e_gc_${id}"]`);
const { original } = useFlow(test, { each: true });

// Redeploys with `cfg` merged into the base node and waits until the dashboard serves that gap (the widgets don't
// change, so deployFlows alone can return on an old `init`).
async function setBase(request, cfg) {
  await deployFlows(
    request,
    original().map((n) => (n.type === 'tessera-base' ? { ...n, ...cfg } : n)),
  );
  const sock = new WebSocket(`${process.env.E2E_BASE_URL.replace(/^http/, 'ws')}/tessera/ws`);
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the dashboard never served the new gap')), 15_000);
      sock.on('error', reject);
      sock.on('message', (raw) => {
        const m = JSON.parse(raw);
        if (m.t === 'init' && (m.app.gap ?? '') === (cfg.gap ?? '')) (clearTimeout(timer), resolve());
      });
    });
  } finally {
    sock.close();
  }
}

async function load(page, url) {
  await page.goto(url);
  await expect(cell(page, 'a')).toBeVisible();
  await expect(page.locator('.skel')).toHaveCount(0);
  await page.waitForTimeout(400); // the builder's FLIP animation and padding transition
}

// the first board's computed gaps and every cell's box
const measure = (page) =>
  page.evaluate(() => {
    const board = document.querySelector('.board');
    const cs = getComputedStyle(board);
    const box = (id) => {
      const r = document.querySelector(`[data-cell="e2e_gc_${id}"]`).getBoundingClientRect();
      const t = document.querySelector(`[data-cell="e2e_gc_${id}"] .tile`)?.getBoundingClientRect() ?? r;
      return { l: r.left, r: r.right, t: r.top, b: r.bottom, tl: t.left, tr: t.right, tt: t.top, tb: t.bottom };
    };
    return {
      colGap: parseFloat(cs.columnGap),
      rowGap: parseFloat(cs.rowGap),
      a: box('a'),
      b: box('b'),
      c: box('c'),
      d: box('d'),
    };
  });

const WINDOWS = [
  ['desktop', 1600, 1000],
  ['tablet', 900, 1000],
  ['phone', 390, 800],
];

test('Normal and Tight keep today’s numbers (16 / 12 px) and halve them; the page sets one --cell-gap per device', async ({
  page,
  request,
}) => {
  for (const [gap, want] of [
    ['', { desktop: 16, tablet: 16, phone: 12 }],
    ['tight', { desktop: 8, tablet: 8, phone: 6 }],
  ]) {
    await setBase(request, { gap });
    for (const [name, width, height] of WINDOWS) {
      await page.setViewportSize({ width, height });
      await load(page, `/tessera/#/${PAGE}`);
      const m = await measure(page);
      expect([m.colGap, m.rowGap], `${gap || 'Normal'} ${name}`).toEqual([want[name], want[name]]);
    }
  }
});

test('gap None + card None + radius None: the tiles touch edge to edge on desktop, tablet and phone', async ({
  page,
  request,
}) => {
  await setBase(request, { gap: 'none', card: 'none', radius: 'none' });
  for (const [name, width, height] of WINDOWS) {
    await page.setViewportSize({ width, height });
    await load(page, `/tessera/#/${PAGE}`);
    const m = await measure(page);
    expect([m.colGap, m.rowGap], name).toEqual([0, 0]);
    if (name !== 'phone') {
      // Alpha | Bravo on row 0, Charlie | Delta on row 1, and the rows one on the other, the tiles as much as the cells
      expect(m.b.tl, `${name} a|b`).toBeCloseTo(m.a.tr, 0);
      expect(m.d.tl, `${name} c|d`).toBeCloseTo(m.c.tr, 0);
      expect(m.c.tt, `${name} a/c`).toBeCloseTo(m.a.tb, 0);
      expect(m.b.l).toBeCloseTo(m.a.r, 0);
    } else {
      // one column of full-width tiles (Charlie takes half): consecutive rows are exactly one row (104 px) apart
      const tops = [...new Set([m.a.t, m.b.t, m.c.t, m.d.t].map(Math.round))].sort((x, y) => x - y);
      expect(
        tops.slice(1).map((t, i) => t - tops[i]),
        'phone rows',
      ).toEqual(tops.slice(1).map(() => 104));
      expect(m.b.t).toBeCloseTo(m.a.b, 0);
    }
  }
});

test('builder at gap None: a resize and a move land on the cell the pointer is over', async ({ page, request }) => {
  await setBase(request, { gap: 'none', card: 'none', radius: 'none' });
  await load(page, `/tessera/?edit=1#/${PAGE}`);
  const geom = () =>
    cell(page, 'a').evaluate((el) => {
      const v = (k) => Number(el.style.getPropertyValue(k));
      return { col: v('--cs'), row: v('--rs'), w: v('--w'), h: v('--h') };
    });
  expect(await geom()).toEqual({ col: 1, row: 1, w: 6, h: 1 });
  const a = await cell(page, 'a').boundingBox();
  const colW = a.width / 6; // no gap: a column is exactly its width
  const rowH = a.height;
  expect(rowH).toBe(104);
  // the board really has no gap
  expect(
    await page
      .locator('.board')
      .first()
      .evaluate((b) => getComputedStyle(b).columnGap),
  ).toBe('0px');

  // --- resize (corner handle) by 5 columns and 6 rows: with the gap read as 16 px a row would be 120 px and this 5 rows
  await cell(page, 'a').hover();
  const handle = await cell(page, 'a')
    .getByRole('button', { name: /^Resize / })
    .boundingBox();
  const hx = handle.x + handle.width / 2;
  const hy = handle.y + handle.height / 2;
  await page.mouse.move(hx, hy);
  await page.mouse.down();
  await page.mouse.move(hx + 2.5 * colW, hy + 3 * rowH, { steps: 6 });
  await page.mouse.move(hx + 5 * colW, hy + 6 * rowH, { steps: 6 });
  await page.mouse.up();
  await expect.poll(geom).toEqual({ col: 1, row: 1, w: 11, h: 7 });
  await page.keyboard.press('Control+z');
  await expect.poll(geom).toEqual({ col: 1, row: 1, w: 6, h: 1 });

  // --- move 3 columns and 4 rows (grabbed half a column in, so the pointer is never on a cell edge)
  await page.waitForTimeout(400);
  const move = await cell(page, 'a')
    .getByRole('button', { name: /^Move / })
    .boundingBox();
  const mx = move.x + move.width / 2 + colW / 2;
  const my = move.y + move.height / 2;
  await page.mouse.move(mx, my);
  await page.mouse.down();
  await page.mouse.move(mx + 1.5 * colW, my + 2 * rowH, { steps: 6 });
  await page.mouse.move(mx + 3 * colW, my + 4 * rowH, { steps: 6 });
  await page.mouse.up();
  await expect.poll(geom).toEqual({ col: 4, row: 5, w: 6, h: 1 });
  await page.waitForTimeout(400);
  // and the tiles still touch where the move left them
  const m = await measure(page);
  // Alpha (row 5) starts exactly two 104 px rows below Delta's bottom: with no gap, nothing sits between rows
  expect(m.a.t).toBeCloseTo(m.d.b + 2 * 104, 0);
  expect(m.rowGap).toBe(0);
});
