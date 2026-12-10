// #84: the page dialog has a Roles field that round-trips (a comma-separated text), with the hint that roles need
// authentication. The filtering itself is runtime behaviour, covered by test/users-roles.test.js: this Node-RED has no
// authentication, so a page with roles would be hidden from the dashboard the other specs deploy to.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, deployFlows, useFlow } = require('../helpers');

const fixture = [
  { id: 'e2e_pr_tab', type: 'tab', label: 'e2e page roles' },
  { id: 'e2e_pr_base', type: 'tessera-base', title: 'Roles', path: 'tessera' },
  { id: 'e2e_pr_page', type: 'tessera-page', base: 'e2e_pr_base', title: 'Alpha', path: 'a', order: 0, layout: 'grid' },
  {
    id: 'e2e_pr_stat',
    type: 'tessera-stat',
    z: 'e2e_pr_tab',
    page: 'e2e_pr_page',
    label: 'Stat',
    width: 3,
    height: 1,
    order: 0,
    wires: [],
  },
];

useFlow(test);
test.beforeEach(({ request }) => deployFlows(request, fixture));

test('the page dialog has a Roles field: empty by default, saved as text, shown again, with the hint', async ({
  page,
}) => {
  await openTesseraSidebar(page);
  const open = async () => {
    await expect(page.locator('.red-ui-tray')).toHaveCount(0);
    await page.evaluate(() => RED.editor.editConfig('', 'tessera-page', 'e2e_pr_page'));
  };
  await open();
  await expect(page.locator('#node-config-input-roles')).toHaveValue('');
  await expect(page.locator('.red-ui-tray')).toContainText('Roles need authentication');
  await page.locator('#node-config-input-roles').fill('operator, admin');
  await page.locator('#node-config-dialog-ok').click();
  expect(await page.evaluate(() => RED.nodes.node('e2e_pr_page').roles)).toBe('operator, admin');
  await open();
  await expect(page.locator('#node-config-input-roles')).toHaveValue('operator, admin');
  await page.locator('#node-config-dialog-cancel').click();
});
