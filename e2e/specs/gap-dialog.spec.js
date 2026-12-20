// #390: the Gap select of the tessera-base dialog in the Node-RED editor (#385 covered it only in the builder and with
// static template tests). Setting None in the dialog and deploying stores `gap: 'none'` and lays the dashboard out
// with no space between the cells; Normal again brings back today's 16 px.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, deployFlows, flows, useFlow } = require('../helpers');

test.use({ viewport: { width: 1600, height: 1000 } });

const stat = (id, order, label) => ({
  id,
  type: 'tessera-stat',
  z: 'e2e_gd_tab',
  page: 'e2e_gd_page',
  label,
  width: 3,
  height: 1,
  order,
  wires: [],
});
const fixture = [
  { id: 'e2e_gd_tab', type: 'tab', label: 'e2e gap dialog' },
  { id: 'e2e_gd_base', type: 'tessera-base', title: 'Gap dialog', path: 'tessera' },
  { id: 'e2e_gd_page', type: 'tessera-page', base: 'e2e_gd_base', title: 'Alpha', path: 'a', order: 0, layout: 'grid' },
  // #392: labels equal to the node ids, which stopped the flow start before deployFlows set x/y
  stat('e2e_gd_one', 0, 'e2e_gd_one'),
  stat('e2e_gd_two', 1, 'e2e_gd_two'),
];
const baseGap = async (request) => (await flows(request)).find((n) => n.id === 'e2e_gd_base').gap;

useFlow(test);
test.beforeEach(({ request }) => deployFlows(request, fixture));

test('the dialog Gap select is saved, deployed and lays out the dashboard', async ({ page, context, request }) => {
  await openTesseraSidebar(page);
  const setGap = async (label) => {
    await expect(page.locator('.red-ui-tray')).toHaveCount(0); // a closing dialog still owns the ids for 250 ms
    await page.evaluate(() => RED.editor.editConfig('', 'tessera-base', 'e2e_gd_base'));
    const select = page.locator('#node-config-input-gap');
    await expect(select.locator('option')).toHaveText(['Normal', 'Tight', 'None']);
    await select.selectOption({ label });
    await page.locator('#node-config-dialog-ok').click();
    await page.locator('#red-ui-header-button-deploy').click();
  };
  const dash = await context.newPage();
  // the gap between the two stats, which auto-flow side by side on row 0
  const between = async () => {
    await dash.goto('/tessera/#/a');
    const one = dash.locator('[data-cell="e2e_gd_one"]');
    const two = dash.locator('[data-cell="e2e_gd_two"]');
    await expect(two).toBeVisible();
    return (await two.boundingBox()).x - ((await one.boundingBox()).x + (await one.boundingBox()).width);
  };

  expect(await baseGap(request)).toBeFalsy(); // Normal: nothing set
  expect(await between()).toBeCloseTo(16, 0);

  await setGap('None');
  await expect.poll(() => baseGap(request)).toBe('none');
  await expect.poll(between).toBeCloseTo(0, 0);

  await setGap('Normal');
  await expect.poll(() => baseGap(request)).toBe('');
  await expect.poll(between).toBeCloseTo(16, 0);
});
