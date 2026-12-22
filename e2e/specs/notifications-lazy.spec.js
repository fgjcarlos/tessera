// Toasts and dialogs are a chunk of their own (ui/src/App.svelte): one that arrives before the chunk is here still shows,
// and a download that failed is tried again with the next one. The messages are added to the real socket's.
const { test, expect } = require('@playwright/test');

const notice = (key, over) =>
  JSON.stringify({ t: 'notify', id: 'e2e_n', key, kind: 'toast', type: 'warning', title: key, timeout: 0, ...over });

/** Opens the dashboard and returns `send(message)`, which adds a server message to its socket. */
async function open(page) {
  let send;
  await page.routeWebSocket(/\/tessera\/ws/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((m) => ws.send(m));
    send = (m) => ws.send(m);
  });
  await page.goto('/tessera/');
  await expect(page.locator('[data-cell]').first()).toBeVisible();
  return (m) => send(m);
}

test('a toast and a dialog show, and the dialog takes the focus', async ({ page }) => {
  const send = await open(page);
  send(notice('Tank low'));
  await expect(page.getByRole('alert').filter({ hasText: 'Tank low' })).toBeVisible();
  send(notice('Stop the pump?', { kind: 'dialog', ok: 'Stop', cancel: 'Cancel' }));
  await expect(page.getByRole('alertdialog', { name: 'Stop the pump?' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeFocused();
});

test('when the chunk could not be downloaded, the next notice brings both', async ({ page }) => {
  let down = true;
  await page.route(/\/assets\/Notifications-.*\.js/, (route) => (down ? route.abort() : route.continue()));
  const send = await open(page);
  const failed = page.waitForEvent('requestfailed', (r) => /Notifications-/.test(r.url()));
  send(notice('First'));
  await failed;
  down = false;
  send(notice('Second'));
  await expect(page.getByRole('alert').filter({ hasText: 'Second' })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'First' })).toBeVisible();
});
