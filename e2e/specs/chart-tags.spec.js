// #268 (part 3 of #160): a chart bound to tags. Fixture: e2e/fixtures/chart-tags.flow.json (a tags node "CT", a
// tessera-history node recording CT/Level, a chart on CT/Level with range 1h and maxPoints 10, and one on CT/Unrecorded,
// which nothing records). The chart keeps only 10 live points, so every row beyond them in the CSV came over HTTP.
// The shared Node-RED outlives a test: the specs only inject values (the history keeps them), no flow changes.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const { openTesseraSidebar } = require('../helpers');

test.use({ locale: 'en-US', timezoneId: 'UTC', viewport: { width: 1400, height: 1100 } });

const cell = (page, id = 'chart') => page.locator(`[data-cell="e2e_ct_${id}"]`);
const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const isHistory = (r) => new URL(r.url()).pathname.endsWith('/history');
const query = (r) => Object.fromEntries(new URL(r.url()).searchParams);

// CT/Level rows in the last hour: the history answers from its buffer, so a value is there as soon as it was set
const count = async (request) => {
  const res = await request.get(`/tessera/history?tag=CT%2FLevel&from=${Date.now() - 3600e3}&points=1000`);
  return res.ok() ? (await res.json()).tags['CT/Level'].length : 0;
};

// the burst of 30 values is over and recorded (the shared Node-RED keeps the rows of the specs before)
async function recorded(request) {
  const before = await count(request);
  await inject(request, 'e2e_ct_burst');
  await expect.poll(() => count(request), { timeout: 15_000 }).toBeGreaterThanOrEqual(before + 30);
}

// the rows of the CSV the chart exports for what is on screen: [time, series, value]
async function exported(page, id = 'chart') {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    cell(page, id).getByRole('button', { name: 'Export as CSV' }).click(),
  ]);
  const text = fs.readFileSync(await download.path(), 'utf8').replace(/^﻿/, '');
  return text
    .split('\r\n')
    .slice(1)
    .filter(Boolean)
    .map((l) => l.split(','));
}

test('on load the history comes over HTTP, beyond what the chart keeps live; the CSV export has it, once', async ({
  page,
  request,
}) => {
  await recorded(request);
  const asked = page.waitForRequest(isHistory);
  await page.goto('/tessera/#/chart-tags');
  const q = query(await asked);
  expect(q.tag).toBe('CT/Level');
  expect(Number(q.to) - Number(q.from)).toBeGreaterThan(3600e3 - 15_000);
  expect(Number(q.to) - Number(q.from)).toBeLessThan(3600e3 + 15_000);
  expect(Number(q.points)).toBeGreaterThanOrEqual(3);
  expect(Number(q.points)).toBeLessThanOrEqual(1000);
  await expect(cell(page).getByRole('group', { name: 'Time range' })).toBeVisible();
  await expect(cell(page).getByRole('button', { name: '1h', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(cell(page).locator('canvas')).toHaveCount(1);
  await expect(cell(page)).toContainText('CT/Level');

  // S3: the export of the visible range works as before; maxPoints is 10, so these rows are the history's
  await expect.poll(async () => (await exported(page)).length, { timeout: 10_000 }).toBeGreaterThanOrEqual(30);
  const rows = await exported(page);
  expect(new Set(rows.map((r) => r.join())).size, 'no point twice').toBe(rows.length);
  expect(rows.every((r) => r[1] === 'CT/Level' && Number.isFinite(Number(r[2])))).toBe(true);
  expect(rows.map((r) => r[0])).toEqual([...rows.map((r) => r[0])].sort()); // by time
});

test('live values keep appending after the history, and the legend shows the newest', async ({ page, request }) => {
  await recorded(request);
  const loaded = page.waitForResponse((r) => isHistory(r.request()) && r.ok());
  await page.goto('/tessera/#/chart-tags');
  await loaded;
  await inject(request, 'e2e_ct_one'); // CT/Level = 99.5
  await expect(cell(page)).toContainText('99.5');
  const rows = await exported(page);
  expect(rows.filter((r) => r[2] === '99.5')).toHaveLength(1);
  expect(new Set(rows.map((r) => r.join())).size).toBe(rows.length);
  expect(rows.length).toBeGreaterThanOrEqual(31);
});

test('another range asks the history again: the presets, and a custom one that is fixed', async ({ page, request }) => {
  await recorded(request);
  await page.goto('/tessera/#/chart-tags');
  await expect(cell(page).locator('canvas')).toHaveCount(1);
  for (const [name, hours] of [
    ['8h', 8],
    ['24h', 24],
    ['7d', 168],
  ]) {
    const asked = page.waitForRequest(
      (r) => isHistory(r) && Math.abs(query(r).to - query(r).from - hours * 3600e3) < 15_000,
    );
    await cell(page).getByRole('button', { name, exact: true }).click();
    await asked;
    await expect(cell(page).getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(cell(page).getByRole('button', { name: '1h', exact: true })).toHaveAttribute('aria-pressed', 'false');
  }

  // custom: two datetime-local inputs; a past range has nothing, and live values do not scroll into it
  const day = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
  const [from, to] = [Date.parse(`${day}T10:00:00Z`), Date.parse(`${day}T11:00:00Z`)];
  await cell(page).getByRole('button', { name: 'Custom' }).click();
  await cell(page).getByLabel('From').fill(`${day}T10:00`);
  const asked = page.waitForRequest(
    (r) => isHistory(r) && query(r).from === String(from) && query(r).to === String(to),
  );
  await cell(page).getByLabel('To').fill(`${day}T11:00`);
  await asked;
  await expect(cell(page).getByRole('button', { name: 'Custom' })).toHaveAttribute('aria-pressed', 'true');
  await inject(request, 'e2e_ct_one');
  await expect.poll(async () => (await exported(page)).length).toBe(0);

  // back to a preset: the live follow-now chart again
  const back = page.waitForRequest(isHistory);
  await cell(page).getByRole('button', { name: '1h', exact: true }).click();
  await back;
  await expect.poll(async () => (await exported(page)).length).toBeGreaterThanOrEqual(31);
});

test('a tag nobody records stays live only, and the tile says so', async ({ page, request }) => {
  await page.goto('/tessera/#/chart-tags');
  const tile = cell(page, 'chart_unrec');
  await expect(tile.getByRole('status')).toHaveText('No history recorded for CT/Unrecorded');
  await expect(tile.getByRole('group', { name: 'Time range' })).toBeVisible();
  await inject(request, 'e2e_ct_burst');
  await expect(tile).toContainText('CT/Unrecorded');
  await expect(tile).toContainText('129'); // 100 + 29, the last of the burst
  await expect.poll(async () => (await exported(page, 'chart_unrec')).length, { timeout: 10_000 }).toBeGreaterThan(0);
  // the chart that is recorded has no hint
  await expect(cell(page).getByRole('status')).toHaveCount(0);
});

// The editor dialog, not deployed: the node in the editor is what the dialog saves, and a page reload forgets it.
test('the editor dialog has the Tags list (Tag fields) and the history range, and saves them in the node', async ({
  page,
}) => {
  await openTesseraSidebar(page);
  await page.evaluate(() => RED.editor.edit(RED.nodes.node('e2e_ct_chart')));
  const tray = page.locator('.red-ui-tray').last();
  await expect
    .poll(() => tray.evaluate((el) => getComputedStyle(el).right === '0px' && el.getAnimations().length === 0))
    .toBe(true);
  const rows = page.locator('#node-input-tags-list .chart-tag');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveValue('CT/Level');
  await expect(page.locator('#dialog-form #node-input-range')).toHaveValue('1h');

  await page.locator('#dialog-form').getByRole('button', { name: 'tag', exact: false }).click();
  await rows.nth(1).fill(' CT/Other ');
  await page.locator('#dialog-form #node-input-range').selectOption('24h');
  await page.locator('#node-dialog-ok').click();
  await expect(page.locator('#node-dialog-ok')).toHaveCount(0); // the tray is closed
  const node = await page.evaluate(() => {
    const n = RED.nodes.node('e2e_ct_chart');
    return { tags: n.tags, range: n.range };
  });
  expect(node).toEqual({ tags: ['CT/Level', 'CT/Other'], range: '24h' });
});

// The builder's inspector, nothing applied: one Tag picker per tag and an empty one to add the next.
test('the builder inspector lists the chart tags with an empty picker to add one, and the range', async ({
  page: editor,
  context,
}) => {
  const edit = editor.locator('.tessera-page[data-id="e2e_ct_page"]').getByRole('button', { name: 'Edit layout' });
  await expect(async () => {
    await openTesseraSidebar(editor); // Node-RED can switch the sidebar back to Info: show it until the page's row is there
    await expect(edit).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  const [builder] = await Promise.all([context.waitForEvent('page'), edit.click()]);
  await builder.setViewportSize({ width: 1600, height: 900 }); // the toolbar shows its summary from this width on
  await expect(builder.getByText('No changes')).toBeVisible();
  await builder.getByRole('button', { name: /^Move Level/ }).click();
  const inspector = builder.getByRole('complementary', { name: 'Properties' });
  await expect(inspector.getByLabel('Tags 1')).toHaveValue('CT/Level');
  await expect(inspector.getByLabel('Tags 2')).toHaveValue('');
  await expect(inspector.getByLabel('History range')).toHaveValue('1h');
  await inspector.getByLabel('Tags 2').fill('CT/Extra');
  await inspector.getByLabel('Tags 2').blur(); // the edit is one undo step, closed on blur
  await expect(builder.getByText(/\d+ changed/)).toBeVisible();
  await expect(inspector.getByLabel('Tags 3')).toHaveValue(''); // another empty one to add the next
  await inspector.getByLabel('Tags 2').fill('');
  await inspector.getByLabel('Tags 2').blur();
  await expect(inspector.getByLabel('Tags 3')).toHaveCount(0);
  await builder.close();
});

test('an end that is empty or a From that is not before the To shows a hint, and a valid range clears it', async ({
  page,
  request,
}) => {
  await recorded(request);
  await page.goto('/tessera/#/chart-tags');
  const tile = cell(page);
  await expect(tile.locator('canvas')).toHaveCount(1);
  await tile.getByRole('button', { name: 'Custom' }).click();
  const hint = tile.getByRole('status');
  await expect(hint).toHaveCount(0);
  await tile.getByLabel('From').fill('');
  await expect(hint).toHaveText('Pick a From date before the To date');
  await tile.getByLabel('From').fill('2099-01-01T00:00'); // after the To
  await expect(hint).toHaveText('Pick a From date before the To date');
  await expect(tile.getByRole('button', { name: '1h', exact: true })).toHaveAttribute('aria-pressed', 'true'); // nothing changed
  const asked = page.waitForRequest(isHistory);
  await tile.getByLabel('From').fill(new Date(Date.now() - 2 * 3600e3).toISOString().slice(0, 16));
  await asked;
  await expect(hint).toHaveCount(0);
});

test('a props update (quality, msg.ui) does not fetch the history again nor blank it', async ({ page, request }) => {
  await recorded(request);
  let asked = 0;
  page.on('request', (r) => isHistory(r) && query(r).tag === 'CT/Level' && asked++); // the other chart asks for its own tag
  const loaded = page.waitForResponse((r) => isHistory(r.request()) && r.ok());
  await page.goto('/tessera/#/chart-tags');
  await loaded;
  const rows = (await exported(page)).length;
  expect(rows).toBeGreaterThanOrEqual(30);
  expect(asked).toBe(1);

  await inject(request, 'e2e_ct_bad'); // a props message: quality
  await expect(cell(page).locator('.nodata')).toBeVisible();
  await inject(request, 'e2e_ct_one'); // and back
  await expect(cell(page).locator('.nodata')).toHaveCount(0);
  await inject(request, 'e2e_ct_ui'); // a props message: msg.ui
  try {
    await expect(cell(page)).toContainText('Renamed');
    await new Promise((r) => setTimeout(r, 500)); // a fetch started by the updates would be on its way
    expect(asked, 'no new request').toBe(1);
    expect((await exported(page)).length, 'the history is still there').toBeGreaterThanOrEqual(rows);
  } finally {
    await inject(request, 'e2e_ct_ui_back'); // the shared flow keeps its label
  }
});

// #449: with history, a zoom asks again for that stretch, in more detail, and what was loaded stays meanwhile
test('a zoom loads that stretch of the history, and back to live returns to the range it had', async ({
  page,
  request,
}) => {
  await recorded(request);
  await page.goto('/tessera/#/chart-tags');
  const tile = cell(page);
  await expect(tile.getByRole('img')).toHaveAttribute('aria-label', /CT\/Level \d/);
  const asked = page.waitForRequest((r) => isHistory(r) && query(r).tag === 'CT/Level' && !!query(r).to);
  await tile.getByRole('img').focus();
  await page.keyboard.press('+');
  const q = query(await asked);
  expect(Math.abs(Number(q.to) - Number(q.from) - 1800e3)).toBeLessThan(5000);
  await expect(tile.getByRole('button', { name: 'Custom' })).toHaveAttribute('aria-pressed', 'true');
  await tile.getByRole('button', { name: 'Back to live' }).click();
  await expect(tile.getByRole('button', { name: '1h', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(tile.getByRole('button', { name: 'Back to live' })).toHaveCount(0);
});
