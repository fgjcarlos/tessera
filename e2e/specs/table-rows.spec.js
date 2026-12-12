// #291: add and delete rows and the read-only switch of the table, end to end — the form at the foot of the table, the
// values checked in the browser, a message { op, row } to the flow, a confirmation before a delete, and msg.ui.readOnly.
// Fixture: e2e/fixtures/table-rows.flow.json (page "Table rows": rows A1 and B2, columns SKU (a letter and digits), Qty
// (0-100) and Kind; `addRow` with the label "New batch" and `deleteRow` on, keyed by `sku`; the flow applies the add and
// the delete and sends the rows back; GET /e2e/trow/last tells what it received). The flow's counter only grows: every
// assertion on it is relative to the value read at the start of the test, and a valid add proves that what came before
// it (an invalid value, a cancel, a No) sent nothing.
const { test, expect } = require('@playwright/test');

const table = (page) => page.locator('[data-cell="e2e_trow_table"]');
const row = (page, sku) => table(page).getByRole('row').filter({ hasText: sku });
const addButton = (page) => table(page).getByRole('button', { name: 'New batch' });
const form = (page) => table(page).getByRole('row', { name: 'New row' });
const flow = async (request) => (await request.get('/e2e/trow/last')).json();
const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const received = async (request, base, n) => {
  await expect.poll(async () => (await flow(request)).count).toBe(base + n);
  return flow(request);
};
const fill = async (page, sku, qty, kind) => {
  await form(page).getByRole('textbox', { name: 'SKU' }).fill(sku);
  await form(page).getByRole('spinbutton', { name: 'Qty' }).fill(qty);
  if (kind) await form(page).getByRole('combobox', { name: 'Kind' }).selectOption(kind);
};

test.use({ viewport: { width: 1400, height: 900 } });

let contexts = [];
const open = async (browser) => {
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const page = await ctx.newPage();
  await page.goto('/tessera/#/tblrows');
  await expect(row(page, 'B2')).toBeVisible();
  return page;
};

test.beforeEach(async ({ request }) => {
  await inject(request, 'e2e_trow_ro_off');
  await inject(request, 'e2e_trow_feed'); // the two rows as they were deployed
});
test.afterEach(async ({ request }) => {
  await Promise.all(contexts.map((c) => c.close()));
  contexts = [];
  await inject(request, 'e2e_trow_ro_off');
});

test('Add opens a blank row with the editors; a valid row is sent and shows once the flow sends the rows', async ({
  browser,
  request,
}) => {
  const a = await open(browser);
  const b = await open(browser);
  const base = (await flow(request)).count;

  await addButton(a).click();
  await expect(form(a)).toBeVisible();
  await expect(form(a).getByRole('textbox', { name: 'SKU' })).toBeFocused();
  await fill(a, 'D4', '3', 'done');
  await form(a).getByRole('button', { name: 'Save' }).click();

  const got = await received(request, base, 1);
  expect(got.last).toEqual({ op: 'add', row: { sku: 'D4', qty: 3, kind: 'done' } });
  expect(got.op).toBe('add');
  await expect(form(a)).toHaveCount(0);
  await expect(row(a, 'D4')).toContainText('3'); // the flow answered with the rows
  await expect(row(b, 'D4')).toBeVisible();
});

test('an invalid value shows its error like an edit and never reaches the flow; Enter saves a valid one', async ({
  browser,
  request,
}) => {
  const a = await open(browser);
  const base = (await flow(request)).count;

  await addButton(a).click();
  await fill(a, 'E5', '500');
  await form(a).getByRole('button', { name: 'Save' }).click();
  await expect(table(a).getByRole('alert')).toContainText('Qty: Max 100');
  await expect(form(a).getByRole('spinbutton', { name: 'Qty' })).toHaveAttribute('aria-invalid', 'true');
  await expect(form(a)).toBeVisible(); // the form stays open

  await fill(a, 'lower', '5');
  await form(a).getByRole('textbox', { name: 'SKU' }).press('Enter');
  await expect(table(a).getByRole('alert')).toContainText('SKU: Does not match the format');
  await expect(form(a)).toBeVisible();

  await fill(a, 'E5', '50');
  await form(a).getByRole('spinbutton', { name: 'Qty' }).press('Enter');
  const got = await received(request, base, 1); // the two refused values emitted nothing
  expect(got.last).toEqual({ op: 'add', row: { sku: 'E5', qty: 50, kind: null } });
  await expect(form(a)).toHaveCount(0);
  await expect(row(a, 'E5')).toBeVisible();
});

test('Cancel and Escape close the form without sending anything', async ({ browser, request }) => {
  const a = await open(browser);
  const base = (await flow(request)).count;

  await addButton(a).click();
  await fill(a, 'F6', '1');
  await form(a).getByRole('button', { name: 'Cancel' }).click();
  await expect(form(a)).toHaveCount(0);

  await addButton(a).click();
  await fill(a, 'F6', '1');
  await form(a).getByRole('textbox', { name: 'SKU' }).press('Escape');
  await expect(form(a)).toHaveCount(0);
  await expect(addButton(a)).toBeFocused();
  await expect(row(a, 'F6')).toHaveCount(0);

  await addButton(a).click(); // a blank form is not sent either
  await form(a).getByRole('button', { name: 'Save' }).click();
  await expect(table(a).getByRole('alert')).toContainText('Nothing to add');
  await fill(a, 'G7', '2');
  await form(a).getByRole('button', { name: 'Save' }).click();
  const got = await received(request, base, 1); // the cancels and the blank form sent nothing
  expect(got.last).toEqual({ op: 'add', row: { sku: 'G7', qty: 2, kind: null } });
});

test('Delete asks inline: No sends nothing, Yes sends { op: "delete", row } and the flow removes the row', async ({
  browser,
  request,
}) => {
  const a = await open(browser);
  const b = await open(browser);
  const base = (await flow(request)).count;
  const ask = row(a, 'B2').getByRole('group', { name: 'Delete this row?' });
  const del = row(a, 'B2').getByRole('button', { name: 'Delete', exact: true });

  await del.click();
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'No' }).click();
  await expect(ask).toHaveCount(0);
  await expect(row(a, 'B2')).toBeVisible();

  await del.click();
  await ask.getByRole('button', { name: 'Yes' }).click();
  const got = await received(request, base, 1); // the No sent nothing
  expect(got.last).toEqual({ op: 'delete', row: 'B2' });
  expect(got.op).toBe('delete');
  await expect(row(a, 'B2')).toHaveCount(0);
  await expect(row(b, 'B2')).toHaveCount(0);
  await expect(row(a, 'A1')).toBeVisible();
});

test('msg.ui.readOnly hides Add and Delete and turns editing off; false gives them back', async ({
  browser,
  request,
}) => {
  const a = await open(browser);
  const edits = table(a).locator('[data-edit]');
  await expect(addButton(a)).toBeVisible();
  await expect(row(a, 'A1').getByRole('button', { name: 'Delete', exact: true })).toBeVisible();
  await expect(edits.first()).toBeVisible();
  await addButton(a).click(); // an open form closes for good when the table turns read-only
  await expect(form(a)).toBeVisible();

  await inject(request, 'e2e_trow_ro_on');
  await expect(form(a)).toHaveCount(0);
  await expect(addButton(a)).toHaveCount(0);
  await expect(table(a).getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);
  await expect(edits).toHaveCount(0);
  // a browser that opens later is read-only from its first paint
  const late = await open(browser);
  await expect(addButton(late)).toHaveCount(0);
  await expect(table(late).locator('[data-edit]')).toHaveCount(0);

  await inject(request, 'e2e_trow_ro_off');
  await expect(addButton(a)).toBeVisible();
  await expect(addButton(a)).toHaveAttribute('aria-expanded', 'false');
  await expect(form(a)).toHaveCount(0);
  await expect(row(a, 'A1').getByRole('button', { name: 'Delete', exact: true })).toBeVisible();
  await expect(edits.first()).toBeVisible();
});
