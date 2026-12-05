// A page's content sits right of the sidebar nav at desktop width, on every layout template, also
// after a resize across the desktop breakpoint and after a full-page capture (both re-evaluate the
// media queries, which used to replay the content's padding transition from 0: the "Shift" band page
// showed its title and left edge under the nav).
const { test, expect } = require('@playwright/test');
const demo = require('../../examples/tessera-demo.json');

const pages = demo.filter((n) => n.type === 'tessera-page');

test.use({ viewport: { width: 1440, height: 900 } });

const navRight = (page) => page.locator('.side-nav').evaluate((el) => el.getBoundingClientRect().right);

for (const p of pages) {
  test(`page "${p.path}" (${p.layout}) starts right of the nav`, async ({ page }) => {
    await page.goto(`/tessera/#/${p.path}`);
    await expect(page.locator('[data-cell]').first()).toBeVisible();
    await expect(page.locator('.skel')).toHaveCount(0);
    const nav = await navRight(page);

    const check = async (when) => {
      const left = await page.locator('main h1').evaluate((el) => el.getBoundingClientRect().left);
      expect(left, `title ${when}`).toBeGreaterThanOrEqual(nav);
      for (const cell of await page.locator('[data-cell]').all()) {
        const box = await cell.boundingBox();
        expect(box.x, `cell ${await cell.getAttribute('data-cell')} ${when}`).toBeGreaterThanOrEqual(nav);
      }
    };

    await check('on load');
    // below and back above the desktop breakpoint, read right away (no waiting for transitions)
    await page.setViewportSize({ width: 800, height: 900 });
    await page.setViewportSize({ width: 1440, height: 900 });
    await check('after a resize');
    await page.screenshot({ fullPage: true });
    await check('after a full-page capture');
  });
}

// `.sticky-side` (top offset for a sticky sidebar) lost to `.region { position: relative }`, so the
// sidebar was shifted down by its sticky offset instead of sticking.
for (const p of pages.filter((p) => p.layout.includes('sidebar'))) {
  test(`page "${p.path}" (${p.layout}): the sidebar starts level with the main region`, async ({ page }) => {
    await page.goto(`/tessera/#/${p.path}`);
    await expect(page.locator('[data-cell]').first()).toBeVisible();
    const top = (region) => page.locator(`.board.${region}`).evaluate((el) => el.getBoundingClientRect().top);
    expect(await top('side')).toBe(await top('main'));
    await expect(page.locator('.sticky-side')).toHaveCSS('position', 'sticky');
  });
}

// "Band + sidebar" gave main and side 50/50 (the band row set the columns): the side region keeps its
// width, 340 px by default or the page's `regions` setting, and the band spans the whole page.
// Fixture: e2e/fixtures/band-sidebar.flow.json (loaded at start-up, nothing to restore).
for (const [path, side] of [
  ['band-sidebar', 340],
  ['band-sidebar-wide', 400],
]) {
  test(`page "${path}" (band-sidebar): the side region is ${side} px wide`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/tessera/#/${path}`);
    await expect(page.locator('[data-cell]').first()).toBeVisible();
    await expect(page.locator('.skel')).toHaveCount(0);
    const box = (region) => page.locator(`.board.${region}`).evaluate((el) => el.getBoundingClientRect().toJSON());
    const [band, main, sideBox] = [await box('band'), await box('main'), await box('side')];
    expect(Math.round(sideBox.width)).toBe(side);
    expect(main.width).toBeGreaterThan(sideBox.width);
    expect(Math.round(band.left)).toBe(Math.round(main.left));
    expect(Math.round(band.right)).toBe(Math.round(sideBox.right));
    expect(band.bottom).toBeLessThanOrEqual(main.top);
  });
}
