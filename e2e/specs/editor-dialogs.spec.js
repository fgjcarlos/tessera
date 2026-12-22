// The Size / Phone / Region / Name rows of the widgets' edit dialogs (e2e/fixtures/editor-dialogs.flow.json:
// one widget of each type). They are shared markup (`TesseraEditor.commonRows`), so a widget of each node
// set gets its dialog opened, its Size and Phone fields changed, saved, and the node checked.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar } = require('../helpers');

const SETS = {
  indicators: 'stat',
  charts: 'chart',
  data: 'table',
  controls: 'slider',
  inputs: 'input',
  media: 'image',
  advanced: 'template',
};

test('Size, Phone, Region and Name round-trip through the edit dialog of every node set', async ({ page }) => {
  test.setTimeout(120_000);
  await openTesseraSidebar(page);
  for (const [set, type] of Object.entries(SETS)) {
    const id = `e2e_ed_${type}`;
    await test.step(`${set}: tessera-${type}`, async () => {
      await page.evaluate((nid) => RED.editor.edit(RED.nodes.node(nid)), id);
      const form = page.locator('#dialog-form');
      await expect(form.locator('#node-input-width')).toHaveValue('4');
      await expect(form.locator('#node-input-height')).toHaveValue('2');
      await expect(form.locator('#node-input-region')).toHaveValue('main');
      await expect(form.locator('#node-input-region option')).toHaveText([
        'Main grid',
        'Sidebar',
        'Top band',
        'Left column',
        'Right column',
        'Second column',
      ]);
      await form.locator('#node-input-width').fill('7');
      await form.locator('#node-input-height').fill('3');
      await form.locator('#node-input-order').fill('5');
      await form.locator('#node-input-region').selectOption('side');
      await form.locator('#node-input-hideOn').selectOption(['phone', 'tablet']);
      await form.locator('#node-input-phoneOrder').fill('2');
      await form.locator('#node-input-phoneHeight').fill('4');
      await form.locator('#node-input-card').selectOption('flat');
      await form.locator('#node-input-cardColor').selectOption('warn');
      await form.locator('#node-input-name').fill(`${type} name`);
      await page.locator('#node-dialog-ok').click();
      await expect(form).toHaveCount(0);

      const node = await page.evaluate((nid) => {
        const n = RED.nodes.node(nid);
        const { width, height, order, region, hideOn, phoneOrder, phoneHeight, name, card, cardColor } = n;
        // some definitions validate numbers (and the editor then keeps numbers), the rest keep the input's strings
        return {
          width: String(width),
          height: String(height),
          order: String(order),
          region,
          hideOn,
          phoneOrder: String(phoneOrder),
          phoneHeight: String(phoneHeight),
          name,
          card,
          cardColor,
        };
      }, id);
      expect(node).toEqual({
        width: '7',
        height: '3',
        order: '5',
        region: 'side',
        hideOn: ['phone', 'tablet'],
        phoneOrder: '2',
        phoneHeight: '4',
        name: `${type} name`,
        card: 'flat',
        cardColor: 'warn',
      });

      // reopen: the saved values are shown, and clearing the phone fields saves them empty again
      await page.evaluate((nid) => RED.editor.edit(RED.nodes.node(nid)), id);
      await expect(form.locator('#node-input-hideOn')).toHaveValues(['phone', 'tablet']);
      await expect(form.locator('#node-input-phoneHeight')).toHaveValue('4');
      await form.locator('#node-input-hideOn').selectOption([]);
      await form.locator('#node-input-phoneOrder').fill('');
      await form.locator('#node-input-phoneHeight').fill('');
      await page.locator('#node-dialog-ok').click();
      await expect(form).toHaveCount(0);
      const cleared = await page.evaluate((nid) => {
        const { hideOn, phoneOrder, phoneHeight } = RED.nodes.node(nid);
        return { hideOn, phoneOrder, phoneHeight };
      }, id);
      expect(cleared).toEqual({ hideOn: [], phoneOrder: '', phoneHeight: '' });
    });
  }
});
