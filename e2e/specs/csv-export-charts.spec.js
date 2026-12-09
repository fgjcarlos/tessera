// #251 (design note on #90): CSV export from the chart, the bar and the pie, end to end in a browser — the
// header button, the file it saves, the `export` event it sends and the failure states. Fixture:
// e2e/fixtures/csv-export-charts.flow.json (page "CSV charts": one of each with the default `exportable`, one of
// each with it off; fixed data, so the files are the same on every run).
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');

const cell = (page, id) => page.locator(`[data-cell="e2e_csvc_${id}"]`);
const exportBtn = (page, id) => cell(page, id).getByRole('button', { name: 'Export as CSV' });

test.use({ locale: 'en-US', viewport: { width: 1400, height: 1100 } });

// The chart shows the trailing 60 s ending at its newest point (T0 + 60 s): the point 100 s earlier is not in
// the file, the one exactly at the start of the window is. Equal timestamps keep arrival order.
const CHART = [
  'time,series,value',
  '2025-12-09T09:00:00.000Z,Temp,20.5',
  '2025-12-09T09:00:05.000Z,Temp,21.5',
  '2025-12-09T09:00:30.000Z,Setpoint,25',
  '2025-12-09T09:00:30.000Z,Temp,-3', // a plain negative number keeps no stray quote
  '2025-12-09T09:01:00.000Z,Temp,22',
].join('\r\n');
// N labels × M series: a header of the series names, one row per label, a missing value empty
const BAR = 'label,Line 1,Line 2\r\nMon,420,380\r\nTue,465,\r\n"Wed, late",,12.5';
const PIE = 'label,value\r\nChangeover,42\r\nBreakdown,27\r\n"Clean, rinse",18';

const ready = async (page, url = '/tessera/#/csv-charts') => {
  await page.goto(url);
  await expect(cell(page, 'bar')).toContainText('Line 2'); // the legend: the state arrived
  await expect(cell(page, 'pie')).toContainText('Clean, rinse');
  await expect(cell(page, 'chart')).toContainText('Setpoint');
  await expect(cell(page, 'chart').locator('canvas')).toHaveCount(1);
};

const frames = (page) => {
  const out = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => out.push(String(f.payload))));
  return out;
};
const exportFrames = (out) => out.filter((f) => f.includes('"event":"export"')).map((f) => JSON.parse(f));

for (const [id, what, expected, count] of [
  ['chart', 'chart', CHART, 5],
  ['bar', 'bar', BAR, 3],
  ['pie', 'pie', PIE, 3],
]) {
  test(`the ${what} downloads its data — BOM, comma dialect, quoted fields — and tells the flow`, async ({ page }) => {
    const sent = frames(page);
    await ready(page);
    // 44 × 44 px hit area for gloved fingers
    const box = await exportBtn(page, id).boundingBox();
    expect([Math.round(box.width), Math.round(box.height)]).toEqual([44, 44]);

    const [download] = await Promise.all([page.waitForEvent('download'), exportBtn(page, id).click()]);
    expect(download.suggestedFilename()).toMatch(new RegExp(`^tessera-${what}-\\d{8}-\\d{6}\\.csv$`));
    const bytes = fs.readFileSync(await download.path());
    expect(bytes.subarray(0, 3).toString('hex'), 'UTF-8 BOM so Excel opens accents').toBe('efbbbf');
    expect(bytes.subarray(3).toString('utf8')).toBe(expected);

    await expect.poll(() => exportFrames(sent).length).toBe(1);
    expect(exportFrames(sent)[0]).toEqual({ t: 'event', id: `e2e_csvc_${id}`, event: 'export', value: { count } });
  });
}

test('exportable off hides the button on each of the three nodes; the default shows it', async ({ page }) => {
  await ready(page);
  for (const id of ['chart', 'bar', 'pie']) {
    await expect(exportBtn(page, id)).toHaveCount(1);
    await expect(exportBtn(page, `${id}_off`)).toHaveCount(0);
  }
});

test('no button in the builder: ?edit hides the affordance on the chart, the bar and the pie', async ({ page }) => {
  await page.goto('/tessera/?edit=1#/csv-charts');
  await expect(page.locator('.skel')).toHaveCount(0);
  await expect(cell(page, 'bar')).toContainText('Line 2');
  await expect(cell(page, 'chart')).toContainText('Setpoint');
  await expect(page.getByRole('button', { name: 'Export as CSV' })).toHaveCount(0);
});

test('a double click on the chart exports once: two downloads and two events would log it twice', async ({ page }) => {
  await page.route('**/csv-export-*.js', async (route) => {
    await new Promise((r) => setTimeout(r, 400));
    await route.continue();
  });
  const sent = frames(page);
  const downloads = [];
  page.on('download', (d) => downloads.push(d));
  await ready(page);
  await exportBtn(page, 'chart').dblclick();
  await expect.poll(() => exportFrames(sent).length).toBe(1);
  await expect.poll(() => downloads.length).toBe(1);
  expect(exportFrames(sent).length).toBe(1);
});

test('a failed helper load offers the reload; the reloaded chart exports again', async ({ page }) => {
  // the chart's own helper is a second chunk: either one failing is a load failure
  await page.route('**/chart-csv-*.js', (route) => route.abort());
  const sent = frames(page);
  const downloads = [];
  page.on('download', (d) => downloads.push(d));
  await ready(page);
  await exportBtn(page, 'chart').click();

  const reload = page.getByRole('button', { name: 'Export failed — reload the page' });
  await expect(reload).toHaveCount(1);
  expect(downloads.length).toBe(0);
  expect(exportFrames(sent)).toEqual([]);
  expect(await reload.boundingBox()).toMatchObject({ width: 44, height: 44 });

  await page.unroute('**/chart-csv-*.js');
  await Promise.all([page.waitForEvent('load'), reload.click()]);
  await expect(exportBtn(page, 'chart')).toHaveCount(1);
});

test('an error after the helper loaded is not a load failure: no reload promised, a retry that works', async ({
  page,
}) => {
  // a helper whose `download` throws: the files are fetched fine, so a reload would change nothing (#251 review)
  await page.route('**/csv-export-*.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: 'export const filename = () => "x.csv"; export const download = () => { throw new Error("boom"); };',
    }),
  );
  const sent = frames(page);
  const downloads = [];
  page.on('download', (d) => downloads.push(d));
  await ready(page);
  await exportBtn(page, 'bar').click();

  const retry = page.getByRole('button', { name: 'Export failed — try again' });
  await expect(retry).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Export failed — reload the page' })).toHaveCount(0);
  expect(downloads.length).toBe(0);
  expect(exportFrames(sent), 'nothing was saved, so nothing is reported').toEqual([]);
  expect(await retry.boundingBox()).toMatchObject({ width: 44, height: 44 });

  // the failure was not cached: with the real helper back, the same button exports
  await page.unroute('**/csv-export-*.js');
  await page.reload();
  await ready(page);
  const [download] = await Promise.all([page.waitForEvent('download'), exportBtn(page, 'bar').click()]);
  expect(
    fs
      .readFileSync(await download.path())
      .subarray(3)
      .toString('utf8'),
  ).toBe(BAR);
});
