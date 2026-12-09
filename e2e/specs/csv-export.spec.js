// #250 (design note on #90): CSV export from the table, end to end in a browser — the shared lazy helper, the
// header button, the file it saves and the `export` event it sends. Fixture: e2e/fixtures/csv-export.flow.json
// (page "CSV": one table with the default `exportable`, one with it off, both fed four batches whose cells hold
// a comma, a quote and a line break).
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');

const cell = (page, id) => page.locator(`[data-cell="e2e_csv_${id}"]`);
const exportBtn = (page) => page.getByRole('button', { name: 'Export as CSV' });

// The table exports display text, so the thousands separator must be predictable: en-US pins it.
test.use({ locale: 'en-US', viewport: { width: 1400, height: 900 } });

// What the four fixture rows become: header, then B-2, B-10, B-1 (no qty) and B-3 (a field with a line break).
const EXPECTED = 'Batch,Qty,Note\r\nB-2,"1,200",plain\r\nB-10,85.25,"a,b"\r\nB-1,,"say ""hi"""\r\nB-3,7,"two\nlines"';

test('the table downloads what it shows — BOM, comma dialect, quoted fields — and tells the flow', async ({ page }) => {
  const frames = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => frames.push(String(f.payload))));
  await page.goto('/tessera/#/csv');
  await expect(cell(page, 'table')).toContainText('1,200');
  await expect(cell(page, 'off')).toContainText('85.25');
  // on by default on one table, off on the other
  await expect(exportBtn(page)).toHaveCount(1);
  await expect(cell(page, 'off').getByRole('button', { name: 'Export as CSV' })).toHaveCount(0);
  // 44 × 44 px hit area for gloved fingers
  const box = await exportBtn(page).boundingBox();
  expect([Math.round(box.width), Math.round(box.height)]).toEqual([44, 44]);

  const [download] = await Promise.all([page.waitForEvent('download'), exportBtn(page).click()]);
  expect(download.suggestedFilename()).toMatch(/^tessera-table-\d{8}-\d{6}\.csv$/);
  const bytes = fs.readFileSync(await download.path());
  expect(bytes.subarray(0, 3).toString('hex'), 'UTF-8 BOM so Excel opens accents').toBe('efbbbf');
  expect(bytes.subarray(3).toString('utf8')).toBe(EXPECTED);

  // the flow hears about it on the widget's wire; the payload is built by the server
  await expect.poll(() => frames.filter((f) => f.includes('"event":"export"')).length).toBe(1);
  const frame = frames.find((f) => f.includes('"event":"export"'));
  expect(JSON.parse(frame)).toEqual({ t: 'event', id: 'e2e_csv_table', event: 'export', value: { count: 4 } });
});

test('no button in the builder: ?edit hides the affordance', async ({ page }) => {
  await page.goto('/tessera/?edit=1#/csv');
  await expect(page.locator('.skel')).toHaveCount(0);
  await expect(cell(page, 'table')).toContainText('B-10');
  await expect(exportBtn(page)).toHaveCount(0);
});

test('a double click exports once: two downloads and two events would log the export twice', async ({ page }) => {
  // Hold the chunk back so the second click lands while the first export is still waiting for it.
  await page.route('**/csv-export-*.js', async (route) => {
    await new Promise((r) => setTimeout(r, 400));
    await route.continue();
  });
  const frames = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => frames.push(String(f.payload))));
  const downloads = [];
  page.on('download', (d) => downloads.push(d));

  await page.goto('/tessera/#/csv');
  await expect(cell(page, 'table')).toContainText('1,200');
  await exportBtn(page).dblclick();

  // Both clicks share the same in-flight import, so both handlers resume in the same microtask batch:
  // with the guard broken the second download and the second frame are already there when the first is.
  const sent = () => frames.filter((f) => f.includes('"event":"export"')).length;
  await expect.poll(sent).toBe(1);
  await expect.poll(() => downloads.length).toBe(1);
  expect(sent()).toBe(1);
});

test('a failed helper load says so and offers the reload, instead of failing silently', async ({ page }) => {
  // The chunk is a separate file: a flaky plant network or a server upgrade can leave it unfetched.
  await page.route('**/csv-export-*.js', (route) => route.abort());
  const downloads = [];
  page.on('download', (d) => downloads.push(d));

  await page.goto('/tessera/#/csv');
  await expect(cell(page, 'table')).toContainText('1,200');
  await exportBtn(page).click();

  // no file, no event, and a visible way out (the browser caches the failed module load)
  const reload = page.getByRole('button', { name: 'Export failed — reload the page' });
  await expect(reload).toHaveCount(1);
  expect(downloads.length).toBe(0);
  expect(await reload.boundingBox()).toMatchObject({ width: 44, height: 44 });

  // the hint works: the reloaded page has the export button back and can export
  await page.unroute('**/csv-export-*.js');
  await Promise.all([page.waitForEvent('load'), reload.click()]);
  await expect(exportBtn(page)).toHaveCount(1);
});

test('kiosk: the export click does not consume the fullscreen gesture', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US' });
  // the Fullscreen API as a spy (headless Chromium may refuse it): window.__fs lists the calls
  await page.addInitScript(() => {
    window.__fs = [];
    const set = (el) => {
      Object.defineProperty(document, 'fullscreenElement', { value: el, configurable: true });
      document.dispatchEvent(new Event('fullscreenchange'));
    };
    Object.defineProperty(document, 'fullscreenEnabled', { value: true, configurable: true });
    Element.prototype.requestFullscreen = function () {
      window.__fs.push(`enter:${this.tagName}`);
      set(this);
      return Promise.resolve();
    };
    document.exitFullscreen = () => {
      window.__fs.push('exit');
      set(null);
      return Promise.resolve();
    };
  });
  await page.goto('/tessera/?kiosk#/csv');
  await expect(cell(page, 'table')).toContainText('1,200');

  const [download] = await Promise.all([page.waitForEvent('download'), exportBtn(page).click()]);
  expect(download.suggestedFilename()).toMatch(/^tessera-table-\d{8}-\d{6}\.csv$/);
  expect(await page.evaluate(() => window.__fs), 'data-fs: the button decides for itself').toEqual([]);

  // control: a click on the page body is still the gesture
  await page.locator('main').click({ position: { x: 5, y: 5 } });
  expect(await page.evaluate(() => window.__fs)).toEqual(['enter:HTML']);
  await page.close();
});

test('an error after the helper loaded is not a load failure: no reload promised, nothing reported (#251 review)', async ({
  page,
}) => {
  // a helper whose `download` throws: the chunk is fetched fine, so a reload would change nothing
  await page.route('**/csv-export-*.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: 'export const filename = () => "x.csv"; export const download = () => { throw new Error("boom"); };',
    }),
  );
  const frames = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => frames.push(String(f.payload))));
  const downloads = [];
  page.on('download', (d) => downloads.push(d));

  await page.goto('/tessera/#/csv');
  await expect(cell(page, 'table')).toContainText('1,200');
  await exportBtn(page).click();

  await expect(page.getByRole('button', { name: 'Export failed — try again' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Export failed — reload the page' })).toHaveCount(0);
  expect(downloads.length).toBe(0);
  expect(frames.filter((f) => f.includes('"event":"export"'))).toEqual([]);
});
