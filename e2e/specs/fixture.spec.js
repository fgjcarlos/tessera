// Harness smoke: the extra fixture page (example-knob, from e2e/fixtures/knob.flow.json) is served.
// The extension scenario itself (S7) builds on this page.
const { test, expect } = require('@playwright/test');

test('the example-knob fixture page renders its widget', async ({ page }) => {
  await page.goto('/tessera/#/knob');
  await expect(page.locator('[data-cell="e2e_knob"]')).toBeVisible();
  await expect(page.locator('[data-cell="e2e_knob"]')).toContainText('Setpoint');
});
