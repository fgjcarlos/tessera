// Panel doctor (#305): the Tessera sidebar lists what is wrong, from the editor's own checks (over the flow as it
// is in the editor) and from GET /tessera/doctor (mocked here with one finding); a link reveals the widget.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar } = require('../helpers');

const runtime = {
  check: 'tag-stale',
  dashboard: 'tessera',
  widget: 'e2e_doc_gauge',
  page: 'e2e_doc_page',
  tag: 'PLC1/E2E',
  browser: null,
  message: 'Tag PLC1/E2E has not received a value for 10 minutes.',
  fix: 'Check the node that writes PLC1/E2E.',
};

test('the panel doctor merges the editor checks and the runtime findings, and a link reveals the widget', async ({
  page,
}) => {
  await page.route('**/tessera/doctor', (r) => r.fulfill({ json: { findings: [runtime], browsers: 0 } }));
  await openTesseraSidebar(page);
  await page.locator('.tessera-sidebar').getByRole('button', { name: 'Panel doctor…' }).click();
  const tray = page.locator('.tessera-doctor');
  const group = tray.locator('.tessera-doctor-dashboard', { hasText: '/tessera' });
  await expect(group).toBeVisible();
  const mine = tray.locator('.tessera-doctor-finding', { hasText: 'Doctor gauge' });
  await expect(mine).toHaveCount(1);
  await expect(mine).toContainText(
    '"Doctor gauge" (gauge) shows nothing until a message or a tag arrives: it has no tag and nothing is wired to it.',
  );
  await expect(mine).toContainText('Set its Tag in its settings, or wire a node to its input.');
  await expect(tray.locator('[data-check="tag-stale"]')).toContainText(runtime.message);
  await expect(tray.locator('[data-check="tag-stale"]')).toContainText(runtime.fix);

  expect(await page.evaluate(() => RED.workspaces.active())).not.toBe('e2e_doc_tab');
  await mine.getByRole('link', { name: 'Show widget' }).click();
  await expect(page.locator('.tessera-doctor')).toHaveCount(0); // the tray closed
  await expect.poll(() => page.evaluate(() => RED.workspaces.active())).toBe('e2e_doc_tab');
});

test('a user without permission is told why, and a network error is caught with the editor checks still shown', async ({
  page,
}) => {
  await page.route('**/tessera/doctor', (r) => r.fulfill({ status: 403, body: '' }));
  await openTesseraSidebar(page);
  await page.locator('.tessera-sidebar').getByRole('button', { name: 'Panel doctor…' }).click();
  await expect(page.locator('.tessera-doctor .tessera-audit-status')).toContainText(
    'You need permission to read the flows (flows.read) to run the panel doctor, or your editor session expired: sign in again.',
  );
  await expect(page.locator('.tessera-doctor-finding', { hasText: 'Doctor gauge' })).toHaveCount(1);
  await page.locator('#tessera-doctor-close').click();

  await page.unroute('**/tessera/doctor');
  await page.route('**/tessera/doctor', (r) => r.abort());
  await page.locator('.tessera-sidebar').getByRole('button', { name: 'Panel doctor…' }).click();
  await expect(page.locator('.tessera-doctor .tessera-audit-status')).toContainText('the panel doctor request failed');
  await page.locator('#tessera-doctor-close').click();
});
