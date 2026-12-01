// S8: classic scrollbars must not move the layout breakpoints: the window width decides, as the
// `@media` rules did (the nav and the app chrome are media-based too). Headless Chromium hides
// scrollbars by default, so this spec launches it with them (15 px) and a short window that scrolls.
const { test, expect } = require('@playwright/test');

test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] }, viewport: { width: 1030, height: 300 } });

const scrolls = (page) => page.evaluate(() => document.documentElement.scrollHeight > innerHeight);
const scrollbar = (page) => page.evaluate(() => innerWidth - document.documentElement.clientWidth);

test('1030 px window with a scrollbar: a sidebar-right page is desktop (side by side)', async ({ page }) => {
  await page.goto('/tessera/#/overview');
  await expect(page.locator('[data-cell]').first()).toBeVisible();
  expect(await scrolls(page)).toBe(true);
  expect(await scrollbar(page)).toBeGreaterThan(0);
  const [a, b] = await page
    .locator('.region')
    .evaluateAll((l) => l.slice(0, 2).map((e) => e.getBoundingClientRect().y));
  expect(Math.abs(a - b)).toBeLessThan(2); // same top: side by side, not stacked
});

test.describe('770 px', () => {
  test.use({ viewport: { width: 770, height: 300 } });
  test('770 px with a scrollbar is tablet, not phone', async ({ page }) => {
    await page.goto('/tessera/#/control');
    await expect(page.locator('[data-cell]').first()).toBeVisible();
    expect(await scrolls(page)).toBe(true);
    expect(await scrollbar(page)).toBeGreaterThan(0);
    // a phone board has 4 columns, a tablet one the dashboard's 12
    const cols = await page
      .locator('.board')
      .first()
      .evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').length);
    expect(cols).toBeGreaterThan(4);
  });
});
