// #454: what the flow hears of the screens. Fixture e2e/fixtures/screens.flow.json: the page Screens shows the events of
// the screens called "hall…" in one line, and the page Screens two the name of the screen where the button was pressed.
const { test, expect } = require('@playwright/test');

const log = (page) => page.locator('[data-cell="e2e_sc_log"]');
const button = (page) => page.locator('[data-cell="e2e_sc_go"]').getByRole('button');

test('the flow knows which screen connects, the page it shows and when it leaves', async ({ page, context }) => {
  test.setTimeout(60_000);
  await page.goto('/tessera/#/screens'); // a screen without a name, to look at the log
  await expect(log(page)).toBeVisible();

  const hall = await context.newPage();
  // the first socket is cut later on: a short failure of the network
  let cut;
  await hall.routeWebSocket(/\/tessera\/ws(\?.*)?$/, (ws) => {
    ws.connectToServer();
    cut ??= () => ws.close();
  });
  await hall.goto('/tessera/?screen=hall-1#/screens');
  await expect(log(page)).toContainText('connect hall-1 screens 1');

  await hall.evaluate(() => (location.hash = '#/screens-two'));
  await expect(log(page)).toContainText('page hall-1 screens-two 1');
  await button(hall).click();
  await expect(hall.locator('[data-cell="e2e_sc_who"]')).toContainText('hall-1');

  const back = hall.waitForEvent('websocket', { timeout: 15_000 }).catch(() => null);
  const again = hall.waitForFunction(() => !document.querySelector('[data-cell="e2e_sc_go"] button:disabled'));
  await cut();
  await Promise.all([back, again]);

  // a reload is the same name again: leave, then connect
  await hall.reload();
  await expect(log(page)).toContainText(
    'connect hall-1 screens 1 | page hall-1 screens-two 1 | leave hall-1 screens-two 0 | connect hall-1 screens-two 1',
  );

  await hall.close();
  await expect(log(page)).toContainText(/connect hall-1 screens-two 1 \| leave hall-1 screens-two 0\s*$/, {
    timeout: 20_000,
  });
});

test('the builder and its preview are not screens', async ({ page, context }) => {
  await page.goto('/tessera/#/screens');
  const before = await log(page).innerText();
  for (const query of ['?edit&screen=hall-9', '?preview&screen=hall-9', '?device=phone&screen=hall-9']) {
    const other = await context.newPage();
    await other.goto(`/tessera/${query}#/screens`);
    await expect(log(other)).toBeVisible();
    await other.close();
  }
  const last = await context.newPage();
  await last.goto('/tessera/?screen=hall-8#/screens');
  await expect(log(page)).toContainText('connect hall-8');
  await expect(log(page)).not.toContainText('hall-9');
  expect(before).not.toContain('hall-9');
});

test('the flow opens a page on a screen, and does not take away what someone is typing', async ({
  page,
  context,
  request,
}) => {
  const ask = async (id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
  await page.goto('/tessera/#/screens'); // another screen, that nobody moves
  await expect(log(page)).toBeVisible();
  const hall = await context.newPage();
  await hall.goto('/tessera/?screen=hall-2#/screens');
  await expect(log(page)).toContainText('connect hall-2 screens 1');

  await ask('e2e_sc_to_two');
  await expect(button(hall)).toBeVisible();
  await expect(log(page)).toContainText('page hall-2 screens-two 1');
  await ask('e2e_sc_to_one');
  await expect(log(hall)).toBeVisible();

  const text = hall.locator('[data-cell="e2e_sc_form"]').getByLabel('Text');
  await text.fill('half a no');
  await ask('e2e_sc_to_two');
  const notice = hall.getByRole('status').filter({ hasText: 'Open Screens two?' });
  await expect(notice).toBeVisible();
  await expect(text).toHaveValue('half a no');
  await expect(hall).toHaveURL(/#\/screens$/);
  await notice.getByRole('link', { name: 'Open the page' }).click();
  await expect(button(hall)).toBeVisible();
  await expect(notice).toBeHidden();

  // once it is sent there is nothing to lose
  await ask('e2e_sc_to_one');
  await text.fill('a whole note');
  await hall.locator('[data-cell="e2e_sc_form"]').getByRole('button', { name: 'Submit' }).click();
  await ask('e2e_sc_to_two');
  await expect(button(hall)).toBeVisible();

  await expect(log(page)).toBeVisible();
  await expect(page).toHaveURL(/#\/screens$/);
});

test('the flow shows and hides a page (#463)', async ({ page, context, request }) => {
  const ask = async (id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
  const link = (p) => p.getByRole('link', { name: 'Screens three' }).first();
  const text = page.locator('[data-cell="e2e_sc_form3"]').getByLabel('Text');
  const first = page.getByRole('navigation', { name: 'Pages' }).first().getByRole('link').first();

  // it starts hidden: its address opens the first page
  await page.goto('/tessera/#/screens-three');
  await expect(first).toHaveAttribute('aria-current', 'page');
  await expect(link(page)).toHaveCount(0);
  await expect(page).not.toHaveURL(/screens-three/);

  await ask('e2e_sc_show');
  await link(page).click();
  await expect(text).toBeVisible();

  // something typed is not lost
  await text.fill('half a no');
  await ask('e2e_sc_hide');
  const notice = page.getByRole('status').filter({ hasText: 'This page is hidden now' });
  await expect(notice).toBeVisible();
  await expect(link(page)).toHaveCount(0);
  await expect(text).toHaveValue('half a no');

  // shown again, the notice goes; with nothing typed the browser leaves by itself, and the link works the next time
  await ask('e2e_sc_show');
  await expect(notice).toBeHidden();
  await page.locator('[data-cell="e2e_sc_form3"]').getByRole('button', { name: 'Cancel' }).click();
  await ask('e2e_sc_hide');
  await expect(first).toHaveAttribute('aria-current', 'page');
  await expect(text).toHaveCount(0);

  // the builder has it, with its mark
  const builder = await context.newPage();
  await builder.goto('/tessera/?edit#/screens-three');
  await expect(builder.locator('[data-cell="e2e_sc_form3"]')).toBeVisible();
  await builder.getByRole('button', { name: 'Pages', exact: true }).click();
  await expect(builder.getByRole('dialog', { name: 'Pages' }).getByRole('img', { name: 'Hidden now' })).toHaveCount(1);
  await builder.close();

  await ask('e2e_sc_show');
  await link(page).click();
  await expect(text).toBeVisible();
  await ask('e2e_sc_hide');
  await expect(text).toHaveCount(0);
});
