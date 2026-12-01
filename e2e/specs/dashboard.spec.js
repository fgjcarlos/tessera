// S3: every page of examples/tessera-demo.json renders without console errors,
// in dark and light, at desktop and phone width.
const { test, expect } = require('@playwright/test');
const demo = require('../../examples/tessera-demo.json');

const pages = demo.filter((n) => n.type === 'tessera-page');
const widgetsOf = (page) => demo.filter((n) => n.page === page.id).length;
const sizes = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };

for (const theme of ['dark', 'light']) {
  for (const [size, viewport] of Object.entries(sizes)) {
    test.describe(`${theme} / ${size}`, () => {
      test.use({ viewport });

      for (const page of pages) {
        test(`page "${page.path}" renders`, async ({ page: browser }) => {
          const problems = [];
          browser.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
          browser.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
          browser.on('requestfailed', (r) => problems.push(`request failed: ${r.url()}`));
          // the viewer's theme choice (ThemeToggle) wins over the dashboard default; only in the
          // page itself: a sandboxed iframe (the Embed widget) has no localStorage to set
          await browser.addInitScript((t) => window === window.top && localStorage.setItem('tessera.theme', t), theme);

          await browser.goto(`/tessera/#/${page.path}`);

          await expect(browser.locator('html')).toHaveAttribute('data-theme', theme);
          // every widget of the page is mounted, and none is still a loading skeleton
          await expect(browser.locator('[data-cell]')).toHaveCount(widgetsOf(page));
          await expect(browser.locator('.skel')).toHaveCount(0);
          await expect(browser.locator('.tile').first()).toBeVisible();
          expect(problems).toEqual([]);
        });
      }
    });
  }
}
