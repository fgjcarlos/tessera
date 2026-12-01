// #151: kiosk in the Node-RED editor and the builder. A dashboard saved with the old nav "kiosk" shows as the
// top bar with "Kiosk by default" in the dialog (nothing is written unless the dialog is saved), and the builder
// edits Kiosk by default and each page's "Include in kiosk"; the first change to such a dashboard writes the
// migration (nav 'topbar' / the chosen style, kioskDefault true).
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, deployFlows, flows, useFlow } = require('../helpers');

test.use({ viewport: { width: 1600, height: 1000 } });

const fixture = [
  { id: 'e2e_ke_tab', type: 'tab', label: 'e2e kiosk editor' },
  { id: 'e2e_ke_base', type: 'tessera-base', title: 'Kiosk editor', path: 'tessera', nav: 'kiosk', kioskRotate: 5 },
  // saved before #151: no `kiosk` key
  { id: 'e2e_ke_page', type: 'tessera-page', base: 'e2e_ke_base', title: 'Alpha', path: 'a', order: 0, layout: 'grid' },
  {
    id: 'e2e_ke_stat',
    type: 'tessera-stat',
    z: 'e2e_ke_tab',
    page: 'e2e_ke_page',
    label: 'Stat',
    width: 3,
    height: 1,
    order: 0,
    wires: [],
  },
];
const node = async (request, id) => (await flows(request)).find((n) => n.id === id);

useFlow(test);
test.beforeEach(({ request }) => deployFlows(request, fixture));

test('the dialogs show the old nav "kiosk" as top bar + Kiosk by default and write nothing until saved', async ({
  page,
}) => {
  await openTesseraSidebar(page);
  const open = (type, id) => page.evaluate(([t, i]) => RED.editor.editConfig('', t, i), [type, id]);
  const nodeOf = (id) => page.evaluate((i) => ({ ...RED.nodes.node(i) }), id);

  await open('tessera-base', 'e2e_ke_base');
  await expect(page.locator('#node-config-input-nav')).toHaveValue('topbar');
  await expect(page.locator('#node-config-input-nav option')).toHaveText(['Top bar', 'Sidebar', 'Sidebar + top bar']);
  await expect(page.locator('#node-config-input-kioskDefault')).toBeChecked();
  await expect(page.locator('#node-config-input-kioskRotate')).toHaveValue('5');
  await page.locator('#node-config-dialog-cancel').click();
  expect((await nodeOf('e2e_ke_base')).nav).toBe('kiosk'); // untouched
  expect(await page.evaluate(() => RED.nodes.dirty())).toBe(false);

  await open('tessera-base', 'e2e_ke_base');
  await page.locator('#node-config-dialog-ok').click();
  const saved = await nodeOf('e2e_ke_base');
  expect([saved.nav, saved.kioskDefault, saved.kioskRotate]).toEqual(['topbar', true, 5]);

  // a page from before: included in kiosk; unchecking it saves false
  await open('tessera-page', 'e2e_ke_page');
  await expect(page.locator('#node-config-input-kiosk')).toBeChecked();
  await page.locator('#node-config-input-kiosk').uncheck();
  await page.locator('#node-config-dialog-ok').click();
  expect((await nodeOf('e2e_ke_page')).kiosk).toBe(false);
});

test('builder: Kiosk by default and Include in kiosk; Apply & deploy writes them (and the migrated nav)', async ({
  page: editor,
  context,
  request,
}) => {
  await openTesseraSidebar(editor);
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator('.tessera-page[data-id="e2e_ke_page"]').getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  await expect(builder.getByText('No changes')).toBeVisible();
  await expect(builder.locator('[data-cell="e2e_ke_stat"]')).toBeVisible();

  await builder.getByTitle('Page layout').click();
  const picker = builder.getByRole('dialog', { name: 'Page layout and navigation' });
  // Kiosk is not a navigation style; the dashboard is a top bar in kiosk by default
  await expect(picker.locator('.nav-grid').first().getByRole('button')).toHaveText([
    /Top bar/,
    /^\s*Sidebar$/,
    /Sidebar \+ bar/,
  ]);
  await expect(picker.getByRole('checkbox', { name: /Kiosk by default/ })).toBeChecked();
  await expect(picker.getByRole('checkbox', { name: /Include in kiosk/ })).toBeChecked();
  await expect(picker.getByLabel(/Kiosk: rotate pages/)).toHaveValue('5');

  await picker.getByRole('button', { name: /^Sidebar$/ }).click();
  await picker.getByRole('checkbox', { name: /Include in kiosk/ }).uncheck();
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();
  await expect.poll(async () => (await node(request, 'e2e_ke_base')).nav, { timeout: 15_000 }).toBe('sidebar');
  const base = await node(request, 'e2e_ke_base');
  expect([base.nav, base.kioskDefault, base.kioskRotate]).toEqual(['sidebar', true, 5]); // still a kiosk by default
  expect((await node(request, 'e2e_ke_page')).kiosk).toBe(false);
});
