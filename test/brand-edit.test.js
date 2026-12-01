'use strict';
// Branding in the builder (#93, T2): what the dashboard settings accept (ui/src/lib/brand-edit.js), what the
// editor bridge accepts when it applies them (the copy between `// brand:edit` markers in nodes/tessera.html) and
// what the runtime keeps (nodes/lib/brand.js) must agree, or the builder would send values the editor drops.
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
  assert.ok(m, 'nodes/tessera.html has a `// brand:edit` block');
  return new Function(`${m[1]}; return BRAND;`)();
};

const INPUTS = [
  '',
  ' ',
  'teal',
  ' BLUE ',
  'Violet',
  'amber',
  '#abc',
  '#ABCDEF',
  '#aabbcc ',
  '#abcd',
  '#12345g',
  '#',
  'red',
  'rgb(1,2,3)',
  '/logo.svg',
  'logo.svg',
  'icons/a b.svg',
  'icons/a\\b.svg',
  'https://x.io/a.png',
  'HTTP://A.B/c',
  'https:///x',
  'http://',
  'ftp://x/y',
  'javascript:alert(1)',
  'data:image/png;base64,AAAA',
  '//evil.example/x.png',
  '/' + 'x'.repeat(1999),
  '/' + 'x'.repeat(2000),
  'x'.repeat(30),
  'x'.repeat(31),
  '  Plant  ',
  'a{color:red}\n',
  'x'.repeat(50000),
  'x'.repeat(50001),
  null,
  undefined,
  5,
];
const KEYS = ['accent', 'logo', 'logoDark', 'shortName', 'css', 'title'];

test('the builder and the runtime agree on accents and logo URLs', () => {
  for (const v of INPUTS) {
    assert.equal(B.cleanAccent(v), brand.cleanAccent(v), `accent ${JSON.stringify(v)}`);
    assert.equal(B.cleanLogo(v), brand.cleanLogo(v), `logo ${JSON.stringify(v)}`);
  }
});

test('a form value is kept only when the runtime would keep it as it is (hex accents, URLs, caps)', () => {
  assert.deepEqual(B.checkBrand('accent', ' #ABC '), { value: '#aabbcc' });
  assert.deepEqual(B.checkBrand('accent', 'Blue'), { value: 'blue' });
  assert.deepEqual(B.checkBrand('accent', 'teal'), { value: 'teal' });
  for (const bad of ['', 'red', '#12', '#12345g']) assert.ok(B.checkBrand('accent', bad).error, `accent ${bad}`);
  assert.deepEqual(B.checkBrand('logo', ''), { value: '' }); // clears it
  assert.deepEqual(B.checkBrand('logoDark', ' /logo.svg '), { value: '/logo.svg' });
  assert.deepEqual(B.checkBrand('logo', 'https://x.io/a.png'), { value: 'https://x.io/a.png' });
  for (const bad of ['javascript:alert(1)', 'data:image/png;base64,AAAA', '//evil.example/x.png', 'a b', 'ftp://x/y'])
    assert.ok(B.checkBrand('logo', bad).error, `logo ${bad}`);
  assert.deepEqual(B.checkBrand('shortName', ' Plant '), { value: 'Plant' });
  assert.ok(B.checkBrand('shortName', 'x'.repeat(31)).error);
  assert.deepEqual(B.checkBrand('shortName', ''), { value: '' });
  assert.deepEqual(B.checkBrand('css', 'a{color:red}\n'), { value: 'a{color:red}\n' });
  assert.ok(B.checkBrand('css', 'x'.repeat(50001)).error);
  assert.deepEqual(B.checkBrand('title', ' Plant '), { value: 'Plant' });
  assert.ok(B.checkBrand('title', '  ').error);
  assert.throws(() => B.checkBrand('nav', 'x'));
  // what the form accepts is what the runtime's cleaner leaves untouched
  for (const v of INPUTS) {
    const a = B.checkBrand('accent', v);
    if (a.value) assert.equal(brand.cleanAccent(a.value), a.value, `accent ${JSON.stringify(v)}`);
    for (const k of ['logo', 'logoDark']) {
      const l = B.checkBrand(k, v);
      if (l.value) assert.equal(brand.cleanLogo(l.value), l.value, `${k} ${JSON.stringify(v)}`);
    }
  }
});

test('the editor bridge applies exactly what the builder form accepts', () => {
  const E = editor();
  for (const k of KEYS)
    for (const v of INPUTS)
      assert.deepEqual(E.check(k, v), B.checkBrand(k, v).value ?? null, `${k} ${JSON.stringify(v)}`);
});

test('the live accent preview is the ramp the runtime serves (both themes), nothing for a preset', () => {
  assert.equal(B.previewCss('teal'), '');
  assert.equal(B.previewCss('blue'), '');
  let seed = 11;
  const colors = ['#ffffff', '#000000', '#ffff00', '#e11d48', '#1a73e8'];
  for (let i = 0; i < 300; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    colors.push('#' + (seed & 0xffffff).toString(16).padStart(6, '0'));
  }
  for (const c of colors) {
    assert.deepEqual(B.accentRamp(c), brand.accentRamp(c), c);
    assert.equal(B.previewCss(c), brand.cleanBrand({ accent: c }).sheet, c);
  }
});

test('draft defaults: a dashboard without branding drafts empty fields', () => {
  assert.deepEqual(B.pickBrand({}), { logo: '', logoDark: '', shortName: '', css: '' });
  assert.deepEqual(B.pickBrand({ logo: '/a.svg', css: 'x{}', shortName: 'P', logoDark: '/b.svg', title: 'T' }), {
    logo: '/a.svg',
    logoDark: '/b.svg',
    shortName: 'P',
    css: 'x{}',
  });
});

test('the builder drafts, sends and the editor reports every branding key; the bridge was bumped', () => {
  const layout = read('ui/src/lib/layout.svelte.js');
  const html = read('nodes/tessera.html');
  const appKeys = layout.match(/const APP_KEYS = \[([\s\S]*?)\]/)[1];
  for (const k of ['accent', 'title', ...B.BRAND_KEYS])
    assert.match(appKeys, new RegExp(`'${k}'|\\.\\.\\.BRAND_KEYS`), `APP_KEYS: ${k}`);
  assert.match(layout, /\.\.\.pickBrand\(a\)/, 'pickApp drafts the branding fields');
  const state = html.match(/function appState\(\) \{([\s\S]*?)\n {2}\}/)[1];
  for (const k of B.BRAND_KEYS) assert.match(state, new RegExp(`\\b${k}\\b`), `appState reports ${k}`);
  const applying = html.match(/const BRAND_APPLY = \[([^\]]+)\]/)[1];
  for (const k of ['accent', 'title', ...B.BRAND_KEYS])
    assert.match(applying, new RegExp(`'${k}'`), `applyLayout takes ${k}`);
  assert.ok(Number(html.match(/const BRIDGE = (\d+);/)[1]) >= 24, 'BRIDGE bumped for the new apps keys');
});

test('the core only pays for what it already had: no builder branding code in the dashboard files', () => {
  for (const f of [
    'ui/src/App.svelte',
    'ui/src/lib/store.svelte.js',
    'ui/src/lib/edit-state.svelte.js',
    'ui/src/shell/PageView.svelte',
  ])
    assert.ok(!/brand-edit|BrandingPanel|brand-preview/.test(read(f)), f);
});

test('the preview wears the runtime ramp for a hand-typed accent (#abc, #ABC, padded)', () => {
  for (const c of ['#abc', '#ABC', ' #abc', '#ABCDEF ', '#aBc ']) {
    const run = brand.cleanBrand({ accent: c }).sheet;
    assert.ok(run, c);
    assert.equal(B.previewCss(c), run, JSON.stringify(c));
  }
  for (const c of ['teal', ' Blue ', 'red', '', undefined]) assert.equal(B.previewCss(c), '', JSON.stringify(c));
});

test('the editor bridge refuses non-string branding values instead of clearing the field', () => {
  const E = editor();
  for (const k of KEYS)
    for (const v of [null, undefined, 5, {}, [], true, ['/a.svg']])
      assert.equal(E.check(k, v), null, `${k} ${JSON.stringify(v)}`);
});

test('the builder form refuses non-string branding values too', () => {
  for (const k of KEYS)
    for (const v of [null, undefined, 5, {}, [], true, ['/a.svg']])
      assert.ok(B.checkBrand(k, v).error, `${k} ${JSON.stringify(v)}`);
});

test('the builder drafts the accent the way the runtime serves it (#abc → #aabbcc), from the editor state too', () => {
  const layout = read('ui/src/lib/layout.svelte.js');
  assert.match(layout, /accent: cleanAccent\(a\.accent\)/);
});
