// #457: long text (Input and Form) and several options at once (Dropdown and Form).
// Page and flow: e2e/fixtures/long-multi.flow.json. GET /e2e/lm-sent gives what the flow received, once.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const { openTesseraSidebar } = require('../helpers');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

const sent = async (request) => (await request.get('/e2e/lm-sent')).json();
const cell = (page, id) => page.locator(`[data-cell="e2e_lm_${id}"]`);
const opener = (page, id) => cell(page, id).locator('button[aria-haspopup="listbox"]');
const option = (page, name) => page.getByRole('option', { name, exact: true });
const inject = async (request, id) => expect((await request.post(`/inject/e2e_lm_${id}`)).ok()).toBe(true);

test.beforeEach(async ({ page, request }) => {
  await inject(request, 'unlock');
  await inject(request, 'reset');
  await sent(request);
  await page.goto('/tessera/#/long-multi');
  await expect(opener(page, 'lines')).toContainText('Choose lines');
});

test('dropdown: one message when the list closes, in the order of the list, and the other browsers follow', async ({
  page,
  context,
  request,
}) => {
  const other = await context.newPage();
  await other.goto('/tessera/#/long-multi');
  await opener(page, 'lines').click();
  await expect(page.getByRole('listbox')).toHaveAttribute('aria-multiselectable', 'true');
  await option(page, 'Line 3').click();
  await option(page, 'Line 1').click();
  await option(page, 'Line 4').click();
  await option(page, 'Line 4').click(); // changed their mind
  await expect(page.getByText('2 selected')).toBeVisible();
  expect(await sent(request)).toEqual([]);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(opener(page, 'lines')).toBeFocused();
  await expect.poll(() => sent(request)).toEqual([['lines', [1, 3]]]);
  for (const p of [page, other]) await expect(opener(p, 'lines')).toContainText('Line 1, Line 3');

  // opened and closed without a change: nothing goes; a tap outside is Done
  await opener(page, 'lines').click();
  await page.getByRole('button', { name: 'Done' }).click();
  await opener(page, 'lines').click();
  await page.getByRole('button', { name: 'Clear' }).click();
  await page.mouse.click(5, 5);
  await expect.poll(() => sent(request)).toEqual([['lines', []]]);
  await expect(opener(page, 'lines')).toContainText('Choose lines');
});

test('dropdown: by keyboard, Escape leaves it as it was and Tab is Done; the search keeps what is ticked', async ({
  page,
  request,
}) => {
  await inject(request, 'two');
  await expect(opener(page, 'lines')).toContainText('Line 2, Line 4');
  await opener(page, 'lines').focus();
  await page.keyboard.press('Enter');
  await expect(option(page, 'Line 2')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Space'); // the first one ticked is the active one
  await expect(option(page, 'Line 2')).toHaveAttribute('aria-selected', 'false');
  await page.keyboard.press('Escape');
  await expect(opener(page, 'lines')).toContainText('Line 2, Line 4');
  await expect(opener(page, 'lines')).toBeFocused();

  await opener(page, 'recipes').focus();
  await page.keyboard.press('Enter');
  for (const letter of ['J', 'B']) {
    await page.getByLabel('Search options').fill(`recipe ${letter}`);
    await page.keyboard.press('Enter');
  }
  await page.keyboard.press('Tab');
  await expect(opener(page, 'recipes')).toBeFocused();
  await expect.poll(() => sent(request)).toEqual([['recipes', ['B', 'J']]]);
});

test('dropdown: a lock closes the list and sends nothing; one option at a time works as before', async ({
  page,
  request,
}) => {
  await opener(page, 'lines').click();
  await option(page, 'Line 1').click();
  await expect(opener(page, 'lines')).toHaveAttribute('data-unsent', 'true');
  await inject(request, 'lock');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(opener(page, 'lines')).toContainText('Choose lines');
  expect(await sent(request)).toEqual([]);

  await opener(page, 'single').click();
  await expect(page.getByRole('button', { name: 'Done' })).toHaveCount(0);
  await option(page, 'Manual').click();
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect.poll(() => sent(request)).toEqual([['single', 'Manual']]);
});

test('input: Enter is a new line; it sends when left or with Ctrl+Enter, and Escape goes back', async ({
  page,
  request,
}) => {
  const c = cell(page, 'note');
  const area = c.getByRole('textbox');
  await area.click();
  await page.keyboard.type('Pump stopped');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Bearing hot');
  expect(await sent(request)).toEqual([]);
  await page.keyboard.press('Control+Enter');
  await expect(area).toHaveValue('Pump stopped\nBearing hot');
  await expect.poll(() => sent(request)).toEqual([['note', 'Pump stopped\nBearing hot']]);
  await page.keyboard.type('!');
  await page.keyboard.press('Escape');
  await expect(area).toHaveValue('Pump stopped\nBearing hot');
  await area.fill('');
  await area.blur();
  await expect(c.getByRole('alert')).toHaveText('Required');
  expect(await sent(request)).toEqual([]);
  // the text takes the height of the tile
  const [box, tile] = [await area.boundingBox(), await c.boundingBox()];
  expect(box.height).toBeGreaterThan(tile.height / 2);
  expect(box.y + box.height).toBeLessThan(tile.y + tile.height);
});

test('form: several options and long text, checked, sent and pre-filled', async ({ page, request }) => {
  const f = cell(page, 'form');
  const areas = f.getByRole('group', { name: 'Areas' });
  await f.getByRole('button', { name: 'Submit' }).click();
  await expect(f.getByText('Required')).toBeVisible();
  await expect(areas).toBeFocused();
  await areas.getByLabel('Packing').check();
  await areas.getByLabel('Filling').check();
  await expect(f.getByText('Required')).toHaveCount(0);
  await f.getByLabel('Notes').click();
  await page.keyboard.type('one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('two');
  expect(await sent(request)).toEqual([]);
  await page.keyboard.press('Control+Enter');
  await expect
    .poll(() => sent(request))
    .toEqual([['form', { areas: ['Filling', 'Packing'], notes: 'one\ntwo', who: '' }]]);

  await areas.getByLabel('Capping').check();
  await f.getByRole('button', { name: 'Cancel' }).click();
  await expect(areas.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await inject(request, 'fill');
  await expect(areas.getByLabel('Packing')).toBeChecked();
  await expect(areas.getByRole('checkbox', { checked: true })).toHaveCount(1);
  await expect(f.getByLabel('Notes')).toHaveValue('one\ntwo');
});

for (const theme of ['dark', 'light'])
  test(`they pass axe in the ${theme} theme`, async ({ page, request }) => {
    await page.evaluate((v) => (document.documentElement.dataset.theme = v), theme);
    await inject(request, 'fill');
    await inject(request, 'two');
    await expect(opener(page, 'lines')).toContainText('Line 2, Line 4');
    await opener(page, 'lines').click();
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.waitForTimeout(400); // transitions
    await page.evaluate(AXE);
    const found = await page.evaluate(async () => {
      const parts = [...document.querySelectorAll('[data-cell^="e2e_lm_"], .dd-pop')];
      const r = await window.axe.run(parts, { resultTypes: ['violations'] });
      return r.violations.map((v) => [v.id, v.nodes.map((n) => n.html)]);
    });
    expect(found).toEqual([]);
  });

test.describe('half a phone wide', () => {
  test.use({ viewport: { width: 360, height: 640 }, hasTouch: true });
  test('the list stays while the page scrolls, and its buttons are on the screen', async ({ page, request }) => {
    await opener(page, 'lines').tap();
    await option(page, 'Line 2').tap();
    await page.evaluate(() => {
      const s = [document.scrollingElement, ...document.querySelectorAll('main, main *')].find(
        (e) => e.scrollHeight > e.clientHeight + 40 && getComputedStyle(e).overflowY !== 'hidden',
      );
      s.scrollBy(0, 30);
    });
    const done = page.getByRole('button', { name: 'Done' });
    await expect(done).toBeInViewport({ ratio: 1 });
    await done.tap();
    await expect.poll(() => sent(request)).toEqual([['lines', [2]]]);
  });
});

// The editor dialogs, not deployed: a page reload forgets them.
test('the editor dialogs keep both settings', async ({ page }) => {
  await openTesseraSidebar(page);
  const ok = async () => {
    await page.locator('#node-dialog-ok').click();
    await expect(page.locator('#node-dialog-ok')).toHaveCount(0);
  };
  await page.evaluate(() => RED.editor.edit(RED.nodes.node('e2e_lm_form')));
  const dialog = page.locator('#dialog-form');
  await expect(dialog.locator('.fld-multiple').nth(0)).toBeChecked();
  await expect(dialog.locator('.fld-rows').nth(0)).toBeHidden();
  await expect(dialog.locator('.fld-rows').nth(1)).toHaveValue('4');
  await dialog.locator('.fld-rows').nth(1).fill('6');
  await dialog.locator('.fld-value').nth(0).fill('Filling, Packing');
  await ok();
  const fields = await page.evaluate(() => RED.nodes.node('e2e_lm_form').fields);
  expect(fields.slice(0, 2)).toEqual([
    {
      key: 'areas',
      label: 'Areas',
      type: 'select',
      required: true,
      value: 'Filling, Packing',
      options: ['Filling', 'Capping', 'Packing'],
      multiple: true,
    },
    { key: 'notes', label: 'Notes', type: 'multiline', rows: 6 },
  ]);
  await page.evaluate(() => RED.editor.edit(RED.nodes.node('e2e_lm_single')));
  await page.locator('#node-input-multiple').check();
  await ok();
  expect(await page.evaluate(() => RED.nodes.node('e2e_lm_single').multiple)).toBe(true);
});

// The builder's inspector, applied to the editor and not deployed.
test('the builder sets both, and a long text gets a tile of its height', async ({ page: editor, context }) => {
  const edit = editor.locator('.tessera-page[data-id="e2e_lm_page"]').getByRole('button', { name: 'Edit layout' });
  await expect(async () => {
    await openTesseraSidebar(editor);
    await expect(edit).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  const [builder] = await Promise.all([context.waitForEvent('page'), edit.click()]);
  await builder.setViewportSize({ width: 1600, height: 900 });
  await expect(builder.getByText('No changes')).toBeVisible();
  const inspector = builder.getByRole('complementary', { name: 'Properties' });
  await builder.getByRole('button', { name: /^Move Mode/ }).click();
  await inspector.getByRole('checkbox', { name: 'Several at once' }).check();
  await builder.getByRole('button', { name: /^Move Shift note/ }).click();
  await inspector.getByRole('radio', { name: 'Text', exact: true }).click();
  await expect(cell(builder, 'note').locator('textarea')).toHaveCount(0);
  const height = async () => (await cell(builder, 'note').boundingBox()).height;
  await expect.poll(height).toBeLessThan(110); // one row, once the tile has stopped moving
  await inspector.getByRole('radio', { name: 'Long text' }).click();
  await expect(cell(builder, 'note').locator('textarea')).toHaveCount(1);
  await expect.poll(height).toBeGreaterThan(200);
  await builder.getByRole('button', { name: /^Move Shift report/ }).click();
  await expect(inspector.getByLabel('Lines shown')).toHaveValue('4');
  await inspector.getByRole('checkbox', { name: 'several' }).uncheck();
  await expect(cell(builder, 'form').locator('select')).toHaveCount(1);

  await builder.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect
    .poll(() =>
      editor.evaluate(() => {
        const n = (id) => RED.nodes.node(`e2e_lm_${id}`);
        return [n('single').multiple, n('note').mode, n('note').height, n('form').fields[0].multiple];
      }),
    )
    .toEqual([true, 'multiline', 2, false]);
  await builder.close();
});
