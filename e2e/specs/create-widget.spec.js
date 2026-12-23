// A package as `npm create tessera-widget` writes it (#95), installed by global-setup with its example flow
const { test, expect } = require('@playwright/test');

test('the generated widget shows the value and its buttons change it in every browser', async ({ page, context }) => {
  const other = await context.newPage();
  const cell = (p) => p.locator('[data-cell="e2e-scaffold_widget"]');
  for (const p of [page, other]) {
    await p.goto('/tessera/#/e2e-scaffold');
    await expect(cell(p).getByRole('status')).toHaveText('50%');
  }
  // two at once: the runtime adds them, none is lost
  await cell(page).getByRole('button', { name: 'More' }).click();
  await cell(other).getByRole('button', { name: 'More' }).click();
  for (const p of [page, other]) await expect(cell(p).getByRole('status')).toHaveText('60%');
  await cell(page).getByRole('button', { name: 'Less' }).click({ clickCount: 2 });
  await expect(cell(other).getByRole('status')).toHaveText('50%');
});

test('it is in the palette of the builder, and its dialog has the shared rows', async ({ page }) => {
  await page.goto('/tessera/?edit=1#/overview');
  await page.getByPlaceholder('Search components…').fill('scaffold');
  await expect(page.locator('.palette')).toContainText('A number with buttons to change it');

  await page.goto('/');
  await page.waitForFunction(() => window.RED?.nodes?.node('e2e-scaffold_widget'));
  await page.evaluate(() => window.RED.editor.edit(window.RED.nodes.node('e2e-scaffold_widget')));
  await expect(page.locator('#node-input-step')).toHaveValue('5');
  await expect(page.locator('#node-input-tag')).toBeVisible();
  await expect(page.locator('#node-input-region')).toHaveValue('main');
});
