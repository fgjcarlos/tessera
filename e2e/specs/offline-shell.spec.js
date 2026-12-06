// #233: the shell-only service worker. 127.0.0.1 is a secure context, so the built app registers it. Each test has its own
// browser context, so the worker (and its cache) dies with the test and never reaches another spec.
const { test, expect } = require('@playwright/test');

const live = (page) => page.getByRole('complementary').getByText('Live', { exact: true });

// Opens the dashboard and waits until the worker is installed, active and controlling the page.
async function openControlled(page) {
  await page.goto('/tessera/');
  await expect(live(page)).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
}

// { cacheName: [pathname, ...] } of every cache of the origin.
const cacheContents = (page) =>
  page.evaluate(async () => {
    const out = {};
    for (const n of await caches.keys())
      out[n] = (await (await caches.open(n)).keys()).map((r) => new URL(r.url).pathname);
    return out;
  });

test('the worker is served stamped, uncached and as JavaScript', async ({ request }) => {
  const res = await request.get('/tessera/sw.js');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toMatch(/^text\/javascript/);
  expect(res.headers()['cache-control']).toBe('no-cache');
  expect(await res.text()).toMatch(/const BUILD = '[0-9a-f]{8}';/);
});

test('server unreachable: a cold open paints the shell with Reconnecting, and it recovers by itself', async ({
  page,
  context,
}) => {
  await openControlled(page);
  // an open page also loads lazy widget chunks, the catalog and the brand sheet: none of them may be stored (S8)
  const caches = await cacheContents(page);
  const names = Object.keys(caches);
  expect(names).toHaveLength(1);
  expect(names[0]).toMatch(/^tessera-shell-[0-9a-f]{8}$/);
  const shell = /^\/tessera\/(|assets\/[\w.-]+\.(js|css)|manifest\.webmanifest|pwa\/icon-(maskable-)?(192|512)\.png)$/;
  for (const p of caches[names[0]]) expect(p, p).toMatch(shell);
  expect(caches[names[0]]).toEqual(
    expect.arrayContaining(['/tessera/', '/tessera/manifest.webmanifest', '/tessera/pwa/icon-192.png']),
  );
  expect(caches[names[0]].some((p) => p.startsWith('/tessera/assets/index-') && p.endsWith('.js'))).toBe(true);

  await context.setOffline(true);
  await page.reload(); // a browser error page here would have no pill
  // no `init` yet, so no pages: the header's compact pill (dot, label hidden) is the shell's status
  await expect(page.locator('header').getByText('Reconnecting', { exact: true })).toBeAttached();
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  await context.setOffline(false); // the reconnect loop retries every 5 s at most
  await expect(live(page)).toBeVisible({ timeout: 20_000 });
});

test('an online open gets the fresh page, not the cached one', async ({ page }) => {
  await openControlled(page);
  const served = await page.evaluate(() => fetch('./', { cache: 'no-store' }).then((r) => r.text()));
  const server = await page.request.get('/tessera/');
  expect(served).toBe(await server.text());
});

test('an insecure context registers nothing and logs nothing', async ({ page }) => {
  const logs = [];
  page.on('pageerror', (e) => logs.push(e.message));
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && logs.push(m.text()));
  await page.addInitScript(() => Object.defineProperty(window, 'isSecureContext', { value: false })); // like plain HTTP
  await page.goto('/tessera/');
  await expect(live(page)).toBeVisible();
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistrations().then((r) => r.length))).toBe(0);
  expect(await page.evaluate(() => caches.keys())).toEqual([]);
  expect(logs).toEqual([]);
});

test('server answers 404 (booting) or stalls: a cold open still paints the shell', async ({ page, context }) => {
  await openControlled(page);
  for (const handler of [
    (route) => route.fulfill({ status: 404, body: 'Cannot GET /tessera/' }),
    () => {}, // never answered: the worker's ~3 s wait ends and serves the saved page
  ]) {
    await context.route('**/tessera/', handler);
    await page.reload();
    await expect(page.locator('header')).toBeAttached();
    await context.unroute('**/tessera/', handler);
  }
});
