'use strict';
// Offline shell (#233): the service worker's request→strategy logic and cache naming (nodes/lib/sw.js is browser
// code, loadable here because it only registers listeners inside a worker), the build stamp, the /<path>/sw.js route
// and the registration guard.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const sw = require('../nodes/lib/sw.js');
const { shellBuild, stampSw, shellEntry, entryReader } = require('../nodes/lib/shell');
const os = require('node:os');

const SCOPE = 'https://plant.example:1880/tessera/';
const ASSETS = ['assets/index-BmEEOHTa.js', 'assets/index-DL4tYL-K.css'];
const r = (url, method = 'GET') => sw.route(method, url, SCOPE, ASSETS);

test('route: the app page is network-first, whatever the query', () => {
  for (const u of ['', 'index.html', '?edit', '?kiosk=1', 'index.html?edit=1#/p'])
    assert.equal(r(SCOPE + u), 'network-first', u);
});

test('route: entry assets are cache-first; manifest and icons are network-first', () => {
  assert.equal(r(SCOPE + 'assets/index-BmEEOHTa.js'), 'cache-first');
  assert.equal(r(SCOPE + 'assets/index-DL4tYL-K.css'), 'cache-first');
  assert.equal(r(SCOPE + 'assets/index-BmEEOHTa.js?x=1'), 'cache-first');
  assert.equal(r(SCOPE + 'manifest.webmanifest?v=ab12cd34'), 'network-first');
  assert.equal(r(SCOPE + 'pwa/icon-192.png'), 'network-first');
});

test('route: everything else is never intercepted (data, other shell-adjacent files, non-GET, cross-origin, other scope)', () => {
  for (const u of [
    'catalog.json',
    'brand.css?v=ab12cd34',
    'media/logo.png',
    'symbols/index.json',
    'symbols/core/pump.svg',
    'ext/knob/index.js',
    'icons/gauge.svg',
    'ws',
    'assets/Gauge-X1.js', // a lazy widget chunk: not in the stamped list
    'assets/index-Other.js',
    'synoptic/abc.json',
    'sw.js',
    'pwa/', // not a file
    'pwa/../catalog.json',
    'assets/', // not a file
  ])
    assert.equal(r(SCOPE + u), null, u);
  assert.equal(r(SCOPE, 'POST'), null);
  assert.equal(r(SCOPE + 'assets/index-X.js', 'PUT'), null);
  assert.equal(r('https://cdn.example/tessera/assets/index-X.js'), null, 'cross-origin');
  assert.equal(r('https://plant.example:1880/other/'), null, 'another dashboard / path');
  assert.equal(r('https://plant.example:1880/tessera-x/assets/a.js'), null, 'prefix is not scope');
  assert.equal(r('wss://plant.example:1880/tessera/ws'), null);
});

test('cache names: tessera-shell-<build>; activation drops every other tessera-shell-* cache and nothing else', () => {
  assert.equal(sw.cacheName('ab12cd34'), 'tessera-shell-ab12cd34');
  const names = ['tessera-shell-old1', 'tessera-shell-ab12cd34', 'tessera-shell-', 'workbox-x', 'tessera-data'];
  assert.deepEqual(sw.staleCaches(names, 'ab12cd34'), ['tessera-shell-old1', 'tessera-shell-']);
  assert.deepEqual(sw.staleCaches([], 'ab12cd34'), []);
});

test('precache list: the manifest, the four icons and the entry JS/CSS (and what the index preloads); nothing else', () => {
  const html = fs.existsSync(path.join(__dirname, '..', 'dist', 'index.html'))
    ? fs.readFileSync(path.join(__dirname, '..', 'dist', 'index.html'), 'utf8')
    : '<script type="module" crossorigin src="./assets/index-A1.js"></script><link rel="stylesheet" crossorigin href="./assets/index-B2.css">';
  const assets = sw.assetPaths(
    html + '<link rel="modulepreload" href="./assets/shared-X.js"><link href="./brand.css">',
  );
  assert.ok(assets.some((u) => /^assets\/index-[\w-]+\.js$/.test(u)));
  assert.ok(assets.some((u) => /^assets\/index-[\w-]+\.css$/.test(u)));
  assert.ok(assets.includes('assets/shared-X.js'), 'what the index preloads is up front too');
  assert.ok(!assets.includes('brand.css'), 'no brand sheet (or data) in the shell');
  assert.deepEqual(assets, [...new Set(assets)]);
  assert.deepEqual(sw.assetPaths('<html></html>'), []);
  const list = sw.shellPaths(assets);
  assert.equal(list.length, assets.length + 5);
  assert.ok(list.includes('manifest.webmanifest'));
  for (const f of ['icon-192', 'icon-512', 'icon-maskable-192', 'icon-maskable-512'])
    assert.ok(list.includes(`pwa/${f}.png`), f);
});

test('build stamp: a short hash of the index (a rebuild changes it); the worker gets it and the entry assets once', () => {
  const html = (n) =>
    `<script src="./assets/index-${n}.js"></script><link rel="stylesheet" href="./assets/index-${n}.css">`;
  const a = shellBuild(html('A'));
  assert.match(a, /^[0-9a-f]{8}$/);
  assert.equal(a, shellBuild(html('A')));
  assert.notEqual(a, shellBuild(html('B')));
  const src = fs.readFileSync(path.join(__dirname, '..', 'nodes', 'lib', 'sw.js'), 'utf8');
  const out = stampSw(src, html('A'));
  assert.ok(out.includes(`const BUILD = '${a}';`));
  assert.ok(out.includes('const ASSETS = ["assets/index-A.js","assets/index-A.css"];'));
  assert.ok(!out.includes('__BUILD__'));
  assert.notEqual(stampSw(src, html('B')), out);
});

// ---- the hub route
test('hub: /<path>/sw.js is the worker stamped with the build of dist/index.html, with its headers', () => {
  const routes = {};
  const types = {};
  const RED = {
    settings: { httpNodeRoot: '/' },
    httpNode: { use() {}, get: (p, h) => (routes[p] = h) },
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
  require('../nodes/lib/hub')(RED);
  new types['tessera-base']({ id: 'b1', path: 'tessera' });

  const real = fs.readFile;
  let index = '<script src="./assets/index-A.js"></script>';
  fs.readFile = (f, ...a) =>
    String(f).endsWith(path.join('dist', 'index.html')) ? a.pop()(null, index) : real(f, ...a);
  const get = () => {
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
    let nexted = false;
    routes['/tessera/sw.js']({}, res, () => (nexted = true));
    return { res, nexted };
  };
  try {
    const one = get().res;
    assert.equal(one.headers['Content-Type'], 'text/javascript; charset=utf-8');
    assert.equal(one.headers['Cache-Control'], 'no-cache');
    assert.equal(one.headers['X-Content-Type-Options'], 'nosniff');
    assert.ok(one.body.includes(`const BUILD = '${shellBuild(index)}';`));
    assert.equal(get().res.body, one.body, 'same dist, same bytes');
    index = '<script src="./assets/index-B.js"></script>';
    const two = get().res;
    assert.notEqual(two.body, one.body, 'a rebuild gives a byte-different worker');
    assert.ok(two.body.includes(`tessera-shell-`) && two.body.includes(shellBuild(index)));
    // dist/ not built: not found, not a crash
    fs.readFile = (f, ...a) =>
      String(f).endsWith(path.join('dist', 'index.html')) ? a.pop()(new Error('ENOENT')) : real(f, ...a);
    const miss = get();
    assert.equal(miss.nexted, true);
    assert.equal(miss.res.body, undefined);
  } finally {
    fs.readFile = real;
  }
});

// ---- registration
test('registerShell: registers sw.js relative to the page only in a secure context with the API; silent otherwise', async () => {
  const { registerShell } = await import('../ui/src/lib/sw-register.js');
  const calls = [];
  const nav = (fail) => ({
    serviceWorker: {
      register: (url) => (calls.push(url), fail ? Promise.reject(new Error('SecurityError')) : Promise.resolve({})),
    },
  });
  registerShell(nav(), true);
  assert.deepEqual(calls, ['sw.js']);
  calls.length = 0;
  registerShell(nav(), false); // HTTP
  registerShell({}, true); // no API
  registerShell(undefined, true);
  assert.deepEqual(calls, [], 'nothing registered');
  const seen = [];
  process.on('unhandledRejection', (e) => seen.push(e));
  registerShell(nav(true), true); // a refused registration is swallowed
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(seen, []);
});

// ---- networkFirst: the worker's fallback behaviour, with a stubbed cache and fetch
const KEY = SCOPE;
const stubs = (cached, net) => {
  const store = new Map(cached ? [[KEY, cached]] : []);
  const waits = [];
  return {
    store,
    waits,
    e: { request: { url: KEY }, waitUntil: (p) => waits.push(p) },
    cache: {
      match: async (k) => store.get(k),
      put: async (k, res) => void store.set(k, res),
    },
    fetch: async () => net(),
  };
};
const run = async (cached, net, wait = 20) => {
  const s = stubs(cached, net);
  const res = await sw.networkFirst(s.e, KEY, s.cache, s.fetch, wait);
  await Promise.all(s.waits);
  return { res, s };
};
const page = (status, body) => new Response(body, { status });
const later = (ms, res) => new Promise((ok) => setTimeout(ok, ms, res));

test('networkFirst: a 2xx is served and stored for next time', async () => {
  const { res, s } = await run(page(200, 'old'), () => page(200, 'fresh'));
  assert.equal(await res.text(), 'fresh');
  assert.equal(await s.store.get(KEY).text(), 'fresh');
});

test('networkFirst: a 5xx, a 404 or a network error with a cached copy serves the copy and keeps it', async () => {
  for (const net of [
    () => page(502, 'bad gateway'),
    () => page(404, 'nope'),
    () => Promise.reject(new Error('down')),
  ]) {
    const old = page(200, 'old');
    const { res, s } = await run(old, net);
    assert.equal(await res.text(), 'old');
    assert.equal(s.store.get(KEY), old, 'the stored copy is untouched');
  }
});

test('networkFirst: another 4xx (403) are the network answer, not the cache', async () => {
  const { res } = await run(page(200, 'old'), () => page(403, 'denied'));
  assert.equal(res.status, 403);
});

test('networkFirst: no cached copy passes the network result through (404 stays 404, error is Response.error)', async () => {
  const miss = await run(undefined, () => page(404, 'nope'));
  assert.equal(miss.res.status, 404);
  assert.equal(miss.s.store.size, 0, 'a 404 is never stored');
  const bad = await run(undefined, () => page(502, 'bad gateway'));
  assert.equal(bad.res.status, 502);
  const err = await run(undefined, () => Promise.reject(new Error('down')));
  assert.equal(err.res.type, 'error');
});

test('networkFirst: a slow network with a cached copy serves the copy after the timeout; a late 2xx still updates the cache', async () => {
  const t0 = Date.now();
  const { res, s } = await run(page(200, 'old'), () => later(80, page(200, 'late')), 20);
  assert.equal(await res.text(), 'old');
  assert.ok(Date.now() - t0 >= 75, 'run() waited for the late fetch via waitUntil');
  assert.equal(await s.store.get(KEY).text(), 'late');
});

test('networkFirst: a slow network without a cached copy is waited for', async () => {
  const { res } = await run(undefined, () => later(60, page(200, 'slow')), 20);
  assert.equal(await res.text(), 'slow');
});

// ---- #235: the entry chunk the server advertises in `init.server.entry`
const PAGE = (head) => `<!doctype html><html><head>${head}</head><body></body></html>`;
const ENTRY = '<script type="module" crossorigin src="./assets/index-BwfuzPdX.js"></script>';

test('shellEntry: the src of the module script, without the ./', () => {
  assert.equal(shellEntry(PAGE(ENTRY)), 'assets/index-BwfuzPdX.js');
  // attribute order does not matter
  assert.equal(shellEntry(PAGE('<script src="./assets/i-1.js" type="module"></script>')), 'assets/i-1.js');
});

test('shellEntry: modulepreload, stylesheets and a classic script are not the entry; no module script is undefined', () => {
  const others =
    '<link rel="modulepreload" crossorigin href="./assets/chunk-A.js">' +
    '<link rel="stylesheet" href="./assets/index-X.css">' +
    '<script src="./assets/classic.js"></script>';
  assert.equal(shellEntry(PAGE(others + ENTRY)), 'assets/index-BwfuzPdX.js');
  assert.equal(shellEntry(PAGE(others)), undefined);
  assert.equal(shellEntry(''), undefined);
});

test('entryReader: reads on change (size or mtime), undefined when the file is missing or has no entry', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-entry-'));
  try {
    const file = path.join(dir, 'index.html');
    const read = entryReader(file);
    assert.equal(read(), undefined, 'missing file');
    const page = (n) => PAGE(`<script type="module" src="./assets/index-${n}.js"></script>`);
    fs.writeFileSync(file, page('AAAA'));
    assert.equal(read(), 'assets/index-AAAA.js');
    // same size, newer mtime: still noticed
    fs.writeFileSync(file, page('BBBB'));
    const t = new Date(Date.now() + 5000);
    fs.utimesSync(file, t, t);
    assert.equal(read(), 'assets/index-BBBB.js');
    // different size
    fs.writeFileSync(file, page('CCCCCC'));
    assert.equal(read(), 'assets/index-CCCCCC.js');
    // unchanged file is served from the cache: no re-read
    const orig = fs.readFileSync;
    let reads = 0;
    fs.readFileSync = (...a) => (reads++, orig(...a));
    try {
      assert.equal(read(), 'assets/index-CCCCCC.js');
      assert.equal(reads, 0);
    } finally {
      fs.readFileSync = orig;
    }
    fs.writeFileSync(file, PAGE(''));
    assert.equal(read(), undefined, 'no entry');
    fs.unlinkSync(file);
    assert.equal(read(), undefined, 'removed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
