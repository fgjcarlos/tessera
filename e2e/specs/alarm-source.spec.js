// #264 (part 3 of #159): two alarm lists bound (Source) to one tessera-alarm-rules node. A tag over its limit raises the
// alarm in both lists, and Ack in one of them goes to the rules node, which shows it acknowledged in both.
// Page and flow: e2e/fixtures/alarm-source.flow.json. The spec only injects values (it changes no flow); the shared
// Node-RED may still hold an alarm from a retry, so each run starts by clearing and acknowledging it.
const { test, expect } = require('@playwright/test');

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const cell = (page, id) => page.locator(`[data-cell="e2e_as_${id}"]`);
const ack = (c) => c.getByRole('button', { name: 'Acknowledge E2E tank high' });

test('an alarm raised through the tag shows in both bound lists, and Ack in one acknowledges it in both', async ({
  page,
  request,
}) => {
  await inject(request, 'e2e_as_low'); // known start: tag normal
  await page.goto('/tessera/#/alarm-source');
  const [short, long] = [cell(page, 'short'), cell(page, 'long')];
  await expect(short).toBeVisible();
  while ((await ack(short).count()) > 0) await ack(short).click(); // a leftover cleared alarm from a retry
  await expect(short.getByText('All clear')).toBeVisible();
  await expect(long.getByText('All clear')).toBeVisible();

  await inject(request, 'e2e_as_high');
  for (const c of [short, long]) {
    await expect(c.getByRole('list').getByText('E2E tank high')).toBeVisible();
    await expect(ack(c)).toBeVisible();
  }

  await ack(short).click();
  for (const c of [short, long]) {
    await expect(c.getByText('Acked')).toBeVisible();
    await expect(ack(c)).toHaveCount(0);
  }

  // restore: the tag back to normal clears the acknowledged alarm, which leaves both lists (to the history)
  await inject(request, 'e2e_as_low');
  for (const c of [short, long]) await expect(c.getByText('All clear')).toBeVisible();
});
