// #93: branding set on tessera-base: a custom accent (the server derives the ramp for dark and light), logos,
// the title in the tab, the brand stylesheet and its refresh after a deploy. Presets must stay as they were.
// The spec deploys its own dashboard over the shared flows (useFlow restores them) and saves screenshots of the
// custom accent in both themes to E2E_SHOTS (a directory), when set.
const { test, expect } = require('@playwright/test');
const { deployFlows, useFlow } = require('../helpers');
const brand = require('../../nodes/lib/brand');

useFlow(test);
test.use({ viewport: { width: 1400, height: 900 } });

const flow = (base) => [
  { id: 'e2e_b_tab', type: 'tab', label: 'e2e branding' },
  { id: 'e2e_b_base', type: 'tessera-base', title: 'Brand e2e', path: 'tessera', theme: 'dark', ...base },
  { id: 'e2e_b_page', type: 'tessera-page', base: 'e2e_b_base', title: 'Home', path: 'home', order: 0, layout: 'grid' },
  {
    id: 'e2e_b_page2',
    type: 'tessera-page',
    base: 'e2e_b_base',
    title: 'Plant',
    path: 'plant',
    order: 1,
    layout: 'grid',
    uiIcon: 'factory',
  },
  {
    id: 'e2e_b_btn',
    type: 'tessera-button',
    z: 'e2e_b_tab',
    page: 'e2e_b_page',
    label: 'Start',
    payload: 'go',
    width: 3,
    height: 1,
    order: 1,
    wires: [[]],
  },
  {
    id: 'e2e_b_stat',
    type: 'tessera-stat',
    z: 'e2e_b_tab',
    page: 'e2e_b_page',
    label: 'Level',
    width: 3,
    height: 1,
    order: 0,
    wires: [],
  },
];

// a fresh page in the given theme (the viewer's choice wins over the app's)
async function open(browser, theme, url = '/tessera/') {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.addInitScript((t) => localStorage.setItem('tessera.theme', t), theme);
  await page.goto(url);
  await expect(page.locator('[data-cell="e2e_b_stat"]')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  return page;
}
const token = (page, name) =>
  page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
const shot = (page, name) => process.env.E2E_SHOTS && page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png` });

test.describe('custom accent, logos, title', () => {
  const ACCENT = '#e11d48'; // saturated: darkened on light, lightened on dark
  test.beforeAll(({ request }) =>
    deployFlows(
      request,
      flow({
        accent: ACCENT,
        logo: 'icons/house.svg',
        logoDark: 'icons/moon.svg',
        shortName: 'BE',
        css: '.tile { border-radius: 3px; }',
      }),
    ),
  );

  for (const theme of ['dark', 'light']) {
    test(`${theme}: the derived ramp is applied (AA), the logo and the title show, the CSS hook wins`, async ({
      browser,
    }) => {
      const page = await open(browser, theme);
      const ramp = brand.accentRamp(ACCENT)[theme];
      await expect.poll(() => token(page, '--accent')).toBe(ramp.accent);
      expect(await token(page, '--accent-fg')).toBe(ramp.fg);
      expect(await token(page, '--accent-soft')).toBe(ramp.soft);
      expect(await token(page, '--series-1')).toBe(ramp.accent);
      await expect(page.locator('html')).toHaveAttribute('data-accent', ACCENT);

      // the logo in the top bar: the dark variant in the dark theme; alt = title; it loaded
      const logo = page.locator('header img');
      await expect(logo).toHaveAttribute('alt', 'Brand e2e');
      await expect(logo).toHaveAttribute('src', theme === 'dark' ? 'icons/moon.svg' : 'icons/house.svg');
      await expect.poll(() => logo.evaluate((i) => i.naturalWidth)).toBeGreaterThan(0);
      await expect(page).toHaveTitle('Home · Brand e2e');

      // the hook comes after the theme: a tile has the author's radius
      expect(
        await page
          .locator('[data-cell] .tile')
          .first()
          .evaluate((e) => getComputedStyle(e).borderRadius),
      ).toBe('3px');
      await shot(page, `custom-accent-${theme}`);
      await page.close();
    });
  }

  test('index.html carries the version; brand.css is a no-cache stylesheet', async ({ request }) => {
    const html = await (await request.get('/tessera/')).text();
    const v = /href="brand\.css\?v=([0-9a-f]{8})"/.exec(html)?.[1];
    expect(v, 'index.html carries the brand version').toBeTruthy();
    expect((await request.get('/tessera/index.html')).ok()).toBe(true);
    const css = await request.get(`/tessera/brand.css?v=${v}`);
    expect(css.headers()['content-type']).toMatch(/^text\/css/);
    expect(css.headers()['cache-control']).toBe('no-cache');
    const text = await css.text();
    expect(text).toContain(`--accent:${brand.accentRamp(ACCENT).dark.accent}`);
    expect(text.trim().endsWith('.tile { border-radius: 3px; }')).toBe(true);
    // a path with no trailing slash is still redirected by the static server
    expect((await request.get('/tessera', { maxRedirects: 0 })).status()).toBe(301);
  });
});

test.describe('sidebar', () => {
  test.beforeAll(({ request }) =>
    deployFlows(request, flow({ nav: 'sidebar', accent: '#336699', logo: 'icons/house.svg' })),
  );

  test('the logo is in the sidebar, in both themes, and in the collapsed rail', async ({ browser }) => {
    for (const theme of ['dark', 'light']) {
      const page = await open(browser, theme);
      const logo = page.locator('aside.side-nav img');
      await expect(logo).toHaveAttribute('alt', 'Brand e2e');
      await expect(logo).toHaveAttribute('src', 'icons/house.svg'); // no dark variant: the same logo
      await expect.poll(() => logo.evaluate((i) => i.naturalWidth)).toBeGreaterThan(0);
      await page.getByRole('button', { name: 'Collapse navigation' }).click();
      const box = await logo.boundingBox();
      expect(box.width).toBeGreaterThan(0);
      expect(box.width).toBeLessThanOrEqual(72); // inside the 72 px rail
      await page.close();
    }
  });
});

test.describe('presets and no branding', () => {
  test.beforeAll(({ request }) => deployFlows(request, flow({ accent: 'blue' })));

  test('the blue preset is exactly the tokens.css one, with no logo and an empty stylesheet', async ({
    browser,
    request,
  }) => {
    const dark = await open(browser, 'dark');
    expect(await token(dark, '--accent')).toBe('#60a5fa');
    expect(await token(dark, '--accent-fg')).toBe('#0b1e3a');
    await expect(dark.locator('html')).toHaveAttribute('data-accent', 'blue');
    await expect(dark.locator('img')).toHaveCount(0);
    await expect(dark).toHaveTitle('Home · Brand e2e');
    await dark.close();
    const light = await open(browser, 'light');
    expect(await token(light, '--accent')).toBe('#1555e2');
    await light.close();
    expect(await (await request.get('/tessera/brand.css')).text()).toBe('');
    expect(await (await request.get('/tessera/')).text()).toContain('href="brand.css?v="');
  });

  test('a deploy that changes the accent updates an open dashboard, no reload', async ({ browser, request }) => {
    const page = await open(browser, 'dark');
    await page.evaluate(() => (window.__marker = 'same page'));
    expect(await token(page, '--accent')).toBe('#60a5fa');
    await deployFlows(request, flow({ accent: '#e11d48', css: '.tile { border-radius: 3px; }' }));
    await expect.poll(() => token(page, '--accent')).toBe(brand.accentRamp('#e11d48').dark.accent);
    expect(
      await page
        .locator('[data-cell] .tile')
        .first()
        .evaluate((e) => getComputedStyle(e).borderRadius),
    ).toBe('3px');
    // and back to a preset: the custom rules stop applying (data-accent is no longer a colour)
    await deployFlows(request, flow({ accent: 'blue' }));
    await expect.poll(() => token(page, '--accent')).toBe('#60a5fa');
    await expect
      .poll(() =>
        page
          .locator('[data-cell] .tile')
          .first()
          .evaluate((e) => getComputedStyle(e).borderRadius),
      )
      .not.toBe('3px'); // the hook is gone too
    expect(await page.evaluate(() => window.__marker)).toBe('same page'); // never navigated
    await page.close();
  });

  test('a logo URL that is not relative or http(s) is dropped', async ({ browser, request }) => {
    await deployFlows(request, flow({ accent: 'teal', logo: 'javascript:alert(1)', logoDark: '//evil.example/x.png' }));
    const page = await open(browser, 'dark');
    await expect(page.locator('img')).toHaveCount(0);
    await page.close();
  });
});
