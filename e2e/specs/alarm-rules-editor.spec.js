// #380: the "only while" conditions of a tessera-alarm-rules row. The dialog shows the stored ones, flags a wrong one
// with the runtime's rules and saves what was typed. Flow: e2e/fixtures/alarm-rules-editor.flow.json. Nothing is
// deployed: the editor's copy of the node is checked.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar } = require('../helpers');

const ID = 'e2e_arc_node';
const edit = async (page) => {
  await page.evaluate((nid) => RED.editor.edit(RED.nodes.node(nid)), ID);
  const tray = page.locator('.red-ui-tray').last();
  await expect
    .poll(() => tray.evaluate((el) => getComputedStyle(el).right === '0px' && el.getAnimations().length === 0))
    .toBe(true);
};
const node = (page) =>
  page.evaluate((nid) => {
    const n = RED.nodes.node(nid);
    return { rules: n.rules.map((r) => ({ tag: r.tag, while: r.while })), valid: n.valid };
  }, ID);

test('the dialog shows the stored conditions, flags a wrong one and saves what was typed', async ({ page }) => {
  await openTesseraSidebar(page);
  await edit(page);
  const row = page.locator('#node-input-rules-list > li').first();
  const conds = row.locator('.rule-cond');
  await expect(conds).toHaveCount(1);
  await expect(conds.first().locator('.cond-tag')).toHaveValue('e2eArc/Run');
  await expect(conds.first().locator('.cond-when')).toHaveValue('true');
  await expect(conds.first().locator('.cond-limit')).toBeDisabled(); // true / false take no limit
  await expect(conds.first().locator('.cond-delay')).toHaveValue('30');

  // a second condition, a comparison without a limit: the row is outlined, with the runtime's reason
  await row.getByRole('link', { name: 'only while' }).click();
  await expect(conds).toHaveCount(2);
  const added = conds.nth(1);
  await added.locator('.cond-tag').fill('e2eArc/Speed');
  await added.locator('.cond-when').selectOption('>');
  // the reason is the title of the row's content (the element editableList hands to addItem), not of the <li>
  const content = row.locator('xpath=.//div[./div/input[contains(@class, "rule-tag")]]');
  await expect(content).toHaveAttribute('title', 'condition 2: the limit is not a number');
  await added.locator('.cond-limit').fill('100');
  await expect(content).toHaveAttribute('title', '');

  // the first one removed: the second is kept
  await conds.first().getByTitle('Remove this condition').click();
  await expect(conds).toHaveCount(1);
  await page.locator('#node-dialog-ok').click();
  await expect(page.locator('#node-dialog-ok')).toHaveCount(0);

  expect(await node(page)).toEqual({
    rules: [{ tag: 'e2eArc/Pressure', while: [{ tag: 'e2eArc/Speed', when: '>', limit: '100', delay: '' }] }],
    valid: true,
  });
});
