// #158: a status LED bound to a tag (no wire) follows the flow, and shows "No data" when its tag goes stale
// (1.5 s timeout on the node) or has bad quality. Page and flow: e2e/fixtures/tags.flow.json. The spec sends
// through inject nodes and changes no flow, so there is nothing to restore.
const { test, expect } = require('@playwright/test');

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);

test('a LED bound to a tag follows it, and "No data" shows when the tag goes stale or bad', async ({
  page,
  request,
}) => {
  await page.goto('/tessera/#/tags');
  const cell = page.locator('[data-cell="e2e_tags_led"]');
  const noData = cell.locator('.nodata');
  await expect(cell.getByText('On', { exact: true })).toHaveCount(0);

  await inject(request, 'e2e_tags_on');
  await expect(cell.getByText('On', { exact: true })).toBeVisible();
  await expect(noData).toHaveCount(0);

  await inject(request, 'e2e_tags_off');
  await expect(cell.getByText('Off', { exact: true })).toBeVisible();

  // no more messages for 1.5 s: the LED is dimmed with a badge that screen readers can read
  await expect(noData).toBeVisible({ timeout: 8_000 });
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
  await new Promise((r) => setTimeout(r, 2_500)); // longer than the timeout
  await page.goto('/tessera/#/tags');
  await expect(page.locator('[data-cell="e2e_tags_led"] .nodata')).toBeVisible();
});
