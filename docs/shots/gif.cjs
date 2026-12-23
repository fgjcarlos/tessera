// `npm run docs:gif`: regenerates .github/assets/builder.gif, the animation of the README, and docs/public/video/builder.webm (the docs home).
// The builder on the docs demo flow (docs-demo.flow.json) plus a small tag source, in a throwaway Node-RED like run.cjs:
// drag a tag from the palette onto the page (a Stat bound to it), rename it in the inspector, change the accent in
// Dashboard settings, Apply & deploy, and the new widget shows its live value.
//
// Deterministic like the screenshots: the clock and Math.random are frozen (lib.cjs) and the page has no animation of
// its own, so the script drives everything: one scripted pointer position per frame (eased paths, pauses = repeated
// frames), a PNG per frame, then ffmpeg (palettegen / paletteuse, fixed options) puts them together. It is a separate
// command because it takes about a minute and needs ffmpeg (`ffmpeg` on the PATH); no npm dependency.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { chromium, request } = require('@playwright/test');
const startNodeRed = require('./setup.cjs');
const { openTesseraSidebar, deployFlows } = require('../../e2e/helpers.js');
const { readmeFlow, FIXED_NOW, freezeInTessera, CONTEXT, BROWSER_ARGS } = require('./lib.cjs');

const OUT = path.join(__dirname, '..', '..', '.github', 'assets', 'builder.gif');
const VIDEO = path.join(__dirname, '..', 'public', 'video', 'builder.webm'); // the same story, on the docs home
const FPS = 10; // 10 centiseconds per frame: a GIF stores delays in 1/100 s, so no rounding differences
const VIEWPORT = { width: 1600, height: 900 }; // CSS pixels
const SCALE = 0.8; // the frames (and the video) are 1280 × 720; the GIF is scaled down to 900 × 506
const LABEL = 'Tank level';
const TAG = 'Tank/Level';
// The tags the builder lists: a level that moves every second (a fixed curve, no random values) and three still ones.
const TAG_NODES = [
  {
    id: 'gif_tick',
    type: 'inject',
    z: 'docs_tab',
    name: 'every second',
    props: [],
    repeat: '1',
    once: true,
    onceDelay: '0.1',
    topic: '',
    x: 140,
    y: 1040,
    wires: [['gif_sim']],
  },
  {
    id: 'gif_sim',
    type: 'function',
    z: 'docs_tab',
    name: 'tank',
    func: `const n = (context.get('n') || 0) + 1;
context.set('n', n);
msg.payload = { Level: +(64 + Math.sin(n / 3) * 4).toFixed(1), Temperature: 21.4, Filling: true, Mode: 'auto' };
return msg;`,
    outputs: 1,
    x: 340,
    y: 1040,
    wires: [['gif_tags']],
  },
  { id: 'gif_tags', type: 'tessera-tags', z: 'docs_tab', name: 'Tank', staleTimeout: 0, x: 560, y: 1040, wires: [] },
];

// A pointer in the page: an arrow that follows the (scripted) mouse and a ring while a button is down.
function cursorScript() {
  if (!window.opener) return; // the builder is a popup of the editor
  addEventListener('DOMContentLoaded', () => {
    const cur = document.createElement('div');
    cur.style.cssText =
      'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transform:translate(-200px,-200px);' +
      'filter:drop-shadow(0 1px 2px rgba(0,0,0,.55))';
    cur.innerHTML =
      '<svg viewBox="0 0 24 24" width="30" height="30" style="margin:-2px 0 0 -3px"><path d="M4 2v17l4.4-4 3 7 3.2-1.4-3-6.9H18z" fill="#fff" stroke="#0b0c0f" stroke-width="1.5" stroke-linejoin="round"/></svg>' +
      '<i style="position:absolute;left:-14px;top:-14px;width:28px;height:28px;border-radius:50%;border:3px solid #fff;opacity:0;box-sizing:border-box"></i>';
    document.documentElement.appendChild(cur);
    const ring = cur.lastChild;
    addEventListener('pointermove', (e) => (cur.style.transform = `translate(${e.clientX}px,${e.clientY}px)`), true);
    addEventListener('pointerdown', () => (ring.style.opacity = '.85'), true);
    addEventListener('pointerup', () => (ring.style.opacity = '0'), true);
  });
}

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2); // easeInOutCubic

async function main() {
  const ffmpeg = spawnSync('ffmpeg', ['-version']);
  if (ffmpeg.status !== 0) throw new Error('ffmpeg is needed on the PATH to encode the GIF');

  const frames = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-gif-'));
  const stop = await startNodeRed();
  const base = process.env.E2E_BASE_URL;
  const browser = await chromium.launch({ args: BROWSER_ARGS });
  const api = await request.newContext({ baseURL: base });
  try {
    // one page, a grid (room for the palette and the inspector at this size) with a gap in the last row: the Reset button is left out
    const flow = readmeFlow('dark')
      .filter((n) => n.id !== 'docs_bt_reset')
      .map((n) => (n.wires ? { ...n, wires: n.wires.map((w) => w.filter((id) => id !== 'docs_bt_reset')) } : n));
    await deployFlows(api, [...flow, ...TAG_NODES]);
    const context = await browser.newContext({
      baseURL: base,
      viewport: VIEWPORT,
      deviceScaleFactor: SCALE,
      ...CONTEXT,
    });
    await context.addInitScript(freezeInTessera, FIXED_NOW);
    await context.addInitScript(cursorScript);

    const editor = await context.newPage();
    await openTesseraSidebar(editor);
    await editor.locator('.tessera-page[data-id="docs_p1"]').waitFor();
    const [page] = await Promise.all([
      context.waitForEvent('page'),
      editor.locator('.tessera-page[data-id="docs_p1"]').getByRole('button', { name: 'Edit layout' }).click(),
    ]);
    await page.getByText('No changes').waitFor();
    await page.locator('[data-cell="docs_g_t"]').waitFor();
    await page.getByText('24.3').first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });

    // ---- the recorder: a frame is the page as it is now; a pause repeats the last one
    let n = 0;
    let last = null;
    const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const take = () => page.screenshot({ type: 'png', animations: 'disabled', caret: 'hide' });
    async function frame() {
      await settle();
      let buf = await take();
      for (let i = 0, same = 0; i < 12 && same < 1; i++) {
        await page.waitForTimeout(40);
        const next = await take();
        same = next.equals(buf) ? same + 1 : 0;
        buf = next;
      }
      write(buf);
    }
    function write(buf) {
      last = buf;
      fs.writeFileSync(path.join(frames, `f${String(n++).padStart(4, '0')}.png`), buf);
    }
    const hold = (k) => {
      for (let i = 0; i < k; i++) write(last);
    };

    // ---- the pointer
    let at = { x: 1460, y: 700 };
    await page.mouse.move(at.x, at.y);
    async function move(to, k, { bow = 0 } = {}) {
      const from = at;
      for (let i = 1; i <= k; i++) {
        const t = ease(i / k);
        const arc = Math.sin(Math.PI * t) * bow; // a slight curve, as a hand moves
        await page.mouse.move(from.x + (to.x - from.x) * t + arc, from.y + (to.y - from.y) * t - arc * 0.6);
        await frame();
      }
      at = to;
    }
    const centre = async (locator) => {
      const b = await locator.boundingBox();
      return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
    };
    async function click(locator, k, opts) {
      await move(await centre(locator), k, opts);
      await page.mouse.down();
      await frame();
      await page.mouse.up();
      await frame();
    }

    // ---- the story
    await frame();
    hold(7);

    // 1. the Tags tab: drag a tag onto the empty cells, it becomes a Stat bound to it
    await click(page.getByRole('tab', { name: 'Tags' }), 7, { bow: -40 });
    const tag = page.getByRole('button', { name: `Add tag ${TAG}` });
    await tag.waitFor();
    await frame();
    hold(3);
    await move(await centre(tag), 5);
    await page.mouse.down();
    await frame();
    const sl = await page.locator('[data-cell="docs_sl_sp"]').boundingBox(); // the gap is right of the slider
    const drop = { x: Math.round(sl.x + sl.width + 70), y: Math.round(sl.y + 40) };
    await move({ x: at.x + 80, y: at.y - 10 }, 3);
    await move(drop, 11, { bow: 30 });
    hold(2);
    await page.mouse.up();
    await frame();
    hold(4);
    // select it: the inspector shows its properties
    await page.mouse.down();
    await frame();
    await page.mouse.up();
    await frame();
    hold(4);

    // 2. rename it in the inspector, letter by letter
    const label = page.locator('aside[aria-label="Properties"] input').first(); // Label, the first field
    await click(label, 9, { bow: 30 });
    await page.keyboard.press('Control+A');
    await frame();
    for (const ch of LABEL) {
      await page.keyboard.type(ch);
      await frame();
    }
    await page.keyboard.press('Tab');
    await frame();
    hold(5);

    // 3. Dashboard settings → Appearance → the violet accent; the canvas follows
    await click(page.getByTitle('Dashboard settings'), 9, { bow: -30 });
    const dialog = page.getByRole('dialog', { name: 'Dashboard settings' });
    await dialog.waitFor();
    await frame();
    hold(3);
    await click(dialog.getByRole('tab', { name: 'Appearance' }), 7);
    hold(2);
    await click(dialog.getByRole('button', { name: 'Accent: Violet' }), 7);
    hold(6);
    await click(dialog.getByRole('button', { name: /^close/i }), 7);
    await dialog.waitFor({ state: 'hidden' });
    await frame();
    hold(6);

    // 4. Apply & deploy: the widget is a node now, and shows its tag's live value
    await click(page.getByRole('button', { name: 'Apply & deploy' }), 9, { bow: 30 });
    await move({ x: at.x - 60, y: at.y - 40 }, 3);
    const value = page.locator('[data-cell]').filter({ hasText: LABEL });
    const text = () => value.first().innerText();
    for (let i = 0; i < 4; i++) {
      const before = await text();
      for (let k = 0; k < 40 && (await text()) === before; k++) await page.waitForTimeout(100);
      await frame();
      hold(5);
    }

    // ---- encode: a fade out at the end, so the loop does not jump (none at the start: the first frame is the still that viewers without
    // animation show)
    const total = n;
    const secs = total / FPS;
    const bg = '0x0a0b0d';
    const vf =
      `scale=900:-2:flags=lanczos,fade=t=out:st=${(secs - 0.5).toFixed(2)}:d=0.5:color=${bg},` +
      `split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];` +
      `[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`;
    const r = spawnSync(
      'ffmpeg',
      [
        '-y',
        '-v',
        'error',
        '-framerate',
        String(FPS),
        '-i',
        path.join(frames, 'f%04d.png'),
        '-vf',
        vf,
        '-loop',
        '0',
        OUT,
      ],
      { stdio: 'inherit' },
    );
    if (r.status !== 0) throw new Error('ffmpeg failed');
    const input = ['-y', '-v', 'error', '-framerate', String(FPS), '-i', path.join(frames, 'f%04d.png')];
    const v = spawnSync(
      'ffmpeg',
      [...input, '-pix_fmt', 'yuv420p', '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '34', '-row-mt', '1', VIDEO],
      { stdio: 'inherit' },
    );
    if (v.status !== 0) throw new Error('ffmpeg failed');
    console.log(`builder.webm  ${(fs.statSync(VIDEO).size / 1024).toFixed(0)} KB`);
    const kb = (fs.statSync(OUT).size / 1024).toFixed(0);
    console.log(`builder.gif  ${kb} KB  ${total} frames  ${secs.toFixed(1)} s`);
  } finally {
    await api.dispose();
    await browser.close();
    await stop();
    fs.rmSync(frames, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
