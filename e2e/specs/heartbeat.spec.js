// #243: the pill leaves Live when the network drops without closing the socket (half-open TCP: the browser fires no
// `close`). `routeWebSocket` stops forwarding server → browser frames after the `init` and never closes the socket;
// the `init` of that first socket is rewritten to `hb: 300` so the watchdog (3 × hb) takes ~1 s instead of 15.
// The hub's ping/terminate is covered by test/heartbeat.test.js (Playwright's server leg answers pings). Pages and
// flow: e2e/fixtures/per-page.flow.json (`GET /e2e/pp/<a|b>/<value>` sets a text).
const { test, expect } = require('@playwright/test');

const cell = (page, id) => page.locator(`[data-cell="${id}"]`);
const set = async (request, which, value) => expect((await request.get(`/e2e/pp/${which}/${value}`)).ok()).toBe(true);
const pill = (page) => page.getByText('Reconnecting', { exact: true }).first();

/** The pill shows Reconnecting for only ~300 ms (the first retry is quick), less than Playwright's polling gaps: record it in the page. */
const watchPill = (page) =>
  page.addInitScript(() => {
    window.__sawReconnecting = false;
    new MutationObserver(() => {
      if (document.body?.textContent.includes('Reconnecting')) window.__sawReconnecting = true;
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
const sawReconnecting = (page) => page.waitForFunction(() => window.__sawReconnecting, null, { timeout: 4000 });

/** The first socket gets `hb` and goes deaf after its `init` (`stall` it by hand); later ones pass through untouched. */
async function stallable(page, hb) {
  const log = { opened: [], hb: [], stalled: false };
  await page.routeWebSocket(/\/tessera\/ws(\?.*)?$/, (ws) => {
    log.opened.push(ws.url());
    const first = log.opened.length === 1;
    const server = ws.connectToServer();
    if (first) log.firstServer = server;
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => {
      if (first && log.stalled) return; // the network is gone: nothing arrives, nothing closes
      const msg = JSON.parse(m);
      if (msg.t === 'init') {
        log.hb.push(msg.hb);
        if (first && hb) msg.hb = hb;
      }
      ws.send(JSON.stringify(msg));
    });
  });
  return log;
}

test('the hub announces its beat in init (hb 5000) and a healthy socket stays Live', async ({ page }) => {
  const log = await stallable(page);
  await page.goto('/tessera/#/perpage-a');
  await expect(page.getByText('Live', { exact: true }).first()).toBeVisible();
  expect(log.hb[0]).toBe(5000);
});

test('a socket that goes silent without closing: Reconnecting within seconds, then Live again with the current value', async ({
  page,
  request,
}) => {
  await set(request, 'a', 'a-1');
  const log = await stallable(page, 300);
  await watchPill(page);
  await page.goto('/tessera/#/perpage-a');
  await expect(cell(page, 'e2e_pp_a_text')).toContainText('a-1');
  await expect(pill(page)).toBeHidden();
  expect(log.opened).toHaveLength(1);

  log.stalled = true;
  await set(request, 'a', 'a-2'); // never reaches the stalled socket
  await sawReconnecting(page); // the pill leaves Live after 3 × hb of silence
  // the watchdog drops the socket and reconnects (the first connect attempt is quick); the new one is not stalled
  await expect.poll(() => log.opened.length).toBe(2);
  await expect(cell(page, 'e2e_pp_a_text')).toContainText('a-2');
  await expect(pill(page)).toBeHidden();
  expect(new URL(log.opened[1]).searchParams.get('page'), 'the page the screen is on (#204)').toBe('perpage-a');
  await page.waitForTimeout(1500);
  expect(log.opened, 'one reconnect, not a loop: the new socket is not watched with the short hb').toHaveLength(2);
});

test('the builder (?edit) watches too', async ({ page }) => {
  const log = await stallable(page, 300);
  await page.goto('/tessera/?edit=1');
  await expect.poll(() => log.hb.length).toBe(1);
  log.stalled = true;
  // the builder shows no pill: the proof is the reconnect
  await expect.poll(() => log.opened.length, { timeout: 4000 }).toBe(2);
});

test('the stalled socket closing late (the half-open TCP finally times out) starts no second reconnect chain', async ({
  page,
}) => {
  const log = await stallable(page, 300);
  await page.goto('/tessera/#/perpage-a');
  await expect.poll(() => log.hb.length).toBe(1);
  log.stalled = true;
  await expect.poll(() => log.opened.length, { timeout: 4000 }).toBe(2); // the watchdog detached the first socket and reconnected
  await expect(pill(page)).toBeHidden(); // the second one is live
  log.firstServer.close(); // minutes later in real life: the dead connection finally reports `close`
  await page.waitForTimeout(1500);
  expect(log.opened, 'exactly one reconnect').toHaveLength(2);
  await expect(pill(page)).toBeHidden();
});
