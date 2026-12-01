// #148: custom desktop columns (4–48), the Extra fine preset (48 × 20, 8 px gap above 24 columns) and
// per-device columns (tabletCols: 0 = follow the desktop grid, phoneCols: 2–8). Page "Grid columns"
// (e2e/fixtures/grid-columns.flow.json): Alpha (6 wide) and Bravo (6) on row 0, Charlie (a stat, 3 wide,
// compact) and Delta (9) on row 1, in the demo's 12 × 104 grid.
// Real windows and the builder's previews must agree, and a dashboard without the new keys is unchanged.
const { test, expect } = require('@playwright/test');
const WebSocket = require('ws');
const { openTesseraSidebar, deployFlows, flows, useFlow } = require('../helpers');

test.use({ viewport: { width: 1600, height: 1000 } });

const PAGE = 'grid-columns';
const IDS = ['a', 'b', 'c', 'd'];
const cell = (page, id) => page.locator(`[data-cell="e2e_gc_${id}"]`);

const base = async (request) => (await flows(request)).find((n) => n.type === 'tessera-base');
// Redeploys with `cfg` merged into the base node (a key set to undefined is removed), and waits until the
// dashboard serves that grid: the widgets don't change, so deployFlows alone can return on an old `init`.
// Always starts from the flow as found: the builder test leaves the widgets converted to 48 columns.
const setBase = async (request, cfg) => {
  await deployFlows(
    request,
    original().map((n) => (n.type === 'tessera-base' ? { ...n, ...cfg } : n)),
  );
  const want = {
    gridCols: cfg.gridCols,
    rowHeight: cfg.rowHeight,
    tabletCols: cfg.tabletCols ?? 0,
    phoneCols: cfg.phoneCols ?? 4,
  };
  const sock = new WebSocket(`${process.env.E2E_BASE_URL.replace(/^http/, 'ws')}/tessera/ws`);
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the dashboard never served the new grid')), 15_000);
      sock.on('error', reject);
      sock.on('message', (raw) => {
        const m = JSON.parse(raw);
        if (m.t === 'init' && Object.entries(want).every(([k, v]) => m.app[k] === v)) (clearTimeout(timer), resolve());
      });
    });
  } finally {
    sock.close();
  }
};
const NONE = { gridCols: 12, rowHeight: 104, tabletCols: undefined, phoneCols: undefined };

const { original } = useFlow(test);

async function load(page, url) {
  await page.goto(url);
  await expect(cell(page, 'a')).toBeVisible();
  await expect(page.locator('.skel')).toHaveCount(0);
  await page.waitForTimeout(400); // the builder's FLIP animation and padding transition
}

// The first board's grid and every cell of the page: box relative to the board (x and width as a
// fraction of it), the board's column count and gaps.
const snapshot = (page) =>
  page.evaluate((ids) => {
    const board = document.querySelector('.board');
    const cs = getComputedStyle(board);
    const b = board.getBoundingClientRect();
    return {
      cols: cs.gridTemplateColumns.split(' ').length,
      colGap: parseFloat(cs.columnGap),
      rowGap: parseFloat(cs.rowGap),
      cells: Object.fromEntries(
        ids.map((id) => {
          const r = document.querySelector(`[data-cell="e2e_gc_${id}"]`).getBoundingClientRect();
          return [id, { x: (r.x - b.x) / b.width, w: r.width / b.width, y: r.y - b.y, h: r.height }];
        }),
      ),
    };
  }, IDS);

// What the preview shows is what a real window of that width shows (fractions: the gap is in px and
// the real window has its page padding, so 3 %).
function sameLayout(frame, real) {
  expect(frame.cols).toBe(real.cols);
  expect(frame.colGap).toBe(real.colGap);
  for (const id of IDS)
    for (const [k, tol] of [
      ['x', 0.03],
      ['w', 0.03],
      ['y', 2],
      ['h', 2],
    ])
      expect(Math.abs(frame.cells[id][k] - real.cells[id][k]), `${id} ${k}`).toBeLessThan(tol);
}

async function openAt(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await load(page, `/tessera/#/${PAGE}`);
  return page;
}

async function preview(browser, name, win) {
  const builder = await browser.newPage({ viewport: { width: win, height: 1000 } });
  await load(builder, `/tessera/?edit=1#/${PAGE}`);
  await builder.getByRole('group', { name: 'Device preview' }).getByRole('button', { name }).click();
  await expect(builder.locator('[data-device-frame]')).toBeVisible();
  await builder.waitForTimeout(400);
  return builder;
}

test('a 12 × 104 dashboard without the new keys is unchanged: 12 columns, 16 px gap; phones 4 columns, 12 px', async ({
  browser,
  request,
}) => {
  await setBase(request, NONE);
  for (const width of [1280, 800]) {
    const page = await openAt(browser, width);
    const s = await snapshot(page);
    expect([s.cols, s.colGap, s.rowGap]).toEqual([12, 16, 16]);
    expect(s.cells.a.h).toBeCloseTo(104, 0);
    expect(s.cells.a.x).toBeCloseTo(0, 2);
    expect(s.cells.b.y).toBeCloseTo(s.cells.a.y, 0); // side by side
    expect(s.cells.b.x).toBeGreaterThan(0.49);
    expect(s.cells.c.w).toBeCloseTo(0.25, 1); // 3 of 12 columns
    expect(s.cells.d.x).toBeCloseTo(0.25, 1); // placed: Delta keeps its column (3)
    expect(s.cells.d.w).toBeCloseTo(0.75, 1);
    await page.close();
  }
  const phone = await openAt(browser, 390);
  const s = await snapshot(phone);
  expect([s.cols, s.colGap]).toEqual([4, 12]);
  expect(s.cells.a.w).toBeCloseTo(1, 2); // full width
  expect(s.cells.c.w).toBeCloseTo(0.5, 1); // the compact stat takes half
  await phone.close();
});

test('tablet columns 8: an 800 px window and the Tablet preview auto-flow the widgets in 8 columns', async ({
  browser,
  request,
}) => {
  await setBase(request, { ...NONE, tabletCols: 8 });
  const real = await openAt(browser, 800);
  const want = await snapshot(real);
  expect([want.cols, want.colGap]).toEqual([8, 16]);
  // widths scaled 12 → 8 (round): Alpha 4, Bravo 4, Charlie 2, Delta 6; reading order, two rows
  expect(want.cells.a.w).toBeCloseTo(0.5, 1);
  expect(want.cells.b.w).toBeCloseTo(0.5, 1);
  expect(want.cells.b.y).toBeCloseTo(want.cells.a.y, 0);
  expect(want.cells.c.w).toBeCloseTo(0.25, 1);
  expect(want.cells.d.w).toBeCloseTo(0.75, 1);
  expect(want.cells.c.x).toBeCloseTo(0, 2);
  expect(want.cells.d.x).toBeCloseTo(0.25, 1); // right after Charlie, not at its desktop cell
  expect(want.cells.c.y).toBeGreaterThan(want.cells.a.y + 100);
  await real.close();

  // the desktop window keeps its 12 columns
  const desktop = await openAt(browser, 1280);
  expect((await snapshot(desktop)).cols).toBe(12);
  await desktop.close();

  for (const win of [1600, 700]) {
    const builder = await preview(browser, 'Tablet', win);
    sameLayout(await snapshot(builder), want);
    await builder.close();
  }
});

for (const cols of [6, 2]) {
  test(`phone columns ${cols}: a 390 px window and the Phone preview`, async ({ browser, request }) => {
    await setBase(request, { ...NONE, phoneCols: cols });
    const real = await openAt(browser, 390);
    const want = await snapshot(real);
    expect([want.cols, want.colGap]).toEqual([cols, 12]);
    expect(want.cells.a.w).toBeCloseTo(1, 2); // full width
    expect(want.cells.d.w).toBeCloseTo(1, 2);
    expect(want.cells.c.w).toBeCloseTo(0.5, 1); // compact: half the columns
    await real.close();
    for (const win of [1600, 700]) {
      const builder = await preview(browser, 'Phone', win);
      sameLayout(await snapshot(builder), want);
      await builder.close();
    }
  });
}

test('builder: 36 columns, Normal and Extra fine (exact), tablet and phone columns; Apply & deploy, then the dashboard', async ({
  page: editor,
  context,
  request,
}) => {
  await setBase(request, NONE);
  await openTesseraSidebar(editor);
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator('.tessera-page[data-id="e2e_gc_page"]').getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  await expect(builder.getByText('No changes')).toBeVisible();
  await expect(cell(builder, 'd')).toBeVisible();
  await expect(builder.locator('.skel')).toHaveCount(0);

  await builder.getByTitle('Dashboard settings').click();
  const picker = builder.getByRole('dialog', { name: 'Dashboard settings' });
  const columns = picker.getByLabel('Columns', { exact: true });
  const rows = picker.getByLabel('Row height');
  const grid = async () => {
    await builder.waitForTimeout(400);
    return snapshot(builder);
  };

  // --- a custom grid: 36 columns (8 px gap above 24): every widget converted, the page keeps its look
  await columns.fill('36');
  await columns.press('Enter');
  await expect(columns).toHaveValue('36');
  let s = await grid();
  expect([s.cols, s.colGap, s.rowGap]).toEqual([36, 8, 8]);
  expect(s.cells.a.w).toBeCloseTo(0.5, 1);
  expect(s.cells.d.x).toBeCloseTo(0.25, 1);
  // out of range is clamped, and the field shows what was kept
  await columns.fill('99');
  await columns.press('Enter');
  await expect(columns).toHaveValue('48');
  await columns.fill('36');
  await columns.press('Enter');
  await expect(columns).toHaveValue('36');
  // an empty field must not convert the dashboard (to 12, the default): the value stays
  await columns.fill('');
  await columns.press('Enter');
  await expect(columns).toHaveValue('36');
  expect((await grid()).cols).toBe(36);
  await rows.fill('');
  await rows.press('Enter');
  await expect(rows).toHaveValue('104');
  expect(Math.round((await grid()).cells.a.h)).toBe(104);

  // --- Normal: back to 12 × 104, exactly (36 = 3 × 12)
  await picker.getByRole('button', { name: /Normal/ }).click();
  const normal = await grid();
  expect([normal.cols, normal.colGap]).toEqual([12, 16]);
  expect(normal.cells.a.h).toBeCloseTo(104, 0);

  // --- Extra fine: 48 × 20, 8 px gap; one Normal row = 4 rows of 20 + 3 gaps of 8 = 104 px
  await picker.getByRole('button', { name: /Extra fine/ }).click();
  s = await grid();
  expect([s.cols, s.colGap, s.rowGap]).toEqual([48, 8, 8]);
  await expect(rows).toHaveValue('20');
  expect(s.cells.a.h).toBeCloseTo(104, 0);
  expect(s.cells.a.w).toBeCloseTo(normal.cells.a.w, 1);
  expect(s.cells.d.x).toBeCloseTo(normal.cells.d.x, 1);
  expect(s.cells.d.w).toBeCloseTo(normal.cells.d.w, 1);
  expect(s.cells.c.y - s.cells.a.y).toBeCloseTo(4 * (20 + 8), 0); // four rows down: the units are kept

  // --- tablet and phone columns (no widget is converted)
  await picker.getByLabel('Tablet columns').selectOption('8');
  await picker.getByLabel('Phone columns').selectOption('6');
  const devices = builder.getByRole('group', { name: 'Device preview' });
  await devices.getByRole('button', { name: 'Tablet' }).click();
  await expect(builder.locator('[data-device-frame="tablet"]')).toBeVisible();
  s = await grid();
  expect([s.cols, s.colGap]).toEqual([8, 16]); // its own count: auto-flow and a 16 px gap
  await devices.getByRole('button', { name: 'Phone' }).click();
  s = await grid();
  expect([s.cols, s.colGap]).toEqual([6, 12]);
  await devices.getByRole('button', { name: 'Desktop' }).click();

  // --- Apply & deploy
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();
  await expect.poll(async () => (await base(request)).gridCols, { timeout: 15_000 }).toBe(48);
  const b = await base(request);
  expect([b.gridCols, b.rowHeight, b.tabletCols, b.phoneCols]).toEqual([48, 20, 8, 6]);
  const nodes = Object.fromEntries(
    (await flows(request)).filter((n) => n.page === 'e2e_gc_page').map((n) => [n.id, n]),
  );
  const at = (i) => ['width', 'col', 'height', 'row'].map((k) => nodes[`e2e_gc_${i}`][k]);
  expect([at('a'), at('c'), at('d')]).toEqual([
    [24, 0, 4, 0],
    [12, 0, 4, 4],
    [36, 12, 4, 4],
  ]);

  // --- the dashboard: desktop 48 columns with an 8 px gap, the tablet 8 and the phone 6
  for (const [width, cols, gap] of [
    [1280, 48, 8],
    [800, 8, 16],
    [390, 6, 12],
  ]) {
    const page = await openAt(context.browser(), width);
    await expect.poll(async () => (await snapshot(page)).cols).toBe(cols);
    const t = await snapshot(page);
    expect(t.colGap).toBe(gap);
    if (width === 1280) expect(t.cells.a.h).toBeCloseTo(104, 0);
    await page.close();
  }
});

test('a 24 × 44 dashboard is unchanged: 24 columns and a 16 px gap on desktop and tablet, 4 columns on phones', async ({
  browser,
  request,
}) => {
  await setBase(request, { ...NONE, gridCols: 24, rowHeight: 44 });
  // the fixture is written for 12 × 104: Alpha is 6 of 24 columns now, all placed as they are
  for (const width of [1280, 800]) {
    const page = await openAt(browser, width);
    const s = await snapshot(page);
    expect([s.cols, s.colGap]).toEqual([24, 16]);
    expect(s.cells.a.w).toBeCloseTo(0.25, 1);
    expect(s.cells.a.h).toBeCloseTo(44, 0);
    await page.close();
  }
  const phone = await openAt(browser, 390);
  expect([(await snapshot(phone)).cols, (await snapshot(phone)).colGap]).toEqual([4, 12]);
  await phone.close();
  const real = await openAt(browser, 800);
  const want = await snapshot(real);
  await real.close();
  for (const win of [1600, 700]) {
    const builder = await preview(browser, 'Tablet', win);
    sameLayout(await snapshot(builder), want);
    await builder.close();
  }
});

// The Tablet and Phone selects of the grid settings are wide enough for their longest option (they shared the
// 64 px of the numeric inputs and cut "Desktop grid" and "16 columns"), in both themes.
for (const theme of ['dark', 'light']) {
  test(`grid settings: the Tablet and Phone selects show every option uncut (${theme})`, async ({
    browser,
    request,
  }, testInfo) => {
    await setBase(request, NONE);
    const builder = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    await builder.addInitScript((t) => localStorage.setItem('tessera.theme', t), theme);
    await load(builder, `/tessera/?edit=1#/${PAGE}`);
    await builder.getByTitle('Dashboard settings').click();
    const picker = builder.getByRole('dialog', { name: 'Dashboard settings' });
    await expect(picker).toBeVisible();

    for (const label of ['Tablet columns', 'Phone columns']) {
      const select = picker.getByLabel(label);
      const options = await select.locator('option').allTextContents();
      expect(options.length).toBeGreaterThan(3);
      const missing = await select.evaluate((el, texts) => {
        const cs = getComputedStyle(el);
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.font = cs.font;
        const arrow = 20; // the native arrow
        const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - arrow;
        return texts
          .filter((t) => ctx.measureText(t).width > room)
          .map((t) => `${t} (${Math.round(ctx.measureText(t).width)} > ${Math.round(room)})`);
      }, options);
      expect(missing, `${label}: options that do not fit`).toEqual([]);
    }
    await testInfo.attach(`grid-popover-${theme}`, {
      body: await picker.screenshot(),
      contentType: 'image/png',
    });
    await picker.screenshot({ path: `/tmp/tessera-grid-popover-${theme}.png` });
    await builder.close();
  });
}
