// A screen recorder for the live dashboard, shared by examples-video.cjs (videos and the README GIF of the examples).
// Unlike gif.cjs (a frozen clock, one scripted pointer position per frame) the examples run live: their data moves
// with the wall clock. So a frame is a screenshot with its time, the pointer is an arrow drawn in the page and moved by
// time (eased paths), and ffmpeg plays the frames back at their real timing (concat demuxer, constant frame rate).
// `skip(ms)` lets time pass without recording: a jump cut, for a plant that needs 15 s to react to a click.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// A pointer in the page: an arrow that follows the mouse and a ring while a button is down (as gif.cjs).
function cursorScript() {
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function recorder(page, start = { x: 1180, y: 700 }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-rec-'));
  const frames = []; // { file, t } t: ms on the video's own clock (skips do not count)
  let skipped = 0;
  const t0 = Date.now();
  const now = () => Date.now() - t0 - skipped;
  let at = start;

  async function frame() {
    const file = path.join(dir, `f${String(frames.length).padStart(5, '0')}.jpg`);
    const t = now();
    fs.writeFileSync(file, await page.screenshot({ type: 'jpeg', quality: 92, animations: 'disabled', caret: 'hide' }));
    frames.push({ file, t });
  }
  async function rec(ms) {
    for (const end = now() + ms; now() < end;) await frame();
  }
  async function skip(ms) {
    await sleep(ms);
    skipped += ms;
  }
  async function move(to, ms = 600, { bow = 0 } = {}) {
    const from = at;
    for (const begin = now(); ;) {
      const k = Math.min(1, (now() - begin) / ms);
      const e = ease(k);
      const arc = Math.sin(Math.PI * e) * bow;
      await page.mouse.move(from.x + (to.x - from.x) * e + arc, from.y + (to.y - from.y) * e - arc * 0.6);
      await frame();
      if (k >= 1) break;
    }
    at = to;
  }
  const centre = async (locator) => {
    const b = await locator.boundingBox();
    return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
  };
  async function click(target, ms = 600, opts = {}) {
    await move(target.boundingBox ? await centre(target) : target, ms, opts);
    await page.mouse.down();
    await frame();
    await page.mouse.up();
    await frame();
  }
  async function scroll(dy, ms = 600) {
    const begin = now();
    let done = 0;
    for (;;) {
      const k = Math.min(1, (now() - begin) / ms);
      const to = Math.round(dy * ease(k));
      await page.mouse.wheel(0, to - done);
      done = to;
      await frame();
      if (k >= 1) break;
    }
  }

  // Encodes `frames` at their real timing. `webm`: VP9, `gif`: a 96-colour palette with a fade at the ends, so the loop
  // does not jump (as gif.cjs). Returns the size in bytes.
  function encode(out, { fps, width, gif = false, crf = 36 }) {
    const list = path.join(dir, 'list.txt');
    const last = frames.length - 1;
    fs.writeFileSync(
      list,
      frames
        .map(
          (f, i) =>
            `file '${f.file}'\nduration ${(((i < last ? frames[i + 1].t : f.t + 100) - f.t) / 1000).toFixed(3)}`,
        )
        .join('\n') + `\nfile '${frames[last].file}'\n`,
    );
    const secs = (frames[last].t + 100) / 1000;
    const scale = `scale=${width}:-2:flags=lanczos`;
    const bg = '0x0a0b0d';
    const args = gif
      ? [
          '-vf',
          `fps=${fps},${scale},fade=t=in:st=0:d=0.3:color=${bg},fade=t=out:st=${(secs - 0.5).toFixed(2)}:d=0.5:color=${bg},split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`,
          '-loop',
          '0',
        ]
      : [
          '-vf',
          `fps=${fps},${scale},format=yuv420p`,
          '-an',
          '-c:v',
          'libvpx-vp9',
          '-b:v',
          '0',
          '-crf',
          String(crf),
          '-row-mt',
          '1',
        ];
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, ...args, out], {
      stdio: 'inherit',
    });
    if (r.status !== 0) throw new Error('ffmpeg failed');
    return { bytes: fs.statSync(out).size, secs };
  }
  const close = () => fs.rmSync(dir, { recursive: true, force: true });
  return { frame, rec, skip, move, click, scroll, encode, close, centre, frames, now };
}

module.exports = { cursorScript, recorder, sleep };
