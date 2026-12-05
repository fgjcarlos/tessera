// `npm run docs:examples-video`: the short videos of the three complete apps (docs/public/video/examples/<slug>.webm,
// WebM VP9, no audio, for the Examples page of the docs) and the README animation of the water treatment plant
// (.github/assets/water-treatment.gif). `-- slug,slug` records only those (a GIF comes with water-treatment).
// Like examples.cjs: a throwaway Node-RED, the example deployed alone without its random faults, the page open and the
// plant running for a while before the recording starts. Then a scripted pointer does what sells the app (record.cjs:
// the live dashboard recorded at its real timing, with jump cuts where the plant needs time to react). Needs ffmpeg on
// the PATH. Not part of `npm run check` or CI.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { chromium, request } = require('@playwright/test');
const startNodeRed = require('./setup.cjs');
const { deployFlows } = require('../../e2e/helpers.js');
const { listExamples, noRandomFaults, CONTEXT, BROWSER_ARGS } = require('./lib.cjs');
const { cursorScript, recorder } = require('./record.cjs');

const VIDEOS = path.join(__dirname, '..', 'public', 'video', 'examples');
const GIF = path.join(__dirname, '..', '..', '.github', 'assets', 'water-treatment.gif');
const VIEWPORT = { width: 1280, height: 800 };
const WARM_UP = 40; // seconds the plant runs (page open) before the recording

// Each story gets the page (already on the example's first page) and the recorder.
const STORIES = {
  // overview (Process screen) → a click on Line 1 → its page → the pump's faceplate: Stop, Start → back to the overview
  async 'water-treatment'(page, r) {
    await r.rec(1000);
    await r.click(page.getByText('LINE 1 · open page →').first(), 600);
    await page.getByText('Water · Line 1', { exact: true }).last().waitFor();
    await r.rec(1200);
    await r.click(page.locator('[aria-label="pump p101"]').first(), 600, { bow: 30 });
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await r.rec(900);
    await r.click(dialog.getByRole('button', { name: 'Stop…' }), 500);
    await r.rec(500);
    await r.click(dialog.getByRole('button', { name: 'Stop', exact: true }), 500);
    await r.rec(1500);
    await r.click(dialog.getByRole('button', { name: 'Start…' }), 500);
    await r.rec(500);
    await r.click(dialog.getByRole('button', { name: 'Start', exact: true }), 500);
    await r.rec(1300);
    await r.click(dialog.getByRole('button', { name: 'Close faceplate' }), 500);
    await r.click(page.getByRole('button', { name: '← Plant overview' }).first(), 600, { bow: -30 });
    await r.rec(1200);
  },

  // the loop synoptic → the tanks page → "Simulate O₂ generator failure": the oxygen falls, the alarms rise
  async 'aquaculture-ras-farm'(page, r) {
    await r.rec(1800);
    await r.click(page.getByText('RAS · Tanks', { exact: true }).first(), 700);
    await page.locator('[data-cell="ex_ras_eq_ct1"]').waitFor();
    await r.rec(1000);
    await r.click(page.getByRole('button', { name: 'Simulate O₂ generator failure' }), 700);
    await r.rec(1500);
    await r.skip(28000); // the oxygen needs about this long to fall below its limits
    await r.rec(1500);
    await r.scroll(320, 700); // the alarm list and the oxygen trend
    await r.rec(2500);
  },

  // the line on its Process screen → OEE page → Stop line, a reason for the stop → Start line: the stop lands in the log
  async 'packaging-line'(page, r) {
    await r.rec(1000);
    await r.click(page.getByText('Packaging · OEE', { exact: true }).first(), 600);
    await page.locator('[data-cell="ex_pk_gauge_oee"]').waitFor();
    await r.rec(800);
    await r.click(page.getByRole('button', { name: 'Stop line' }), 600);
    await r.rec(500);
    await r.click(page.getByRole('button', { name: 'Confirm', exact: true }), 400);
    await r.rec(900);
    await r.skip(5000); // the machines stop upstream first (6 s)
    await r.click(page.getByRole('button', { name: /Pick the reason/ }), 600);
    await r.click(page.getByRole('option', { name: 'Operator break' }), 400);
    await r.rec(800);
    await r.click(page.getByRole('button', { name: 'Start line' }), 600);
    await r.rec(1000);
    await r.skip(5500); // and start downstream first (6 s); the closed stop is logged
    await r.rec(800);
    await r.scroll(700, 900); // the downtime log and the pie
    await r.rec(2200);
  },
};

async function main() {
  if (spawnSync('ffmpeg', ['-version']).status !== 0) throw new Error('ffmpeg is needed on the PATH');
  const only = process.argv[2] ? process.argv[2].split(',') : Object.keys(STORIES);
  const examples = listExamples().filter((e) => only.includes(e.slug));
  const stop = await startNodeRed();
  const base = process.env.E2E_BASE_URL;
  const browser = await chromium.launch({ args: BROWSER_ARGS });
  const api = await request.newContext({ baseURL: base });
  try {
    const context = await browser.newContext({ baseURL: base, viewport: VIEWPORT, deviceScaleFactor: 1, ...CONTEXT });
    await context.addInitScript(cursorScript);
    for (const e of examples) {
      await deployFlows(api, noRandomFaults(e.nodes));
      const page = await context.newPage();
      await page.goto(`/tessera/#/${e.pages[0]}`);
      await page.waitForFunction(
        () => document.querySelectorAll('[data-cell]').length && !document.querySelector('.skel'),
      );
      await page.mouse.move(VIEWPORT.width - 100, VIEWPORT.height - 100);
      await page.waitForTimeout(WARM_UP * 1000);
      const r = recorder(page);
      try {
        await STORIES[e.slug](page, r);
        const webm = r.encode(path.join(VIDEOS, `${e.slug}.webm`), { fps: 15, width: 1280 });
        console.log(
          `${e.slug}.webm  ${(webm.bytes / 1024).toFixed(0)} KB  ${webm.secs.toFixed(1)} s  ${r.frames.length} frames`,
        );
        if (e.slug === 'water-treatment') {
          const gif = r.encode(GIF, { fps: 10, width: 900, gif: true });
          console.log(`water-treatment.gif  ${(gif.bytes / 1024).toFixed(0)} KB  ${gif.secs.toFixed(1)} s`);
        }
      } finally {
        r.close();
      }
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
