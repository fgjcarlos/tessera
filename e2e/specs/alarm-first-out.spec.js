// #293: the first alarm of a burst in a group is marked first-out in the list, until the whole group is cleared and
// acknowledged; the history entry of that alarm keeps the mark. The rules node of the fixture puts "E2E fo pump" and
// "E2E fo valve" in one group. The spec only injects values (it changes no flow); the shared Node-RED may hold an alarm
// from a retry, so each run starts clean; the history keeps earlier runs (maxHistory 100): count relative to a baseline.
// Fixture: e2e/fixtures/alarm-first-out.flow.json.
const { test, expect } = require('@playwright/test');

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const named = (page, name) => page.getByRole('button', { name, exact: true });

async function start(page, request) {
  for (const id of ['e2e_fo_pump_low', 'e2e_fo_valve_low']) await inject(request, id); // known start: tags normal
  await page.goto('/tessera/#/alarm-first-out');
  const list = page.locator('[data-cell="e2e_fo_list"]');
  await expect(list).toBeVisible();
  for (const name of ['Acknowledge E2E fo pump', 'Acknowledge E2E fo valve'])
    await expect(async () => {
      // an ack in flight removes the button between count and click: retry until none is left
      const ack = named(list, name);
      if (await ack.count()) await ack.click({ timeout: 1000 });
      await expect(ack).toHaveCount(0, { timeout: 1000 });
    }).toPass();
  await expect(list.getByText('All clear')).toBeVisible();
  return list;
}

const row = (list, text) => list.getByRole('listitem').filter({ hasText: text });
const mark = (list, text) => row(list, text).getByText('First-out', { exact: true });

test('the first alarm of a group is marked first-out, the later one is not; a new burst starts a new mark', async ({
  page,
  request,
}) => {
  const list = await start(page, request);
  // the history keeps the entries of an earlier run or retry: count what this run adds
  await list.getByRole('button', { name: 'History' }).click();
  const before = await list.getByText('First-out', { exact: true }).count();
  await list.getByRole('button', { name: /^Active/ }).click();

  await inject(request, 'e2e_fo_pump_high');
  await expect(row(list, 'E2E fo pump')).toBeVisible();
  await inject(request, 'e2e_fo_valve_high');
  await expect(row(list, 'E2E fo valve')).toBeVisible();
  await expect(mark(list, 'E2E fo pump')).toBeVisible();
  await expect(mark(list, 'E2E fo valve')).toHaveCount(0);
  await expect(list.getByText('First-out', { exact: true })).toHaveCount(1);

  // acknowledging the first-out does not end it
  await named(list, 'Acknowledge E2E fo pump').click();
  await expect(list.getByText('Acked')).toBeVisible();
  await expect(mark(list, 'E2E fo pump')).toBeVisible();

  // everything cleared and acknowledged: the mark ends, and the first-out alarm keeps it in the history
  await inject(request, 'e2e_fo_pump_low');
  await inject(request, 'e2e_fo_valve_low');
  await named(list, 'Acknowledge E2E fo valve').click();
  await expect(list.getByText('All clear')).toBeVisible();
  await list.getByRole('button', { name: 'History' }).click();
  await expect(list.getByText('First-out', { exact: true })).toHaveCount(before + 1);
  await list.getByRole('button', { name: /^Active/ }).click();

  // a new burst: the valve alone is the first-out now
  await inject(request, 'e2e_fo_valve_high');
  await expect(mark(list, 'E2E fo valve')).toBeVisible();
  await inject(request, 'e2e_fo_pump_high');
  await expect(row(list, 'E2E fo pump')).toBeVisible();
  await expect(mark(list, 'E2E fo pump')).toHaveCount(0);
  await expect(list.getByText('First-out', { exact: true })).toHaveCount(1);

  // restore
  await inject(request, 'e2e_fo_pump_low');
  await inject(request, 'e2e_fo_valve_low');
  await named(list, 'Acknowledge E2E fo pump').click();
  await named(list, 'Acknowledge E2E fo valve').click();
  await expect(list.getByText('All clear')).toBeVisible();
});
