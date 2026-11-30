// S7: the extension package (extensions/example-knob, installed next to the repo by global-setup)
// renders as a widget: it mounts, follows input messages and its changes leave the node.
// The page and flow are e2e/fixtures/knob.flow.json.
const { test, expect } = require('@playwright/test');

test('example-knob mounts, follows an input message and sends its changes', async ({ page, request }) => {
  const problems = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));

  await page.goto('/tessera/#/knob');
  const cell = page.locator('[data-cell="e2e_knob"]');
  // Playwright locators pierce the open Shadow DOM the extension mounts into
  const knob = cell.getByRole('slider', { name: 'Setpoint' });
  await expect(knob).toBeVisible();
  await expect(cell.locator('.skel')).toHaveCount(0);
  await expect(knob).toHaveAttribute('aria-valuemin', '0');
  await expect(knob).toHaveAttribute('aria-valuemax', '100');

  // inject (num 42) → the knob shows it
  expect((await request.post('/inject/e2e_knob_inject')).ok()).toBe(true);
  await expect(knob).toHaveAttribute('aria-valuenow', '42');
  await expect(cell).toContainText('42');

  // the user turns it (keyboard) → the new value reaches the flow
  await knob.focus();
  await knob.press('ArrowUp');
  await expect(knob).toHaveAttribute('aria-valuenow', '43');
  await expect.poll(async () => (await request.get('/e2e/knob')).json()).toEqual({ value: 43 });

  expect(problems).toEqual([]);
});
