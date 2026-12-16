// #252 (design note on #90): CSV export from the alarm list, end to end in a browser — the alarms as shown (tab
// and sort), the fixed columns, the file it saves and the `export` event it sends. Fixture:
// e2e/fixtures/csv-export-alarms.flow.json (page "CSV alarms": one list with the default `exportable`, one with it
// off, both fed two unacknowledged alarms, an acknowledged one, and a cleared + acknowledged one in the history).
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');

const cell = (page, id) => page.locator(`[data-cell="e2e_csva_${id}"]`);
const exportBtn = (page) => page.getByRole('button', { name: 'Export as CSV' });
const ISO = '\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d\\.\\d{3}Z';
// #329: ackUser and the history's event fields trail the first 8 columns; an alarm fed by the flow leaves them empty
const HEADER = 'time,severity,id,text,ack,ackTime,cleared,clearTime,ackUser,kind,user,reason,until,level,elapsed';
const NO_EVENT = ',,,,,,,';
const A1 = '2026-12-09T10:00:00.000Z,critical,A1,"Pump, ""A"" overload",false,,false,' + NO_EVENT;
const B1 = '2026-12-09T14:00:00.000Z,minor,B1,High temp,false,,false,' + NO_EVENT;
const M1 = new RegExp(`^2026-12-09T13:00:00\\.000Z,info,M1,Mixer service,true,${ISO},false,${NO_EVENT}$`);
const H1 = new RegExp(
  `^2026-12-09T09:00:00\\.000Z,major,H1,Line stopped,true,${ISO},true,2026-12-09T09:30:00\\.000Z${NO_EVENT}$`,
);

async function saved(page, click) {
  const [download] = await Promise.all([page.waitForEvent('download'), click()]);
  expect(download.suggestedFilename()).toMatch(/^tessera-alarms-\d{8}-\d{6}\.csv$/);
  const bytes = fs.readFileSync(await download.path());
  expect(bytes.subarray(0, 3).toString('hex'), 'UTF-8 BOM so Excel opens accents').toBe('efbbbf');
  return bytes.subarray(3).toString('utf8').split('\r\n');
}
const exports = (frames) => frames.filter((f) => f.includes('"event":"export"'));

test('the alarm list downloads what it shows — tab, sort, fixed columns — and tells the flow', async ({ page }) => {
  const frames = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => frames.push(String(f.payload))));
  await page.goto('/tessera/#/csv-alarms');
  await expect(cell(page, 'on')).toContainText('Pump, "A" overload');
  await expect(cell(page, 'off')).toContainText('High temp');
  // on by default on one list, off on the other
  await expect(exportBtn(page)).toHaveCount(1);
  await expect(cell(page, 'off').getByRole('button', { name: 'Export as CSV' })).toHaveCount(0);
  // 44 × 44 px hit area for gloved fingers
  const box = await exportBtn(page).boundingBox();
  expect([Math.round(box.width), Math.round(box.height)]).toEqual([44, 44]);

  // active tab, the configured order (severity): unacknowledged first, both ack states in the file
  let lines = await saved(page, () => exportBtn(page).click());
  expect(lines.length).toBe(4);
  expect(lines[0]).toBe(HEADER);
  expect([lines[1], lines[2]]).toEqual([A1, B1]);
  expect(lines[3]).toMatch(M1);

  // the sort the operator picked
  await cell(page, 'on').getByRole('button', { name: 'Sort by time' }).click();
  lines = await saved(page, () => exportBtn(page).click());
  expect([lines[1], lines[2]]).toEqual([B1, A1]);

  // the history tab
  await cell(page, 'on').getByRole('button', { name: 'History' }).click();
  lines = await saved(page, () => exportBtn(page).click());
  expect(lines.length).toBe(2);
  expect(lines[1]).toMatch(H1);

  // the flow hears about each export on the widget's wire; the payload is built by the server
  await expect.poll(() => exports(frames).length).toBe(3);
  expect(exports(frames).map((f) => JSON.parse(f))).toEqual(
    [3, 3, 1].map((count) => ({ t: 'event', id: 'e2e_csva_on', event: 'export', value: { count } })),
  );
});

test('no button in the builder: ?edit hides the affordance', async ({ page }) => {
  await page.goto('/tessera/?edit=1#/csv-alarms');
  await expect(page.locator('.skel')).toHaveCount(0);
  await expect(cell(page, 'on')).toContainText('High temp');
  await expect(exportBtn(page)).toHaveCount(0);
});

test('a double click exports once: two downloads and two events would log the export twice', async ({ page }) => {
  await page.route('**/csv-export-*.js', async (route) => {
    await new Promise((r) => setTimeout(r, 400));
    await route.continue();
  });
  const frames = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => frames.push(String(f.payload))));
  const downloads = [];
  page.on('download', (d) => downloads.push(d));

  await page.goto('/tessera/#/csv-alarms');
  await expect(cell(page, 'on')).toContainText('High temp');
  await exportBtn(page).dblclick();

  await expect.poll(() => exports(frames).length).toBe(1);
  await expect.poll(() => downloads.length).toBe(1);
  expect(exports(frames).length).toBe(1);
});

test('only a failed helper load offers the reload; any other failure does not promise a reload helps', async ({
  page,
}) => {
  const downloads = [];
  page.on('download', (d) => downloads.push(d));
  const frames = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => frames.push(String(f.payload))));
  // the helper loads, then saving fails (a blocked Blob URL, a full disk…): reloading would not fix it
  await page.addInitScript(() => {
    URL.createObjectURL = () => {
      throw new Error('boom');
    };
  });
  await page.goto('/tessera/#/csv-alarms');
  await expect(cell(page, 'on')).toContainText('High temp');
  await exportBtn(page).click();
  await expect(page.getByRole('button', { name: 'Export failed — try again' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: /reload/i })).toHaveCount(0);
  expect(downloads.length).toBe(0);
  expect(exports(frames).length, 'no file, no event').toBe(0);
});

test('a failed helper load says so and offers the reload, instead of failing silently', async ({ page }) => {
  await page.route('**/csv-export-*.js', (route) => route.abort());
  const downloads = [];
  page.on('download', (d) => downloads.push(d));

  await page.goto('/tessera/#/csv-alarms');
  await expect(cell(page, 'on')).toContainText('High temp');
  await exportBtn(page).click();

  const reload = page.getByRole('button', { name: 'Export failed — reload the page' });
  await expect(reload).toHaveCount(1);
  expect(downloads.length).toBe(0);
  expect(await reload.boundingBox()).toMatchObject({ width: 44, height: 44 });

  await page.unroute('**/csv-export-*.js');
  await Promise.all([page.waitForEvent('load'), reload.click()]);
  await expect(exportBtn(page)).toHaveCount(1);
});
