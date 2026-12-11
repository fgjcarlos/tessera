// #294: escalation of an unacknowledged alarm. The rules node of the fixture escalates priority 1 after 0.03 min (1.8 s)
// and 0.1 min (6 s) — a fractional number of minutes is accepted for this — and the list shows the level reached.
// Fixture: e2e/fixtures/alarm-escalation.flow.json. The spec only injects values (it changes no flow); the shared
// Node-RED may hold an alarm from a retry, so each run starts clean.
const { test, expect } = require('@playwright/test');

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const named = (page, name) => page.getByRole('button', { name, exact: true });

async function start(page, request) {
  await inject(request, 'e2e_esc_low'); // known start: tag normal
  await page.goto('/tessera/#/alarm-escalation');
  const list = page.locator('[data-cell="e2e_esc_list"]');
  await expect(list).toBeVisible();
  while ((await named(list, 'Acknowledge E2E esc high').count()) > 0)
    await named(list, 'Acknowledge E2E esc high').click();
  await expect(list.getByText('All clear')).toBeVisible();
  return list;
}

test('an unacknowledged alarm shows its level in the list as it escalates, and the history records each level', async ({
  page,
  request,
}) => {
  const list = await start(page, request);
  await inject(request, 'e2e_esc_high');
  await expect(list.getByText('E2E esc high')).toBeVisible();
  await expect(list.getByText('Level 1', { exact: true })).toBeVisible();
  await expect(list.getByText('Level 2', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(list.getByText('Level 1', { exact: true })).toHaveCount(0); // the badge shows the current level

  await list.getByRole('button', { name: 'History' }).click();
  await expect(list.getByText('Escalated: E2E esc high')).toHaveCount(2);
  await expect(list.getByText('after 0.1 min')).toBeVisible();
  await list.getByRole('button', { name: /^Active/ }).click();

  // restore: back to normal clears it; acknowledge the cleared one
  await inject(request, 'e2e_esc_low');
  await named(list, 'Acknowledge E2E esc high').click();
  await expect(list.getByText('All clear')).toBeVisible();
});

test('acknowledging after level 1 stops the escalation: it stays at level 1', async ({ page, request }) => {
  const list = await start(page, request);
  await inject(request, 'e2e_esc_high');
  await expect(list.getByText('Level 1', { exact: true })).toBeVisible();
  await named(list, 'Acknowledge E2E esc high').click();
  await expect(list.getByText('Acked')).toBeVisible();
  await page.waitForTimeout(6500); // past the second level's 6 s
  await expect(list.getByText('Level 1', { exact: true })).toBeVisible();
  await expect(list.getByText('Level 2', { exact: true })).toHaveCount(0);

  await inject(request, 'e2e_esc_low'); // acknowledged and cleared: it leaves the list
  await expect(list.getByText('All clear')).toBeVisible();
});
