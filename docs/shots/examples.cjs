// `npm run docs:examples-shots`: one screenshot per example of the battery (docs/public/img/examples/<slug>.jpg),
// for the Examples page of the docs. `-- slug,slug` captures only those.
// Like run.cjs: a throwaway Node-RED (setup.cjs), each example deployed ALONE (its pages are the whole top bar, as
// after importing it) and its most telling page captured at 1280 × 800, dark theme, JPEG at the quality run.cjs uses.
// The dashboard runs live (no frozen clock: charts need it), so the bytes differ between runs, but a shot waits for
// the widgets, the data and the chart history, and the random faults of the complete apps are removed from the copy
// that is deployed (lib.cjs noRandomFaults), so no shot lands in a trip. Not part of `npm run check` or CI.
const fs = require('node:fs');
const path = require('node:path');
const { chromium, request } = require('@playwright/test');
const startNodeRed = require('./setup.cjs');
const { deployFlows } = require('../../e2e/helpers.js');
const { listExamples, noRandomFaults, settle, CONTEXT, BROWSER_ARGS } = require('./lib.cjs');

const OUT = path.join(__dirname, '..', 'public', 'img', 'examples');
const VIEWPORT = { width: 1280, height: 800 };
const MAX_BYTES = 190 * 1024; // like run.cjs: each image <= ~200 KB
// the page that tells the most when an example has several (default: its first page)
const PAGE = { 'page-layouts': 'l-layout-sidebar-left' };
// seconds the simulators run before the shot: 6, 25 when the example has a chart (it plots what arrives after the
// page opens), 40 for the complete apps (a plant needs a while to look like one)
const WAIT = { 'water-treatment': 40, 'aquaculture-ras-farm': 40, 'packaging-line': 40 };
const waitFor = (e) => WAIT[e.slug] ?? (e.nodes.some((n) => n.type === 'tessera-chart') ? 25 : 6);

async function write(page, slug) {
  await settle(page);
  for (let quality = 88; ; quality -= 6) {
    const buf = await page.screenshot({ type: 'jpeg', quality, animations: 'disabled', caret: 'hide' });
    if (buf.length <= MAX_BYTES || quality <= 50) {
      fs.writeFileSync(path.join(OUT, `${slug}.jpg`), buf);
      console.log(`${slug}.jpg  ${(buf.length / 1024).toFixed(1)} KB  (quality ${quality})`);
      return;
    }
  }
}

async function main() {
  const only = process.argv[2] ? process.argv[2].split(',') : null;
  const examples = listExamples().filter((e) => !only || only.includes(e.slug));
  if (!examples.length) throw new Error(`no example matches ${process.argv[2]}`);
  fs.mkdirSync(OUT, { recursive: true });
  const stop = await startNodeRed();
  const base = process.env.E2E_BASE_URL;
  const browser = await chromium.launch({ args: BROWSER_ARGS });
  const api = await request.newContext({ baseURL: base });
  try {
    const context = await browser.newContext({
      baseURL: base,
      viewport: VIEWPORT,
      deviceScaleFactor: 1,
      ...CONTEXT,
    });
    for (const e of examples) {
      const t0 = Date.now();
      await deployFlows(api, noRandomFaults(e.nodes));
      const page = await context.newPage();
      const problems = [];
      page.on('pageerror', (err) => problems.push(err.message));
      const path_ = PAGE[e.slug] ?? e.pages[0];
      const pageId = e.nodes.find((n) => n.type === 'tessera-page' && n.path === path_).id;
      const cells = e.nodes.filter((n) => n.page === pageId).length;
      await page.goto(`/tessera/#/${path_}`);
      await page.waitForFunction(
        (n) => document.querySelectorAll('[data-cell]').length === n && !document.querySelector('.skel'),
        cells,
      );
      await page.waitForTimeout(waitFor(e) * 1000 - (Date.now() - t0));
      await write(page, e.slug);
      if (problems.length) console.warn(`  ${e.slug}: page errors: ${problems.join(' | ')}`);
      await page.close();
    }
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
