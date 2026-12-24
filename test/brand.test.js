'use strict';
// Branding (#93): the accent ramp (AA in both themes), logo URL rules, the brand stylesheet and its cache-buster.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { EventEmitter } = require('node:events');

const brand = require('../nodes/lib/brand');
const { seriesCss } = require('../nodes/lib/shared/series');
const { buildManifest, withInstallHtml, manifestVersion } = require('../nodes/lib/manifest');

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
  assert.equal(brand.accentRamp('#0e6d66').light.accent, '#0e6d66'); // (#0d9488 on light is 3.7:1: it gets darker)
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
      `[data-theme='dark'][data-accent^='#']{--accent:${dark.accent};--accent-fg:${dark.fg};--accent-soft:${dark.soft};${seriesCss(dark.accent, 'dark')}}`,
    ),
  );
  assert.ok(
    b.sheet.includes(
      `[data-theme='light'][data-accent^='#']{--accent:${light.accent};--accent-fg:${light.fg};--accent-soft:${light.soft};${seriesCss(light.accent, 'light')}}`,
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
        node.on = () => {}; // the base registers its close handler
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
    manifest() {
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
      routes['/tessera/manifest.webmanifest']({}, res, () => assert.fail('route not mounted'));
      return res;
    },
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

    // #232: the install tags ride along, with the manifest's own version and theme colour
    const m = JSON.parse(rt.manifest().body);
    const mv = manifestVersion(m);
    for (const url of ['/tessera/', '/tessera/index.html?edit=1', '/tessera/?kiosk']) {
      const html = await get(url);
      assert.ok(html.includes(`<link rel="manifest" href="manifest.webmanifest?v=${mv}"`), url);
      assert.ok(html.includes(`<meta name="theme-color" content="${m.theme_color}"`), url);
      assert.ok(html.indexOf('rel="manifest"') < html.indexOf('</head>'), url);
    }
  },
);

// ---- #232: installable dashboard (manifest, install tags, icons)
const unbranded = { title: 'tessera', theme: 'dark', accent: 'teal', brand: '' };
const branded = { title: 'Water plant', accent: '#ff8800', shortName: 'Plant', brand: 'abcd1234' };

test('manifest: an unbranded dashboard gets the Tessera defaults (exact shape)', () => {
  assert.deepEqual(buildManifest(unbranded, { nodeRoot: '', p: 'tessera' }), {
    id: '/tessera/',
    name: 'tessera',
    short_name: 'tessera',
    start_url: './',
    scope: './',
    display: 'standalone',
    theme_color: '#2dd4bf',
    background_color: '#0a0c0f',
    icons: [
      { src: 'pwa/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: 'pwa/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: 'pwa/icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: 'pwa/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  });
  // no title: the default name; a long name is cut for the home screen
  assert.equal(buildManifest({}, { nodeRoot: '', p: 't' }).name, 'tessera');
  const long = buildManifest({ title: 'Wastewater treatment plant' }, { nodeRoot: '', p: 't' });
  assert.equal(long.name, 'Wastewater treatment plant');
  assert.equal(long.short_name, 'Wastewater t');
});

test('manifest: branding changes name, short_name and theme_color; nodeRoot scopes the id', () => {
  const a = buildManifest(unbranded, { nodeRoot: '', p: 'tessera' });
  const b = buildManifest(branded, { nodeRoot: '/nr', p: 'plant' });
  assert.equal(b.name, 'Water plant');
  assert.equal(b.short_name, 'Plant');
  assert.equal(b.id, '/nr/plant/');
  assert.equal(b.theme_color, brand.accentRamp('#ff8800').dark.accent);
  assert.notEqual(b.theme_color, a.theme_color);
  assert.equal(b.start_url, './');
  assert.equal(b.scope, './');
  assert.equal(b.display, 'standalone');
  assert.equal(b.background_color, '#0a0c0f');
  // presets follow the dark --accent tokens of ui/src/tokens.css
  const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'src', 'tokens.css'), 'utf8');
  const tokens = { teal: /--accent: (#[0-9a-f]{6})/.exec(css)[1] };
  for (const n of ['blue', 'violet', 'amber'])
    tokens[n] = new RegExp(`\\[data-accent='${n}'\\] \\{\\s*--accent: (#[0-9a-f]{6})`).exec(css)[1];
  for (const [n, hex] of Object.entries(tokens))
    assert.equal(buildManifest({ accent: n }, { nodeRoot: '', p: 't' }).theme_color, hex, n);
  // never the origin root: every dashboard on an origin needs its own identity
  assert.notEqual(a.id, '/');
});

test('manifest: served at /<path>/manifest.webmanifest from the live app, with its headers', () => {
  const rt = load();
  rt.base({ title: 'tessera' });
  const plain = rt.manifest();
  assert.equal(plain.headers['Content-Type'], 'application/manifest+json');
  assert.equal(plain.headers['Cache-Control'], 'no-cache');
  assert.equal(plain.headers['X-Content-Type-Options'], 'nosniff');
  const a = JSON.parse(plain.body);
  assert.equal(a.name, 'tessera');
  assert.equal(a.theme_color, '#2dd4bf');

  rt.base({ title: 'Water plant', shortName: 'Plant', accent: '#ff8800' });
  const b = JSON.parse(rt.manifest().body);
  assert.equal(b.name, 'Water plant');
  assert.equal(b.short_name, 'Plant');
  assert.equal(b.theme_color, brand.accentRamp('#ff8800').dark.accent);
  assert.equal(b.id, '/tessera/');
  assert.notEqual(b.theme_color, a.theme_color);
});

test('manifest: the version is the sha1 of the manifest and follows title, shortName and accent', () => {
  const o = { nodeRoot: '', p: 'tessera' };
  const m = buildManifest(branded, o);
  assert.equal(manifestVersion(m), crypto.createHash('sha1').update(JSON.stringify(m)).digest('hex').slice(0, 8));
  const vs = new Set([
    manifestVersion(m),
    manifestVersion(buildManifest({ ...branded, title: 'Other' }, o)),
    manifestVersion(buildManifest({ ...branded, shortName: 'Pl2' }, o)),
    manifestVersion(buildManifest({ ...branded, accent: '#0088ff' }, o)),
  ]);
  assert.equal(vs.size, 4);
});

test('manifest: withInstallHtml puts the tags before </head> and leaves the rest alone', () => {
  const m = buildManifest(branded, { nodeRoot: '', p: 'tessera' });
  const html = '<html><head><title>x</title></head><body></body></html>';
  assert.equal(
    withInstallHtml(html, m, 'ab12cd34'),
    '<html><head><title>x</title>' +
      '<link rel="manifest" href="manifest.webmanifest?v=ab12cd34" crossorigin="use-credentials" />' +
      '<link rel="apple-touch-icon" href="pwa/icon-192.png" />' +
      `<meta name="theme-color" content="${m.theme_color}" />` +
      '<meta name="apple-mobile-web-app-capable" content="yes" />' +
      '</head><body></body></html>',
  );
  assert.equal(withInstallHtml('<p>no head</p>', m, 'x'), '<p>no head</p>');
});

const PWA = path.join(__dirname, '..', 'ui', 'pwa');
const SIZES = { 'icon-192.png': 192, 'icon-512.png': 512, 'icon-maskable-192.png': 192, 'icon-maskable-512.png': 512 };
const ihdr = (b) => [b.readUInt32BE(16), b.readUInt32BE(20)];

test('icons: four PNGs at the declared sizes, and the manifest declares them with a maskable pair', () => {
  const m = buildManifest(unbranded, { nodeRoot: '', p: 'tessera' });
  for (const [f, n] of Object.entries(SIZES)) {
    const b = fs.readFileSync(path.join(PWA, f));
    assert.equal(b.subarray(1, 4).toString(), 'PNG', f);
    assert.deepEqual(ihdr(b), [n, n], f);
    const icon = m.icons.find((i) => i.src === `pwa/${f}`);
    assert.equal(icon.sizes, `${n}x${n}`, f);
    assert.equal(icon.type, 'image/png', f);
    assert.equal(icon.purpose, f.includes('maskable') ? 'maskable' : 'any', f);
  }
  assert.equal(m.icons.length, 4);
});

test('icons: build-pwa-icons.mjs copies the four PNGs and fails on a wrong size', () => {
  const out = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'pwa-'));
  try {
    execFileSync('node', [path.join(__dirname, '..', 'ui', 'scripts', 'build-pwa-icons.mjs'), out]);
    assert.deepEqual(fs.readdirSync(out).sort(), Object.keys(SIZES).sort());
    for (const f of Object.keys(SIZES))
      assert.deepEqual(fs.readFileSync(path.join(out, f)), fs.readFileSync(path.join(PWA, f)), f);
    assert.throws(() =>
      execFileSync('node', [path.join(__dirname, '..', 'ui', 'scripts', 'build-pwa-icons.mjs')], { stdio: 'pipe' }),
    );
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test(
  'icons: the hub serves them as image/png at /<path>/pwa/<file> (needs `npm run build`)',
  { skip: !fs.existsSync(path.join(__dirname, '..', 'dist', 'pwa', 'icon-512.png')) },
  async () => {
    const rt = load();
    rt.base({});
    const get = (url) =>
      new Promise((resolve) => {
        const srv = http.createServer((rq, rs) => {
          rq.originalUrl = url;
          rq.url = url.slice('/tessera'.length);
          rt.page(rq, rs, () => {
            rs.statusCode = 404;
            rs.end();
          });
        });
        srv.listen(0, '127.0.0.1', () =>
          http.get(`http://127.0.0.1:${srv.address().port}${url}`, (res) => {
            const chunks = [];
            res.on('data', (d) => chunks.push(d));
            res.on('end', () =>
              srv.close(() =>
                resolve({ status: res.statusCode, type: res.headers['content-type'], body: Buffer.concat(chunks) }),
              ),
            );
          }),
        );
      });
    for (const [f, n] of Object.entries(SIZES)) {
      const r = await get(`/tessera/pwa/${f}`);
      assert.equal(r.status, 200, f);
      assert.equal(r.type, 'image/png', f);
      assert.deepEqual(ihdr(r.body), [n, n], f);
    }
    // no collision with the editor's icon folder
    assert.equal((await get('/tessera/icons/index.json')).status, 200);
    assert.equal((await get('/tessera/pwa/nope.png')).status, 404);
  },
);

test('the accent for paper is the one of the light theme (#315)', () => {
  const { paperAccent } = require('../nodes/lib/brand');
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../ui/src/tokens.css'), 'utf8');
  const accents = [...css.matchAll(/--accent: (#[0-9a-f]{6});/g)].map((m) => m[1]);
  for (const preset of ['teal', 'blue', 'violet', 'amber'])
    assert.ok(accents.includes(paperAccent(preset)), `${preset}: ${paperAccent(preset)}`);
  assert.equal(paperAccent('#0000aa'), '#0000aa');
  assert.notEqual(paperAccent('#ffee00'), '#ffee00'); // darkened until it reads on white
});
