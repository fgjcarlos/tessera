// #289: inline cell editing of the table, end to end — the editor in the cell, the pending state until the flow answers,
// a value saved for every browser, a rejection with its reason, and a value that never leaves the browser.
// Fixture: e2e/fixtures/table-edit.flow.json (page "Table edit": a table with a number, a text and a select column,
// `confirm` on, keyed by `sku`; injects that feed, confirm and reject; GET /e2e/tbl/last tells what the flow received).
// The flow's counter only grows: every assertion on it is relative to the value read at the start of the test.
const { test, expect } = require('@playwright/test');

const table = (page) => page.locator('[data-cell="e2e_tbl_table"]');
const cell = (page, sku, column) =>
  table(page).getByRole('row').filter({ hasText: sku }).locator(`[data-edit$=":${column}"]`);
const flow = async (request) => (await request.get('/e2e/tbl/last')).json();
const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const received = async (request, base, n) => {
  await expect.poll(async () => (await flow(request)).count).toBe(base + n);
  return flow(request);
};

test.use({ viewport: { width: 1400, height: 900 } });

let contexts = [];
const open = async (browser, qty = '5') => {
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const page = await ctx.newPage();
  await page.goto('/tessera/#/tbledit');
  await expect(cell(page, 'A1', 'qty')).toHaveText(qty);
  return page;
};

test.beforeEach(async ({ request }) => {
  await inject(request, 'e2e_tbl_feed'); // the two rows as they were deployed
});
test.afterEach(async () => {
  await Promise.all(contexts.map((c) => c.close()));
  contexts = [];
});

test('an edit is pending until the flow confirms it, then it is saved in every browser', async ({
  browser,
  request,
}) => {
  const a = await open(browser);
  const b = await open(browser);
  const base = (await flow(request)).count;

  await cell(a, 'A1', 'qty').click();
  const input = a.getByRole('spinbutton', { name: 'Qty' });
  await input.fill('42');
  await input.press('Enter');

  // pending: shown with the new value and said so, not saved anywhere yet
  await expect(cell(a, 'A1', 'qty')).toContainText('42');
  await expect(cell(a, 'A1', 'qty')).toContainText('waiting for confirmation');
  const got = await received(request, base, 1);
  expect(got.last).toEqual({ row: 'A1', column: 'qty', value: 42 });
  expect(got.edit).toBe('pending');
  await expect(cell(b, 'A1', 'qty')).toHaveText('5');

  await inject(request, 'e2e_tbl_confirm');
  await expect(cell(a, 'A1', 'qty')).toContainText('42');
  await expect(cell(a, 'A1', 'qty')).not.toContainText('waiting for confirmation');
  await expect(cell(b, 'A1', 'qty')).toHaveText('42');
  // a browser that opens later gets the saved value
  const late = await open(browser, '42');
  await expect(cell(late, 'A1', 'qty')).toHaveText('42');
});

test('a rejection puts the old value back and shows its reason', async ({ browser, request }) => {
  const a = await open(browser);
  const b = await open(browser);
  const base = (await flow(request)).count;

  await cell(a, 'B2', 'mode').click();
  await a.getByRole('combobox', { name: 'Mode' }).selectOption('run');
  await expect(cell(a, 'B2', 'mode')).toContainText('waiting for confirmation');
  expect((await received(request, base, 1)).last).toEqual({ row: 'B2', column: 'mode', value: 'run' });

  await inject(request, 'e2e_tbl_reject');
  await expect(table(a).getByRole('alert')).toContainText('Mode: Line is busy');
  await expect(cell(a, 'B2', 'mode')).toContainText('stop');
  await expect(cell(a, 'B2', 'mode')).toContainText('rejected: Line is busy');
  await expect(cell(a, 'B2', 'mode')).not.toContainText('waiting for confirmation');
  await expect(cell(b, 'B2', 'mode')).toHaveText('stop');
  await table(a).getByRole('button', { name: 'Dismiss' }).click();
  await expect(table(a).getByRole('alert')).toHaveCount(0);
});

test('an invalid value shows its error in the cell and never reaches the flow', async ({ browser, request }) => {
  const a = await open(browser);
  const base = (await flow(request)).count;

  await cell(a, 'A1', 'qty').click();
  const qty = a.getByRole('spinbutton', { name: 'Qty' });
  await qty.fill('500');
  await qty.press('Enter');
  await expect(table(a).getByRole('alert')).toContainText('Qty: Max 100');
  await expect(qty).toHaveAttribute('aria-invalid', 'true'); // the editor stays open
  await qty.press('Escape');
  await expect(qty).toHaveCount(0);
  await expect(cell(a, 'A1', 'qty')).toHaveText('5');

  await cell(a, 'A1', 'note').click();
  const note = a.getByRole('textbox', { name: 'Note' });
  await note.fill('zz');
  await note.press('Enter');
  await expect(table(a).getByRole('alert')).toContainText('Note: Does not match the format');
  // a valid one still goes: the counter proves the two refused values emitted nothing
  await note.fill('EF-3');
  await note.press('Enter');
  const got = await received(request, base, 1);
  expect(got.last).toEqual({ row: 'A1', column: 'note', value: 'EF-3' });
  await expect(table(a).getByRole('alert')).toHaveCount(0);
});

test('the keyboard edits: Enter opens, Tab saves and moves on, Escape cancels', async ({ browser, request }) => {
  const a = await open(browser);
  const base = (await flow(request)).count;

  await cell(a, 'A1', 'qty').focus();
  await a.keyboard.press('Enter');
  const qty = a.getByRole('spinbutton', { name: 'Qty' });
  await expect(qty).toBeFocused();
  await qty.fill('55');
  await a.keyboard.press('Tab');
  await expect(cell(a, 'A1', 'qty')).toContainText('55');
  await expect(cell(a, 'A1', 'note')).toBeFocused(); // the next editable cell

  await a.keyboard.press('Enter');
  const note = a.getByRole('textbox', { name: 'Note' });
  await note.fill('XX-9');
  await a.keyboard.press('Escape');
  await expect(note).toHaveCount(0);
  await expect(cell(a, 'A1', 'note')).toBeFocused();
  await expect(cell(a, 'A1', 'note')).toHaveText('AB-1');

  const got = await received(request, base, 1); // the cancelled one sent nothing
  expect(got.last).toEqual({ row: 'A1', column: 'qty', value: 55 });
  await inject(request, 'e2e_tbl_confirm');
  await expect(cell(a, 'A1', 'qty')).not.toContainText('waiting for confirmation');
});
