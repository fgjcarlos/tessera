// #332: an equipment card and a synoptic with a Source (an alarm rules node) show what only the engine knows about the alarms
// on their tags: the first-out mark, the escalation level badge (L<n>) and, once shelved, no urgency (no P badge, no rail) but a
// shelved mark and, in the faceplate, who, until when and why. Fixture: e2e/fixtures/hmi-alarm-engine.flow.json (page
// "hmi-alarm-engine": T-1 and T-2 culture tanks, a synoptic pump, one rules node with the three alarms in one group, and the
// alarm list bound to it, where the operator shelves). The rules node escalates priority 2 after 0.1 min (6 s), the smallest
// a test can wait for. The spec only injects values (it changes no flow); the shared Node-RED may hold an alarm from a retry,
// so each run starts clean.
const { test, expect } = require('@playwright/test');
const { again } = require('../helpers');

// `again`: in CI the inject after the 6 s wait was cut once (ECONNRESET); the values are fixed, so twice is the same
const inject = async (request, id) => expect((await again(() => request.post(`/inject/${id}`))).ok()).toBe(true);
const named = (page, name) => page.getByRole('button', { name, exact: true });
const ALARMS = ['E2E engine T1', 'E2E engine T2', 'E2E engine pump'];

const card = (page, id) => page.locator(`[data-cell="${id}"] .eq`);
const syn = (page) => page.locator('[data-cell="e2e_hae_syn"]');

async function start(page, request) {
  await inject(request, 'e2e_hae_ok'); // known start: every tag normal
  await page.goto('/tessera/#/hmi-alarm-engine');
  const list = page.locator('[data-cell="e2e_hae_list"]');
  await expect(list).toBeVisible();
  await clean(list);
  return list;
}

// acknowledge what is left: the group ends (and its first-out) when everything is cleared and acknowledged
async function clean(list) {
  for (const name of ALARMS)
    await expect(async () => {
      // an ack in flight removes the button between count and click: retry until none is left
      const ack = named(list, `Acknowledge ${name}`);
      if (await ack.count()) await ack.click({ timeout: 1000 });
      await expect(ack).toHaveCount(0, { timeout: 1000 });
    }).toPass();
  await expect(list.getByText('All clear')).toBeVisible();
}

async function shelve(list, name, why) {
  await named(list, `Shelve ${name}`).click();
  await list.getByLabel('Reason').fill(why);
  await named(list, 'Shelve').click();
  await expect(named(list, `Unshelve ${name}`)).toBeVisible();
}

test('the equipment of the first-out alarm is marked, the later one is not; the level badge appears when it escalates', async ({
  page,
  request,
}) => {
  const list = await start(page, request);
  const t1 = card(page, 'e2e_hae_t1');
  const t2 = card(page, 'e2e_hae_t2');
  await expect(t1.locator('.pri')).toHaveCount(0);
  await expect(t1.getByText('First-out', { exact: true })).toHaveCount(0);

  await inject(request, 'e2e_hae_t1_low');
  await expect(t1.locator('.pri')).toHaveText('P2');
  await expect(t1.getByText('First-out', { exact: true })).toBeVisible();
  await inject(request, 'e2e_hae_t2_low');
  await expect(t2.locator('.pri')).toHaveText('P2');
  await expect(t2.getByText('First-out', { exact: true })).toHaveCount(0); // not the first of the burst
  await expect(t1.getByText('First-out', { exact: true })).toBeVisible();

  // no level until the unacknowledged alarm escalates (6 s)
  await expect(t1.locator('span.lvl')).toHaveText('L1', { timeout: 20_000 });
  await expect(t1.locator('span.lvl')).toHaveAccessibleName('Level 1');

  // restore
  await inject(request, 'e2e_hae_ok');
  await clean(list);
  await expect(t1.getByText('First-out', { exact: true })).toHaveCount(0);
  await expect(t1.locator('span.lvl')).toHaveCount(0);
});

test('a shelved alarm stops counting on the equipment (no P badge, no level) and shows the shelved mark; the faceplate says who, until when and why', async ({
  page,
  request,
}) => {
  const list = await start(page, request);
  const t1 = card(page, 'e2e_hae_t1');
  await inject(request, 'e2e_hae_t1_low');
  await expect(t1).toHaveClass(/alarm/);
  await expect(t1.locator('.pri')).toHaveText('P2');
  await expect(t1.getByLabel(/^Shelved/)).toHaveCount(0);

  const why = `Sensor drifting ${Date.now()}`;
  await shelve(list, 'E2E engine T1', why);
  await expect(t1.locator('.pri')).toHaveCount(0);
  await expect(t1).not.toHaveClass(/alarm/);
  await expect(t1.locator('span.lvl')).toHaveCount(0);
  await expect(t1.getByLabel('Shelved: Dissolved O₂')).toBeVisible();

  await t1.click();
  const d = page.getByRole('dialog', { name: 'T-1' });
  await expect(d).toBeVisible();
  const shelved = d.getByRole('status').filter({ hasText: 'Dissolved O₂ shelved' });
  await expect(shelved).toContainText('by nobody'); // no authentication in the e2e Node-RED
  await expect(shelved).toContainText('until ');
  await expect(shelved).toContainText(why);
  await page.keyboard.press('Escape');

  // unshelved: it counts again
  await named(list, 'Unshelve E2E engine T1').click();
  await expect(t1.locator('.pri')).toHaveText('P2');
  await expect(t1.getByLabel(/^Shelved/)).toHaveCount(0);

  // restore
  await inject(request, 'e2e_hae_ok');
  await clean(list);
});

test('a synoptic item shows its first-out chip; shelved, it drops its rail and shows the shelved chip, and its faceplate says who, until when and why', async ({
  page,
  request,
}) => {
  const list = await start(page, request);
  const rail = syn(page).getByRole('img', { name: 'Alarm priority 2, acknowledged' }); // no blink rule: never "unacknowledged"
  await expect(rail).toHaveCount(0);
  await expect(syn(page).getByRole('img', { name: /First-out/ })).toHaveCount(0);

  await inject(request, 'e2e_hae_pump_alarm');
  await expect(rail).toBeVisible();
  await expect(syn(page).getByRole('img', { name: 'First-out' })).toBeVisible();

  // the faceplate carries the first-out mark too
  await syn(page).getByRole('button', { name: 'pump feed' }).click();
  await expect(page.getByRole('dialog', { name: 'pump feed' })).toContainText('First-out');
  await page.keyboard.press('Escape');

  const why = `Pump under repair ${Date.now()}`;
  await shelve(list, 'E2E engine pump', why);
  await expect(rail).toHaveCount(0);
  await expect(syn(page).getByRole('img', { name: 'First-out, Shelved' })).toBeVisible();

  await syn(page).getByRole('button', { name: 'pump feed' }).click();
  const d = page.getByRole('dialog', { name: 'pump feed' });
  await expect(d).toBeVisible();
  const shelved = d.getByRole('region', { name: 'Shelved' });
  await expect(shelved).toContainText('by nobody');
  await expect(shelved).toContainText('until ');
  await expect(shelved).toContainText(why);
  await page.keyboard.press('Escape');

  await named(list, 'Unshelve E2E engine pump').click();
  await expect(rail).toBeVisible();
  await expect(syn(page).getByRole('img', { name: 'First-out' })).toBeVisible();

  // restore
  await inject(request, 'e2e_hae_ok');
  await clean(list);
  await expect(syn(page).getByRole('img', { name: /First-out/ })).toHaveCount(0);
});
