// The example flow of the shift report package (#315), alone in Node-RED as after importing it.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { useFlow } = require('../helpers');

const EXAMPLE = path.join(__dirname, '../../extensions/report/examples/Shift report.json');
const FOLDER = path.join(process.env.E2E_USER_DIR ?? '.', 'reports-e2e');
// it saves in the user directory of the suite
const example = JSON.parse(fs.readFileSync(EXAMPLE, 'utf8')).map((n) =>
  n.name === 'folder' ? { ...n, rules: [{ ...n.rules[0], to: `"${FOLDER}/" & filename` }] } : n,
);

useFlow(test, { fixture: example });

test('the example: the button makes a report of the last hour and saves it to disk', async ({ page }) => {
  await page.goto('/tessera/#/shift-report');
  await page.getByRole('button', { name: 'Report of the last hour' }).click();
  await expect(page.locator('[data-cell="tessera-report_last"]')).toContainText(
    /shift-report-\d{4}-\d\d-\d\d-last-hour\.pdf/,
    { timeout: 15_000 },
  );
  const [file] = fs.readdirSync(FOLDER);
  const pdf = fs.readFileSync(path.join(FOLDER, file));
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.subarray(-6).toString()).toContain('%%EOF');
  if (process.env.SHOTS) {
    fs.copyFileSync(path.join(FOLDER, file), `${process.env.SHOTS}/example.pdf`);
    await page.screenshot({ path: `${process.env.SHOTS}/report-page.png` });
  }
});
