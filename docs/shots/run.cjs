// `npm run docs:shots`: regenerates the screenshots of the docs (docs/public/img/*.jpg) and of the README
// (.github/assets/screenshot-dark.png and screenshot-light.png).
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
const { FLOW, readmeFlow, FIXED_NOW, freezeInTessera, settle, CONTEXT, BROWSER_ARGS } = require('./lib.cjs');

const VIEWPORT = { width: 1920, height: 1080 }; // the editor and the builder; each dashboard shot sets its own
const OUT = path.join(__dirname, '..', 'public', 'img');
const README_OUT = path.join(__dirname, '..', '..', '.github', 'assets');
const MAX_BYTES = 190 * 1024; // D3: each image <= ~200 KB
const withNav = (nav) => FLOW.map((n) => (n.type === 'tessera-base' ? { ...n, nav } : n));

// The branding example: a custom accent and a logo (docs/shots/static/, served by Node-RED at /). `theme` is the one shown.
const withBrand = (theme) =>
  FLOW.map((n) =>
    n.type === 'tessera-base'
      ? { ...n, nav: 'topbar', theme, accent: '#f76707', logo: '/demo-logo.svg', logoDark: '/demo-logo-dark.svg' }
      : n,
  );

// The style example (#165, #385): a serif font (a system stack that renders distinctly on Linux), compact spacing, a large
// radius, flat cards and a tight gap.
const withStyle = FLOW.map((n) =>
  n.type === 'tessera-base'
    ? {
        ...n,
        nav: 'topbar',
        theme: 'dark',
        font: 'serif',
        density: 'compact',
        radius: 'large',
        card: 'flat',
        gap: 'tight',
      }
    : n,
);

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

// The builder toolbar's Revert lives in its More menu at every width (#196).
async function revert(page) {
  await page.getByRole('toolbar', { name: 'Layout editor' }).getByRole('button', { name: 'More' }).click();
  await page
    .getByRole('menu', { name: 'More actions' })
    .getByRole('menuitem', { name: 'Revert unapplied changes' })
    .click();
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

  // branding: a custom accent and a logo, in both themes (the dark theme uses the dark logo)
  for (const theme of ['dark', 'light']) {
    await deployFlows(api, withBrand(theme));
    page = await context.newPage();
    await page.setViewportSize(desktop);
    await page.goto(`${base}/tessera/#/overview`);
    await page.locator('[data-cell]').first().waitFor();
    await page.getByText('24.3').first().waitFor();
    await page.waitForFunction(() => document.querySelector('canvas, .u-over'));
    await page.locator('header img, nav img, img').first().waitFor();
    await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth));
    await shot(page, `theming-branding-${theme}`, { clip: { x: 0, y: 0, width: 1280, height: 620 } });
    await page.close();
  }

  // style: serif + compact + large corners + flat cards + tight gap (dark theme)
  await deployFlows(api, withStyle);
  page = await context.newPage();
  await page.setViewportSize(desktop);
  await page.goto(`${base}/tessera/#/overview`);
  await page.locator('[data-cell]').first().waitFor();
  await page.getByText('24.3').first().waitFor();
  await page.waitForFunction(() => document.querySelector('canvas, .u-over'));
  await page.waitForFunction(() => getComputedStyle(document.body).fontFamily.startsWith('Charter'));
  await shot(page, 'theming-style', { clip: { x: 0, y: 0, width: 1280, height: 620 } });
  await page.close();
}

// The README screenshots: the dashboard in a window with a title bar, at 2x, as PNG.
async function readmeShots(browser, api, base) {
  const chrome = {
    dark: ['#0b0c0f', '#262a33', '#8b93a1', '#2a2e37'],
    light: ['#f3f4f6', '#d9dce2', '#6b7280', '#cfd3da'],
  };
  const ctx = await browser.newContext({
    baseURL: base,
    viewport: { width: 1080, height: 657 },
    deviceScaleFactor: 2,
    ...CONTEXT,
  });
  await ctx.addInitScript(freezeInTessera, FIXED_NOW);
  for (const theme of ['dark', 'light']) {
    const [bg, line, text, dot] = chrome[theme];
    await deployFlows(api, readmeFlow(theme));
    const page = await ctx.newPage();
    await page.route(`${base}/__window`, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;background:transparent;font:13px/39px Inter,system-ui,sans-serif}
.win{box-sizing:border-box;width:1080px;height:657px;border-radius:12px;border:1px solid ${line};overflow:hidden;background:${bg}}
.bar{height:38px;border-bottom:1px solid ${line};color:${text};display:flex;align-items:center;gap:5px;padding-left:14px;line-height:38px}
.bar i{width:11px;height:11px;border-radius:50%;background:${dot};display:block}
.bar span{margin-left:14px}
iframe{border:0;display:block;width:1078px;height:617px}</style>
<div class="win"><div class="bar"><i></i><i></i><i></i><span>localhost:1880/tessera</span></div><iframe src="/tessera/"></iframe></div>`,
      }),
    );
    await page.goto(`${base}/__window`);
    const frame = page.frameLocator('iframe');
    // the picture is the page itself: no header, no page title, the tiles' margin of the window
    await page
      .frame({ url: /\/tessera\// })
      .addStyleTag({ content: 'header,main>h1{display:none!important}main{padding:16px!important}' });
    await frame.locator('[data-cell]').first().waitFor();
    await frame.getByText('24.3').first().waitFor();
    await frame.locator('canvas, .u-over').first().waitFor();
    await settle(page);
    let buf = await page.screenshot({ type: 'png', omitBackground: true, animations: 'disabled' });
    for (let i = 0, same = 0; i < 20 && same < 2; i++) {
      await page.waitForTimeout(150);
      const next = await page.screenshot({ type: 'png', omitBackground: true, animations: 'disabled' });
      same = next.equals(buf) ? same + 1 : 0;
      buf = next;
    }
    fs.mkdirSync(README_OUT, { recursive: true });
    fs.writeFileSync(path.join(README_OUT, `screenshot-${theme}.png`), buf);
    console.log(`screenshot-${theme}.png  ${(buf.length / 1024).toFixed(1)} KB`);
    await page.close();
  }
  await ctx.close();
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

  // the canvas, the toolbar and a window a bit lower than the toolbar's usual place
  const [palette, inspector] = await Promise.all(
    ['Components', 'Properties'].map((name) => builder.getByRole('complementary', { name }).boundingBox()),
  );
  const canvas = { x: palette.x + palette.width, width: inspector.x - palette.x - palette.width }; // between the two panels
  await builder.keyboard.press('Escape');

  // Sample: every widget shows its sample state (the sample series are seeded: no random walk)
  await builder.setViewportSize({ width: 1920, height: 800 });
  await builder.evaluate(() => globalThis.__seedRandom(0x51ca1e));
  await builder.getByRole('button', { name: 'Sample', exact: true }).click();
  await builder
    .getByRole('button', { name: 'Sample', exact: true })
    .and(builder.locator('[aria-pressed=true]'))
    .waitFor();
  await builder.mouse.move(1000, 790);
  await shot(builder, 'builder-sample', { clip: { ...canvas, y: 0, height: 800 } });
  await builder.getByRole('button', { name: 'Live', exact: true }).click();
  await builder.setViewportSize(VIEWPORT);

  // the device previews: the page inside a frame of that width
  for (const [name, title] of [
    ['tablet', 'Tablet (768 px)'],
    ['phone', 'Phone (390 px)'],
  ]) {
    await builder.getByRole('button', { name: title }).click();
    await builder.locator('[data-cell]').first().waitFor();
    await builder.mouse.move(1000, 1070);
    await shot(builder, `builder-device-${name}`, { clip: { ...canvas, y: 0, height: 1080 } });
  }
  await builder.getByRole('button', { name: 'Desktop', exact: true }).click();
  await builder.locator('[data-cell="docs_sw_pump"]').waitFor();

  // the context menu of a widget
  const pump = builder.locator('[data-cell="docs_sw_pump"]');
  await pump.click({ button: 'right', position: { x: 40, y: 20 } });
  const menu = builder.getByRole('menu', { name: 'Widget menu' });
  await menu.waitFor();
  await builder.waitForTimeout(300);
  await shot(builder, 'builder-context-menu', { clip: await around(builder, [menu, pump], 12) });
  await builder.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  await builder.keyboard.press('Escape');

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
  await shot(builder, 'builder-settings', {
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

  // the Control page (the same window: Edit layout reuses it): a section, a locked widget, the Layers tab, the branding drafts
  await builder.getByLabel('Page', { exact: true }).selectOption('control');
  const control = builder;
  await control.locator('[data-cell="docs_sec"]').waitFor();
  await control.getByText('stop', { exact: true }).first().waitFor();
  await control.mouse.move(1000, 900);
  await shot(control, 'builder-section', { clip: { x: 352, y: 0, width: 1268, height: 450 } });

  // Layers: the section with its widgets, the lock of Stop and the eye of Output (hidden in this session)
  await control.getByRole('tab', { name: 'Layers' }).click();
  await control.getByRole('button', { name: 'Hide Output' }).click();
  await control.mouse.move(1000, 900);
  await shot(control, 'builder-layers', { clip: { x: 0, y: 0, width: 1620, height: 450 } });
  await control.getByRole('button', { name: 'Hide Output' }).click();

  // Dashboard settings → Appearance with the branding typed in (drafts: the canvas previews the accent)
  await control.getByTitle('Dashboard settings').click();
  const dialog = control.getByRole('dialog', { name: 'Dashboard settings' });
  await dialog.getByRole('tab', { name: 'Appearance' }).click();
  const fill = async (locator, value) => {
    await locator.fill(value);
    await locator.press('Tab');
  };
  await fill(dialog.getByLabel('Accent colour', { exact: true }), '#f76707');
  await fill(dialog.getByLabel('Short name'), 'Plant');
  await fill(dialog.getByLabel('Logo', { exact: true }), '/demo-logo.svg');
  await fill(dialog.getByLabel('Logo for dark theme', { exact: true }), '/demo-logo-dark.svg');
  await dialog.getByRole('tab', { name: 'Appearance' }).focus();
  await control.mouse.move(1000, 1070);
  await shot(control, 'builder-branding', { clip: await around(control, [dialog]) });
  await control.keyboard.press('Escape');
  await revert(control);
  await control.getByText('No changes').waitFor();
  await control.getByRole('tab', { name: 'Widgets' }).click();

  // Appearance → Style with a non-default choice (drafts: the sample at the bottom follows them)
  await control.getByTitle('Dashboard settings').click();
  await dialog.getByRole('tab', { name: 'Appearance' }).click();
  for (const [group, option] of [
    ['Font', 'Serif'],
    ['Density', 'Compact'],
    ['Corner radius', 'Large'],
    ['Card', 'Flat'],
    ['Gap', 'Tight'],
  ])
    await dialog
      .getByRole('radiogroup', { name: group, exact: true })
      .getByRole('radio', { name: option, exact: true })
      .click();
  await dialog.getByRole('heading', { name: /^Style/ }).scrollIntoViewIfNeeded();
  await dialog.getByRole('tab', { name: /Appearance/ }).focus();
  await control.mouse.move(1000, 1070);
  await shot(control, 'builder-style', { clip: await around(control, [dialog]) });
  await control.keyboard.press('Escape');
  await revert(control);
  await control.getByText('No changes').waitFor();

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

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const stop = await startNodeRed();
  const base = process.env.E2E_BASE_URL;
  // flags that keep the rasterizer from varying between runs (colour profile, GPU, raster threads)
  const browser = await chromium.launch({
    args: BROWSER_ARGS,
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
    await readmeShots(browser, api, base);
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
