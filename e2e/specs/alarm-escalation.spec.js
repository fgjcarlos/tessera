// #294: escalation of an unacknowledged alarm. The rules node of the fixture escalates priority 1 after 0.03 min (1.8 s)
// and 0.1 min (6 s) — a fractional number of minutes is accepted for this — and the list shows the level reached.
// Priority 2 ("slow") goes 0.03 min then 0.3 min (18 s): the test that acknowledges after level 1 has time to do so
// and to wait past level 2's moment without racing it.
// Fixture: e2e/fixtures/alarm-escalation.flow.json. The spec only injects values (it changes no flow); the shared
// Node-RED may hold an alarm from a retry, so each run starts clean; the history keeps earlier runs (maxHistory 100).
const { test, expect } = require('@playwright/test');

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const named = (page, name) => page.getByRole('button', { name, exact: true });

async function start(page, request) {
  for (const id of ['e2e_esc_low', 'e2e_esc_slow_low']) await inject(request, id); // known start: tags normal
  await page.goto('/tessera/#/alarm-escalation');
  const list = page.locator('[data-cell="e2e_esc_list"]');
  await expect(list).toBeVisible();
  for (const name of ['Acknowledge E2E esc high', 'Acknowledge E2E esc slow'])
    await expect(async () => {
      // an ack in flight removes the button between count and click: retry until none is left
      const ack = named(list, name);
      if (await ack.count()) await ack.click({ timeout: 1000 });
      await expect(ack).toHaveCount(0, { timeout: 1000 });
    }).toPass();
  await expect(list.getByText('All clear')).toBeVisible();
  return list;
}

test('an unacknowledged alarm shows its level in the list as it escalates, and the history records each level', async ({
  page,
  request,
}) => {
  const list = await start(page, request);
  // the history keeps the entries of an earlier run or retry: count what this run adds
  const escalated = list.getByText('Escalated: E2E esc high');
  await list.getByRole('button', { name: 'History' }).click();
  const before = await escalated.count();
  await list.getByRole('button', { name: /^Active/ }).click();
  await inject(request, 'e2e_esc_high');
  await expect(list.getByRole('list').getByText('E2E esc high')).toBeVisible();
  await expect(list.getByText('Level 1', { exact: true })).toBeVisible();
  await expect(list.getByText('Level 2', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(list.getByText('Level 1', { exact: true })).toHaveCount(0); // the badge shows the current level

  await list.getByRole('button', { name: 'History' }).click();
  await expect(escalated).toHaveCount(before + 2);
  await expect(list.getByText('after 0.1 min').first()).toBeVisible();
  await list.getByRole('button', { name: /^Active/ }).click();

  // restore: back to normal clears it; acknowledge the cleared one
  await inject(request, 'e2e_esc_low');
  await named(list, 'Acknowledge E2E esc high').click();
  await expect(list.getByText('All clear')).toBeVisible();
});

test('acknowledging after level 1 stops the escalation: it stays at level 1 past the moment of level 2', async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const list = await start(page, request);
  await inject(request, 'e2e_esc_slow_high'); // level 1 at 1.8 s, level 2 at 18 s
  await expect(list.getByText('Level 1', { exact: true })).toBeVisible();
  await named(list, 'Acknowledge E2E esc slow').click();
  await expect(list.getByText('Acked')).toBeVisible();
  await page.waitForTimeout(17_500); // the acknowledge came after 1.8 s: now past 19 s, level 2's moment is behind
  await expect(list.getByText('Level 1', { exact: true })).toBeVisible();
  await expect(list.getByText('Level 2', { exact: true })).toHaveCount(0);

  await inject(request, 'e2e_esc_slow_low'); // acknowledged and cleared: it leaves the list
  await expect(list.getByText('All clear')).toBeVisible();
});
