// #158 S7: the Tag field of a widget's dialog. It autocompletes over the known tags (the admin endpoint
// tessera/tags), keeps free text, and `tag` survives deploy and import (the editor keeps only the keys in a
// node's defaults). Flow: e2e/fixtures/tags-editor.flow.json. The specs deploy from the editor: useFlow puts the
// shared flow back. The other nodes it opens come from other fixtures that are always loaded: the `e2e_ed_*`
// widgets (one of each kind) from editor-dialogs.flow.json and `e2e_knob` (the example-knob extension widget) from
// knob.flow.json.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, useFlow, flows } = require('../helpers');

useFlow(test);

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
// Opens the dialog and waits until its tray has finished sliding in: 150 ms after it starts, Node-RED focuses the first
// field of a tray, taking the focus from any other (a Tag list opened by then would close on that blur, as a user's would).
const edit = async (page, id) => {
  await page.evaluate((nid) => RED.editor.edit(RED.nodes.node(nid)), id);
  const tray = page.locator('.red-ui-tray').last();
  await expect
    .poll(() => tray.evaluate((el) => getComputedStyle(el).right === '0px' && el.getAnimations().length === 0))
    .toBe(true);
};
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

test('every widget type has `tag` in its defaults and a Tag field, except the button (it ignores the value)', async ({
  page,
}) => {
  await openTesseraSidebar(page);
  // not widgets with a value: the app, the page, the tags node, the alarm rules (#262), the history (#266), notifications, audio (it plays sounds, it shows no value) and sections (a frame), the synoptic and the
  // equipment widget (their tags come from the diagram and the prefix, they have no `tag`)
  const types = await page.evaluate(() => {
    const widgets = RED.nodes.registry
      .getNodeTypes()
      .filter(
        (t) =>
          /^tessera-/.test(t) &&
          !/^tessera-(base|page|tags|alarm-rules|history|notification|audio|section|synoptic|equipment)$/.test(t),
      );
    const has = (t) => 'tag' in RED.nodes.getType(t).defaults;
    return { without: widgets.filter((t) => !has(t)), withTag: widgets.filter(has).length };
  });
  expect(types.without).toEqual(['tessera-button']); // S17: no payload in, nothing to show
  expect(types.withTag).toBe(23); // + segmented and color (#91)
  for (const id of ['stat', 'chart', 'table', 'slider', 'input', 'image', 'template']) {
    await edit(page, `e2e_ed_${id}`);
    await expect(page.locator('#dialog-form #node-input-tag')).toBeVisible();
    await page.locator('#node-dialog-cancel').click();
    await expect(page.locator('#dialog-form')).toHaveCount(0);
  }
  await edit(page, 'e2e_ed_button');
  await expect(page.locator('#dialog-form #node-input-label')).toBeVisible(); // the dialog is open
  await expect(page.locator('#dialog-form #node-input-tag')).toHaveCount(0);
  await page.locator('#node-dialog-cancel').click();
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

test('tags node dialog: add an alias, import a CSV (bad rows reported), OK keeps both in the node', async ({
  page,
}) => {
  await openTesseraSidebar(page);
  await edit(page, 'e2e_tg_node');
  await page.getByRole('button', { name: 'alias' }).click();
  await page.locator('#node-input-aliases-list .alias-topic').fill('ns=2;s=Pump1.Run');
  await page.locator('#node-input-aliases-list .alias-name').fill('P101_Run');
  await expect(page.locator('#tessera-tags-count')).toHaveText('0 tags known');
  await page.locator('#tessera-tags-text').fill('name,type\nP101_Run,boolean\n,number\nTank1_Level,number');
  await page.locator('#tessera-tags-import').click();
  await expect(page.locator('#tessera-tags-count')).toHaveText('2 tags known');
  await expect(page.locator('#tessera-tags-msg')).toContainText('row 2: name is empty');
  await page.locator('#tessera-tags-text').fill('name\n"open');
  await page.locator('#tessera-tags-import').click();
  await expect(page.locator('#tessera-tags-msg')).toContainText('Not imported');
  await expect(page.locator('#tessera-tags-count')).toHaveText('2 tags known'); // a failed import keeps the list
  await page.locator('#tessera-tags-text').fill('name,source\nA,ns=2;s=A\nB,\nC,plant/c');
  await page.locator('#tessera-tags-import').click();
  await expect(page.locator('#tessera-tags-count')).toHaveText('3 tags known, 2 with a source');
  await page.locator('#node-dialog-ok').click();
  const saved = await page.evaluate(() => {
    const n = RED.nodes.node('e2e_tg_node');
    return { aliases: n.aliases, names: n.tagList.map((t) => t.name), sources: n.tagList.map((t) => t.source) };
  });
  expect(saved).toEqual({
    aliases: [{ topic: 'ns=2;s=Pump1.Run', name: 'P101_Run' }],
    names: ['A', 'B', 'C'],
    sources: ['ns=2;s=A', undefined, 'plant/c'],
  });
});

test('tags node dialog: "+ alias" grows the list box, the rows stay inside it above the button', async ({ page }) => {
  await openTesseraSidebar(page);
  await edit(page, 'e2e_tg_alias');
  const list = page.locator('#node-input-aliases-list');
  const box = list.locator('xpath=ancestor::*[contains(@class,"red-ui-editableList-container")]');
  const add = page.getByRole('button', { name: 'alias' });
  await expect(list.locator('.alias-topic')).toHaveValue('ns=2;s=Tank1.Level');
  await add.click();
  await add.click();
  await expect(list.locator('.alias-topic')).toHaveCount(3);
  // the first row is still there, and the box holds every row (nothing spills out or scrolls inside)
  await expect(list.locator('.alias-topic').first()).toHaveValue('ns=2;s=Tank1.Level');
  expect(await box.evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollTop === 0)).toBe(true);
  const b = await box.boundingBox();
  const last = await list.locator('.alias-topic').last().boundingBox();
  const btn = await add.boundingBox();
  expect(last.y + last.height).toBeLessThanOrEqual(b.y + b.height);
  expect(btn.y).toBeGreaterThanOrEqual(b.y + b.height); // the button and the help below stay under the last row
  await page.locator('#node-dialog-ok').click();
  expect(await page.evaluate(() => RED.nodes.node('e2e_tg_alias').aliases)).toEqual([
    { topic: 'ns=2;s=Tank1.Level', name: 'Tank1_Level' },
  ]); // the blank new rows are dropped
});

// S16: the dropdown of the Tag field lists every tag, 50 at a time. `e2e_tg_big` writes 120 tags BIG/T001…BIG/T120 on
// top of the other specs' tags, so the unfiltered list always has more than 100.
const dropdown = (page) => page.locator('.red-ui-autoComplete-container');

test('Tag field: opens on focus with 50 tags, loads 50 more at the bottom, typing filters, a pick is kept', async ({
  page,
  request,
}) => {
  await inject(request, 'e2e_tg_big');
  await openTesseraSidebar(page);
  await edit(page, 'e2e_tg_led');
  const tag = page.locator('#dialog-form #node-input-tag');
  await tag.focus(); // no typing needed
  const items = dropdown(page).getByRole('option');
  await expect(items).toHaveCount(50);
  await expect(items.first()).toContainText(/(good|bad|stale|uncertain)$/); // name, then "type · quality" as before
  await dropdown(page).evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(items).toHaveCount(100);
  await tag.fill('big/t04'); // T040…T049: typing filters and starts again from the top
  await expect(items).toHaveCount(10);
  await expect(items.first()).toContainText('BIG/T040');
  await expect(items.first()).toContainText('number · good');
  await items.filter({ hasText: 'BIG/T042' }).click();
  await expect(tag).toHaveValue('BIG/T042');
  await expect(dropdown(page)).toHaveCount(0);
  await page.locator('#node-dialog-ok').click();
  expect(await page.evaluate(() => RED.nodes.node('e2e_tg_led').tag)).toBe('BIG/T042');
});

test('Tag field by keyboard: arrows move, Enter picks, Escape closes the list and not the dialog', async ({
  page,
  request,
}) => {
  await inject(request, 'e2e_tg_big');
  await openTesseraSidebar(page);
  await edit(page, 'e2e_tg_led');
  const tag = page.locator('#dialog-form #node-input-tag');
  const items = dropdown(page).getByRole('option');
  const filtered = page.waitForResponse((r) => r.url().includes('q=big%2Ft0')); // T001…T099, after the 200 ms debounce
  await tag.fill('big/t0');
  await filtered;
  await expect(items).toHaveCount(50);
  await tag.press('ArrowDown');
  await tag.press('ArrowDown');
  await tag.press('ArrowUp'); // the first one
  await tag.press('Enter');
  await expect(tag).toHaveValue('BIG/T001');
  await expect(dropdown(page)).toHaveCount(0);
  await expect(page.locator('#node-dialog-ok')).toBeVisible(); // Enter picked, it did not submit
  await tag.fill('Free/Text'); // free text is allowed
  await expect(dropdown(page)).toBeVisible();
  await tag.press('Escape');
  await expect(dropdown(page)).toHaveCount(0);
  await expect(tag).toHaveValue('Free/Text');
  await expect(page.locator('#node-dialog-ok')).toBeVisible();
  await tag.click(); // a click opens it again
  await expect(dropdown(page)).toBeVisible();
  await page.locator('#node-dialog-cancel').click();
  await expect(dropdown(page)).toHaveCount(0);
});

test('Tag field: the answer to an older filter never replaces the newest one', async ({ page, request }) => {
  await inject(request, 'e2e_tg_big');
  await openTesseraSidebar(page);
  await edit(page, 'e2e_tg_led');
  await page.route(/tessera\/tags\?.*q=big%2Ft01/, async (route) => {
    await new Promise((r) => setTimeout(r, 1500)); // the first filter answers last
    await route.continue();
  });
  const tag = page.locator('#dialog-form #node-input-tag');
  const items = dropdown(page).getByRole('option');
  await tag.fill('big/t01');
  await expect(dropdown(page)).toBeVisible();
  await tag.fill('big/t02'); // 200 ms later its request goes out, and is answered at once
  await expect(items).toHaveCount(10);
  await expect(items.first()).toContainText('BIG/T020');
  await page.waitForTimeout(2000); // the slow answer for T01x has arrived by now and was dropped
  await expect(items).toHaveCount(10);
  await expect(items.first()).toContainText('BIG/T020');
  await page.locator('#node-dialog-cancel').click();
});

test('Tag field: no list is left behind when the dialog closes, however it closes', async ({ page, request }) => {
  await inject(request, 'e2e_tg_big');
  await openTesseraSidebar(page);
  const tag = page.locator('#dialog-form #node-input-tag');
  await edit(page, 'e2e_tg_led');
  await tag.click(); // as a user does
  await expect(dropdown(page).getByRole('option')).toHaveCount(50);
  await page.locator('#node-dialog-cancel').click();
  await expect(page.locator('#dialog-form')).toHaveCount(0);
  await expect(dropdown(page)).toHaveCount(0);

  // closed from code, with no blur: the field leaves the page and the list goes with it
  await edit(page, 'e2e_tg_led');
  await tag.click(); // as a user does
  await expect(dropdown(page).getByRole('option')).toHaveCount(50);
  await page.evaluate(() => RED.tray.close());
  await expect(page.locator('#dialog-form')).toHaveCount(0);
  await expect(dropdown(page)).toHaveCount(0);
});

test('Tag field: scrolling the dialog or resizing the window closes the list; scrolling the list does not', async ({
  page,
  request,
}) => {
  await inject(request, 'e2e_tg_big');
  await openTesseraSidebar(page);
  await edit(page, 'e2e_tg_led');
  const tag = page.locator('#dialog-form #node-input-tag');
  const items = dropdown(page).getByRole('option');
  await tag.focus();
  await expect(items).toHaveCount(50);
  await dropdown(page).evaluate((el) => el.scrollTo(0, 100)); // its own scrolling is fine
  await expect(dropdown(page)).toBeVisible();
  // make the dialog scroll (its form grows past the tray), then scroll it
  await tag.evaluate((input) => {
    const form = document.querySelector('#dialog-form');
    form.style.paddingBottom = '2000px';
    let el = form;
    while (el && el.scrollHeight <= el.clientHeight) el = el.parentElement;
    el.scrollTop = 80;
  });
  await expect(dropdown(page)).toHaveCount(0);
  await tag.click(); // it opens again
  await expect(items).toHaveCount(50);
  const size = page.viewportSize();
  await page.setViewportSize({ width: size.width - 40, height: size.height });
  await expect(dropdown(page)).toHaveCount(0);
  await page.setViewportSize(size);
  await page.locator('#node-dialog-cancel').click();
});
