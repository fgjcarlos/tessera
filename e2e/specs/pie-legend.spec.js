// #82: a pie's legend never clips a row. Fixture e2e/fixtures/pie-legend.flow.json, page "Pie legend":
// two 4×3 pies (5 and 10 categories), a 12×3 one and a 4×2 one (10 categories). Whatever the tile size, the
// legend stays inside the tile and every row is either fully visible or reachable by scrolling the
// legend (a focusable, labelled region), with the donut fixed. Checked in a desktop window, a 390 px
// window and the builder's Phone preview, in both themes (screenshots attached, no baselines).
const { test, expect } = require('@playwright/test');

const PIES = ['p5', 'p10', 'w10', 's10'];
const cell = (page, k) => page.locator(`[data-cell="e2e_pl_${k}"]`);

// Scrolls the legend through its rows and reports what could not be seen whole.
function audit(el) {
  const tile = el.querySelector('.tile').getBoundingClientRect();
  const legend = el.querySelector('.legend');
  const within = (r, box) =>
    r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.left >= box.left - 1 && r.right <= box.right + 1;
  const problems = [];
  const lr = legend.getBoundingClientRect();
  if (!within(lr, tile)) problems.push('legend sticks out of the tile');
  const svg = el.querySelector('svg').getBoundingClientRect();
  if (!within(svg, tile)) problems.push('donut sticks out of the tile');
  const scrolls = legend.scrollHeight > legend.clientHeight + 1;
  if (scrolls) {
    if (legend.getAttribute('tabindex') !== '0') problems.push('scrolling legend is not focusable');
    if (!legend.getAttribute('aria-label')) problems.push('scrolling legend has no label');
  }
  const rows = [...legend.querySelectorAll('li')];
  // at rest: a row is whole in the legend or entirely out of it, never half
  const rest = legend.getBoundingClientRect();
  for (const [i, li] of rows.entries()) {
    const c = li.children[1].getBoundingClientRect();
    const seen = Math.min(c.bottom, rest.bottom) - Math.max(c.top, rest.top);
    if (seen > 1 && seen < c.height - 1) problems.push(`row ${i} is half visible at rest`);
  }
  for (const [i, li] of rows.entries()) {
    const cells = [...li.children];
    // bring this row into view the way a user would (scrolling the legend only)
    const rects = cells.map((c) => c.getBoundingClientRect());
    const r = { top: Math.min(...rects.map((x) => x.top)), bottom: Math.max(...rects.map((x) => x.bottom)) };
    const view = legend.getBoundingClientRect();
    if (r.top < view.top) legend.scrollTop -= view.top - r.top;
    if (r.bottom > view.bottom) legend.scrollTop += r.bottom - view.bottom;
    const box = legend.getBoundingClientRect();
    for (const c of cells) if (!within(c.getBoundingClientRect(), box)) problems.push(`row ${i} cut`);
  }
  return { problems, scrolls, rows: rows.length, scrollable: legend.scrollHeight - legend.clientHeight };
}

async function check(page, theme, name, testInfo) {
  for (const k of PIES) await expect(cell(page, k).locator('.legend li').first()).toBeVisible();
  await expect(page.locator('.skel')).toHaveCount(0);
  for (const k of PIES) {
    const r = await cell(page, k).evaluate(audit);
    expect(r.problems, `${name} ${k}: ${JSON.stringify(r)}`).toEqual([]);
    expect(r.rows).toBe(k === 'p5' ? 5 : 10);
    await cell(page, k).evaluate((el) => (el.querySelector('.legend').scrollTop = 0));
  }
  await testInfo.attach(`${theme}-${name}`, {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });
}

for (const theme of ['dark', 'light']) {
  test.describe(`pie legend, ${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('tessera.theme', t), theme);
    });

    test('desktop window', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto('/tessera/#/pie-legend');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await check(page, theme, 'desktop', testInfo);
    });

    test('390 px window (phone)', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 390, height: 800 });
      await page.goto('/tessera/#/pie-legend');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await check(page, theme, 'phone', testInfo);
    });

    test('builder Phone preview', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1600, height: 1000 });
      await page.goto('/tessera/?edit=1#/pie-legend');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await page.getByRole('group', { name: 'Device preview' }).getByRole('button', { name: 'Phone' }).click();
      await expect(page.locator('[data-device-frame]')).toHaveCSS('width', '390px');
      await check(page, theme, 'builder-phone', testInfo);
    });
  });
}
