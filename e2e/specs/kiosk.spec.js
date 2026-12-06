// #151: kiosk is the app in browser full screen, nothing else. The navigation stays visible. `?kiosk` (or "Kiosk
// by default" on the dashboard, `?kiosk=0` off) makes the first click or key press request full screen, once: the
// browser only allows it after a gesture. A button in the navigation enters and exits full screen whatever the
// mode, and is hidden where the Fullscreen API isn't available. A dashboard saved with the old `nav: 'kiosk'` is the
// top bar in kiosk by default. Headless Chromium may refuse full screen: the API is replaced by a spy that records
// the calls and fires `fullscreenchange` like a browser. Each describe deploys its own dashboard over the shared
// flows (useFlow restores them).
const { test, expect } = require('@playwright/test');
const { deployFlows, useFlow } = require('../helpers');

useFlow(test);
test.use({ viewport: { width: 1400, height: 900 } });

const dashboard = (base) => [
  { id: 'e2e_k_tab', type: 'tab', label: 'e2e kiosk' },
  { id: 'e2e_k_base', type: 'tessera-base', title: 'Kiosk e2e', path: 'tessera', ...base },
  ...[
    ['a', 'Alpha'],
    ['b', 'Bravo'],
  ].flatMap(([id, title], i) => [
    {
      id: `e2e_k_page_${id}`,
      type: 'tessera-page',
      base: 'e2e_k_base',
      title,
      path: id,
      order: i,
      layout: 'grid',
    },
    {
      id: `e2e_k_stat_${id}`,
      type: 'tessera-stat',
      z: 'e2e_k_tab',
      page: `e2e_k_page_${id}`,
      label: `Stat ${title}`,
      width: 3,
      height: 1,
      order: 0,
      wires: [],
    },
  ]),
];
const deploy = (base) => test.beforeAll(({ request }) => deployFlows(request, dashboard(base)));

// the Fullscreen API as a spy: `window.__fs` lists the calls ('enter:HTML', 'exit')
const spy = (page, enabled = true) =>
  page.addInitScript((enabled) => {
    window.__fs = [];
    const set = (el) => {
      Object.defineProperty(document, 'fullscreenElement', { value: el, configurable: true });
      document.dispatchEvent(new Event('fullscreenchange'));
    };
    Object.defineProperty(document, 'fullscreenEnabled', { value: enabled, configurable: true });
    Element.prototype.requestFullscreen = function () {
      window.__fs.push(`enter:${this.tagName}`);
      set(this);
      return Promise.resolve();
    };
    document.exitFullscreen = () => {
      window.__fs.push('exit');
      set(null);
      return Promise.resolve();
    };
  }, enabled);
const calls = (page) => page.evaluate(() => window.__fs);
// a fresh page for each URL: the spy is installed before the app starts
const open = async (browser, url, enabled) => {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await spy(page, enabled);
  await page.goto(url);
  await expect(page.locator('[data-cell="e2e_k_stat_a"]')).toBeVisible();
  return page;
};
const pagesNav = (page) => page.getByRole('navigation', { name: 'Pages' });
const fsButton = (page) => page.getByRole('button', { name: /^(Exit full screen|Full screen)$/ });
const clickPage = (page) => page.locator('main').click({ position: { x: 5, y: 5 } });

test.describe('Sidebar dashboard', () => {
  deploy({ nav: 'sidebar' });

  test('?kiosk: the navigation stays visible; the first click requests full screen, once', async ({ browser }) => {
    const page = await open(browser, '/tessera/?kiosk#/a');
    await expect(pagesNav(page)).toBeVisible();
    expect((await page.locator('main').boundingBox()).x).toBeGreaterThan(200); // the sidebar keeps its room
    expect(await calls(page)).toEqual([]); // nothing before a gesture
    await clickPage(page);
    expect(await calls(page)).toEqual(['enter:HTML']);
    await clickPage(page);
    await page.keyboard.press('a');
    expect(await calls(page)).toEqual(['enter:HTML']);
    // left with Esc: not entered again
    await page.evaluate(() => document.exitFullscreen());
    await clickPage(page);
    await page.keyboard.press('b');
    expect(await calls(page)).toEqual(['enter:HTML', 'exit']);
    await expect(pagesNav(page)).toBeVisible();
    await page.close();
  });

  test('?kiosk: a key press is a gesture too', async ({ browser }) => {
    const page = await open(browser, '/tessera/?kiosk#/a');
    await page.keyboard.press('Space');
    await expect.poll(() => calls(page)).toEqual(['enter:HTML']);
    await page.close();
  });

  test('without ?kiosk, with ?kiosk=0 and in the builder: no request', async ({ browser }) => {
    for (const url of ['/tessera/#/a', '/tessera/?kiosk=0#/a', '/tessera/?edit=1&kiosk#/a']) {
      const page = await open(browser, url);
      await clickPage(page);
      await page.keyboard.press('a');
      expect(await calls(page), url).toEqual([]);
      await page.close();
    }
  });

  test('the button toggles full screen, and follows it when the browser leaves it', async ({ browser }) => {
    const page = await open(browser, '/tessera/#/a'); // not a kiosk: the button is always there
    const button = page.getByRole('button', { name: 'Full screen' });
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await button.click();
    expect(await calls(page)).toEqual(['enter:HTML']);
    const exit = page.getByRole('button', { name: 'Exit full screen' });
    await expect(exit).toHaveAttribute('aria-pressed', 'true');
    await exit.click();
    expect(await calls(page)).toEqual(['enter:HTML', 'exit']);
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await button.click();
    await expect(exit).toBeVisible();
    await page.evaluate(() => document.exitFullscreen()); // Esc, or the browser's own control
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await page.close();
  });

  test('?kiosk: clicking the button first enters once (the gesture does not undo it)', async ({ browser }) => {
    const page = await open(browser, '/tessera/?kiosk#/a');
    await fsButton(page).click();
    await expect(page.getByRole('button', { name: 'Exit full screen' })).toHaveAttribute('aria-pressed', 'true');
    await clickPage(page);
    expect(await calls(page)).toEqual(['enter:HTML']);
    await page.close();
  });

  test('the button looks like its neighbour in dark and light, with its icon', async ({ browser }) => {
    const page = await open(browser, '/tessera/#/a');
    const button = page.getByRole('button', { name: 'Full screen' });
    const theme = page.getByRole('button', { name: 'Toggle theme' });
    for (const mode of ['dark', 'light']) {
      await page.evaluate((m) => (document.documentElement.dataset.theme = m), mode);
      // Both buttons run `transition-colors` after the theme flips: sample them in one page task and wait
      // for the transitions to end, so two evaluates a frame apart are not read as two different tokens.
      const other = await theme.elementHandle();
      await expect
        .poll(
          () =>
            button.evaluate((x, y) => {
              const settled = !x.getAnimations().length && !y.getAnimations().length;
              return settled && getComputedStyle(x).color === getComputedStyle(y).color; // same token
            }, other),
          { message: mode },
        )
        .toBe(true);
    }
    await expect(button.locator('svg path, svg rect, svg polyline').first()).toBeAttached(); // the fetched Lucide icon
    await page.close();
  });

  test('no Fullscreen API (iPhone Safari): no button and no request', async ({ browser }) => {
    const page = await open(browser, '/tessera/?kiosk#/a', false);
    await expect(pagesNav(page)).toBeVisible();
    await expect(fsButton(page)).toHaveCount(0);
    await clickPage(page);
    expect(await calls(page)).toEqual([]);
    await page.close();
  });
});

test.describe('Sidebar + top bar dashboard, Kiosk by default', () => {
  deploy({ nav: 'sidebar-topbar', kioskDefault: true });

  test('kiosk without a query; ?kiosk=0 turns it off; the button is in the top bar', async ({ browser }) => {
    let page = await open(browser, '/tessera/#/a');
    await expect(pagesNav(page)).toBeVisible();
    await expect(page.getByRole('banner').getByRole('button', { name: 'Full screen' })).toBeVisible();
    await clickPage(page);
    expect(await calls(page)).toEqual(['enter:HTML']);
    await page.close();
    page = await open(browser, '/tessera/?kiosk=0#/a');
    await clickPage(page);
    expect(await calls(page)).toEqual([]);
    await page.close();
  });
});

test.describe('dashboard saved with the old nav "kiosk"', () => {
  deploy({ nav: 'kiosk', kioskRotate: 1 });

  test('a top bar dashboard in kiosk by default; the old rotation does nothing', async ({ browser }) => {
    let page = await open(browser, '/tessera/#/a');
    await expect(pagesNav(page)).toBeVisible();
    await expect(page.getByRole('banner').getByRole('button', { name: 'Full screen' })).toBeVisible();
    await clickPage(page);
    expect(await calls(page)).toEqual(['enter:HTML']);
    await page.waitForTimeout(2500);
    expect(page.url()).toMatch(/#\/a$/); // kioskRotate: 1 is ignored
    await page.close();
    page = await open(browser, '/tessera/?kiosk=0#/a');
    await clickPage(page);
    expect(await calls(page)).toEqual([]);
    await page.close();
  });
});
