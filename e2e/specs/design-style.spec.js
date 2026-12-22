// #165, #385: font, density, corner radius and card of tessera-base reach the dashboard as `:root` tokens in brand.css.
// The spec deploys its own dashboard over the shared flows (useFlow restores them): default look first, then
// radius none + compact + serif, then back to the default (nothing stays after a deploy without the settings).
const { test, expect } = require('@playwright/test');
const { deployFlows, useFlow } = require('../helpers');

useFlow(test);
test.use({ viewport: { width: 1400, height: 900 } });

const EQUIPMENT = {
  id: 'e2e_ds_eq',
  type: 'tessera-equipment',
  z: 'e2e_ds_tab',
  page: 'e2e_ds_page',
  label: 'P-1',
  kind: 'pump',
  prefix: 'DS/P1',
  limits: {},
  width: 3,
  height: 2,
  order: 9,
  wires: [[]],
};

const flow = (base) => [
  { id: 'e2e_ds_tab', type: 'tab', label: 'e2e design style' },
  { id: 'e2e_ds_base', type: 'tessera-base', title: 'Style e2e', path: 'tessera', theme: 'dark', ...base },
  {
    id: 'e2e_ds_page',
    type: 'tessera-page',
    base: 'e2e_ds_base',
    title: 'Home',
    path: 'home',
    order: 0,
    layout: 'grid',
  },
  {
    id: 'e2e_ds_btn',
    type: 'tessera-button',
    z: 'e2e_ds_tab',
    page: 'e2e_ds_page',
    label: 'Start',
    payload: 'go',
    width: 3,
    height: 1,
    order: 1,
    wires: [[]],
  },
  {
    id: 'e2e_ds_chart',
    type: 'tessera-chart',
    z: 'e2e_ds_tab',
    page: 'e2e_ds_page',
    label: 'Trend',
    window: 300,
    maxPoints: 2000,
    width: 6,
    height: 3,
    order: 2,
    wires: [],
  },
  {
    id: 'e2e_ds_inject',
    type: 'inject',
    z: 'e2e_ds_tab',
    props: [{ p: 'payload' }],
    repeat: '',
    crontab: '',
    once: false,
    payload: '',
    payloadType: 'date',
    wires: [['e2e_ds_fn']],
  },
  {
    id: 'e2e_ds_fn',
    type: 'function',
    z: 'e2e_ds_tab',
    func: "const t0 = Date.now() - 60000;\nfor (let i = 0; i < 60; i++) node.send({ topic: 'T', payload: 20 + (i % 5), timestamp: t0 + i * 1000 });",
    outputs: 1,
    wires: [['e2e_ds_chart']],
  },
  {
    id: 'e2e_ds_stat',
    type: 'tessera-stat',
    z: 'e2e_ds_tab',
    page: 'e2e_ds_page',
    label: 'Level',
    width: 3,
    height: 1,
    order: 0,
    wires: [],
  },
];

async function open(browser, theme) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.addInitScript((t) => localStorage.setItem('tessera.theme', t), theme);
  await page.goto('/tessera/');
  await expect(page.locator('[data-cell="e2e_ds_stat"]')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  return page;
}
// what the dashboard looks like: a tile's radius, the button's height, the page font, a tile's padding
const look = (page) =>
  page.evaluate(() => {
    const cs = (e) => getComputedStyle(e);
    const tile = document.querySelector('[data-cell="e2e_ds_stat"] .tile');
    const btn = document.querySelector('[data-cell="e2e_ds_btn"] button');
    return {
      radius: cs(tile).borderRadius,
      button: btn.getBoundingClientRect().height,
      buttonRadius: cs(btn).borderRadius,
      font: cs(document.body).fontFamily,
      pad: cs(tile).paddingLeft,
      card: { bg: cs(tile).backgroundColor, border: cs(tile).borderTopStyle, shadow: cs(tile).boxShadow },
    };
  });

test.describe('dashboard style', () => {
  for (const theme of ['dark', 'light']) {
    test(`${theme}: radius none + compact + serif change the tokens; no settings change nothing`, async ({
      browser,
      request,
    }) => {
      await deployFlows(request, flow({}));
      const page = await open(browser, theme);
      const before = await look(page);
      expect(before.radius).toBe('14px');
      expect(before.font).toMatch(/^"?Inter Variable"?/);
      expect(await (await request.get('/tessera/brand.css')).text()).toBe('');
      await page.evaluate(() => (window.__marker = 'same page'));

      // a deploy with the settings updates the open dashboard, no reload
      await deployFlows(request, flow({ radius: 'none', density: 'compact', font: 'serif' }));
      await expect.poll(async () => (await look(page)).radius).toBe('0px');
      const after = await look(page);
      expect(after.buttonRadius).toBe('0px');
      expect(after.font.startsWith('Charter')).toBe(true);
      expect(after.button).toBeLessThan(before.button);
      expect(parseFloat(after.pad)).toBeLessThan(parseFloat(before.pad));
      expect(await page.evaluate(() => window.__marker)).toBe('same page');
      const css = await (await request.get('/tessera/brand.css')).text();
      expect(css).toContain(':root{--pad-k:.625;--gap-k:.67;--ctl-k:.82}');
      expect(css).toContain(':root{--radius-k:0}');

      // back to the defaults: today's look again
      await deployFlows(request, flow({}));
      await expect.poll(async () => (await look(page)).radius).toBe('14px');
      expect(await look(page)).toEqual(before);
      await page.close();
    });
  }

  for (const theme of ['dark', 'light']) {
    test(`${theme}: card none is a transparent tile with no border or shadow, flat keeps the surface; Outlined is today's`, async ({
      browser,
      request,
    }) => {
      const styled = (base) => [...flow(base), EQUIPMENT]; // its styles come with the component
      await deployFlows(request, styled({}));
      const page = await open(browser, theme);
      const before = await look(page);
      expect(before.card.border).toBe('solid');
      expect(before.card.bg).not.toBe('rgba(0, 0, 0, 0)');
      expect(before.card.shadow).not.toBe('none');

      await deployFlows(request, styled({ card: 'none' }));
      await expect.poll(async () => (await look(page)).card.border).toBe('none');
      // an empty shadow, not `none` (equipment tiles list the token after their status stripe)
      expect((await look(page)).card).toEqual({
        bg: 'rgba(0, 0, 0, 0)',
        border: 'none',
        shadow: 'rgba(0, 0, 0, 0) 0px 0px 0px 0px',
      });
      expect(await (await request.get('/tessera/brand.css')).text()).toBe(
        ':root{--tile-bg:transparent;--tile-border:none;--tile-shadow:0 0 #0000}',
      );

      await deployFlows(request, styled({ card: 'flat' }));
      await expect.poll(async () => (await look(page)).card.bg).toBe(before.card.bg);
      expect((await look(page)).card).toEqual({
        bg: before.card.bg,
        border: 'none',
        shadow: 'rgba(0, 0, 0, 0) 0px 0px 0px 0px',
      });
      // an equipment tile keeps its status stripe and alarm ring on a flat card
      await expect(page.locator('.tile.eq')).toBeVisible();
      const eq = await page.evaluate(() =>
        ['tile eq', 'tile eq alarm'].map((c) => {
          const el = Object.assign(document.createElement('div'), { className: c });
          el.dataset.eq = '';
          el.style.setProperty('--c', 'red'); // the status colour the equipment widget sets
          document.body.append(el);
          const s = getComputedStyle(el).boxShadow;
          el.remove();
          return s;
        }),
      );
      for (const s of eq) expect(s).toContain('inset');

      await deployFlows(request, styled({}));
      await expect.poll(async () => (await look(page)).card.border).toBe('solid');
      expect(await look(page)).toEqual(before);
      await page.close();
    });
  }

  test('chart axes follow a font deployed to an open dashboard, no reload', async ({ browser, request }) => {
    await deployFlows(request, flow({}));
    const page = await open(browser, 'dark');
    // the axes draw with the dashboard font: record what the canvas is given
    await page.evaluate(() => {
      window.__fonts = [];
      const d = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'font');
      Object.defineProperty(CanvasRenderingContext2D.prototype, 'font', {
        ...d,
        set(v) {
          window.__fonts.push(v);
          d.set.call(this, v);
        },
      });
    });
    const sent = await request.post('/inject/e2e_ds_inject');
    expect(sent.status()).toBe(200);
    await expect.poll(() => page.evaluate(() => window.__fonts.some((f) => /^11px "?Inter/.test(f)))).toBe(true);

    await page.evaluate(() => (window.__fonts = []));
    // the stylesheet arrives after the deploy's init (a slow plant network): the plot is rebuilt before it is there
    await page.route('**/brand.css*', async (route) => {
      await new Promise((r) => setTimeout(r, 600));
      await route.continue();
    });
    await deployFlows(request, flow({ font: 'serif' }));
    await expect.poll(async () => (await look(page)).font.startsWith('Charter')).toBe(true);
    await expect.poll(() => page.evaluate(() => window.__fonts.some((f) => /^11px Charter/.test(f)))).toBe(true);
    await page.close();
  });

  test('a custom font is an @font-face of the local file; a hostile one is dropped and the page keeps its font', async ({
    browser,
    request,
  }) => {
    await deployFlows(request, flow({ font: 'custom', fontFamily: 'Plant Sans', fontUrl: 'icons/plant.woff2' }));
    let css = await (await request.get('/tessera/brand.css')).text();
    expect(css).toContain('@font-face{font-family:"Plant Sans";src:url("icons/plant.woff2") format("woff2")');
    const page = await open(browser, 'dark');
    expect((await look(page)).font.startsWith('"Plant Sans"')).toBe(true);
    await page.close();

    await deployFlows(
      request,
      flow({ font: 'custom', fontFamily: 'Plant Sans', fontUrl: 'https://evil.example/x.woff2' }),
    );
    css = await (await request.get('/tessera/brand.css')).text();
    expect(css).toBe('');
    const again = await open(browser, 'dark');
    expect((await look(again)).font).toMatch(/^"?Inter Variable/);
    await again.close();
  });
});
