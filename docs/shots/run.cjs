// `npm run docs:shots`: regenerates the screenshots of the docs (docs/public/img/*.jpg).
// Starts a throwaway Node-RED like the e2e suite (setup.cjs) with the docs flow
// (docs-demo.flow.json: fixed sample data), drives the editor, the dashboard and the builder in
// Chromium and writes the JPEGs. Run it after `npm run build` (`npm run docs:shots` does it) whenever
// the UI changes; it is not part of `npm run check` or CI because it rewrites binaries.
//
// Deterministic: fixed viewports, device scale factor, UTC and locale, dark theme, reduced motion,
// animations off. The dashboard and the builder get a fixed clock and a seeded Math.random (the
// sample data the builder invents for new widgets), so two runs give the same bytes.
const fs = require('node:fs');
const path = require('node:path');
const { chromium, request } = require('@playwright/test');
const startNodeRed = require('./setup.cjs');
const { openTesseraSidebar, deployFlows } = require('../../e2e/helpers.js');

const VIEWPORT = { width: 1920, height: 1080 }; // the editor and the builder; each dashboard shot sets its own
const OUT = path.join(__dirname, '..', 'public', 'img');
const MAX_BYTES = 190 * 1024; // D3: each image <= ~200 KB
const FLOW = JSON.parse(fs.readFileSync(path.join(__dirname, 'docs-demo.flow.json'), 'utf8'));
const withNav = (nav) => FLOW.map((n) => (n.type === 'tessera-base' ? { ...n, nav } : n));

// What the dashboard and the builder (/tessera, or a popup of the editor) see as "now" and as Math.random().
// The Node-RED editor keeps the real ones.
const FIXED_NOW = Date.UTC(2026, 2, 10, 9, 41, 0);
function freezeInTessera(now) {
  // the builder is a popup of the editor and its first document is about:blank: test the opener too
  if (!location.pathname.startsWith('/tessera') && !window.opener) return;
  const D = Date;
  globalThis.Date = class extends D {
    constructor(...a) {
      super(...(a.length ? a : [now]));
    }
    static now() {
      return now;
    }
  };
  let s = 0;
  // the sequence depends on how many calls came before, so the script reseeds before what it samples
  globalThis.__seedRandom = (n) => (s = n);
  Math.random = () => {
    // mulberry32
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Waits for the fonts, the lazy icons and the widget chunks, and for a frame to be painted.
async function settle(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.waitForTimeout(250);
}

// Writes `name`.jpg: the highest quality (from 88 down) that fits MAX_BYTES. A shot is taken until
// three in a row are identical, so a transition or a late repaint cannot end up in the file.
async function shot(page, name, { clip, locator } = {}) {
  await settle(page);
  for (let quality = 88; ; quality -= 6) {
    const opts = { type: 'jpeg', quality, animations: 'disabled', caret: 'hide' };
    const take = () => (locator ? locator.screenshot(opts) : page.screenshot({ ...opts, clip }));
    let buf = await take();
    for (let i = 0, same = 0; i < 20 && same < 2; i++) {
      await page.waitForTimeout(150);
      const next = await take();
      same = next.equals(buf) ? same + 1 : 0;
      buf = next;
    }
    if (buf.length <= MAX_BYTES || quality <= 50) {
      fs.writeFileSync(path.join(OUT, `${name}.jpg`), buf);
      console.log(`${name}.jpg  ${(buf.length / 1024).toFixed(1)} KB  (quality ${quality})`);
      return;
    }
  }
}

// The box that holds all of `locators`, grown by `pad` px and kept inside the viewport.
async function around(page, locators, pad = 6) {
  const boxes = await Promise.all(locators.map((l) => l.boundingBox()));
  const { width, height } = page.viewportSize();
  const x = Math.max(0, Math.min(...boxes.map((b) => b.x)) - pad);
  const y = Math.max(0, Math.min(...boxes.map((b) => b.y)) - pad);
  const right = Math.min(width, Math.max(...boxes.map((b) => b.x + b.width)) + pad);
  const bottom = Math.min(height, Math.max(...boxes.map((b) => b.y + b.height)) + pad);
  return { x, y, width: right - x, height: bottom - y };
}

async function dashboardShots(context, api, base) {
  const open = async (viewport, nav, hash = '#/overview') => {
    await deployFlows(api, withNav(nav));
    const page = await context.newPage();
    await page.setViewportSize(viewport);
    await page.goto(`${base}/tessera/${hash}`);
    await page.locator('[data-cell]').first().waitFor();
    await page.getByText('24.3').first().waitFor();
    await page.waitForFunction(() => document.querySelector('canvas, .u-over'));
    return page;
  };
  const desktop = { width: 1280, height: 760 };

  // a first load fills the browser's cache (chunks, fonts, icons): the shots then paint the same way
  let page = await open(desktop, 'sidebar');
  await page.close();

  page = await open(desktop, 'sidebar');
  await shot(page, 'nav-sidebar');
  await page.getByRole('button', { name: 'Collapse navigation' }).click();
  await shot(page, 'nav-sidebar-collapsed');
  await page.close();

  page = await open(desktop, 'topbar');
  await shot(page, 'nav-topbar');
  await page.close();

  page = await open(desktop, 'sidebar-topbar');
  await shot(page, 'nav-sidebar-topbar');
  await page.close();

  // phone: the page links fold into a menu (device scale factor 2 only here: it is a phone)
  const phone = await (async () => {
    const ctx = await context.browser().newContext({
      viewport: { width: 390, height: 700 },
      deviceScaleFactor: 2,
      ...CONTEXT,
    });
    await ctx.addInitScript(freezeInTessera, FIXED_NOW);
    return ctx;
  })();
  await deployFlows(api, withNav('topbar'));
  page = await phone.newPage();
  await page.goto(`${base}/tessera/#/overview`);
  await page.locator('[data-cell]').first().waitFor();
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByText('24.3').first().waitFor();
  await shot(page, 'nav-topbar-mobile');
  await phone.close();
}

async function builderShots(context, api, base) {
  await deployFlows(api, withNav('sidebar'));
  const editor = await context.newPage();
  await openTesseraSidebar(editor);
  await editor.locator('.tessera-page[data-id="docs_p1"]').waitFor();

  // a wider sidebar, so the page rows are not cut: drag its edge (it does not always catch the first time)
  const sidebar = editor.locator('#red-ui-sidebar');
  for (let i = 0; i < 5 && (await sidebar.boundingBox()).width < 400; i++) {
    const sep = await editor.locator('#red-ui-sidebar-separator').boundingBox();
    await editor.mouse.move(sep.x - 4, 500);
    await editor.mouse.down();
    await editor.mouse.move(sep.x - 144, 500, { steps: 10 });
    await editor.mouse.up();
    await editor.waitForTimeout(300);
  }
  if ((await sidebar.boundingBox()).width < 400) throw new Error('the editor sidebar did not get wider');
  await editor.evaluate(() => getSelection().removeAllRanges());
  await editor.locator('.tessera-page').first().waitFor();
  await settle(editor);

  // the Tessera tab of the editor: the page rows and a bit of the canvas next to them (a narrower
  // window puts the nodes next to the sidebar)
  await editor.setViewportSize({ width: 1280, height: 760 });
  await settle(editor);
  const bar = await editor.locator('.tessera-sidebar').boundingBox();
  const last = await editor.locator('.tessera-page').last().boundingBox();
  const left = bar.x - 420;
  await shot(editor, 'editor-sidebar', {
    clip: { x: left, y: 0, width: 1280 - left, height: last.y + last.height + 24 },
  });
  await editor.setViewportSize(VIEWPORT);

  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator('.tessera-page[data-id="docs_p1"]').getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  await builder.getByText('No changes').waitFor();
  await builder.locator('[data-cell="docs_s_t"]').waitFor();
  await builder.getByText('24.3').first().waitFor();

  // overview: a widget selected, its properties in the inspector
  await builder.locator('[data-cell="docs_s_t"]').click({ position: { x: 20, y: 60 } });
  await builder.getByText('Content', { exact: true }).first().waitFor();
  await shot(builder, 'builder-overview');

  // the pages panel
  await builder.getByTitle('Pages', { exact: true }).click();
  await builder.getByText('New page title…').or(builder.getByPlaceholder('New page title…')).first().waitFor();
  const panel = builder.getByRole('dialog', { name: 'Pages' });
  await shot(builder, 'builder-pages', {
    clip: await around(builder, [panel]),
  });
  await builder.keyboard.press('Escape');

  // the Dashboard settings dialog (Layout tab)
  await builder.getByTitle('Dashboard settings').click();
  await builder.getByRole('dialog', { name: 'Dashboard settings' }).waitFor();
  await shot(builder, 'builder-layout-picker', {
    clip: await around(builder, [builder.getByRole('dialog', { name: 'Dashboard settings' })]),
  });
  await builder.keyboard.press('Escape');
  await builder.getByRole('dialog', { name: 'Dashboard settings' }).waitFor({ state: 'hidden' });

  // the page templates of the palette
  // clicks the headers of the sections that are `open` (or closed), but the templates'
  const toggleSections = (open) =>
    builder.evaluate(async (open) => {
      for (const h of document.querySelectorAll(`.section-head[aria-expanded=${open}]`))
        h.textContent.includes('Page templates') || h.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }, open);
  await toggleSections(true);
  const templates = builder.locator('section', { has: builder.getByText('Page templates', { exact: true }) });
  await templates.scrollIntoViewIfNeeded();
  const toolbar = builder.locator('.toolbar-wrap');
  await toolbar.evaluate((e) => (e.style.visibility = 'hidden')); // it floats over the end of the list
  await shot(builder, 'builder-templates', { locator: templates });
  await toolbar.evaluate((e) => (e.style.visibility = ''));
  await toggleSections(false);

  // a page made from the Control panel template, then applied: the nodes land in the Tessera UI flow
  await builder.evaluate(() => globalThis.__seedRandom(0x2f6e2b1));
  await builder.locator('li.tpl', { hasText: 'Control panel' }).getByTitle('New page from this template').click();
  await builder.locator('[data-cell]').first().waitFor();
  await builder.getByText('10 new').waitFor();
  await builder.evaluate(() => {
    // the click scrolled the palette to its button and left it focused: blur it, back to the top
    document.activeElement?.blur();
    for (let e = document.querySelector('.section-head'); e; e = e.parentElement) e.scrollTop = 0;
  });
  await builder.mouse.move(800, 900); // off the palette: no hover on a card
  await shot(builder, 'builder-template-page');

  await builder.getByRole('button', { name: 'Apply', exact: true }).click();
  await editor.bringToFront();
  // Apply answers asynchronously: wait for the flow, then show it
  await editor.waitForFunction(
    () => {
      let id;
      RED.nodes.eachWorkspace((ws) => {
        if (ws.label === 'Tessera UI') id = ws.id; // not `&&`: a false return stops the loop
      });
      if (id) RED.workspaces.show(id);
      return !!id;
    },
    undefined,
    { polling: 100 },
  );
  await editor.locator('.red-ui-notification').waitFor();
  await shot(editor, 'editor-tessera-ui', { clip: { x: 215, y: 0, width: 1080, height: 440 } });
}

const CONTEXT = {
  colorScheme: 'light',
  locale: 'en-GB',
  timezoneId: 'UTC',
  reducedMotion: 'reduce',
};

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const stop = await startNodeRed();
  const base = process.env.E2E_BASE_URL;
  // flags that keep the rasterizer from varying between runs (colour profile, GPU, raster threads)
  const browser = await chromium.launch({
    args: [
      '--force-color-profile=srgb',
      '--disable-gpu',
      '--num-raster-threads=1',
      '--font-render-hinting=none',
      '--disable-partial-raster',
    ],
  });
  const api = await request.newContext({ baseURL: base });
  try {
    // deployFlows reads the dashboard socket and posts to the editor API of the e2e instance
    const context = await browser.newContext({
      baseURL: base,
      viewport: VIEWPORT,
      deviceScaleFactor: 1,
      ...CONTEXT,
    });
    await context.addInitScript(freezeInTessera, FIXED_NOW);
    await dashboardShots(context, api, base);
    await builderShots(context, api, base);
    await context.close();
  } finally {
    await api.dispose();
    await browser.close();
    await stop();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
