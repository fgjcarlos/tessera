// #335: a number field of the form turns a decimal comma into a point as it is typed, and refuses what is not a decimal
// number (hexadecimal, two separators) with "Not a number" (the server re-check is in test/form.test.js). Uses the demo's "New batch" form (m_form).
const { test, expect } = require('@playwright/test');

test.use({ viewport: { width: 1200, height: 800 } });

const tile = (page) => page.locator('[data-cell="m_form"]');
const size = (page) => tile(page).getByLabel('Batch size');

test.beforeEach(async ({ page }) => {
  await page.goto('/tessera/#/media');
  await expect(size(page)).toHaveValue('1200');
});

test('a comma becomes a point as it is typed', async ({ page }) => {
  await size(page).fill('');
  await size(page).pressSequentially('2,5');
  await expect(size(page)).toHaveValue('2.5');
  await size(page).fill('');
  await size(page).pressSequentially('1,000');
  await expect(size(page)).toHaveValue('1.000');
});

for (const raw of ['0x10', '1,000,000']) {
  test(`${raw} is not a number`, async ({ page }) => {
    await size(page).fill(raw);
    await tile(page)
      .getByRole('button', { name: /submit|start/i })
      .click();
    await expect(tile(page).getByText('Not a number')).toBeVisible();
    await expect(size(page)).toHaveAttribute('aria-invalid', 'true');
  });
}
