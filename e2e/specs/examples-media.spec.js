// #81: the "Media & forms" page of examples/tessera-demo.json (form, image, camera, embed) works
// in a fresh Node-RED, offline: what it shows is served by the example flow itself.
const { test, expect } = require('@playwright/test');
const WebSocket = require('ws');

const cell = (page, id) => page.locator(`[data-cell="${id}"]`);

// What the flow's debug node "submitted batch" receives, read from the editor's comms socket.
function debugMessages() {
  const sock = new WebSocket(`${process.env.E2E_BASE_URL.replace(/^http/, 'ws')}/comms`);
  const got = [];
  sock.on('open', () => sock.send(JSON.stringify({ subscribe: 'debug' })));
  sock.on('message', (raw) => {
    for (const m of JSON.parse(raw)) if (m.topic === 'debug' && m.data?.id === 'm_dbg_form') got.push(m.data.msg);
  });
  return { got, close: () => sock.close(), ready: new Promise((r) => sock.once('open', () => setTimeout(r, 300))) };
}

test('form: pre-filled by the flow, Submit reaches the flow', async ({ page }) => {
  const debug = debugMessages();
  await debug.ready;
  try {
    await page.goto('/tessera/#/media');
    const form = cell(page, 'm_form');
    await expect(form.getByLabel('Operator')).toHaveValue('Ana');
    await expect(form.getByLabel('Batch size')).toHaveValue('1200');

    await form.getByLabel('Operator').fill('Luis');
    await form.getByRole('button', { name: 'Start batch' }).click();

    await expect.poll(() => debug.got.join('\n')).toMatch(/"operator":\s*"Luis"/);
    expect(debug.got.join('\n')).toMatch(/"recipe":\s*"R2"/);
  } finally {
    debug.close();
  }
});

test('image: the picture the flow built shows', async ({ page }) => {
  await page.goto('/tessera/#/media');
  const img = cell(page, 'm_image').locator('img');
  await expect(img).toHaveAttribute('src', /^data:image\/svg\+xml;base64,/);
  await expect.poll(() => img.evaluate((i) => i.naturalWidth)).toBeGreaterThan(0);
});

test('camera: the stream served by the flow is live', async ({ page }) => {
  await page.goto('/tessera/#/media');
  await expect(cell(page, 'm_camera')).toContainText('Live');
  const img = cell(page, 'm_camera').locator('img');
  await expect.poll(() => img.evaluate((i) => i.naturalWidth)).toBeGreaterThan(0);
});

test('embed: loads the page Node-RED serves', async ({ page }) => {
  await page.goto('/tessera/#/media');
  const frame = cell(page, 'm_embed').frameLocator('iframe');
  await expect(frame.getByRole('heading', { name: 'Shift report' })).toBeVisible();
  // scripts run in the sandbox: the clock ticks
  await expect(frame.locator('#c')).toHaveText(/\d\d:\d\d:\d\d/);
});

// #139: the embedded report follows the dashboard theme (the Embed widget posts it to the frame).
test('embed: the report follows the dashboard theme, also when it changes', async ({ page }) => {
  await page.addInitScript(() => window === window.top && localStorage.setItem('tessera.theme', 'dark'));
  await page.goto('/tessera/#/media');
  const body = cell(page, 'm_embed').frameLocator('iframe').locator('body');
  const bg = () => body.evaluate((b) => getComputedStyle(b).backgroundColor);
  await expect.poll(bg).toBe('rgb(18, 21, 25)'); // --surface, dark
  await page.getByRole('button', { name: 'Toggle theme' }).click();
  await expect.poll(bg).toBe('rgb(255, 255, 255)'); // --surface, light
});

test('no widget of the page shows an error or a skeleton', async ({ page }) => {
  await page.goto('/tessera/#/media');
  await expect(page.locator('[data-cell]')).toHaveCount(4);
  await expect(page.locator('.skel')).toHaveCount(0);
});
