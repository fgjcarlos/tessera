// #289: inline cell editing of the table, end to end — the editor in the cell, the pending state until the flow answers,
// a value saved for every browser, a rejection with its reason, and a value that never leaves the browser.
// Fixture: e2e/fixtures/table-edit.flow.json (page "Table edit": a table with a number, a text and a select column,
// `confirm` on, keyed by `sku`; injects that feed, confirm and reject; GET /e2e/tbl/last tells what the flow received).
// The flow's counter only grows: every assertion on it is relative to the value read at the start of the test.
// #336: a second table on the page, `e2e_tbl_short`, gives up on an edit after 2 s (`confirmTimeout`); the specs that
// drop the socket do it on a page of their own, which they close.
const { test, expect } = require('@playwright/test');

const table = (page, id = 'e2e_tbl_table') => page.locator(`[data-cell="${id}"]`);
const cell = (page, sku, column, id) =>
  table(page, id).getByRole('row').filter({ hasText: sku }).locator(`[data-edit$=":${column}"]`);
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

test('a pending edit survives a rows refresh: the marker, the CSV and the edit guard follow the row (#334)', async ({
  browser,
  request,
}) => {
  const a = await open(browser);
  const base = (await flow(request)).count;
  await cell(a, 'A1', 'qty').click();
  const input = a.getByRole('spinbutton', { name: 'Qty' });
  await input.fill('43');
  await input.press('Enter');
  await expect(cell(a, 'A1', 'qty')).toContainText('waiting for confirmation');
  await received(request, base, 1);

  // the flow sends the rows again: new server ids, A1 kept by its rowKey
  await inject(request, 'e2e_tbl_feed');
  await expect(cell(a, 'A1', 'qty')).toContainText('43');
  await expect(cell(a, 'A1', 'qty')).toContainText('waiting for confirmation');
  // the export still has the pending value
  const [download] = await Promise.all([
    a.waitForEvent('download'),
    table(a).getByRole('button', { name: 'Export as CSV' }).click(),
  ]);
  const csv = require('fs').readFileSync(await download.path(), 'utf8');
  expect(csv.split('\r\n').find((l) => l.startsWith('A1,'))).toMatch(/^A1,43,/);
  // and the cell cannot be edited again while the flow holds the first edit
  await cell(a, 'A1', 'qty').click();
  await expect(a.getByRole('spinbutton', { name: 'Qty' })).toHaveCount(0);

  await inject(request, 'e2e_tbl_confirm');
  await expect(cell(a, 'A1', 'qty')).not.toContainText('waiting for confirmation');
  await expect(cell(a, 'A1', 'qty')).toContainText('43');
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

  // the valid edit is pending: answer it, so nothing waits on the shared flow when the next test starts
  await expect(cell(a, 'A1', 'note')).toContainText('waiting for confirmation');
  await inject(request, 'e2e_tbl_reject_note');
  await expect(cell(a, 'A1', 'note')).not.toContainText('waiting for confirmation');
  await expect(cell(a, 'A1', 'note')).toContainText('AB-1');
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

test('an edit the flow never answers is given up on: the cell goes back, the reason shows, it can be edited again', async ({
  browser,
  request,
}) => {
  const a = await open(browser);
  const b = await open(browser);
  const base = (await flow(request)).count;

  await cell(a, 'A1', 'qty', 'e2e_tbl_short').click();
  const input = a.getByRole('spinbutton', { name: 'Qty' });
  await input.fill('77');
  await input.press('Enter');
  await expect(cell(a, 'A1', 'qty', 'e2e_tbl_short')).toContainText('waiting for confirmation');
  expect((await received(request, base, 1)).last).toEqual({ row: 'A1', column: 'qty', value: 77 });

  // 2 s later nobody answered: back to 5, said why, in this browser only
  await expect(cell(a, 'A1', 'qty', 'e2e_tbl_short')).toContainText('rejected: The flow did not answer');
  await expect(cell(a, 'A1', 'qty', 'e2e_tbl_short')).toContainText('5');
  await expect(cell(a, 'A1', 'qty', 'e2e_tbl_short')).not.toContainText('waiting for confirmation');
  await expect(table(a, 'e2e_tbl_short').getByRole('alert')).toContainText('Qty: The flow did not answer');
  await expect(cell(b, 'A1', 'qty', 'e2e_tbl_short')).toHaveText('5');

  // nothing is blocked: the cell opens its editor again
  await cell(a, 'A1', 'qty', 'e2e_tbl_short').click();
  await expect(a.getByRole('spinbutton', { name: 'Qty' })).toBeVisible();
  await a.keyboard.press('Escape');
});

test('a cell left waiting by an answer the browser never got is freed when it connects again', async ({ browser }) => {
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const a = await ctx.newPage();
  const links = []; // the server side of every connection the page opened
  let lose = true;
  let lost = 0;
  await a.routeWebSocket(/\/tessera\/ws(\?.*)?$/, (ws) => {
    const server = ws.connectToServer();
    links.push(server);
    ws.onMessage((m) => server.send(m));
    // the per-client answer of an edit is lost on the way (a socket that dropped at the wrong moment)
    server.onMessage((m) => (lose && typeof m === 'string' && m.includes('"editResult"') ? lost++ : ws.send(m)));
  });
  await a.goto('/tessera/#/tbledit');
  const short = (sku, column) => cell(a, sku, column, 'e2e_tbl_short');
  await expect(short('A1', 'qty')).toHaveText('5');

  await short('A1', 'qty').click();
  const input = a.getByRole('spinbutton', { name: 'Qty' });
  await input.fill('31');
  await input.press('Enter');
  await expect(short('A1', 'qty')).toContainText('waiting for confirmation');
  // the table gave up after 2 s and said so, to nobody: the browser still waits, and the cell cannot be edited
  await expect.poll(() => lost, { timeout: 10_000 }).toBe(1);
  await short('A1', 'qty').click();
  await expect(a.getByRole('spinbutton', { name: 'Qty' })).toHaveCount(0);
  await expect(short('A1', 'qty')).toContainText('waiting for confirmation');

  // the connection drops and comes back: the server says it waits for nothing of this browser
  lose = false;
  const before = links.length;
  await links[0].close();
  await expect.poll(() => links.length, { timeout: 15_000 }).toBeGreaterThan(before);
  await expect(short('A1', 'qty')).toContainText('rejected: The edit was lost');
  await expect(short('A1', 'qty')).not.toContainText('waiting for confirmation');
  await expect(table(a, 'e2e_tbl_short').getByRole('alert')).toContainText('The edit was lost');
  await short('A1', 'qty').click();
  await expect(a.getByRole('spinbutton', { name: 'Qty' })).toBeVisible();
  await a.keyboard.press('Escape');
});

test('a browser whose connection dropped gets the answer to its waiting edit once it is back', async ({
  browser,
  request,
}) => {
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const a = await ctx.newPage();
  const links = []; // the server side of every connection the page opened
  await a.routeWebSocket(/\/tessera\/ws(\?.*)?$/, (ws) => {
    const server = ws.connectToServer();
    links.push(server);
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => ws.send(m));
  });
  await a.goto('/tessera/#/tbledit');
  await expect(cell(a, 'A1', 'qty')).toHaveText('5');
  const base = (await flow(request)).count;

  await cell(a, 'A1', 'qty').click();
  const input = a.getByRole('spinbutton', { name: 'Qty' });
  await input.fill('44');
  await input.press('Enter');
  expect((await received(request, base, 1)).last).toEqual({ row: 'A1', column: 'qty', value: 44 });
  await expect(cell(a, 'A1', 'qty')).toContainText('waiting for confirmation');

  // the connection drops (the page reconnects, as another browser to the server): the edit is still waiting for the flow
  const before = links.length;
  await links[0].close();
  await expect.poll(() => links.length, { timeout: 15_000 }).toBeGreaterThan(before);
  await expect(cell(a, 'A1', 'qty')).toContainText('waiting for confirmation');

  await inject(request, 'e2e_tbl_confirm');
  await expect(cell(a, 'A1', 'qty')).toContainText('44');
  await expect(cell(a, 'A1', 'qty')).not.toContainText('waiting for confirmation');
});

test('a browser away while the rows were replaced keeps its waiting edit when it is back (#371)', async ({
  browser,
  request,
}) => {
  const ctx = await browser.newContext();
  contexts.push(ctx);
  const a = await ctx.newPage();
  const links = []; // the server side of every connection the page opened
  let away = false;
  let missed = 0;
  await a.routeWebSocket(/\/tessera\/ws(\?.*)?$/, (ws) => {
    const server = ws.connectToServer();
    links.push(server);
    ws.onMessage((m) => server.send(m));
    // while away, nothing reaches the page (the rows refresh and its pendingMoved included)
    server.onMessage((m) => (away ? String(m).includes('"e2e_tbl_table"') && missed++ : ws.send(m)));
  });
  await a.goto('/tessera/#/tbledit');
  await expect(cell(a, 'A1', 'qty')).toHaveText('5');
  const base = (await flow(request)).count;

  await cell(a, 'A1', 'qty').click();
  const input = a.getByRole('spinbutton', { name: 'Qty' });
  await input.fill('45');
  await input.press('Enter');
  await received(request, base, 1);
  await expect(cell(a, 'A1', 'qty')).toContainText('waiting for confirmation');

  // the flow sends the rows again (new server ids, A1 kept by its rowKey) while the page hears nothing, then it reconnects
  away = true;
  await inject(request, 'e2e_tbl_feed');
  await expect.poll(() => missed).toBeGreaterThan(0);
  away = false;
  const before = links.length;
  await links[0].close();
  await expect.poll(() => links.length, { timeout: 15_000 }).toBeGreaterThan(before);

  // not lost: the marker and the edit guard follow the row
  await expect(cell(a, 'A1', 'qty')).toContainText('45');
  await expect(cell(a, 'A1', 'qty')).toContainText('waiting for confirmation');
  await expect(table(a).getByRole('alert')).toHaveCount(0);
  await cell(a, 'A1', 'qty').click();
  await expect(a.getByRole('spinbutton', { name: 'Qty' })).toHaveCount(0);

  await inject(request, 'e2e_tbl_confirm');
  await expect(cell(a, 'A1', 'qty')).toContainText('45');
  await expect(cell(a, 'A1', 'qty')).not.toContainText('waiting for confirmation');
});
