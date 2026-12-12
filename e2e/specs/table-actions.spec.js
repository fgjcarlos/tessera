// #290: row action buttons of the table, end to end — a click reaches the flow as { action, row }, a confirmation is
// inline in the row (Yes sends, No does not), a row's `_actions` hides or disables a button, and the keyboard does it all.
// Fixture: e2e/fixtures/table-actions.flow.json (page "Table actions": rows A1 (every action), B2 (`restart` hidden) and
// C3 (`restart` disabled); GET /e2e/tact/last tells what the flow received). The flow's counter only grows: every
// assertion on it is relative to the value read at the start of the test, and a marker click (an action that is sent at
// once) proves that what came before it sent nothing.
const { test, expect } = require('@playwright/test');

const table = (page) => page.locator('[data-cell="e2e_tact_table"]');
const row = (page, sku) => table(page).getByRole('row').filter({ hasText: sku });
const button = (page, sku, name) => row(page, sku).getByRole('button', { name, exact: true });
const flow = async (request) => (await request.get('/e2e/tact/last')).json();
const received = async (request, base, n) => {
  await expect.poll(async () => (await flow(request)).count).toBe(base + n);
  return flow(request);
};
// an unconfirmed action is sent at once: it is message `n` only if nothing was sent before it
const marker = async (page, request, base, n) => {
  await button(page, 'A1', 'Inspect').click();
  const got = await received(request, base, n);
  expect(got.last).toEqual({ action: 'inspect', row: 'A1' });
};

test.use({ viewport: { width: 1400, height: 900 } });

let contexts = [];
const open = async (browser) => {
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const page = await ctx.newPage();
  await page.goto('/tessera/#/tblact');
  await expect(row(page, 'C3')).toBeVisible();
  return page;
};

test.afterEach(async () => {
  await Promise.all(contexts.map((c) => c.close()));
  contexts = [];
});

test('a click sends { action, row } to the flow and does not click the row', async ({ browser, request }) => {
  const page = await open(browser);
  const base = (await flow(request)).count;

  await button(page, 'C3', 'Inspect').click();
  const got = await received(request, base, 1); // one message: the row click did not fire as well
  expect(got.last).toEqual({ action: 'inspect', row: 'C3' });
  expect(got.action).toBe('inspect');
});

test('a confirmation is inline in the row: No sends nothing, Yes sends', async ({ browser, request }) => {
  const page = await open(browser);
  const base = (await flow(request)).count;
  const ask = row(page, 'A1').getByRole('group', { name: 'Restart the line?' });

  await button(page, 'A1', 'Restart').click();
  await expect(ask).toBeVisible();
  await expect(ask).toContainText('Restart the line?');
  await ask.getByRole('button', { name: 'No' }).click();
  await expect(ask).toHaveCount(0);
  await expect(button(page, 'A1', 'Restart')).toBeVisible();
  await marker(page, request, base, 1); // the No sent nothing: the marker is the first message

  await button(page, 'A1', 'Restart').click();
  await ask.getByRole('button', { name: 'Yes' }).click();
  await expect(ask).toHaveCount(0);
  const got = await received(request, base, 2);
  expect(got.last).toEqual({ action: 'restart', row: 'A1' });
});

test('a row hides or disables an action through its `_actions`', async ({ browser, request }) => {
  const page = await open(browser);
  const base = (await flow(request)).count;

  await expect(button(page, 'A1', 'Restart')).toBeVisible();
  await expect(button(page, 'B2', 'Inspect')).toBeVisible();
  await expect(button(page, 'B2', 'Restart')).toHaveCount(0); // hidden
  const off = button(page, 'C3', 'Restart');
  await expect(off).toHaveAttribute('aria-disabled', 'true'); // shown, and said so
  await expect(off).toHaveAttribute('title', 'Restart (not available)');
  await off.click({ force: true }); // Playwright waits for aria-disabled buttons; a person can click it
  await expect(row(page, 'C3').getByRole('group')).toHaveCount(0); // no confirmation opens
  await marker(page, request, base, 1); // and nothing was sent
});

test('the keyboard runs an action, answers a confirmation and cancels it with Escape', async ({ browser, request }) => {
  const page = await open(browser);
  const base = (await flow(request)).count;
  const ask = row(page, 'A1').getByRole('group', { name: 'Restart the line?' });

  await button(page, 'A1', 'Inspect').focus();
  await page.keyboard.press('Enter');
  await received(request, base, 1);

  // Enter opens the confirmation, with focus on No; Escape closes it and gives the focus back to the button
  await button(page, 'A1', 'Restart').focus();
  await page.keyboard.press('Enter');
  await expect(ask.getByRole('button', { name: 'No' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(button(page, 'A1', 'Restart')).toBeFocused();

  // Shift+Tab reaches Yes, Enter sends
  await page.keyboard.press('Enter');
  await expect(ask.getByRole('button', { name: 'No' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(ask.getByRole('button', { name: 'Yes' })).toBeFocused();
  await page.keyboard.press('Enter');
  const got = await received(request, base, 2); // the Escape sent nothing
  expect(got.last).toEqual({ action: 'restart', row: 'A1' });
  await expect(ask).toHaveCount(0);
});
