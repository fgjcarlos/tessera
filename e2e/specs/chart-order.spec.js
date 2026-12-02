// #169: a chart keeps its points ordered by timestamp. Two series sent one after the other over the same
// time range (a backfill) both draw: each series' stroke colour is on the canvas, in both the live
// `append` path and the `init` replay of the server's state. Fixture e2e/fixtures/chart-order.flow.json,
// page "Chart order".
const { test, expect } = require('@playwright/test');

const cell = (page) => page.locator('[data-cell="e2e_co_chart"]');

// Pixels of the plot canvas painted in each series' colour (--series-1, --series-2), exact match: lines are
// 2 px wide and solid. Colours are normalised by a canvas, the same way uPlot's stroke is.
const painted = (page) =>
  cell(page).evaluate((el) => {
    const rgb = (name) => {
      const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      c.fillRect(0, 0, 1, 1);
      return [...c.getImageData(0, 0, 1, 1).data];
    };
    const want = [rgb('--series-1'), rgb('--series-2')];
    const cv = el.querySelector('canvas');
    if (!cv) return [0, 0];
    const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height).data;
    const n = [0, 0];
    for (let i = 0; i < d.length; i += 4)
      want.forEach((c, k) => {
        if (d[i] === c[0] && d[i + 1] === c[1] && d[i + 2] === c[2] && d[i + 3] === 255) n[k]++;
      });
    return n;
  });

const bothDrawn = (page) =>
  expect
    .poll(async () => (await painted(page)).map((n) => n > 100), { message: 'both lines have pixels' })
    .toEqual([true, true]);

test.beforeEach(async ({ request }) => {
  expect((await request.post('/inject/e2e_co_reset')).ok()).toBe(true);
});

test('two series sent one after the other over the same range both draw (live append)', async ({ page, request }) => {
  await page.goto('/tessera/#/chart-order');
  await expect(cell(page).locator('canvas')).toBeVisible();
  expect((await request.post('/inject/e2e_co_send')).ok()).toBe(true);
  await expect(cell(page)).toContainText('Setpoint');
  await bothDrawn(page);
});

test('the same after a reload (state replayed by the server)', async ({ page, request }) => {
  expect((await request.post('/inject/e2e_co_send')).ok()).toBe(true);
  await page.goto('/tessera/#/chart-order');
  await expect(cell(page)).toContainText('Setpoint');
  await bothDrawn(page);
});
