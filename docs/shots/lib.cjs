const fs = require('node:fs');
const path = require('node:path');

// Shared by run.cjs (the screenshots) and gif.cjs (the README animation): what makes a capture deterministic.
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

const CONTEXT = {
  colorScheme: 'light',
  locale: 'en-GB',
  timezoneId: 'UTC',
  reducedMotion: 'reduce',
};

// flags that keep the rasterizer from varying between runs (colour profile, GPU, raster threads)
const BROWSER_ARGS = [
  '--force-color-profile=srgb',
  '--disable-gpu',
  '--num-raster-threads=1',
  '--font-render-hinting=none',
  '--disable-partial-raster',
];

// The docs demo flow.
const FLOW = JSON.parse(fs.readFileSync(path.join(__dirname, 'docs-demo.flow.json'), 'utf8'));

// The README's dashboard: one page (no navigation), a grid of KPIs, gauge, chart and controls.
const README_CELLS = {
  docs_s_t: [0, 0, 3, 1],
  docs_s_p: [3, 0, 3, 1],
  docs_s_q: [6, 0, 3, 1],
  docs_s_o: [9, 0, 3, 1],
  docs_g_t: [0, 1, 3, 3],
  docs_chart: [3, 1, 9, 3],
  docs_sw_pump: [0, 4, 3, 1],
  docs_sw_air: [3, 4, 3, 1],
  docs_sl_sp: [6, 4, 3, 1],
  docs_bt_reset: [9, 4, 3, 1],
};
function readmeFlow(theme) {
  const keep = FLOW.filter((n) => n.page !== 'docs_p2' && n.id !== 'docs_p2');
  const ids = new Set(keep.map((n) => n.id));
  return keep.map((n) => {
    if (n.type === 'tessera-base') return { ...n, theme, nav: 'topbar' };
    if (n.id === 'docs_p1') return { ...n, layout: 'grid' };
    const out = n.wires ? { ...n, wires: n.wires.map((w) => w.filter((id) => ids.has(id))) } : n;
    const c = README_CELLS[n.id];
    return c ? { ...out, region: 'main', col: c[0], row: c[1], width: c[2], height: c[3] } : out;
  });
}

// The examples battery (examples/<NN Group>/<Name>.json): [{ group, name, slug, nodes, pages }], in menu order.
// `slug` is the file name in lower case with dashes ("Inputs and forms" -> "inputs-and-forms"); `pages` are the
// `tessera-page` paths of the example.
function listExamples() {
  const root = path.join(__dirname, '..', '..', 'examples');
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()
    .flatMap((group) =>
      fs
        .readdirSync(path.join(root, group))
        .filter((f) => f.endsWith('.json'))
        .sort()
        .map((f) => {
          const name = f.replace(/\.json$/, '');
          const nodes = JSON.parse(fs.readFileSync(path.join(root, group, f), 'utf8'));
          return {
            group,
            name,
            slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
            nodes,
            pages: nodes.filter((n) => n.type === 'tessera-page').map((n) => n.path),
          };
        }),
    );
}

// The deployed copy of an example without its random faults ("trips" that happen by chance, 1 in N per second, and
// auto-clear later), so a capture never lands in one. The example file is untouched: only the copy the pipeline
// deploys changes. The "Simulate trip" buttons still work.
const noRandomFaults = (nodes) =>
  nodes.map((n) =>
    typeof n.func === 'string' ? { ...n, func: n.func.replace(/Math\.random\(\) < 1 \/ [\w[\]]+/g, 'false') } : n,
  );

module.exports = {
  listExamples,
  noRandomFaults,
  FLOW,
  readmeFlow,
  FIXED_NOW,
  freezeInTessera,
  settle,
  CONTEXT,
  BROWSER_ARGS,
};
