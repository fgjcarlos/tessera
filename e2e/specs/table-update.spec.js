// #462: the update mode of the table. A message changes the rows with its keys, and what each browser was doing with the
// table (order, search, scroll, the row picked) stays. Page and flow: e2e/fixtures/table-update.flow.json: the body of
// POST /e2e/tup is the message the table gets; GET /e2e/tup gives the error a catch node got for it and the row clicked.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar } = require('../helpers');

const table = (page) => page.locator('[data-cell="e2e_tup_table"]');
const row = (page, id) => table(page).getByRole('row').filter({ hasText: id });
const names = (page) => table(page).locator('.row.body [role="cell"]:first-child').allInnerTexts();
const send = async (request, data) => expect((await request.post('/e2e/tup', { data })).ok()).toBe(true);
const last = async (request) => (await request.get('/e2e/tup')).json();
const machines = (n) =>
  Array.from({ length: n }, (_, i) => ({ id: `M-${String(i + 1).padStart(2, '0')}`, line: `L${(i % 3) + 1}`, qty: i }));

const reset = async (request, n) => {
  await send(request, { payload: [] });
  await send(request, { payload: machines(n) });
};
const open = async (page) => {
  await page.goto('/tessera/#/tblupdate');
  await expect(row(page, 'M-01')).toBeVisible();
};

test('one row changes, one is added and one is taken out; the others keep their values', async ({ page, request }) => {
  await reset(request, 4);
  await open(page);
  await send(request, {
    payload: [
      { id: 'M-02', qty: 777 },
      { id: 'M-05', line: 'L9', qty: 5 },
      { id: 'M-03', _remove: true },
    ],
  });
  await expect(row(page, 'M-02')).toContainText('777');
  await expect(row(page, 'M-02')).toContainText('L2');
  await expect.poll(() => names(page)).toEqual(['M-01', 'M-02', 'M-04', 'M-05']);
  expect((await last(request)).error).toBe(null);
});

test('a browser keeps its order, its search and the row it picked; a click still sends the right row', async ({
  page,
  request,
}) => {
  await reset(request, 6);
  await open(page);
  await table(page).getByRole('button', { name: 'Qty' }).click();
  await table(page).getByRole('button', { name: 'Qty' }).click(); // the largest first
  await table(page).getByRole('textbox', { name: 'Search rows' }).fill('L1'); // M-01 and M-04
  await expect.poll(() => names(page)).toEqual(['M-04', 'M-01']);
  await row(page, 'M-01').click();
  await expect(row(page, 'M-01')).toHaveClass(/picked/);
  await send(request, {
    payload: [
      { id: 'M-01', qty: 50 },
      { id: 'M-02', qty: 90 },
    ],
  });
  await expect.poll(() => names(page)).toEqual(['M-01', 'M-04']); // it goes to its new place in the order
  await expect(row(page, 'M-01')).toHaveClass(/picked/);
  await expect(table(page).getByRole('textbox', { name: 'Search rows' })).toHaveValue('L1');
  await row(page, 'M-01').click();
  await expect.poll(async () => (await last(request)).clicked).toEqual({ id: 'M-01', line: 'L1', qty: 50 });
});

test('the scroll position stays while the rows in view change', async ({ page, request }) => {
  await reset(request, 80);
  await open(page);
  const list = table(page).getByRole('table');
  await list.evaluate((el) => (el.scrollTop = 1520)); // 40 rows down
  await expect(row(page, 'M-43')).toBeVisible();
  await send(request, {
    payload: [
      { id: 'M-43', qty: 4343 },
      { id: 'M-81', line: 'L1', qty: 1 },
    ],
  });
  await expect(row(page, 'M-43')).toContainText(/4.?343/);
  expect(await list.evaluate((el) => el.scrollTop)).toBe(1520);
});

test('a row without the key is an error a catch node gets, and nothing changes', async ({ page, request }) => {
  await reset(request, 3);
  await open(page);
  await send(request, { payload: [{ id: 'M-01', qty: 999 }, { qty: 1 }] });
  await expect.poll(async () => (await last(request)).error).toMatch(/a row has no "id"; the table was not changed/);
  await send(request, { payload: { id: 'M-02', qty: 222 } });
  await expect(row(page, 'M-02')).toContainText('222');
  await expect(row(page, 'M-01')).not.toContainText('999');
});

test('the dialog asks for the Row key while the table updates rows', async ({ page }) => {
  await openTesseraSidebar(page);
  await page.evaluate(() => RED.editor.edit(RED.nodes.node('e2e_tup_table')));
  const form = page.locator('#dialog-form');
  const tip = form.locator('#node-table-update-tip');
  await expect(form.locator('#node-input-mode')).toHaveValue('update');
  await expect(tip).toBeHidden();
  await form.locator('#node-input-rowKey').fill('');
  await expect(tip).toBeVisible();
  await form.locator('#node-input-mode').selectOption('append');
  await expect(tip).toBeHidden();
  await page.locator('#node-dialog-cancel').click();
});
