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
  while ((await named(list, 'Acknowledge E2E shelf high').count()) > 0)
    await named(list, 'Acknowledge E2E shelf high').click();
  await expect(list.getByText('All clear')).toBeVisible();

  await inject(request, 'e2e_shelf_high');
  await expect(list.getByText('E2E shelf high')).toBeVisible();
  await named(list, 'Shelve E2E shelf high').click();

  // the form: a reason is required; only the durations up to this node's 1 h are offered
  const submit = named(list, 'Shelve');
  await expect(submit).toBeDisabled();
  const options = list.getByLabel('Shelve for').locator('option');
  await expect(options).toHaveText(['15 min', '1 h']);
  await list.getByLabel('Shelve for').selectOption({ label: '1 h' });
  await list.getByLabel('Reason').fill('Sensor drifting');
  await expect(submit).toBeEnabled();
  await submit.click();

  // shown as shelved: reason, who (nobody here: no authentication), no Ack, counted apart; Unshelve is offered
  await expect(list.getByText('Shelved', { exact: true })).toBeVisible();
  await expect(list.getByText('Sensor drifting')).toBeVisible();
  await expect(named(list, 'Acknowledge E2E shelf high')).toHaveCount(0);
  await expect(named(list, 'Unshelve E2E shelf high')).toBeVisible();
  await expect(list.getByTitle('1 shelved')).toBeVisible();

  await list.getByRole('button', { name: 'History' }).click();
  await expect(list.getByText('Shelved: E2E shelf high')).toBeVisible();
  await list.getByRole('button', { name: /^Active/ }).click();

  await named(list, 'Unshelve E2E shelf high').click();
  await expect(list.getByText('Shelved', { exact: true })).toHaveCount(0);
  await expect(named(list, 'Acknowledge E2E shelf high')).toBeVisible(); // still to be acknowledged
  await list.getByRole('button', { name: 'History' }).click();
  await expect(list.getByText('Unshelved: E2E shelf high')).toBeVisible();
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
  while ((await named(list, 'Acknowledge E2E shelf high').count()) > 0)
    await named(list, 'Acknowledge E2E shelf high').click();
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
