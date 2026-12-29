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
const os = require('node:os');
const startNodeRed = require('./setup.cjs');
const { tagId } = require('../../nodes/lib/history-store');
const { deployFlows } = require('../../e2e/helpers.js');
const { listExamples, noRandomFaults, settle, CONTEXT, BROWSER_ARGS } = require('./lib.cjs');

const OUT = path.join(__dirname, '..', 'public', 'img', 'examples');
const VIEWPORT = { width: 1280, height: 800 };
const MAX_BYTES = 190 * 1024; // like run.cjs: each image <= ~200 KB
// the page that tells the most when an example has several (default: its first page)
const PAGE = { 'page-layouts': 'l-layout-sidebar-left' };
// seconds the simulators run before the shot: 6, 25 when the example has a chart (it plots what arrives after the
// page opens), 40 for the complete apps (a plant needs a while to look like one), 130 for the machine (it waits and trips once)
const WAIT = {
  machine: 130,
  'alarm-figures': 14,
  'tag-history': 40,
  'water-treatment': 40,
  'aquaculture-ras-farm': 40,
  'packaging-line': 40,
};
// A history example starts with an empty history, and a chart of the last hour would show a sliver. Before its shot we
// write some hours of samples (the curves of the example's simulator) into the throwaway userDir, as the built-in store
// would: the history node reads its files at every query.
const SEED = {
  'tag-history': {
    prefix: 'HHIST1',
    span: 864e5,
    every: 60_000,
    values: (n) => ({
      Tank1_Level: +(50 + Math.sin(n / 400) * 28).toFixed(1),
      Tank1_Temp: +(45 + Math.sin(n / 150) * 10).toFixed(1),
      P101_Run: ((n % 1200) + 1200) % 1200 < 750,
    }),
  },
  'shift-replay': {
    prefix: 'HREP1',
    span: 9 * 36e5,
    every: 10_000,
    values(n) {
      const over = Math.abs(n + OVERFLOW / 2000) < 90; // 3 min each side
      const t1 = over ? 96 : +(52 + 30 * Math.sin(n / 90)).toFixed(1); // slower than the example: an hour of it is easier to read
      const run = t1 > 35;
      return {
        T101_Level: t1,
        T102_Level: +(50 + 28 * Math.sin(n / 90 - 1.2)).toFixed(1),
        P101_Run: run,
        P101_Flow: run ? +(11 + 2 * Math.sin(n / 9)).toFixed(1) : 0,
        P101_Speed: run ? Math.round(72 + 8 * Math.sin(n / 9)) : 0,
        P101_Current: run ? +(18 + 3 * Math.sin(n / 9)).toFixed(1) : 0,
        P101_Fault: false,
        V101_Open: run,
      };
    },
  },
};
const OVERFLOW = 190 * 60_000; // before now
// what is done on the page before its shot
const STEPS = {
  // three screens with a name, besides the one of the shot
  async 'open-screens'(page) {
    for (const address of [
      '?screen=wall-1#/l-screens-hall',
      '?screen=wall-2#/l-screens',
      '?screen=office#/l-screens',
    ]) {
      const other = await page.context().newPage();
      await other.goto(`/tessera/${address}`);
    }
    await page.bringToFront();
    await page.getByText('wall-2').first().waitFor();
    await page.waitForTimeout(1500);
  },
  // stopped at the overflow, three hours ago
  async 'shift-replay'(page) {
    await page.getByRole('button', { name: 'Replay' }).click();
    await page.getByRole('button', { name: 'Last 8 hours' }).click();
    await page.getByRole('button', { name: 'Pause' }).click();
    const line = page.getByRole('slider', { name: 'Time shown' });
    await line.fill(String(Math.round((Number(await line.getAttribute('max')) - OVERFLOW) / 1000) * 1000));
    await page.waitForTimeout(2500);
  },
};
const userDirNow = () =>
  fs
    .readdirSync(os.tmpdir())
    .filter((d) => d.startsWith('tessera-shots-'))
    .map((d) => path.join(os.tmpdir(), d))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
function seedHistory(slug) {
  if (!SEED[slug]) return;
  const userDir = userDirNow();
  const { prefix, span, every, values } = SEED[slug];
  const end = Date.now() - 60_000;
  const rows = {};
  const last = {};
  for (let ts = end - span; ts <= end; ts += every)
    // the simulator's tick counter, counted back from now
    for (const [name, v] of Object.entries(values((ts - end) / 2000))) {
      const list = (rows[`${prefix}/${name}`] ??= []);
      if (typeof v !== 'boolean' || v !== last[name]) list.push([ts, (last[name] = v), 'good']); // a state: its changes only
    }
  for (const [tag, list] of Object.entries(rows)) {
    const byDay = {};
    for (const r of list) (byDay[new Date(r[0]).toISOString().slice(0, 10)] ||= []).push(JSON.stringify(r));
    const dir = path.join(userDir, 'tessera-history', tagId(tag));
    fs.mkdirSync(dir, { recursive: true });
    for (const [day, lines] of Object.entries(byDay))
      fs.appendFileSync(path.join(dir, `${day}.jsonl`), lines.join('\n') + '\n');
  }
}
// The last hour of the alarm figures: an empty record would show a zero in every widget. Before what the node has written
// since the deploy, in the format of nodes/lib/alarm-figures.js.
function seedAlarms(slug) {
  if (slug !== 'alarm-figures') return;
  const dir = path.join(userDirNow(), 'tessera-alarms', 'ex_hfig_figures');
  const day = (t) => `${new Date(t).toISOString().slice(0, 10)}.jsonl`;
  const now = Date.now();
  const lines = [{ t: now - 2 * 36e5, open: [] }];
  const add = (id, text, severity, count, wait) => {
    for (let i = 1; i <= count; i++) {
      const t = Math.round(now - 36e5 + (i / (count + 1)) * 30e5);
      lines.push({ t, id, on: 'raised', text, severity });
      lines.push({ t: Math.round(t + wait * (0.5 + (i % 3) / 2) * 6e4), id, on: 'acknowledged' });
    }
  };
  add('HFIG1/P101_Trip:true', 'Pump P101 tripped', 'major', 17, 1.8);
  add('HFIG1/Tank1_Level:>80', 'Tank 1 level high', 'critical', 6, 3.2);
  add('HFIG1/Furnace1_Temp:>145', 'Furnace 1 hot', 'minor', 3, 8.4);
  lines.sort((a, b) => a.t - b.t);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of new Set(lines.map((l) => day(l.t)))) {
    const file = path.join(dir, f);
    const written = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const seed = lines.filter((l) => day(l.t) === f).map((l) => `\n${JSON.stringify(l)}`);
    fs.writeFileSync(file, seed.join('') + written);
  }
}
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
      seedHistory(e.slug);
      seedAlarms(e.slug);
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
      await STEPS[e.slug]?.(page);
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
