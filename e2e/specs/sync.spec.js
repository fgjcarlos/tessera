// S6: two browsers stay in sync. Two independent contexts (own WebSocket each) on the same page:
// a change made in one shows up in the other.
const { test, expect } = require('@playwright/test');

const cell = (page, id) => page.locator(`[data-cell="${id}"]`);

test.beforeEach(async ({ request }) => {
  expect((await request.post('/inject/e2e_rt_reset')).ok()).toBe(true); // switch off, slider 0
});

test('a switch and a slider changed in one browser follow in the other', async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  try {
    for (const p of [a, b]) {
      await p.goto('/tessera/#/roundtrip');
      await expect(cell(p, 'e2e_rt_switch').getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    }

    await cell(a, 'e2e_rt_switch').getByRole('switch').click();
    await expect(cell(b, 'e2e_rt_switch').getByRole('switch')).toHaveAttribute('aria-checked', 'true');

    await cell(b, 'e2e_rt_slider').getByRole('slider').fill('64');
    await expect(cell(a, 'e2e_rt_slider')).toContainText('64');
    await expect(cell(a, 'e2e_rt_slider').getByRole('slider')).toHaveValue('64');

    // and back: the first browser's change is not a one-way street
    await cell(b, 'e2e_rt_switch').getByRole('switch').click();
    await expect(cell(a, 'e2e_rt_switch').getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  } finally {
    await a.context().close();
    await b.context().close();
  }
});

test('a browser that opens later starts from the current state', async ({ browser, page }) => {
  await page.goto('/tessera/#/roundtrip');
  await cell(page, 'e2e_rt_switch').getByRole('switch').click();
  await expect(cell(page, 'e2e_rt_switch').getByRole('switch')).toHaveAttribute('aria-checked', 'true');

  const late = await (await browser.newContext()).newPage();
  try {
    await late.goto('/tessera/#/roundtrip');
    await expect(cell(late, 'e2e_rt_switch').getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  } finally {
    await late.context().close();
  }
});
