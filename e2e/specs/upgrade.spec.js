// #235: a page whose entry chunk is not the one the server advertises in `init.server.entry` reloads itself,
// once per 10 minutes, never in the builder. `routeWebSocket` rewrites the `init` frames (no Node-RED change); the
// page-level route survives the reload. The service worker is not involved (offline-shell.spec.js).
const { test, expect } = require('@playwright/test');

const STALE = 'assets/index-STALE.js';

/** Counts the `init` frames the server sends (`seen`), rewriting their `server.entry` to `entry` when given. */
async function watchInit(page, entry) {
  const seen = [];
  await page.routeWebSocket(/\/tessera\/ws(\?.*)?$/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => {
      const msg = JSON.parse(m);
      if (msg.t !== 'init') return ws.send(m);
      seen.push(msg.server?.entry);
      if (entry) msg.server = { entry };
      ws.send(JSON.stringify(msg));
    });
  });
  return seen;
}

const loads = (page) => {
  const n = { count: 0 };
  page.on('load', () => n.count++);
  return n;
};
const record = (page) => page.evaluate(() => sessionStorage.getItem('tessera-reload'));

test('a stale entry reloads the page once; the guard stops a second reload', async ({ page }) => {
  const seen = await watchInit(page, STALE);
  const n = loads(page);
  await page.goto('/tessera/');
  await expect.poll(() => n.count, { message: 'the stale page reloads itself' }).toBe(2);
  await expect.poll(() => seen.length, { message: 'the reloaded page connects and gets a stale init again' }).toBe(2);
  expect(Number(await record(page))).toBeGreaterThan(Date.now() - 60_000);
  await page.waitForTimeout(2500); // the reload would have happened by now
  expect(n.count).toBe(2);
});

test('the entry the server sends is the entry of the page it serves: no reload', async ({ page }) => {
  const seen = await watchInit(page);
  const n = loads(page);
  await page.goto('/tessera/');
  await expect.poll(() => seen.length).toBeGreaterThan(0);
  const own = await page.evaluate(() => document.querySelector('script[type="module"][src]').getAttribute('src'));
  expect(seen[0]).toBe(own.replace(/^\.\//, '')); // fails if Vite's tag shape or the chunking changes
  await page.waitForTimeout(1500);
  expect(n.count).toBe(1);
  expect(await record(page)).toBeNull();
});

test('the builder (?edit) never reloads by itself', async ({ page }) => {
  const seen = await watchInit(page, STALE);
  const n = loads(page);
  await page.goto('/tessera/?edit=1');
  await expect.poll(() => seen.length).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  expect(n.count).toBe(1);
  expect(await record(page)).toBeNull();
});
