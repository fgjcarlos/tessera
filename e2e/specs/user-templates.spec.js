const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, useFlow } = require('../helpers');

useFlow(test, { each: true });

const templates = (builder) => builder.getByRole('region', { name: 'User templates' });

// #196: with a selection the bar's Pages button moves into the More menu (this spec runs at the
// default 1280 px window), so the panel is opened from the menu everywhere — one path, no condition.
const openPages = async (builder) => {
  await builder.getByRole('toolbar', { name: 'Layout editor' }).getByRole('button', { name: 'More' }).click();
  await builder.getByRole('menu', { name: 'More actions' }).getByRole('menuitem', { name: 'Manage pages…' }).click();
};

async function openBuilder(editor, context) {
  await openTesseraSidebar(editor);
  const row = editor.locator('.tessera-page[data-id="p1"]');
  await expect(row).toBeVisible();
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    row.getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  await expect(builder).toHaveURL(/\?edit=1#\/overview$/);
  await expect(builder.getByText('Preview only')).toBeHidden();
  return builder;
}

test('user page templates and selected blocks save, insert, export and import', async ({ page: editor, context }) => {
  const builder = await openBuilder(editor, context);

  await openPages(builder);
  await builder.getByRole('button', { name: 'Save page as template' }).click();
  await expect(builder.getByLabel('Template name', { exact: true })).toBeFocused();
  await builder.getByLabel('Template name', { exact: true }).fill('Overview copy');
  await builder.getByRole('button', { name: 'Save template' }).click();
  await expect(builder.getByRole('button', { name: 'Add page from saved template Overview copy' })).toBeVisible();
  await builder.getByLabel('Rename Overview copy').fill('Renamed page');
  await builder.getByLabel('Rename Overview copy').press('Tab');
  await expect(builder.getByRole('button', { name: 'Add page from saved template Renamed page' })).toBeVisible();

  await builder.getByRole('button', { name: 'Export JSON for Renamed page' }).click();
  const exported = builder.getByLabel('Exported template JSON');
  const json = await exported.inputValue();
  expect(json).toContain('tessera-user-template');
  const pageTemplate = JSON.parse(json);
  expect(pageTemplate.kind).toBe('page');
  expect(pageTemplate.grid).toEqual({ cols: 12, rowHeight: 104 });
  expect(
    pageTemplate.items.find((item) => item.type === 'button' && item.props.label === 'Reset alarms').props,
  ).toMatchObject({
    payload: 'reset',
    payloadType: 'str',
  });

  await openPages(builder);
  await expect(builder.getByRole('button', { name: 'New page from saved template Renamed page' })).toBeVisible();
  await builder.getByRole('button', { name: 'New page from saved template Renamed page' }).click();
  await expect(builder).toHaveURL(/#\/renamed-page$/);
  await builder.evaluate(() => (location.hash = '#/overview'));
  await expect(builder).toHaveURL(/#\/overview$/);
  await expect(builder.locator('[data-cell]').first()).toBeVisible(); // count() does not wait for the page

  const beforeInsert = await builder.locator('[data-cell]').count();
  // #196: at 1280 a selection moves Pages into the More menu, and the panel covers the canvas while it
  // is open: close it, select, open it again from the menu.
  await builder.getByRole('dialog', { name: 'Pages' }).getByRole('button', { name: 'Close pages' }).click();
  await expect(builder.getByRole('dialog', { name: 'Pages' })).toHaveCount(0);
  await builder.locator('[data-cell]').first().click();
  await openPages(builder);
  await expect(builder.getByRole('dialog', { name: 'Pages' })).toBeVisible();
  await builder.getByRole('button', { name: 'Save selection as block' }).click();
  await builder.getByLabel('Template name', { exact: true }).fill('Reusable block');
  await builder.getByRole('button', { name: 'Save template' }).click();
  await builder
    .getByRole('dialog', { name: 'Pages' })
    .getByRole('button', { name: 'Insert saved template Reusable block' })
    .click();
  await expect(builder.locator('[data-cell]')).toHaveCount(beforeInsert + 1);

  await builder.getByLabel('Import template JSON').fill('{');
  await builder.getByRole('button', { name: 'Import template' }).click();
  await expect(templates(builder).getByRole('alert')).toContainText('malformed JSON');
  await expect(builder.getByLabel('Import template JSON')).toHaveValue('{'); // the user's input stays
  await expect(builder.getByRole('button', { name: 'Add page from saved template Renamed page' })).toHaveCount(1);
  await builder
    .getByLabel('Import template JSON')
    .fill(JSON.stringify({ ...pageTemplate, grid: { cols: 3, rowHeight: 104 } }));
  await builder.getByRole('button', { name: 'Import template' }).click();
  await expect(templates(builder).getByRole('alert')).toContainText('invalid grid');
  await builder.getByRole('toolbar', { name: 'Layout editor' }).getByRole('button', { name: 'Undo (Ctrl+Z)' }).click();
  await expect(builder.locator('[data-cell]')).toHaveCount(beforeInsert);
  await builder
    .getByRole('toolbar', { name: 'Layout editor' })
    .getByRole('button', { name: 'Redo (Ctrl+Shift+Z)' })
    .click();
  await builder.getByLabel('Import template JSON').fill(json);
  await builder.getByRole('button', { name: 'Import template' }).click();
  await expect(builder.getByRole('button', { name: 'Add page from saved template Imported page' })).toBeVisible();
  await builder.getByRole('button', { name: 'Delete template Imported page' }).click();
  await expect(builder.getByRole('button', { name: 'Add page from saved template Imported page' })).toHaveCount(0);
});

test('empty block capture rejects', async ({ page: editor, context }) => {
  const builder = await openBuilder(editor, context);
  await builder.getByRole('button', { name: 'Move Reset alarms' }).click();
  await openPages(builder);
  await builder.getByRole('button', { name: 'Save selection as block' }).click();
  await builder.getByLabel('Template name', { exact: true }).fill('Must not become a page');
  const undo = builder.getByRole('toolbar', { name: 'Layout editor' }).getByRole('button', { name: 'Undo (Ctrl+Z)' });
  const undoDisabled = await undo.isDisabled();

  const layersTab = builder.getByRole('tab', { name: 'Layers' });
  await layersTab.focus();
  await layersTab.press('Enter');
  const row = builder.getByRole('treeitem', { name: 'Reset alarms' });
  await row.focus();
  await row.press('Shift+Enter');
  await expect(row).toHaveAttribute('aria-selected', 'false');
  await builder.getByRole('button', { name: 'Save template' }).click();

  await expect(templates(builder).getByRole('alert')).toHaveText('Invalid Tessera template: a block needs a selection');
  await expect(builder.getByLabel('Rename Must not become a page')).toHaveCount(0);
  await expect(
    builder.getByRole('button', { name: 'Add page from saved template Must not become a page' }),
  ).toHaveCount(0);
  expect(await undo.isDisabled()).toBe(undoDisabled);
});

test('capturing a selected deployed button keeps its typed payload', async ({ page: editor, context }) => {
  const builder = await openBuilder(editor, context);
  await builder.getByRole('button', { name: 'Move Reset alarms' }).click();
  await builder.getByLabel('Payload type').selectOption('num');
  await builder.locator('.field').filter({ hasText: 'Payload' }).locator('input').fill('42');
  await openPages(builder);
  await builder.getByRole('button', { name: 'Save selection as block' }).click();
  await builder.getByLabel('Template name', { exact: true }).fill('Reset block');
  await builder.getByRole('button', { name: 'Save template' }).click();
  await builder.getByRole('button', { name: 'Export JSON for Reset block' }).click();
  const block = JSON.parse(await builder.getByLabel('Exported template JSON').inputValue());
  expect(block.kind).toBe('block');
  expect(block.items).toHaveLength(1);
  expect(block.items[0].props).toMatchObject({ label: 'Reset alarms', payload: '42', payloadType: 'num' });
  await builder.locator('.field').filter({ hasText: 'Payload' }).locator('input').fill('reset');
  await builder.getByLabel('Payload type').selectOption('str');

  await builder
    .getByRole('dialog', { name: 'Pages' })
    .getByRole('button', { name: 'Insert saved template Reset block' })
    .click();
  await builder
    .getByRole('toolbar', { name: 'Layout editor' })
    .getByRole('button', { name: 'Apply', exact: true })
    .click();
  await expect(builder.getByText(/Applied to Node-RED/)).toBeVisible();
  const buttons = await editor.evaluate(() => {
    const out = [];
    RED.nodes.eachNode((node) => {
      if (node.type === 'tessera-button' && node.label === 'Reset alarms')
        out.push({ payload: node.payload, payloadType: node.payloadType });
    });
    return out;
  });
  expect(buttons).toHaveLength(2);
  expect(buttons).toContainEqual({ payload: 'reset', payloadType: 'str' });
  expect(buttons).toContainEqual({ payload: '42', payloadType: 'num' });
});

test('saved templates: palette insert, rename trims and resets, delete clears the export', async ({
  page: editor,
  context,
}) => {
  const builder = await openBuilder(editor, context);
  await expect(builder.locator('[data-cell]').first()).toBeVisible(); // count() does not wait: the page may not be drawn yet
  const before = await builder.locator('[data-cell]').count();
  await builder.locator('[data-cell]').first().click();
  await openPages(builder);
  await builder.getByRole('button', { name: 'Save selection as block' }).click();
  await builder.getByLabel('Template name', { exact: true }).fill('Block A');
  await builder.getByRole('button', { name: 'Save template' }).click();

  const rename = builder.getByLabel('Rename Block A');
  await rename.fill('  Block B  ');
  await rename.press('Tab');
  await expect(builder.getByLabel('Rename Block B')).toHaveValue('Block B');
  await builder.getByLabel('Rename Block B').fill('   ');
  await builder.getByLabel('Rename Block B').press('Tab');
  await expect(templates(builder).getByRole('alert')).toContainText('invalid name');
  await expect(builder.getByLabel('Rename Block B')).toHaveValue('Block B'); // reset to the stored name

  await builder.getByRole('button', { name: 'Export JSON for Block B' }).click();
  await expect(templates(builder).getByRole('alert')).toHaveCount(0); // cleared by the next action
  await expect(builder.getByLabel('Exported template JSON')).toBeVisible();
  await builder.getByRole('button', { name: 'Delete template Block B' }).click();
  await expect(builder.getByLabel('Exported template JSON')).toHaveCount(0);

  // a second block (the selection is still there), inserted from the Palette with the Pages panel closed
  await builder.getByRole('button', { name: 'Save selection as block' }).click();
  await builder.getByLabel('Template name', { exact: true }).fill('Block C');
  await builder.getByRole('button', { name: 'Save template' }).click();
  // close the panel (it is opened from the menu now, so it cannot be toggled from the bar)
  await builder.getByRole('dialog', { name: 'Pages' }).getByRole('button', { name: 'Close pages' }).click();
  await expect(builder.getByRole('dialog', { name: 'Pages' })).toHaveCount(0);
  await builder.getByRole('button', { name: 'Insert saved template Block C' }).click();
  await expect(builder.locator('[data-cell]')).toHaveCount(before + 1);
});
