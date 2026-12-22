'use strict';
// Dashboard style in the builder (#165, T3): what the Appearance tab accepts and previews (ui/src/lib/brand-edit.js),
// what the editor bridge applies (the `// brand:edit` copy in nodes/tessera.html) and what the runtime serves
// (nodes/lib/brand.js) must agree: the builder never previews what the server would not serve.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const brand = require('../nodes/lib/brand');

let B;
test.before(async () => {
  B = await import('../ui/src/lib/brand-edit.js');
});
const editor = () => {
  const m = read('nodes/tessera.html').match(/\/\/ brand:edit\n([\s\S]*?)\/\/ \/brand:edit/);
  return new Function(`${m[1]}; return BRAND;`)();
};

const URLS = [
  '',
  ' ',
  '/fonts/plant.woff2',
  'fonts/plant.woff2',
  ' /fonts/Plant-Sans_1.WOFF2 ',
  'icons/plant.woff2',
  '/plant.woff',
  '/plant.woff2?x=1',
  '/plant.woff2#a',
  'https://evil.example/x.woff2',
  'http://a.b/c.woff2',
  '//evil.example/x.woff2',
  'javascript:alert(1).woff2',
  'data:font/woff2;base64,AAAA.woff2',
  '/a b.woff2',
  '/a"b.woff2',
  '/a(b).woff2',
  '/a\\b.woff2',
  '/a{b}.woff2',
  '/a\nb.woff2',
  '/.woff2',
  '/dir/.woff2',
  '/' + 'x'.repeat(1990) + '.woff2',
  '/' + 'x'.repeat(2000) + '.woff2',
  null,
  undefined,
  5,
  {},
];
const FAMILIES = [
  '',
  ' ',
  'Plant Sans',
  ' Plant_Sans-2 ',
  'x'.repeat(60),
  'x'.repeat(61),
  'Plant"Sans',
  "Plant'Sans",
  'Plant;Sans',
  'Plant}Sans',
  'Pläñt',
  'a\nb',
  null,
  undefined,
  5,
];
const ENUMS = [
  '',
  'humanist',
  'geometric',
  'serif',
  'mono',
  'custom',
  'compact',
  'none',
  'small',
  'large',
  'flat',
  'normal',
  'system',
  ' serif',
  'Serif',
  'toString',
  '__proto__',
  'constructor',
  null,
  undefined,
  5,
];

test('the font file and family rules are the runtime ones, input by input', () => {
  for (const v of URLS) assert.equal(B.cleanFontUrl(v), brand.cleanFontUrl(v), `url ${JSON.stringify(v)}`);
  for (const v of FAMILIES) assert.equal(B.cleanFontFamily(v), brand.cleanFontFamily(v), `family ${JSON.stringify(v)}`);
});

test('the style table is the runtime one', () => {
  assert.deepEqual(B.STYLE, brand.STYLE);
});

test('the style rules the builder previews are the ones the runtime serves, whatever the config', () => {
  const grid = [];
  for (const font of ENUMS)
    for (const density of ENUMS)
      for (const radius of ENUMS)
        for (const card of ENUMS)
          grid.push({ font, density, radius, card, fontFamily: 'Plant Sans', fontUrl: '/f/p.woff2' });
  for (const fontFamily of FAMILIES)
    for (const fontUrl of URLS)
      grid.push({ font: 'custom', fontFamily, fontUrl, density: 'compact', radius: 'none', card: 'flat' });
  grid.push({}, { font: undefined });
  for (const cfg of grid) {
    const run = brand.cleanBrand(cfg);
    const mine = B.cleanStyle(cfg);
    assert.deepEqual(
      mine.css,
      run.sheet ? run.sheet.split('\n').filter((l) => !l.startsWith('[')) : [],
      JSON.stringify(cfg),
    );
    assert.deepEqual(
      mine.rejected,
      run.rejected.filter((k) => B.DESIGN_KEYS.includes(k)),
      JSON.stringify(cfg),
    );
  }
});

test('a form value is kept only when the runtime would keep it as it is', () => {
  for (const k of ['font', 'density', 'radius', 'card'])
    for (const v of ENUMS) {
      const r = B.checkBrand(k, v);
      const table = k === 'font' ? { ...brand.STYLE.fonts, custom: 1 } : brand.STYLE[k];
      const ok = v === '' || (typeof v === 'string' && Object.hasOwn(table, v));
      assert.equal(r.value !== undefined, ok, `${k} ${JSON.stringify(v)}`);
      if (!ok) assert.ok(r.error, `${k} ${JSON.stringify(v)}`);
    }
  for (const v of URLS) {
    const r = B.checkBrand('fontUrl', v);
    if (r.value) assert.equal(brand.cleanFontUrl(r.value), r.value, `url ${JSON.stringify(v)}`);
    if (typeof v === 'string' && v.trim() && !brand.cleanFontUrl(v)) assert.ok(r.error, `url ${JSON.stringify(v)}`);
  }
  for (const v of FAMILIES) {
    const r = B.checkBrand('fontFamily', v);
    if (r.value) assert.equal(brand.cleanFontFamily(r.value), r.value, `family ${JSON.stringify(v)}`);
    if (typeof v === 'string' && v.trim() && !brand.cleanFontFamily(v))
      assert.ok(r.error, `family ${JSON.stringify(v)}`);
  }
  assert.deepEqual(B.checkBrand('fontUrl', ' /fonts/plant.woff2 '), { value: '/fonts/plant.woff2' });
  assert.deepEqual(B.checkBrand('fontUrl', ''), { value: '' }); // clears it
  assert.equal(
    B.checkBrand('fontUrl', 'https://evil.example/x.woff2').error,
    'Use a path that starts with /, such as /fonts/plant.woff2 served by Node-RED',
  );
  assert.deepEqual(B.checkBrand('fontFamily', ' Plant Sans '), { value: 'Plant Sans' });
  assert.ok(B.checkBrand('fontFamily', 'a"b').error);
});

test('the editor bridge applies exactly what the builder form accepts, and refuses non-strings', () => {
  const E = editor();
  for (const k of B.DESIGN_KEYS)
    for (const v of [...URLS, ...FAMILIES, ...ENUMS, [], true, ['x']])
      assert.deepEqual(E.check(k, v), B.checkBrand(k, v).value ?? null, `${k} ${JSON.stringify(v)}`);
});

test('draft defaults: a dashboard without style drafts empty fields; anything but a string is empty', () => {
  assert.deepEqual(B.pickDesign({}), {
    font: '',
    fontFamily: '',
    fontUrl: '',
    density: '',
    radius: '',
    card: '',
  });
  assert.deepEqual(
    B.pickDesign({
      font: 'custom',
      fontFamily: 'P',
      fontUrl: '/p.woff2',
      density: 'compact',
      radius: 'none',
      card: 'flat',
      title: 'T',
    }),
    {
      font: 'custom',
      fontFamily: 'P',
      fontUrl: '/p.woff2',
      density: 'compact',
      radius: 'none',
      card: 'flat',
    },
  );
});

const CANVAS = '.chrome-side,.chrome-top';
const BASE = { font: '', fontFamily: '', fontUrl: '', density: '', radius: '', card: '' };

test('the preview: nothing while the draft is the default and unchanged (the author hook still shows)', () => {
  assert.equal(B.previewStyle(BASE, BASE), '');
  assert.equal(B.previewStyle(BASE, undefined), '');
  assert.equal(B.previewStyle({ ...BASE, fontFamily: 'x', fontUrl: '/x.woff2' }, BASE), ''); // no custom font picked
});

test('the preview: the rules the runtime serves, the font on the dashboard only (not the builder chrome)', () => {
  const d = { ...BASE, font: 'serif', density: 'compact', radius: 'none', card: 'none' };
  const css = B.previewStyle(d, BASE).split('\n');
  assert.deepEqual(css, [
    `${CANVAS}{font-family:var(--font-sans);--font-sans:${brand.STYLE.fonts.serif}}`,
    ':root{--pad-k:.625;--gap-k:.67;--ctl-k:.82}',
    ':root{--radius-k:0}',
    ':root{--tile-bg:transparent;--tile-border:none;--tile-shadow:0 0 #0000}',
  ]);
  // density and radius are the very rules of the sheet
  const sheet = brand.cleanBrand(d).sheet.split('\n');
  assert.deepEqual(css.slice(1), sheet.slice(1));
});

test('the preview: a custom font is the same @font-face (same-origin path); an invalid one previews nothing', () => {
  const d = { ...BASE, font: 'custom', fontFamily: 'Plant Sans', fontUrl: '/fonts/plant.woff2' };
  const css = B.previewStyle(d, BASE).split('\n');
  assert.equal(css[0], brand.cleanBrand(d).sheet.split('\n')[0]);
  assert.equal(
    css[0],
    '@font-face{font-family:"Plant Sans";src:url("/fonts/plant.woff2") format("woff2");font-display:swap}',
  );
  assert.match(
    css[1],
    new RegExp(`^\\.chrome-side,\\.chrome-top\\{font-family:var\\(--font-sans\\);--font-sans:"Plant Sans", `),
  );
  for (const bad of ['https://evil.example/x.woff2', '//x/y.woff2', '/a b.woff2', '']) {
    assert.equal(B.previewStyle({ ...d, fontUrl: bad }, { ...d, fontUrl: bad }), '', bad);
    assert.doesNotMatch(B.previewStyle({ ...d, fontUrl: bad }, BASE), /url\(/, bad);
  }
});

test('the preview: back to Normal overrides what the baseline had, in the changed group only', () => {
  const was = { ...BASE, font: 'mono', density: 'compact', radius: 'large', card: 'flat' };
  const flat = ':root{--tile-bg:var(--surface);--tile-border:none;--tile-shadow:0 0 #0000}';
  const mono = `${CANVAS}{font-family:var(--font-sans);--font-sans:${brand.STYLE.fonts.mono}}`;
  const compact = ':root{--pad-k:.625;--gap-k:.67;--ctl-k:.82}';
  assert.equal(B.previewStyle({ ...was, radius: '' }, was), [mono, compact, ':root{--radius-k:1}', flat].join('\n'));
  assert.equal(
    B.previewStyle({ ...was, card: '' }, was),
    [
      mono,
      compact,
      ':root{--radius-k:1.55}',
      ':root{--tile-bg:var(--surface);--tile-border:1px solid var(--line);--tile-shadow:var(--shadow)}',
    ].join('\n'),
  );
  assert.equal(
    B.previewStyle({ ...was, card: 'none' }, was),
    [
      mono,
      compact,
      ':root{--radius-k:1.55}',
      ':root{--tile-bg:transparent;--tile-border:none;--tile-shadow:0 0 #0000}',
    ].join('\n'),
  );
  assert.equal(
    B.previewStyle({ ...was, density: '' }, was),
    [mono, ':root{--pad-k:1;--gap-k:1;--ctl-k:1}', ':root{--radius-k:1.55}', flat].join('\n'),
  );
  assert.equal(
    B.previewStyle({ ...was, font: '' }, was),
    [
      `${CANVAS}{font-family:var(--font-sans);--font-sans:${brand.STYLE.base}}`,
      compact,
      ':root{--radius-k:1.55}',
      flat,
    ].join('\n'),
  );
  assert.equal(B.previewStyle({ ...BASE, radius: '' }, { ...BASE, radius: 'small' }), ':root{--radius-k:1}');
});

test('the sample: font stack, factors and caption for a draft', () => {
  assert.equal(B.fontStack(BASE), brand.STYLE.base);
  assert.equal(B.fontStack({ ...BASE, font: 'serif' }), brand.STYLE.fonts.serif);
  assert.equal(
    B.fontStack({ ...BASE, font: 'custom', fontFamily: 'Plant Sans', fontUrl: '/p.woff2' }),
    `"Plant Sans", ${brand.STYLE.base}`,
  );
  assert.equal(
    B.fontStack({ ...BASE, font: 'custom', fontFamily: 'Plant Sans', fontUrl: 'https://x/p.woff2' }),
    brand.STYLE.base,
  ); // rejected
  const look = { bg: 'var(--surface-2)', border: '1px solid var(--line)' }; // the sample's own tile
  assert.deepEqual(B.factors(BASE), { radius: '1', pad: '1', gap: '1', ctl: '1', cell: '1', ...look });
  assert.deepEqual(B.factors({ ...BASE, density: 'compact', radius: 'large' }), {
    radius: '1.55',
    pad: '.625',
    gap: '.67',
    ctl: '.82',
    cell: '1',
    ...look,
  });
  // the gap between widgets (#385) is its own factor: half for Tight, none for None, a rejected value is Normal
  assert.equal(B.factors({ ...BASE, gap: 'tight' }).cell, '.5');
  assert.equal(B.factors({ ...BASE, gap: 'none' }).cell, '0');
  assert.equal(B.factors({ ...BASE, gap: 'wide' }).cell, '1');
  assert.equal(B.factors({ ...BASE, gap: 'toString' }).cell, '1');
  assert.deepEqual(B.factors({ ...BASE, card: 'flat' }), { ...B.factors(BASE), border: 'none' });
  assert.deepEqual(B.factors({ ...BASE, card: 'none' }), { ...B.factors(BASE), bg: 'transparent', border: 'none' });
  assert.deepEqual(B.factors({ ...BASE, card: 'round' }), B.factors(BASE)); // rejected: the default
  assert.equal(B.styleCaption(BASE), 'System · Normal · Normal corners · Outlined cards · Normal gap');
  assert.equal(
    B.styleCaption({ ...BASE, font: 'serif', density: 'compact', radius: 'large' }),
    'Serif · Compact · Large corners · Outlined cards · Normal gap',
  );
  assert.equal(
    B.styleCaption({ ...BASE, font: 'mono', radius: 'none', card: 'none' }),
    'Monospace · Normal · No corners · No cards · Normal gap',
  );
  assert.equal(
    B.styleCaption({ ...BASE, card: 'none', gap: 'none', radius: 'none' }),
    'System · Normal · No corners · No cards · No gap',
  );
  assert.equal(
    B.styleCaption({ ...BASE, gap: 'tight' }),
    'System · Normal · Normal corners · Outlined cards · Tight gap',
  );
  assert.equal(B.styleCaption({ ...BASE, gap: 'x' }), 'System · Normal · Normal corners · Outlined cards · Normal gap');
  assert.equal(B.styleCaption({ ...BASE, card: 'flat' }), 'System · Normal · Normal corners · Flat cards · Normal gap');
  assert.equal(
    B.styleCaption({ ...BASE, font: 'custom', fontFamily: 'Plant Sans', fontUrl: '/p.woff2' }),
    'Custom (Plant Sans) · Normal · Normal corners · Outlined cards · Normal gap',
  );
});

test('the builder drafts, sends and the editor reports every style key; the bridge was bumped', () => {
  const layout = read('ui/src/lib/layout.svelte.js');
  const html = read('nodes/tessera.html');
  const appKeys = layout.match(/const APP_KEYS = \[([\s\S]*?)\]/)[1];
  assert.match(appKeys, /\.\.\.DESIGN_KEYS/);
  assert.match(layout, /\.\.\.pickDesign\(a\)/, 'pickApp drafts the style fields');
  // the gap (#385) is a grid key: the builder drafts and sends it, the editor reports and applies it with the grid
  assert.match(appKeys, /'gap'/, 'the builder sends gap');
  assert.match(layout, /\.\.\.gridOf\(a\)/, 'pickApp drafts the grid keys, gap among them');
  assert.ok('gap' in require('../nodes/lib/shared/grid.js').cleanGridConfig({}), 'gap is a grid key');
  const state = html.match(/function appState\(\) \{([\s\S]*?)\n {2}\}/)[1];
  assert.match(state, /\.\.\.cleanGridConfig\(n\)/, 'appState reports the grid keys (gap among them)');
  assert.match(
    html,
    /const grid = cleanGridConfig\(apps\[id\]\);[\s\S]*?Object\.keys\(grid\)\.forEach/,
    'applyLayout writes every grid key',
  );
  for (const k of B.DESIGN_KEYS) assert.match(state, new RegExp(`\\b${k}\\b`), `appState reports ${k}`);
  assert.match(appKeys, /'lang'/, 'the builder sends the language (#98)');
  assert.match(state, /\blang: cleanLang\(n\.lang\)/, 'appState reports it');
  assert.match(html, /cleanLang \} = window\.TesseraEditor\.rules;/, 'the bridge script has its own scope');
  assert.match(html, /n\.lang = cleanLang\(apps\[id\]\.lang\)/, 'applyLayout writes it');
  const applying = html.match(/const BRAND_APPLY = \[([^\]]+)\]/)[1];
  for (const k of B.DESIGN_KEYS) assert.match(applying, new RegExp(`'${k}'`), `applyLayout takes ${k}`);
  const bridge = (s) => Number(s.match(/BRIDGE = (\d+);/)[1]);
  assert.equal(bridge(layout), bridge(html), 'both ends have the same BRIDGE');
  assert.ok(
    bridge(html) >= 39,
    'BRIDGE bumped for the card keys (#385, #386) and the language (#98): a stale editor tab would drop them silently',
  );
});

test('the dashboard canvas classes the font preview is scoped to exist in App.svelte; the core has no style editing code', () => {
  const app = read('ui/src/App.svelte');
  for (const c of B.CANVAS.split(',')) assert.ok(app.includes(`class="${c.slice(1)} `), c);
  for (const f of [
    'ui/src/App.svelte',
    'ui/src/lib/store.svelte.js',
    'ui/src/lib/theme.svelte.js',
    'ui/src/shell/PageView.svelte',
  ])
    assert.ok(!/brand-edit|StylePanel|StyleSample/.test(read(f)), f);
});
