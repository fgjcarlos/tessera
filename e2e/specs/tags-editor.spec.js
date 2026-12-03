// #158 S7: the Tag field of a widget's dialog. It autocompletes over the known tags (the admin endpoint
// tessera/tags), keeps free text, and `tag` survives deploy and import (the editor keeps only the keys in a
// node's defaults). Flow: e2e/fixtures/tags-editor.flow.json. The specs deploy from the editor: useFlow puts the
// shared flow back.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, useFlow, flows } = require('../helpers');

useFlow(test);

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const edit = (page, id) => page.evaluate((nid) => RED.editor.edit(RED.nodes.node(nid)), id);
const savedTag = (request) => async () => (await flows(request)).find((n) => n.id === 'e2e_tg_led').tag;

test('pick a known tag from the autocomplete, deploy: the LED follows it', async ({ page, request }) => {
  await inject(request, 'e2e_tg_off'); // the tag exists: ED/Run = false
  await openTesseraSidebar(page);
  await edit(page, 'e2e_tg_led');
  const tag = page.locator('#dialog-form #node-input-tag');
  await expect(tag).toHaveValue('');
  await tag.pressSequentially('ed/ru'); // part of the name, any case
  const item = page.locator('.red-ui-autoComplete-container').getByText('ED/Run', { exact: true });
  await expect(item).toBeVisible();
  await item.click();
  await expect(tag).toHaveValue('ED/Run');
  await page.locator('#node-dialog-ok').click();

  await expect(page.locator('#node-dialog-ok')).toHaveCount(0); // the tray is closed
  await page.locator('#red-ui-header-button-deploy').click();
  await expect.poll(savedTag(request)).toBe('ED/Run'); // deployed, and `tag` is not dropped

  const dash = await page.context().newPage();
  await dash.goto('/tessera/#/tags-editor');
  const cell = dash.locator('[data-cell="e2e_tg_led"]');
  await expect(cell.getByText('Off', { exact: true })).toBeVisible(); // the value the tag already had
  await inject(request, 'e2e_tg_on');
  await expect(cell.getByText('On', { exact: true })).toBeVisible();
  await inject(request, 'e2e_tg_off');
  await expect(cell.getByText('Off', { exact: true })).toBeVisible();
});

test('free text stays allowed: a tag can be bound before it exists', async ({ page }) => {
  await openTesseraSidebar(page);
  await edit(page, 'e2e_tg_led');
  await page.locator('#dialog-form #node-input-tag').fill('Later/Tag');
  await page.locator('#node-dialog-ok').click();
  expect(await page.evaluate(() => RED.nodes.node('e2e_tg_led').tag)).toBe('Later/Tag');
});

test('every widget type has `tag` in its defaults and a Tag field in its dialog', async ({ page }) => {
  await openTesseraSidebar(page);
  // not widgets with a value: the app, the page, the tags node, notifications and sections (a frame)
  const types = await page.evaluate(() =>
    RED.nodes.registry
      .getNodeTypes()
      .filter((t) => /^tessera-/.test(t) && !/^tessera-(base|page|tags|notification|section)$/.test(t))
      .filter((t) => !('tag' in RED.nodes.getType(t).defaults)),
  );
  expect(types).toEqual([]);
  for (const id of ['stat', 'chart', 'table', 'slider', 'input', 'image', 'template']) {
    await edit(page, `e2e_ed_${id}`);
    await expect(page.locator('#dialog-form #node-input-tag')).toBeVisible();
    await page.locator('#node-dialog-cancel').click();
    await expect(page.locator('#dialog-form')).toHaveCount(0);
  }
});

test('importing the example in the editor keeps `tag` (and so does the export that deploy sends)', async ({ page }) => {
  const example = require('../../examples/tessera-tags.json');
  const bound = example.filter((n) => n.tag).map((n) => n.tag);
  expect(bound.length).toBeGreaterThan(0);
  await openTesseraSidebar(page);
  const exported = await page.evaluate((nodes) => {
    RED.view.importNodes(nodes, { generateIds: true });
    return RED.nodes.createCompleteNodeSet({ credentials: false }).filter((n) => n.tag);
  }, example);
  // the flows of the other specs have tags too: the imported ones are all in the export
  expect(exported.map((n) => n.tag)).toEqual(expect.arrayContaining(bound));
});

test('an extension widget (example-knob) has the Tag field too, and keeps `tag` when saved', async ({ page }) => {
  await openTesseraSidebar(page);
  await edit(page, 'e2e_knob');
  const tag = page.locator('#dialog-form #node-input-tag');
  await expect(tag).toHaveCount(1);
  await tag.pressSequentially('ed/ru');
  await page.locator('.red-ui-autoComplete-container').getByText('ED/Run', { exact: true }).click();
  await page.locator('#node-dialog-ok').click();
  expect(await page.evaluate(() => RED.nodes.node('e2e_knob').tag)).toBe('ED/Run');
});
