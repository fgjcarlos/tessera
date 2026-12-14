// Audit log viewer (#303): the Tessera sidebar opens a tray that filters the audit log and exports it as CSV.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar } = require('../helpers');

test('the sidebar audit log lists the filtered entries and downloads them as CSV', async ({ page }) => {
  // an entry as the runtime writes it, with a user only this spec uses (other specs' deploys are in the log too)
  const dir = path.join(process.env.E2E_USER_DIR, 'tessera-audit');
  const time = new Date().toISOString();
  fs.mkdirSync(dir, { recursive: true });
  const entry = {
    time,
    kind: 'config',
    source: 'deploy',
    deploy: 'full',
    user: { name: 'e2e-auditor' },
    ip: '10.0.0.9',
    changes: [
      {
        dashboard: 'b1',
        id: 'e2e_audit_w',
        type: 'tessera-gauge',
        name: '=Boiler',
        action: 'changed',
        before: { max: 80 },
        after: { max: 120 },
      },
    ],
  };
  fs.appendFileSync(path.join(dir, `${time.slice(0, 10)}.jsonl`), JSON.stringify(entry) + '\n');

  await openTesseraSidebar(page);
  await page.locator('.tessera-sidebar').getByRole('button', { name: 'Audit log…' }).click();
  const tray = page.locator('.tessera-audit');
  await tray.getByLabel('User').fill('E2E-AUDITOR');
  await tray.getByRole('button', { name: 'Search' }).click();
  const rows = tray.locator('tbody tr');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('e2e-auditor');
  await expect(rows.first()).toContainText('=Boiler · gauge');
  await expect(rows.first()).toContainText('max: 80 → 120');
  await expect(tray.locator('.tessera-audit-status')).toHaveText('1 row');

  await tray.getByLabel('Kind').selectOption('alarm');
  await tray.getByRole('button', { name: 'Search' }).click();
  await expect(tray.locator('.tessera-audit-status')).toHaveText('Nothing matches these filters.');
  await tray.getByLabel('Kind').selectOption('config');

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    tray.getByRole('button', { name: 'Export CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^tessera-audit-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = fs.readFileSync(await download.path(), 'utf8');
  const lines = text.replace(/^﻿/, '').split('\r\n');
  expect(lines[0]).toBe(
    'time,kind,action,user,ip,source,deploy,dashboard,node,type,name,alarm,before,after,reason,until',
  );
  expect(lines).toHaveLength(2);
  // a cell starting with = is text in a spreadsheet, not a formula
  expect(lines[1]).toContain(",tessera-gauge,'=Boiler,,");
  await page.locator('#tessera-audit-close').click();
});

test('a user without the deploy permission is told why the audit log does not open', async ({ page }) => {
  // Node-RED answers 401 when the editor user lacks flows.write
  await page.route('**/tessera/audit?*', (r) => r.fulfill({ status: 401, body: '' }));
  await openTesseraSidebar(page);
  await page.locator('.tessera-sidebar').getByRole('button', { name: 'Audit log…' }).click();
  await expect(page.locator('.tessera-audit-status')).toHaveText(
    'You need permission to deploy (flows.write) to read the audit log, or your editor session expired: sign in again.',
  );
  await expect(page.locator('.tessera-audit tbody tr')).toHaveCount(0);
  await page.locator('#tessera-audit-close').click();
});
