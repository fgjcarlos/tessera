// #158: a status LED bound to a tag (no wire) follows the flow, and shows "No data" when its tag goes stale or has
// bad quality. Page and flow: e2e/fixtures/tags.flow.json. The tag table of the shared Node-RED outlives a test
// and a retry (a tag may be stale or bad when a test starts), so each test begins by writing a known value.
// The spec sends through inject nodes and changes no flow, so there is nothing to restore.
const { test, expect } = require('@playwright/test');

// the stale timeout of the fixture's tags node, so the waits follow it
const STALE_MS = require('../fixtures/tags.flow.json').find((n) => n.id === 'e2e_tags_node').staleTimeout * 1000;

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);

test('a LED bound to a tag follows it, and "No data" shows when the tag goes stale or bad', async ({
  page,
  request,
}) => {
  await page.goto('/tessera/#/tags');
  const cell = page.locator('[data-cell="e2e_tags_led"]');
  const noData = cell.locator('.nodata');

  await inject(request, 'e2e_tags_off'); // known start: false, good quality, fresh
  await expect(cell.getByText('Off', { exact: true })).toBeVisible();
  await expect(noData).toHaveCount(0);

  await inject(request, 'e2e_tags_on');
  await expect(cell.getByText('On', { exact: true })).toBeVisible();
  await expect(noData).toHaveCount(0);

  await inject(request, 'e2e_tags_off');
  await expect(cell.getByText('Off', { exact: true })).toBeVisible();

  // no more messages for the stale timeout: the LED is dimmed with a badge that screen readers can read
  await expect(noData).toBeVisible({ timeout: STALE_MS + 5_000 });
  await expect(noData).toHaveText('No data');
  await expect(noData).toHaveCSS('backdrop-filter', 'grayscale(1)'); // the status colour is gone

  // a message with the same value brings it back
  await inject(request, 'e2e_tags_off');
  await expect(noData).toHaveCount(0);

  // bad quality is "No data" at once, and good again clears it
  await inject(request, 'e2e_tags_bad');
  await expect(noData).toBeVisible();
  await inject(request, 'e2e_tags_on');
  await expect(noData).toHaveCount(0);
  await expect(cell.getByText('On', { exact: true })).toBeVisible();
});

test('a browser opened while the tag is stale shows "No data" from the start', async ({ page, request }) => {
  await inject(request, 'e2e_tags_on');
  await new Promise((r) => setTimeout(r, STALE_MS + 1_000));
  await page.goto('/tessera/#/tags');
  await expect(page.locator('[data-cell="e2e_tags_led"] .nodata')).toBeVisible();
});
