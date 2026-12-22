// `npm run docs:promo`: the composed images of the README and the social card, from real screenshots:
//   docs/public/img/home/migration.jpg  the Dashboard 1 demo and the same flow in Tessera (the 07 Migration example)
//   docs/public/img/home/devices.jpg    the water treatment example on a wall screen, a tablet and a phone
//   docs/public/og.png            the social card, 1280 × 640 (link previews of the docs; upload the same file by hand in
//                                 GitHub → Settings → Social preview after it changes)
// Like examples.cjs: a throwaway Node-RED with live flows, so the bytes differ between runs. Dashboard 1 is installed
// from npm into a temp folder (network needed), never into the repo. Not part of `npm run check` or CI.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { chromium, request } = require('@playwright/test');
const startNodeRed = require('./setup.cjs');
const { deployFlows } = require('../../e2e/helpers.js');
const { listExamples, noRandomFaults, settle, CONTEXT, BROWSER_ARGS } = require('./lib.cjs');

const ROOT = path.join(__dirname, '..', '..');
const PUBLIC = path.join(ROOT, 'docs', 'public');
const HOME = path.join(PUBLIC, 'img', 'home'); // used by the README and the docs home
const WARM_UP = 20_000; // the plants and the trends run this long, pages open, before the shots

const LOGO = fs.readFileSync(path.join(ROOT, 'docs', 'src', 'assets', 'logo.svg'), 'utf8');
const INTER = fs
  .readFileSync(path.join(ROOT, 'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'))
  .toString('base64');
const STYLE = `
  @font-face { font-family: Inter; font-weight: 100 900; src: url(data:font/woff2;base64,${INTER}) }
  * { box-sizing: border-box; margin: 0 }
  body { background: #0a0b0d; color: #e8eaed; font-family: Inter, system-ui, sans-serif; overflow: hidden; position: relative }
  img { display: block }
  .screen { position: absolute; border: 1px solid #3a3f47; background: #0a0b0d; overflow: hidden }
  .screen img { width: 100% }
`;

async function compose(browser, { width, height, scale = 1, html }, out) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale });
  const page = await context.newPage();
  await page.setContent(`<style>${STYLE} body { width: ${width}px; height: ${height}px }</style>${html}`);
  await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map((i) => i.decode())]));
  const jpg = out.endsWith('.jpg');
  await page.screenshot({ path: out, ...(jpg ? { type: 'jpeg', quality: 86 } : {}) });
  await context.close();
  console.log(`${path.relative(ROOT, out)}  ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
}

async function main() {
  const d1 = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-d1-'));
  let stop;
  let browser;
  try {
    fs.writeFileSync(path.join(d1, 'package.json'), '{"private":true}');
    const npm = spawnSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', 'node-red-dashboard@3'], {
      cwd: d1,
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    if (npm.status !== 0) throw new Error('could not install node-red-dashboard');

    stop = await startNodeRed({ modulesDir: path.join(d1, 'node_modules') });
    const base = process.env.E2E_BASE_URL;
    browser = await chromium.launch({ args: BROWSER_ARGS });
    const api = await request.newContext({ baseURL: base });
    const example = (slug) => listExamples().find((e) => e.slug === slug).nodes;
    // The Dashboard 1 flow runs next to its converted pair, which keeps its ids: rename them in this copy.
    const d1Flow = JSON.parse(
      fs.readFileSync(path.join(PUBLIC, 'flows', 'd1-demo.json'), 'utf8').replaceAll('ex_d1demo_', 'before_d1_'),
    );

    const open = async (url, width, height, theme = 'dark') => {
      const context = await browser.newContext({
        baseURL: base,
        viewport: { width, height },
        deviceScaleFactor: 2,
        ...CONTEXT,
      });
      await context.addInitScript((t) => localStorage.setItem('tessera.theme', t), theme);
      const page = await context.newPage();
      await page.goto(url);
      return page;
    };
    const shoot = async (page, scrollTo) => {
      if (scrollTo)
        await page.locator(scrollTo).evaluate((el) => {
          el.style.scrollMarginTop = '72px'; // below the top bar
          el.scrollIntoView({ block: 'start' });
        });
      await settle(page);
      const buf = await page.screenshot({ type: 'jpeg', quality: 95, animations: 'disabled', caret: 'hide' });
      await page.context().close();
      return `data:image/jpeg;base64,${buf.toString('base64')}`;
    };
    // the pages of one flow, opened together and shot after the warm-up
    const shots = async (nodes, pages) => {
      await deployFlows(api, noRandomFaults(nodes));
      const opened = [];
      for (const { url, size, theme } of pages) opened.push(await open(url, ...size, theme));
      await opened[0].waitForTimeout(WARM_UP);
      const out = [];
      for (const [i, p] of opened.entries()) out.push(await shoot(p, pages[i].scrollTo));
      return out;
    };

    const [before, after] = await shots(
      [...d1Flow, ...example('migrated-dashboard-1')],
      [
        { url: '/ui/', size: [1280, 740] },
        { url: '/tessera/#/d1-demo', size: [1280, 740] },
      ],
    );
    const [wall, tablet, phone] = await shots(example('water-treatment'), [
      { url: '/tessera/#/wt-overview', size: [1280, 800] },
      { url: '/tessera/#/wt-line-1', size: [1024, 768], theme: 'light' },
      { url: '/tessera/#/wt-line-1', size: [390, 844], scrollTo: '[data-cell="ex_wt_l1_eq_feed"]' },
    ]);
    await api.dispose();

    const side = (label, src, x) => `
      <p style="position:absolute;left:${x}px;top:24px;font-size:20px;font-weight:600">${label}</p>
      <div class="screen" style="left:${x}px;top:64px;width:616px;border-radius:10px"><img src="${src}"></div>`;
    await compose(
      browser,
      {
        width: 1280,
        height: 446,
        scale: 1.5,
        html: side('Dashboard 1', before, 16) + side('Tessera', after, 648),
      },
      path.join(HOME, 'migration.jpg'),
    );

    await compose(
      browser,
      {
        width: 1280,
        height: 640,
        scale: 1.5,
        html: `
          <div class="screen" style="left:24px;top:24px;width:880px;border-radius:12px"><img src="${wall}"></div>
          <div class="screen" style="left:620px;top:200px;width:560px;border-radius:18px;border:10px solid #22262c"><img src="${tablet}"></div>
          <div class="screen" style="left:1046px;top:170px;width:210px;border-radius:26px;border:7px solid #22262c"><img src="${phone}"></div>`,
      },
      path.join(HOME, 'devices.jpg'),
    );

    await compose(
      browser,
      {
        width: 1280,
        height: 640,
        html: `
          <div style="position:absolute;left:64px;top:64px;display:flex;align-items:center;gap:16px;font-size:34px;font-weight:600">
            <span style="width:48px;height:48px">${LOGO.replace('<svg', '<svg width="48" height="48"')}</span>Tessera</div>
          <h1 style="position:absolute;left:64px;top:196px;width:480px;font-size:52px;line-height:1.12;letter-spacing:-.02em">Node&#8209;RED dashboards that look like a real HMI</h1>
          <p style="position:absolute;left:64px;top:404px;width:440px;font-size:25px;line-height:1.4;color:#a3a9b2">Drag, drop, deploy. Every widget is a Node&#8209;RED node.</p>
          <div class="screen" style="left:580px;top:88px;width:820px;border-radius:14px"><img src="${wall}"></div>`,
      },
      path.join(PUBLIC, 'og.png'),
    );
  } finally {
    await browser?.close();
    await stop?.();
    fs.rmSync(d1, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
