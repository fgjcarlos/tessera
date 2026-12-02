'use strict';
// Branding (#93): the accent ramp (AA in both themes), logo URL rules, the brand stylesheet and its cache-buster.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const brand = require('../nodes/lib/brand');

// ---- an independent WCAG implementation, so the tests don't grade the code with its own ruler
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
// the surfaces of ui/src/tokens.css
const SURFACES = {
  dark: ['#0a0c0f', '#121519', '#191d22', '#22272e'],
  light: ['#f4f5f7', '#ffffff', '#f6f7f9', '#eceef2'],
};
const soft = (s) => s.match(/[\d.]+/g).map(Number); // 'rgb(r g b / a)'

function assertAA(hex, label = hex) {
  const ramp = brand.accentRamp(hex);
  for (const theme of ['dark', 'light']) {
    const t = ramp[theme];
    assert.match(t.accent, /^#[0-9a-f]{6}$/, `${label} ${theme}: accent is a hex colour`);
    assert.match(t.fg, /^#[0-9a-f]{6}$/, `${label} ${theme}: fg is a hex colour`);
    const a = rgbOf(t.accent);
    assert.ok(ratio(rgbOf(t.fg), a) >= 4.5, `${label} ${theme}: text on accent ${ratio(rgbOf(t.fg), a).toFixed(2)}`);
    const [r, g, b, alpha] = soft(t.soft);
    for (const s of SURFACES[theme]) {
      const bg = rgbOf(s);
      assert.ok(ratio(a, bg) >= 4.5, `${label} ${theme}: accent on ${s} ${ratio(a, bg).toFixed(2)}`);
      const over = bg.map((v, i) => v * (1 - alpha) + [r, g, b][i] * alpha); // accent text on its own soft tint
      assert.ok(ratio(a, over) >= 4.5, `${label} ${theme}: accent on soft over ${s}`);
    }
  }
}

test('accent ramp: AA in dark and light for extremes and a sweep of colours', () => {
  const named = [
    '#ffffff',
    '#000000',
    '#ffff00',
    '#ff0000',
    '#00ff00',
    '#0000ff',
    '#ff00ff',
    '#00ffff',
    '#fffde0',
    '#050505',
  ];
  for (const c of named) assertAA(c);
  let seed = 7; // deterministic pseudo-random sweep
  for (let i = 0; i < 400; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    assertAA('#' + (seed & 0xffffff).toString(16).padStart(6, '0'));
  }
});

test('accent ramp: a colour that already passes keeps its hue and is not repainted', () => {
  assert.equal(brand.accentRamp('#2dd4bf').dark.accent, '#2dd4bf'); // the teal preset, on dark
  assert.equal(brand.accentRamp('#2dd4bf').dark.soft, 'rgb(45 212 191 / 0.14)');
  assert.equal(brand.accentRamp('#0e6d66').light.accent, '#0e6d66'); // (the teal preset on light, #0d9488, is 3.7:1: it gets darker)
  assert.equal(brand.accentRamp('#0e6d66').light.soft, 'rgb(14 109 102 / 0.1)');
});

test('accent: presets and hex colours are kept, anything else is teal', () => {
  for (const p of ['teal', 'blue', 'violet', 'amber']) assert.equal(brand.cleanAccent(p), p);
  assert.equal(brand.cleanAccent('#FF8800'), '#ff8800');
  assert.equal(brand.cleanAccent(' #f80 '), '#ff8800');
  for (const bad of [undefined, null, '', 'red', '#ff88', '#gg0000', 'rgb(1,2,3)', 42, '#ff8800; x']) {
    assert.equal(brand.cleanAccent(bad), 'teal', String(bad));
  }
});

test('logo: relative paths and http(s) only', () => {
  const ok = [
    'logo.svg',
    '/img/logo.png',
    './a/b.png',
    '../x.png',
    'http://plant.local/logo.svg',
    'https://x.org/a.png?v=1',
  ];
  for (const u of ok) assert.equal(brand.cleanLogo(u), u, u);
  assert.equal(brand.cleanLogo('  logo.svg '), 'logo.svg');
  const bad = [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:image/svg+xml;base64,AAAA',
    'file:///etc/passwd',
    'ftp://x/y.png',
    '//evil.example/x.png', // protocol-relative: a third-party request
    '/\\evil.example/x.png',
    'a\\b.png',
    'http://',
    'https:///x',
    'a b.png',
    'x\n.png',
    '',
    undefined,
    null,
    42,
    'a'.repeat(2001),
  ];
  for (const u of bad) assert.equal(brand.cleanLogo(u), '', JSON.stringify(u));
});

test('brand stylesheet: custom accent for both themes, then the CSS hook; presets add nothing', () => {
  assert.equal(brand.cleanBrand({ accent: 'blue' }).sheet, '');
  assert.equal(brand.cleanBrand({}).sheet, '');
  const b = brand.cleanBrand({ accent: '#ff8800', css: '.tile { border-radius: 4px }' });
  const dark = brand.accentRamp('#ff8800').dark;
  const light = brand.accentRamp('#ff8800').light;
  assert.ok(
    b.sheet.includes(
      `[data-theme='dark'][data-accent^='#']{--accent:${dark.accent};--accent-fg:${dark.fg};--accent-soft:${dark.soft};--series-1:${dark.accent}}`,
    ),
  );
  assert.ok(
    b.sheet.includes(
      `[data-theme='light'][data-accent^='#']{--accent:${light.accent};--accent-fg:${light.fg};--accent-soft:${light.soft};--series-1:${light.accent}}`,
    ),
  );
  assert.ok(b.sheet.endsWith('.tile { border-radius: 4px }'), 'the hook comes last, so it wins');
  assert.equal(brand.cleanBrand({ css: '.a{}' }).sheet, '.a{}'); // the hook alone works with a preset
  assert.equal(brand.cleanBrand({ accent: 'blue', css: 5 }).sheet, ''); // not a string
  assert.equal(brand.cleanBrand({ css: 'x'.repeat(50001) }).sheet, ''); // too long: dropped
});

test('brand app fields: additive, absent when empty, version follows the stylesheet', () => {
  assert.deepEqual(brand.cleanBrand({ accent: 'amber' }).app, { accent: 'amber', brand: '' }); // brand '': no stylesheet
  const a = brand.cleanBrand({
    accent: '#336699',
    logo: '/l.svg',
    logoDark: 'javascript:x',
    shortName: '  Plant  ',
    css: 'a{}',
  });
  assert.equal(a.app.accent, '#336699');
  assert.equal(a.app.logo, '/l.svg');
  assert.equal('logoDark' in a.app, false, 'a rejected URL is dropped');
  assert.equal(a.app.shortName, 'Plant');
  assert.match(a.app.brand, /^[0-9a-f]{8}$/);
  assert.equal(brand.cleanBrand({ accent: '#336699', css: 'a{}' }).app.brand, a.app.brand, 'same sheet, same version');
  assert.notEqual(brand.cleanBrand({ accent: '#336699', css: 'b{}' }).app.brand, a.app.brand);
  assert.notEqual(brand.cleanBrand({ accent: '#336698', css: 'a{}' }).app.brand, a.app.brand);
  assert.deepEqual(brand.cleanBrand({ accent: '#336699', logo: 'x.png' }).rejected, []);
  assert.deepEqual(brand.cleanBrand({ logo: 'data:x', logoDark: '//h/x', css: 'x'.repeat(50001) }).rejected, [
    'logo',
    'logoDark',
    'css',
  ]);
});

test('tokens.css keeps the preset rules (nothing is repainted without branding)', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'src', 'tokens.css'), 'utf8');
  for (const p of ['blue', 'violet', 'amber']) assert.ok(css.includes(`[data-accent='${p}']`), p);
  assert.ok(
    !css.includes("[data-accent^='#']"),
    'the custom accent lives in the runtime stylesheet, not in the bundle',
  );
});

// ---- the runtime: tessera-base → app + /<path>/brand.css
// the hub is one per process (globalThis): the routes live on the first fake RED, so one runtime for all tests
let runtime;
function load() {
  if (runtime) return runtime;
  const types = {};
  const routes = {};
  const uses = {};
  const RED = {
    settings: { httpNodeRoot: '/' },
    httpNode: { use: (p, h) => (uses[p] = h), get: (p, h) => (routes[p] = h) },
    httpAdmin: { get() {}, post() {} },
    auth: { needsPermission: () => (_q, _s, n) => n() },
    log: { warn() {} },
    nodes: {
      registerType: (n, c) => (types[n] = c),
      createNode(node, config) {
        EventEmitter.call(node);
        node.id = config.id;
      },
    },
  };
  require('../nodes/tessera.js')(RED);
  const { hub } = require('../nodes/lib/hub')(RED);
  return (runtime = {
    hub,
    page: (...a) => uses['/tessera'](...a),
    base: (cfg) => new types['tessera-base']({ id: 'b1', path: 'tessera', ...cfg }),
    css() {
      const res = {
        headers: {},
        set(h) {
          Object.assign(this.headers, h);
          return this;
        },
        send(b) {
          this.body = b;
        },
      };
      routes['/tessera/brand.css']({}, res, () => assert.fail('route not mounted'));
      return res;
    },
  });
}

test('runtime: the app carries the brand fields and /<path>/brand.css serves the sheet', () => {
  const rt = load();
  rt.base({ title: 'T', accent: 'blue' });
  assert.equal(rt.hub.app.accent, 'blue');
  assert.equal(rt.hub.app.brand, '');
  for (const k of ['logo', 'logoDark', 'shortName'])
    assert.equal(k in rt.hub.app, false, `${k} absent without branding`);
  assert.equal(rt.css().body, '');

  rt.base({ title: 'T', accent: '#00AAFF', logo: '/l.svg', shortName: 'Pl', css: '.x{color:var(--accent)}' });
  const { app } = rt.hub.snapshot();
  assert.equal(app.accent, '#00aaff');
  assert.equal(app.logo, '/l.svg');
  assert.equal(app.shortName, 'Pl');
  const first = rt.css();
  assert.match(first.headers['Content-Type'], /^text\/css/);
  assert.equal(first.headers['Cache-Control'], 'no-cache');
  assert.ok(first.body.includes("[data-accent^='#']") && first.body.endsWith('.x{color:var(--accent)}'));

  // a deploy with a change: new version in `app`, new content at the same URL
  rt.base({ title: 'T', accent: '#00aaff', css: '.x{color:red}' });
  assert.notEqual(rt.hub.snapshot().app.brand, app.brand);
  assert.ok(rt.css().body.endsWith('.x{color:red}'));
  // a deploy back to a preset: no version, empty sheet
  rt.base({ title: 'T', accent: 'violet' });
  assert.equal(rt.hub.snapshot().app.brand, '');
  assert.equal(rt.css().body, '');
});

test('index.html carries the stylesheet version in its URL: the first paint is branded, no flash', () => {
  const html = '<head><link id="brand-css" rel="stylesheet" href="brand.css" /></head>';
  assert.equal(brand.withBrandVersion(html, 'ab12cd34'), html.replace('brand.css"', 'brand.css?v=ab12cd34"'));
  assert.equal(brand.withBrandVersion(html, ''), html.replace('brand.css"', 'brand.css?v="'));
  assert.equal(brand.withBrandVersion('<head></head>', 'x'), '<head></head>');
});

test(
  'the app page is served with that version (needs `npm run build`)',
  { skip: !fs.existsSync(path.join(__dirname, '..', 'dist', 'index.html')) },
  async () => {
    const rt = load();
    rt.base({ accent: '#00aaff' });
    const v = rt.hub.app.brand;
    const get = (url) =>
      new Promise((resolve) => {
        const res = {
          set() {
            return this;
          },
          type() {
            return this;
          },
          send: (b) => resolve(b),
        };
        rt.page({ method: 'GET', originalUrl: url, url: '/', path: '/' }, res, () => resolve(null));
      });
    assert.ok((await get('/tessera/')).includes(`href="brand.css?v=${v}"`));
    assert.ok((await get('/tessera/index.html?edit=1')).includes(`href="brand.css?v=${v}"`));
  },
);
