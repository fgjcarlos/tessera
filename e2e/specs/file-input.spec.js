// #288: the file upload widget, end to end — a valid upload with progress and a confirmation (the file is on the disk of
// Node-RED and the flow got { path, size, type, name } and _client), a refused type, a content that does not match its
// extension, a file over the limit, and a request without a token.
// Fixture: e2e/fixtures/file-input.flow.json (page "File input": a file input with the default extensions, max size
// 0.05 MB and folder e2e-uploads/input under the userDir; GET /e2e/file/last tells what the flow received).
// The flow's counter only grows: every assertion on it is relative to the value read at the start of the test. The files
// the specs upload are deleted when the test ends.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');

test.use({ viewport: { width: 1200, height: 800 } });

const folder = () => path.join(process.env.E2E_USER_DIR, 'e2e-uploads', 'input');
const saved = () => (fs.existsSync(folder()) ? fs.readdirSync(folder()) : []);
const flow = async (request) => (await request.get('/e2e/file/last')).json();
const tile = (page) => page.locator('[data-cell="e2e_file_input"]');
const status = (page) => tile(page).locator('[id$="-status"]');
const choose = (page, file) => tile(page).locator('input[type="file"]').setInputFiles(file);

let before;
test.beforeEach(async ({ page, request }) => {
  before = { files: saved(), count: (await flow(request)).count };
  await page.goto('/tessera/#/fileinput');
  await expect(tile(page).getByRole('button', { name: 'Choose a file' })).toBeVisible();
});
test.afterEach(() => {
  for (const f of saved()) if (!before.files.includes(f)) fs.unlinkSync(path.join(folder(), f));
});

test('a valid upload shows progress then a confirmation; the file is saved and the flow gets its place', async ({
  page,
  request,
}) => {
  const body = `sku,qty\n${'A1,5\n'.repeat(8000)}`; // 40 KB, under the 51 KB limit of the fixture
  // a slow upload link (10 KB/s), so the bar is seen on its way
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: 10 * 1024,
  });
  await choose(page, { name: 'recipe.csv', mimeType: 'text/csv', buffer: Buffer.from(body) });
  const bar = tile(page).getByRole('progressbar', { name: 'Upload progress' });
  await expect(bar).toBeVisible();
  await expect(tile(page).getByRole('button', { name: 'Choose a file' })).toBeDisabled();
  await expect(tile(page).getByRole('button', { name: 'Cancel' })).toBeVisible();
  const seen = new Set();
  await expect
    .poll(
      async () => {
        const n = await bar.getAttribute('aria-valuenow', { timeout: 500 }).catch(() => null);
        if (n !== null) seen.add(Number(n));
        return [...seen].some((v) => v > 0 && v < 100);
      },
      { timeout: 15000 },
    )
    .toBe(true);
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });

  await expect(tile(page).getByRole('status')).toHaveText('recipe.csv uploaded (39 KB)');
  await expect(bar).toHaveCount(0);
  await expect(tile(page).getByRole('button', { name: 'Upload another' })).toBeEnabled();

  const files = saved().filter((f) => !before.files.includes(f));
  expect(files).toHaveLength(1);
  expect(files[0]).toMatch(/^recipe-[0-9a-f]{8}\.csv$/);
  expect(fs.readFileSync(path.join(folder(), files[0]), 'utf8')).toBe(body);

  await expect.poll(async () => (await flow(request)).count).toBe(before.count + 1);
  const got = await flow(request);
  expect(got.last).toEqual({
    path: path.join(folder(), files[0]),
    size: body.length,
    type: 'text/csv',
    name: 'recipe.csv',
  });
  expect(got.topic).toBe('e2e-upload');
  expect(got.client).toBe(true);
});

test('the keyboard opens the file chooser', async ({ page }) => {
  const button = tile(page).getByRole('button', { name: 'Choose a file' });
  await button.focus();
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Enter');
  expect((await chooser).isMultiple()).toBe(false);
});

test('a type that is not allowed is refused in the browser and nothing is sent or saved', async ({ page, request }) => {
  let posts = 0;
  await page.route('**/tessera/upload', (route) => (posts++, route.continue()));
  await choose(page, { name: 'run.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') });
  await expect(tile(page).getByRole('alert')).toHaveText('Only .csv, .txt, .json, .pdf, .png, .jpg files');
  expect(posts).toBe(0);
  expect(saved()).toEqual(before.files);
  expect((await flow(request)).count).toBe(before.count);
});

test('a content that does not match its extension is refused by the server and deleted', async ({ page, request }) => {
  await choose(page, { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('this is not a png at all') });
  await expect(tile(page).getByRole('alert')).toHaveText('The content of the file is not a valid .png');
  await expect(tile(page).getByRole('button', { name: 'Choose a file' })).toBeEnabled(); // and the operator can try again
  expect(saved()).toEqual(before.files);
  expect((await flow(request)).count).toBe(before.count);
});

test('a file over the limit is refused with its size limit and nothing is saved', async ({ page, request }) => {
  await choose(page, { name: 'big.csv', mimeType: 'text/csv', buffer: Buffer.alloc(100 * 1024, 'a') });
  await expect(tile(page).getByRole('alert')).toHaveText('The file is over 51 KB');
  expect(saved()).toEqual(before.files);
  expect((await flow(request)).count).toBe(before.count);
});

test('a request without a valid token gets 403 and leaves nothing', async ({ request }) => {
  const r = await request.post('/tessera/upload', {
    headers: { 'x-tessera-token': 'not-a-token', 'content-type': 'application/octet-stream' },
    data: Buffer.from('a,b\n'),
  });
  expect(r.status()).toBe(403);
  expect((await r.json()).error).toMatch(/not valid or has expired/);
  expect((await request.get('/tessera/upload')).status()).toBe(404);
  expect(saved()).toEqual(before.files);
  expect((await flow(request)).count).toBe(before.count);
});

test('the status line reads well for a screen reader: the confirmation is polite, the error is an alert', async ({
  page,
}) => {
  await choose(page, { name: 'ok.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(tile(page).getByRole('status')).toContainText('ok.txt uploaded');
  await choose(page, { name: 'big.csv', mimeType: 'text/csv', buffer: Buffer.alloc(100 * 1024, 'a') });
  await expect(status(page).getByRole('alert')).toBeVisible();
  await expect(tile(page).getByRole('status')).toHaveCount(0);
});
