'use strict';
// Dashboard style (#165): font, density and corner radius of tessera-base become `:root` tokens in the brand
// stylesheet (nodes/lib/brand.js). Defaults emit nothing; the font file is user text that goes into a stylesheet,
// so every hostile input must be rejected whole, never emitted.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const brand = require('../nodes/lib/brand');
const { cleanBrand } = brand;
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

const NEW_KEYS = ['font', 'fontFamily', 'fontUrl', 'density', 'radius', 'card', 'gap'];
const STACKS = {
  humanist: "Seravek, 'Gill Sans Nova', Ubuntu, Calibri, 'DejaVu Sans', source-sans-pro, sans-serif",
  geometric: "Avenir, Montserrat, Corbel, 'URW Gothic', source-sans-pro, sans-serif",
  serif: "Charter, 'Bitstream Charter', 'Sitka Text', Cambria, serif",
  mono: "ui-monospace, 'Cascadia Code', 'Source Code Pro', Menlo, Consolas, 'DejaVu Sans Mono', monospace",
};
const TODAY = "'Inter Variable', ui-sans-serif, system-ui, sans-serif";

test('defaults emit nothing: the sheet and its hash are what they were before the style fields', () => {
  for (const cfg of [{}, { accent: 'blue' }, { font: '', density: '', radius: '', card: '' }]) {
    assert.equal(cleanBrand(cfg).sheet, '');
    assert.equal(cleanBrand(cfg).app.brand, '');
    assert.deepEqual(cleanBrand(cfg).rejected, []);
  }
  const before = cleanBrand({ accent: '#ff8800', css: '.tile { border-radius: 4px }' });
  const same = cleanBrand({
    accent: '#ff8800',
    css: '.tile { border-radius: 4px }',
    font: '',
    fontFamily: 'ignored',
    fontUrl: 'ignored',
    density: '',
    radius: '',
    card: '',
  });
  assert.equal(same.sheet, before.sheet);
  assert.equal(same.app.brand, before.app.brand);
  assert.deepEqual(same.rejected, []);
  assert.deepEqual(same.app, before.app, 'no style key leaks into the init app object');
});

test('font: each system stack is one :root rule, nothing is downloaded', () => {
  for (const [k, stack] of Object.entries(STACKS)) {
    const b = cleanBrand({ font: k });
    assert.equal(b.sheet, `:root{--font-sans:${stack}}`, k);
    assert.deepEqual(b.rejected, []);
    assert.doesNotMatch(b.sheet, /@font-face|url\(/);
  }
  assert.deepEqual(brand.STYLE.fonts, STACKS);
});

test("the fallback stack is today's --font-sans in tokens.css", () => {
  assert.equal(brand.STYLE.base, TODAY);
  assert.ok(read('ui/src/tokens.css').includes(`--font-sans: ${TODAY};`));
});

test('density and radius factors', () => {
  assert.equal(cleanBrand({ density: 'compact' }).sheet, ':root{--pad-k:.625;--gap-k:.67;--ctl-k:.82}');
  assert.equal(cleanBrand({ radius: 'none' }).sheet, ':root{--radius-k:0}');
  assert.equal(cleanBrand({ radius: 'small' }).sheet, ':root{--radius-k:.45}');
  assert.equal(cleanBrand({ radius: 'large' }).sheet, ':root{--radius-k:1.55}');
  assert.deepEqual(brand.STYLE.radius, { none: '0', small: '.45', large: '1.55' });
  assert.deepEqual(brand.STYLE.density, { compact: { '--pad-k': '.625', '--gap-k': '.67', '--ctl-k': '.82' } });
});

test('card: flat and none are one :root rule of the three tile tokens; Outlined emits nothing', () => {
  // flat keeps the surface; none is transparent; neither has a border or a shadow (`none`, not a transparent
  // 1px border: .tile.eq tints border-color, which must not show on a card that has no border)
  assert.equal(
    cleanBrand({ card: 'flat' }).sheet,
    ':root{--tile-bg:var(--surface);--tile-border:none;--tile-shadow:0 0 #0000}',
  );
  assert.equal(
    cleanBrand({ card: 'none' }).sheet,
    ':root{--tile-bg:transparent;--tile-border:none;--tile-shadow:0 0 #0000}',
  );
  assert.equal(cleanBrand({ card: '' }).sheet, '');
  assert.deepEqual(cleanBrand({ card: 'none' }).rejected, []);
  assert.deepEqual(Object.keys(brand.STYLE.card), ['flat', 'none']);
  // after density and radius, before the author's css
  assert.equal(
    cleanBrand({ radius: 'none', card: 'none', css: '.a{}' }).sheet,
    ':root{--radius-k:0}\n:root{--tile-bg:transparent;--tile-border:none;--tile-shadow:0 0 #0000}\n.a{}',
  );
});

test('.tile reads the card tokens with today’s look as the fallback, and the overlays keep their panel look', () => {
  const css = read('ui/src/tokens.css');
  const tile = css.match(/\n\.tile \{([^}]*)\}/)[1];
  assert.match(tile, /background:\s*var\(--tile-bg, var\(--surface\)\);/);
  assert.match(tile, /border:\s*var\(--tile-border, 1px solid var\(--line\)\);/);
  assert.match(tile, /box-shadow:\s*var\(--tile-shadow, var\(--shadow\)\);/);
  // the equipment tiles' own shadows follow the card, so a flat/none card has none
  const eq = [...read('ui/src/equipment.css').matchAll(/\.tile\.eq[^{]*\{[^}]*\}/g)].map((m) => m[0]);
  assert.equal(eq.length, 2);
  for (const rule of eq) {
    assert.match(rule, /var\(--tile-shadow, var\(--shadow\)\);/);
    assert.doesNotMatch(rule, /[^,]\s+var\(--shadow\)/);
  }
  // confirm dialogs and faceplates sit on a scrim: they are never transparent
  assert.match(css, /\.tile\.sy-dlg,\s*\.tile\.fp \{[^}]*--tile-bg:\s*var\(--surface\)/);
});

test('the gap between widgets (#385) is not a brand rule: it travels in app, so the stylesheet stays empty', () => {
  for (const gap of ['', 'tight', 'none', 'wide']) {
    const b = cleanBrand({ gap });
    assert.equal(b.sheet, '', gap);
    assert.deepEqual(b.rejected, [], gap);
    assert.equal(b.app.gap, undefined, gap);
  }
});

// #390: the builder's guides leave the gap unpainted; at Gap None that is 0 px, so they keep at least a 1 px line
test('the builder grid guides keep a 1 px line between cells when the gap is 0', () => {
  const frame = read('ui/src/builder/DeviceFrame.svelte');
  assert.doesNotMatch(frame, /calc\(100% - var\(--bgap\)\)/, 'column guides: the tint must stop at least 1 px short');
  assert.doesNotMatch(frame, /var\(--bg\) var\(--row-h\)/, 'row guides: the line must not start at the row edge');
  assert.equal(frame.match(/calc\(100% - max\(var\(--bgap\), 1px\)\)/g)?.length, 4); // edit + preview, each twice
  assert.equal(frame.match(/calc\(var\(--row-h\) \+ var\(--bgap\) - max\(var\(--bgap\), 1px\)\)/g)?.length, 2);
});

test('the cell gap is one token, --cell-gap, that the page sets from app.gap; no stylesheet repeats the 16 / 8 / 12 px', () => {
  const css = read('ui/src/tokens.css');
  const board = css.match(/\n\.board \{([^}]*)\}/)[1];
  assert.match(board, /gap:\s*var\(--cell-gap-sm, 12px\);/); // phones: today's 12 px when nothing sets it
  assert.match(css, /--bgap:\s*var\(--cell-gap, 16px\);/);
  assert.doesNotMatch(css, /clamp\(0, var\(--grid-cols/, 'the 16/8 formula is gapOf() now');
  const frame = read('ui/src/builder/DeviceFrame.svelte');
  assert.doesNotMatch(frame, /clamp\(0, var\(--grid-cols/);
  assert.doesNotMatch(frame, /--bgap:\s*16px/);
  assert.doesNotMatch(frame, /gap:\s*12px/);
  assert.doesNotMatch(frame, /--g:\s*(12|16)px/);
  const section = read('ui/src/widgets/Section.svelte');
  assert.doesNotMatch(section, /--g:\s*(12|16)px/);
  const view = read('ui/src/shell/PageView.svelte');
  assert.doesNotMatch(view, /--bgap:\s*16px/);
  assert.match(view, /style:--cell-gap="\{/);
  assert.match(view, /style:--cell-gap-t="\{/);
  assert.match(view, /style:--cell-gap-sm="\{/);
  // the region spacing of the page (16 px, 44 / 32 px when editing) is not the cell gap: it stays
  assert.match(view, /\.page-grid \{[^}]*gap: 16px;/);
});

test('the builder measures a board with a gap of 0 as 0, and falls back only when the browser gives none (#385)', () => {
  const ed = read('ui/src/builder/page-editor.svelte.js');
  assert.doesNotMatch(ed, /parseFloat\(cs\.(column|row)Gap\) \|\|/, '`|| gapOf(...)` turns 0 into 16');
  assert.match(ed, /Number\.isFinite\(parseFloat\(v\)\)/);
  assert.doesNotMatch(ed, /gapOf\(grid\(\)\.gridCols\)/, 'every gapOf call passes the dashboard gap');
  assert.doesNotMatch(read('ui/src/shell/PageView.svelte'), /gapOf\(app\.gridCols\)/);
});

test('unknown values are the default and are listed in rejected', () => {
  for (const [k, v] of [
    ['font', 'comic'],
    ['font', 'System'],
    ['font', 5],
    ['density', 'dense'],
    ['density', 'normal'],
    ['radius', 'round'],
    ['radius', 'normal'],
    ['radius', 0],
    ['card', 'outlined'],
    ['card', 'round'],
    ['card', 'Flat'],
    ['card', 0],
  ]) {
    const b = cleanBrand({ [k]: v });
    assert.equal(b.sheet, '', `${k}=${v}`);
    assert.deepEqual(b.rejected, [k], `${k}=${v}`);
  }
});

test('custom font: @font-face + the family in front of today’s stack', () => {
  const b = cleanBrand({ font: 'custom', fontFamily: 'Plant Sans', fontUrl: '/fonts/plant.woff2' });
  assert.equal(
    b.sheet,
    '@font-face{font-family:"Plant Sans";src:url("/fonts/plant.woff2") format("woff2");font-display:swap}\n' +
      `:root{--font-sans:"Plant Sans", ${TODAY}}`,
  );
  assert.deepEqual(b.rejected, []);
  // relative path, upper-case extension, outer whitespace (even a pasted newline) trimmed, allowed name characters
  const r = cleanBrand({ font: 'custom', fontFamily: ' Plant_Sans-2 ', fontUrl: ' fonts/Plant.WOFF2\n' });
  assert.ok(r.sheet.includes('font-family:"Plant_Sans-2"') && r.sheet.includes('url("fonts/Plant.WOFF2")'));
  assert.deepEqual(r.rejected, []);
  // the family and the file are not even looked at when the font is not custom
  const s = cleanBrand({ font: 'serif', fontFamily: 'x"', fontUrl: 'http://evil/x.woff2' });
  assert.equal(s.sheet, `:root{--font-sans:${STACKS.serif}}`);
  assert.deepEqual(s.rejected, []);
});

test('custom font without both valid fields is System, and the missing or invalid field is reported', () => {
  let b = cleanBrand({ font: 'custom' });
  assert.equal(b.sheet, '');
  assert.deepEqual(b.rejected, ['fontFamily', 'fontUrl']);
  b = cleanBrand({ font: 'custom', fontFamily: 'Plant Sans' });
  assert.equal(b.sheet, '');
  assert.deepEqual(b.rejected, ['fontUrl']);
  b = cleanBrand({ font: 'custom', fontUrl: '/f.woff2' });
  assert.equal(b.sheet, '');
  assert.deepEqual(b.rejected, ['fontFamily']);
  // an invalid field next to a valid one: no partial rule
  b = cleanBrand({ font: 'custom', fontFamily: 'Plant Sans', fontUrl: 'https://cdn.example/x.woff2' });
  assert.equal(b.sheet, '');
  assert.deepEqual(b.rejected, ['fontUrl']);
  b = cleanBrand({ font: 'custom', fontFamily: 'a"b', fontUrl: '/f.woff2' });
  assert.equal(b.sheet, '');
  assert.deepEqual(b.rejected, ['fontFamily']);
  // an invalid font does not stop the other settings
  b = cleanBrand({ font: 'custom', fontFamily: 'a"b', fontUrl: '/f.woff2', radius: 'none' });
  assert.equal(b.sheet, ':root{--radius-k:0}');
});

const HOSTILE_URLS = [
  'x");}body{display:none}/*',
  '/f.woff2");}body{display:none}/*.woff2',
  '/f.woff2"); background:url(//evil/x);.woff2',
  'url(/f.woff2)',
  '/f(1).woff2',
  "/f'.woff2",
  '/f\n.woff2',
  '/f\r\n.woff2',
  '/f .woff2',
  '/f\t.woff2',
  '/f\u2028.woff2',
  '/f\u0000.woff2',
  '/f\\.woff2',
  '\\\\evil\\x.woff2',
  '/f;.woff2',
  '/f{.woff2',
  '/f}.woff2',
  '/f<.woff2',
  '</style><script>alert(1)</script>.woff2',
  '/f.woff2</style>',
  '/*.woff2',
  '/f.woff2?v=1',
  '/f.woff2#x',
  'https://cdn.example/f.woff2',
  'HTTP://cdn.example/f.woff2',
  'http://localhost/f.woff2',
  'ftp://x/f.woff2',
  'javascript:alert(1).woff2',
  'JaVaScRiPt:alert(1)//.woff2',
  'data:font/woff2;base64,AAAA.woff2',
  'blob:x.woff2',
  'file:///etc/f.woff2',
  'c:/f.woff2',
  '//evil.example/f.woff2',
  '///f.woff2',
  '/f.woff',
  '/f.ttf',
  '/f.woff2.exe',
  '/f.woff2/',
  '.woff2',
  '/fonts/.woff2',
  '',
  '   ',
  '/' + 'a'.repeat(2000) + '.woff2',
  '/f\u202e.woff2',
  '/é.woff2',
  5,
  null,
  {},
  ['/f.woff2'],
];

test('font file: hostile or non-local values are rejected whole, no rule is emitted', () => {
  for (const u of HOSTILE_URLS) {
    const b = cleanBrand({ font: 'custom', fontFamily: 'Plant Sans', fontUrl: u });
    assert.equal(b.sheet, '', `fontUrl ${JSON.stringify(u)} emitted: ${b.sheet}`);
    assert.deepEqual(b.rejected, ['fontUrl'], `fontUrl ${JSON.stringify(u)}`);
  }
});

const HOSTILE_FAMILIES = [
  'x");}body{display:none}/*',
  'a"b',
  "a'b",
  'a\\b',
  'a\nb',
  'a\r\nb',
  'a\tb',
  'a;b',
  'a{b',
  'a}b',
  'a(b',
  'a)b',
  'a<b',
  '</style>',
  'a/*b',
  'a,b',
  'a:b',
  'a.b',
  'é',
  'a\u0000b',
  'a\u2028b',
  'a'.repeat(61),
  '',
  '   ',
  5,
  null,
  {},
  ['Plant'],
];

test('family name: 1–60 letters, digits, spaces, - and _; anything else is rejected whole', () => {
  for (const f of HOSTILE_FAMILIES) {
    const b = cleanBrand({ font: 'custom', fontFamily: f, fontUrl: '/f.woff2' });
    assert.equal(b.sheet, '', `fontFamily ${JSON.stringify(f)} emitted: ${b.sheet}`);
    assert.deepEqual(b.rejected, ['fontFamily'], `fontFamily ${JSON.stringify(f)}`);
  }
  for (const f of ['A', 'a'.repeat(60), 'Plant Sans 2', 'my_font-1']) {
    const b = cleanBrand({ font: 'custom', fontFamily: f, fontUrl: '/f.woff2' });
    assert.ok(b.sheet.includes(`font-family:"${f}"`), f);
    assert.deepEqual(b.rejected, []);
  }
});

test('whatever the input, the sheet keeps its shape: only our own two rules, no stray quote, brace or tag', () => {
  const inputs = [...HOSTILE_URLS, ...HOSTILE_FAMILIES, '/fonts/plant.woff2', 'Plant Sans'];
  let accepted = 0;
  for (const u of inputs)
    for (const f of inputs) {
      const b = cleanBrand({ font: 'custom', fontFamily: f, fontUrl: u });
      if (!b.sheet) continue;
      accepted++;
      assert.match(
        b.sheet,
        /^@font-face\{font-family:"[A-Za-z0-9 _-]{1,60}";src:url\("[A-Za-z0-9._~/%+@-]+\.woff2"\) format\("woff2"\);font-display:swap\}\n:root\{--font-sans:"[A-Za-z0-9 _-]{1,60}", [^"{};<>\\]+\}$/i,
        `${JSON.stringify([f, u])} -> ${b.sheet}`,
      );
    }
  assert.ok(accepted >= 1, 'the clean pair is accepted');
});

test('order: accent ramp, then the style rules, then the author’s CSS hook; the hash follows every part', () => {
  const cfg = {
    accent: '#ff8800',
    font: 'custom',
    fontFamily: 'Plant Sans',
    fontUrl: '/fonts/plant.woff2',
    density: 'compact',
    radius: 'large',
    css: '.tile{border-radius:3px}',
  };
  const b = cleanBrand(cfg);
  const at = (s) => b.sheet.indexOf(s);
  const ramp = at("[data-theme='light'][data-accent^='#']");
  assert.ok(ramp >= 0);
  const order = [
    '@font-face',
    ':root{--font-sans',
    ':root{--pad-k',
    ':root{--radius-k',
    '.tile{border-radius:3px}',
  ].map(at);
  assert.ok(
    order.every((i) => i > ramp),
    'style after the ramp',
  );
  assert.deepEqual(
    [...order].sort((x, y) => x - y),
    order,
    'font, density, radius, then the hook',
  );
  assert.ok(b.sheet.endsWith('.tile{border-radius:3px}'));
  assert.match(b.app.brand, /^[0-9a-f]{8}$/);
  for (const change of [{ density: '' }, { radius: 'small' }, { font: 'serif' }, { fontUrl: '/fonts/other.woff2' }])
    assert.notEqual(cleanBrand({ ...cfg, ...change }).app.brand, b.app.brand, JSON.stringify(change));
  assert.deepEqual(cleanBrand(cfg), b, 'pure');
});

test('a bad style value does not take the rest of the branding with it', () => {
  const b = cleanBrand({ accent: '#336699', density: 'dense', radius: 'none', css: 'a{}' });
  assert.deepEqual(b.rejected, ['density']);
  assert.ok(b.sheet.includes(':root{--radius-k:0}') && b.sheet.endsWith('a{}'));
});

test('node: a rejected style field is warned about by name, the dashboard still starts', () => {
  const types = {};
  const warns = [];
  const RED = {
    settings: { httpNodeRoot: '/' },
    httpNode: { use() {}, get() {} },
    httpAdmin: { get() {}, post() {} },
    auth: { needsPermission: () => (_q, _s, n) => n() },
    log: { warn: (m) => warns.push(m) },
    nodes: {
      registerType: (n, c) => (types[n] = c),
      createNode(node, config) {
        EventEmitter.call(node);
        node.on = () => {}; // the base registers its close handler
        node.id = config.id;
      },
    },
  };
  require('../nodes/tessera.js')(RED);
  const { hub } = require('../nodes/lib/hub')(RED);
  new types['tessera-base']({
    id: 'sb',
    path: 'tessera',
    font: 'custom',
    fontFamily: 'Plant',
    fontUrl: 'https://x/f.woff2',
    radius: 'none',
    density: 'dense',
  });
  // the hub also warns when dist/ is not built (CI runs the tests before the build): not a style warning
  const style = warns.filter((w) => !w.includes('dist/ not built'));
  assert.equal(style.length, 2, warns.join('|'));
  assert.ok(style.some((w) => w.includes('fontUrl') && w.includes('woff2')));
  assert.ok(style.some((w) => w.includes('density')));
  assert.equal(hub.brand, ':root{--radius-k:0}');
  assert.match(hub.app.brand, /^[0-9a-f]{8}$/);
});

test('editor: tessera-base defines the style fields, empty by default (today’s look), and says so', async () => {
  const { editorDefaults } = await import('../ui/scripts/build-catalog.mjs');
  const html = read('nodes/tessera.html');
  const d = editorDefaults(html)['tessera-base'];
  for (const k of NEW_KEYS) assert.equal(d[k]?.value, '', `${k} defaults to ''`);
  const tpl = html.match(/data-template-name="tessera-base">([\s\S]*?)<\/script>/)[1];
  for (const k of NEW_KEYS) assert.ok(tpl.includes(`id="node-config-input-${k}"`), `${k} has an input`);
  for (const v of ['humanist', 'geometric', 'serif', 'mono', 'custom', 'compact', 'none', 'small', 'large'])
    assert.ok(tpl.includes(`<option value="${v}"`), v);
  assert.match(tpl, /Normal<\/b> .*today's look/);
  assert.match(tpl, /httpStatic/);
  assert.match(tpl, /not the builder/i);
  assert.match(tpl, /path that starts with <code>\/<\/code>/); // a relative one resolves against /<path>/ and 404s
  // the editor flags what the runtime would drop (validate runs with the node as `this`; no dialog open here)
  globalThis.$ = () => ({ length: 0 });
  const ok = (f, v, cfg = { font: 'custom' }) => d[f].validate.call(cfg, v);
  assert.equal(ok('fontUrl', '/fonts/a.woff2'), true);
  assert.equal(ok('fontUrl', 'https://x/a.woff2'), false);
  assert.equal(ok('fontUrl', '/a.woff2?x'), false);
  assert.equal(ok('fontUrl', '/' + 'a'.repeat(1990) + '.woff2'), true, 'up to 2000 characters');
  assert.equal(ok('fontUrl', '/' + 'a'.repeat(2000) + '.woff2'), false, 'the runtime caps it at 2000');
  assert.equal(ok('fontFamily', 'Plant Sans'), true);
  assert.equal(ok('fontFamily', 'a"b'), false);
  assert.equal(ok('fontUrl', 'https://x/a.woff2', { font: '' }), true, 'not validated unless custom');
  assert.equal(ok('fontFamily', 'a"b', { font: 'serif' }), true, 'not validated unless custom');
  delete globalThis.$;
});

test('the catalog describes the style fields; the shape is unchanged', async () => {
  const { buildCatalog } = await import('../ui/scripts/build-catalog.mjs');
  const c = JSON.parse(JSON.stringify(await buildCatalog()));
  assert.equal(c.schemaVersion, 1);
  for (const k of NEW_KEYS) assert.ok(k in c.app.config, k);
  for (const w of ['humanist', 'woff2', 'compact', 'radius', 'httpStatic']) assert.ok(c.app.branding.includes(w), w);
});

test('fontUrl: hostile vectors rejected, accepted ones stay same-origin and inside url("")', () => {
  const { cleanFontUrl, cleanBrand } = require('../nodes/lib/brand');
  for (const bad of [
    '//evil.com/f.woff2',
    '///e/f.woff2',
    'https://e/f.woff2',
    'data:x.woff2',
    '\\\\e/f.woff2',
    '\\2f\\2f e.woff2',
    '/a")}@import "x";.woff2',
    '/a?x.woff2',
    '/a b.woff2',
    '/a\n.woff2',
    '/a .woff2',
    '/a.woff2/..',
    '.woff2',
    '/f.woff2;',
  ])
    assert.equal(cleanFontUrl(bad), '', JSON.stringify(bad));
  for (const ok of ['/f.woff2', '%2F%2Fevil.com/f.woff2', '/%5Cevil.com/f.woff2']) {
    assert.equal(cleanFontUrl(ok), ok);
    assert.equal(new URL(ok, 'http://h:1/t/brand.css').origin, 'http://h:1');
    assert.match(
      cleanBrand({ font: 'custom', fontFamily: 'Pl', fontUrl: ok }).sheet,
      new RegExp(
        `^@font-face\\{font-family:"Pl";src:url\\("${ok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\) format\\("woff2"\\);font-display:swap\\}\\n:root\\{--font-sans:"Pl", `,
      ),
    );
  }
});

test('catalog.json lists the card key of tessera-base and explains its values', async () => {
  const { buildCatalog } = await import('../ui/scripts/build-catalog.mjs');
  const c = await buildCatalog();
  assert.deepEqual(c.app.config.card, { default: '' });
  assert.match(c.app.branding, /card[^.]*flat[^.]*none/);
  assert.match(c.app.branding, /--tile-bg, --tile-border, --tile-shadow/);
});

test('catalog.json lists the gap key of tessera-base and the builder conventions explain it (#385)', async () => {
  const { buildCatalog } = await import('../ui/scripts/build-catalog.mjs');
  const c = JSON.parse(JSON.stringify(await buildCatalog()));
  assert.equal(c.schemaVersion, 1);
  assert.deepEqual(c.app.config.gap, { default: '' });
  const text = JSON.stringify(c);
  assert.match(text, /gap[^.]*tight[^.]*none/);
  assert.match(text, /16 px up to 24 columns and 8 px above/); // Normal is what it said
  assert.match(text, /app\.gap|init/);
});

test('editor: the gap is a select next to Corner radius and Card, Normal first, and the help explains it (#385)', () => {
  const html = read('nodes/tessera.html');
  const tpl = html.match(/data-template-name="tessera-base">([\s\S]*?)<\/script>/)[1];
  assert.match(
    tpl,
    /<select id="node-config-input-gap"[^>]*><option value="">Normal<\/option><option value="tight">Tight<\/option><option value="none">None<\/option><\/select>/,
  );
  assert.ok(tpl.indexOf('node-config-input-card') < tpl.indexOf('node-config-input-gap'));
  assert.ok(tpl.indexOf('node-config-input-gap') < tpl.indexOf('node-config-input-nav'));
  assert.match(html, /<code>gap<\/code>[^<]*\(?[^<]*<code>tight<\/code>/); // the help
});
