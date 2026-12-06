'use strict';
// Offline shell (#233): a service worker that caches the app shell only (the page, its entry JS/CSS, the manifest and
// the icons) so a cold open with the server down still paints the app, whose reconnect loop shows "Reconnecting".
// It never caches data and never touches anything else: see route(). Browser code, served by the hub at /<path>/sw.js
// with the build id stamped in (nodes/lib/shell.js); Node only loads it to test the pure functions below.
const PREFIX = 'tessera-shell-';
const BUILD = '__BUILD__';
const ASSETS = []; // the entry JS/CSS of the index (relative paths), stamped with BUILD
const ICONS = ['icon-192', 'icon-512', 'icon-maskable-192', 'icon-maskable-512'].map((n) => `pwa/${n}.png`);

const cacheName = (build = BUILD) => PREFIX + build;
/** The shell caches of other builds: activation deletes them (and only them). */
const staleCaches = (names, build = BUILD) => names.filter((n) => n.startsWith(PREFIX) && n !== cacheName(build));

/**
 * How a request is answered: 'network-first' (the page, manifest, icons), 'cache-first' (the entry's content-hashed
 * assets, the stamped list only: a lazy chunk is not ours) or null (no respondWith at all, the browser does its thing).
 * `scope` is the registration scope, e.g. https://host/tessera/.
 */
function route(method, url, scope, assets = ASSETS) {
  if (method !== 'GET') return null;
  const u = new URL(url);
  const s = new URL(scope);
  if (u.origin !== s.origin || !u.pathname.startsWith(s.pathname)) return null;
  const rel = u.pathname.slice(s.pathname.length);
  if (rel === '' || rel === 'index.html' || rel === 'manifest.webmanifest' || ICONS.includes(rel))
    return 'network-first';
  return assets.includes(rel) ? 'cache-first' : null;
}

/** Cache key: the URL without query or hash, and the page (index.html or the scope) under the scope itself. */
function keyOf(url, scope) {
  const u = new URL(url);
  return u.pathname === new URL(scope).pathname + 'index.html' ? scope : u.origin + u.pathname;
}

/** The ./assets/*.js|css an index.html loads up front (what the hub stamps into ASSETS). */
const assetPaths = (html) => [
  ...new Set([...html.matchAll(/(?:src|href)="\.\/(assets\/[\w.-]+\.(?:js|css))"/g)].map((m) => m[1])),
];

/** What install stores, relative to the scope: the manifest, the icons and the entry assets. */
const shellPaths = (assets = ASSETS) => ['manifest.webmanifest', ...ICONS, ...assets];

// How long a cached copy waits for the network before it is served instead (a blackholed host would otherwise hold
// the cold open for the browser's connection timeout). Without a copy there is nothing to serve: the network is awaited.
const NETWORK_WAIT = 3000;

/**
 * network-first: a fresh 2xx is kept for next time (even when it arrives after the timeout). On a network error, a 5xx
 * (a proxy answers 502 when Node-RED is down), a 404 (the hub's routes are not up yet while Node-RED boots) or a
 * network slower than `wait`, the stored copy is served, if there is one.
 */
async function networkFirst(e, k, cache, fetchFn, wait = NETWORK_WAIT) {
  let saved;
  const fresh = fetchFn(e.request).then(
    (res) => {
      if (res.ok) saved = cache.put(k, res.clone());
      return res;
    },
    () => null,
  );
  e.waitUntil(fresh.then(() => saved)); // registered now: the event may be over by the time a slow answer lands
  const cached = await cache.match(k);
  const res = await (cached ? Promise.race([fresh, new Promise((r) => setTimeout(r, wait, null))]) : fresh);
  if (res && res.status < 500 && res.status !== 404) return res;
  return cached || res || Response.error();
}

if (typeof module !== 'undefined') {
  module.exports = { cacheName, staleCaches, route, keyOf, assetPaths, shellPaths, networkFirst };
} else {
  const scope = () => self.registration.scope;

  const precache = async () => {
    const root = scope();
    const page = await fetch(root, { cache: 'no-cache' });
    if (!page.ok) throw new Error(`shell: ${page.status}`);
    const cache = await caches.open(cacheName());
    await cache.put(root, page);
    await Promise.all(
      shellPaths().map(async (p) => {
        const res = await fetch(new URL(p, root), { cache: 'no-cache' });
        if (!res.ok) throw new Error(`shell: ${p} ${res.status}`); // a failed install is retried by the browser
        await cache.put(keyOf(res.url, root), res);
      }),
    );
  };

  const netFirst = async (e, k) => networkFirst(e, k, await caches.open(cacheName()), fetch);
  const cacheFirst = async (e, k) => (await (await caches.open(cacheName())).match(k)) || fetch(e.request);

  self.addEventListener('install', (e) => e.waitUntil(precache().then(() => self.skipWaiting())));
  self.addEventListener('activate', (e) =>
    e.waitUntil(
      caches
        .keys()
        .then((names) => Promise.all(staleCaches(names).map((n) => caches.delete(n))))
        .then(() => self.clients.claim()),
    ),
  );
  self.addEventListener('fetch', (e) => {
    const how = route(e.request.method, e.request.url, scope());
    if (how) e.respondWith((how === 'cache-first' ? cacheFirst : netFirst)(e, keyOf(e.request.url, scope())));
  });
}
