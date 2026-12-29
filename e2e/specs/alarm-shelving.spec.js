// #292: shelving from an alarm list bound to a rules node. The operator shelves the alarm with a duration and a reason, the
// list shows it as shelved (reason, until when) and the history records it; Unshelve puts it back. The rules node of the
// fixture has shelveMax 1 h, so 4 h and 8 h are not offered. Fixture: e2e/fixtures/alarm-shelving.flow.json. The spec only
// injects values (it changes no flow); the shared Node-RED may hold an alarm from a retry, so each run starts clean.
const { test, expect } = require('@playwright/test');

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const named = (page, name) => page.getByRole('button', { name, exact: true });

test('shelve with a reason and a duration, see it shelved, see it in the history, unshelve', async ({
  page,
  request,
}) => {
  await inject(request, 'e2e_shelf_low'); // known start: tag normal
  await page.goto('/tessera/#/alarm-shelving');
  const list = page.locator('[data-cell="e2e_shelf_list"]');
  await expect(list).toBeVisible();
  await expect(async () => {
    // an ack in flight removes the button between count and click: retry until none is left
    const ack = named(list, 'Acknowledge E2E shelf high');
    if (await ack.count()) await ack.click({ timeout: 1000 });
    await expect(ack).toHaveCount(0, { timeout: 1000 });
  }).toPass();
  await expect(list.getByText('All clear')).toBeVisible();

  await inject(request, 'e2e_shelf_high');
  await expect(list.getByRole('list').getByText('E2E shelf high')).toBeVisible();
  await named(list, 'Shelve E2E shelf high').click();

  // the form: a reason is required; only the durations up to this node's 1 h are offered
  const submit = named(list, 'Shelve');
  await expect(submit).toBeDisabled();
  const options = list.getByLabel('Shelve for').locator('option');
  await expect(options).toHaveText(['15 min', '1 h']);
  await list.getByLabel('Shelve for').selectOption({ label: '1 h' });
  const why = `Sensor drifting ${Date.now()}`; // unique: the shared history keeps the entries of earlier runs
  await list.getByLabel('Reason').fill(why);
  await expect(submit).toBeEnabled();
  await submit.click();

  // shown as shelved: reason, who (nobody here: no authentication), no Ack, counted apart; Unshelve is offered
  await expect(list.getByText('Shelved', { exact: true })).toBeVisible();
  await expect(list.getByText(why)).toBeVisible();
  await expect(named(list, 'Acknowledge E2E shelf high')).toHaveCount(0);
  await expect(named(list, 'Unshelve E2E shelf high')).toBeVisible();
  await expect(list.getByTitle('1 shelved')).toBeVisible();

  await list.getByRole('button', { name: 'History' }).click();
  // newest first: the entry of this run is the first one, never counted against earlier runs
  await expect(list.getByRole('listitem').first()).toContainText(`Shelved: E2E shelf high`);
  await expect(list.getByRole('listitem').first()).toContainText(why);
  await list.getByRole('button', { name: /^Active/ }).click();

  await named(list, 'Unshelve E2E shelf high').click();
  await expect(list.getByText('Shelved', { exact: true })).toHaveCount(0);
  await expect(named(list, 'Acknowledge E2E shelf high')).toBeVisible(); // still to be acknowledged
  await list.getByRole('button', { name: 'History' }).click();
  await expect(list.getByRole('listitem').first()).toContainText('Unshelved: E2E shelf high');
  await list.getByRole('button', { name: /^Active/ }).click();

  // restore: back to normal clears it; acknowledge the cleared one
  await inject(request, 'e2e_shelf_low');
  await named(list, 'Acknowledge E2E shelf high').click();
  await expect(list.getByText('All clear')).toBeVisible();
});

test('an alarm that clears while shelved is no longer shelved and follows its normal life cycle', async ({
  page,
  request,
}) => {
  await inject(request, 'e2e_shelf_low');
  await page.goto('/tessera/#/alarm-shelving');
  const list = page.locator('[data-cell="e2e_shelf_list"]');
  await expect(list).toBeVisible();
  await expect(async () => {
    // an ack in flight removes the button between count and click: retry until none is left
    const ack = named(list, 'Acknowledge E2E shelf high');
    if (await ack.count()) await ack.click({ timeout: 1000 });
    await expect(ack).toHaveCount(0, { timeout: 1000 });
  }).toPass();
  await expect(list.getByText('All clear')).toBeVisible();

  await inject(request, 'e2e_shelf_high');
  await named(list, 'Shelve E2E shelf high').click();
  await list.getByLabel('Reason').fill('Back soon');
  await named(list, 'Shelve').click();
  await expect(named(list, 'Unshelve E2E shelf high')).toBeVisible();

  await inject(request, 'e2e_shelf_low');
  await expect(list.getByText('Cleared', { exact: true })).toBeVisible();
  await expect(list.getByText('Shelved', { exact: true })).toHaveCount(0);
  await named(list, 'Acknowledge E2E shelf high').click(); // not acknowledged by the shelve
  await expect(list.getByText('All clear')).toBeVisible();
});

test('a refused shelve shows the reason next to the row and keeps the form open; the form closes when the alarm clears (#328)', async ({
  page,
  request,
}) => {
  // the second list of the fixture needs the role ops and the e2e browser has no user: every shelve is refused
  await inject(request, 'e2e_shelf_low');
  await page.goto('/tessera/#/alarm-shelving');
  const list = page.locator('[data-cell="e2e_shelf_ops_list"]');
  await expect(list).toBeVisible();
  await expect(async () => {
    // an ack in flight removes the button between count and click: retry until none is left
    const ack = named(list, 'Acknowledge E2E ops high');
    if (await ack.count()) await ack.click({ timeout: 1000 });
    await expect(ack).toHaveCount(0, { timeout: 1000 });
  }).toPass();
  await expect(list.getByText('All clear')).toBeVisible();

  await inject(request, 'e2e_shelf_high');
  await named(list, 'Shelve E2E ops high').click();
  await list.getByLabel('Reason').fill('Maintenance');
  await named(list, 'Shelve').click();

  await expect(list.getByRole('alert')).toHaveText('You need the role ops');
  await expect(list.getByLabel('Reason')).toHaveValue('Maintenance'); // still open, as typed
  await expect(list.getByText('Shelved', { exact: true })).toHaveCount(0);

  await inject(request, 'e2e_shelf_low'); // the alarm clears: the form and the reason go
  await expect(list.getByText('Cleared', { exact: true })).toBeVisible();
  await expect(list.getByLabel('Reason')).toHaveCount(0);
  await expect(list.getByRole('alert')).toHaveCount(0);
  await named(list, 'Acknowledge E2E ops high').click();
  await expect(list.getByText('All clear')).toBeVisible();
});

test('on a phone the buttons of an alarm go under its text, which is whole', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await inject(request, 'e2e_shelf_high');
  await page.goto('/tessera/#/alarm-shelving');
  const list = page.locator('[data-cell="e2e_shelf_list"]');
  const box = (locator) => locator.evaluate((el) => el.getBoundingClientRect().toJSON());
  const shelve = named(list, 'Shelve E2E shelf high');
  await expect(shelve).toBeVisible();
  const cond = list.getByText('E2ESHELF/Level > 90');
  const row = await box(list.getByRole('listitem').first());
  const buttons = [await box(shelve), await box(named(list, 'Acknowledge E2E shelf high'))];
  for (const b of buttons) {
    expect(b.top).toBeGreaterThanOrEqual((await box(cond)).bottom);
    expect(b.right).toBeLessThanOrEqual(row.right);
  }
  const text = list.getByRole('list').getByText('E2E shelf high', { exact: true });
  expect(
    await text.evaluate((el) => el.scrollWidth <= el.clientWidth || getComputedStyle(el).overflow === 'visible'),
  ).toBe(true);

  // with room they stay beside it
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(async () => (await box(shelve)).top < (await box(cond)).bottom).toBe(true);

  await inject(request, 'e2e_shelf_low');
  await named(list, 'Acknowledge E2E shelf high').click();
});
