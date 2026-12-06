// One-off: renders docs/src/assets/logo.svg into the four committed PNGs in ui/pwa/ (#232). NOT part of the build:
// run it by hand when the logo changes (`node ui/scripts/render-pwa-icons.cjs`, needs Playwright's Chromium) and commit the PNGs.
//  - icon-192/512: the mark on the dark background (purpose "any"; opaque, so it reads on light launchers and as an iOS touch icon), 10 % margin.
//  - icon-maskable-192/512: the mark inside the 80 % safe zone, on the dark background #0a0c0f (purpose "maskable").
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const svg = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'src', 'assets', 'logo.svg'), 'utf8');
const out = path.join(__dirname, '..', 'pwa');
const BG = '#0a0c0f';

// the logo's own tiles span 3..29 of 32: scale so that span is `fill` of the icon. The box is centred with
// absolute positioning: a grid cell aligns an item bigger than itself to the start, which clipped the right/bottom.
const page = (n, fill, bg) => `<!doctype html><body style="margin:0;background:${bg}">
<div style="position:absolute;left:50%;top:50%;width:${(n * fill * 32) / 26}px;height:${(n * fill * 32) / 26}px;transform:translate(-50%,-50%)">${svg.replace('<svg ', '<svg width="100%" height="100%" ')}</div></body>`;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  for (const n of [192, 512]) {
    for (const [file, fill, bg] of [
      [`icon-${n}.png`, 0.8, BG],
      [`icon-maskable-${n}.png`, 0.56, BG], // tiles at 56 % of the icon: their corners stay inside the 80 % safe circle
    ]) {
      const p = await ctx.newPage();
      await p.setViewportSize({ width: n, height: n });
      await p.setContent(page(n, fill, bg));
      fs.writeFileSync(path.join(out, file), await p.screenshot());
      await p.close();
    }
  }
  await browser.close();
})();
