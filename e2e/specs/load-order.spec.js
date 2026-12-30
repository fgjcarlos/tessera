// The widgets of the page that is open load before those of the other pages, which share the browser's few connections (#477).
const { test, expect } = require('@playwright/test');

test('the types of the other pages are asked for once the ones of this page are here', async ({ page }) => {
  let release;
  const held = new Promise((r) => (release = r));
  const asked = [];
  page.on('request', (r) => asked.push(new URL(r.url()).pathname));
  const has = (name) => asked.some((p) => p.includes(`/assets/${name}-`));
  // batches has one widget, a table: it is held, as on a slow network
  await page.route(/\/assets\/Table-.*\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/tessera/#/batches');
  await expect(page.locator('.skel')).toHaveCount(1);
  await page.waitForTimeout(5000); // longer than the 4 s after which an idle callback runs in any case
  expect(has('Slider')).toBe(false);
  expect(has('Chart')).toBe(false);
  release();
  await expect(page.locator('.skel')).toHaveCount(0);
  await expect.poll(() => has('Slider') && has('Chart')).toBe(true);
});
