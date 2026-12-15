// #295: the tessera-schedule dialog. It shows the stored slots and exceptions, flags what the runtime would ignore
// (overlapping slots, a bad zone) with the runtime's own rules, and saves what was typed. Flow:
// e2e/fixtures/schedule-editor.flow.json. Nothing is deployed: the editor's copy of the node is checked.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar } = require('../helpers');

const ID = 'e2e_sch_node';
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
    return { slots: n.slots, exceptions: n.exceptions, tz: n.tz, valid: n.valid };
  }, ID);

test('the dialog shows the stored rows, flags an overlap and a bad zone, and saves what was typed', async ({
  page,
}) => {
  await openTesseraSidebar(page);
  await edit(page);
  const slots = page.locator('#node-input-slots-list > li');
  await expect(slots).toHaveCount(1);
  await expect(slots.first().locator('.sch-name')).toHaveValue('Morning');
  await expect(slots.first().locator('.sch-day-mon')).toBeChecked();
  await expect(slots.first().locator('.sch-day-sat')).not.toBeChecked();
  await expect(page.locator('#node-input-exceptions-list > li .sch-from')).toHaveValue('2026-12-25');

  // a second slot that overlaps the first: the runtime's message, under the lists
  await page.locator('.node-input-slots-row').locator('xpath=..').getByRole('button', { name: 'slot' }).click();
  const added = slots.nth(1);
  await added.locator('.sch-name').fill('Lunch');
  await added.locator('.sch-start').fill('13:00');
  await added.locator('.sch-end').fill('14:30');
  const errors = page.locator('#node-input-schedule-errors');
  await expect(errors).toHaveText('slot "Lunch" overlaps "Morning"');
  // moved out of the morning: no message
  await added.locator('.sch-start').fill('14:00');
  await expect(errors).toBeHidden();
  await added.locator('.sch-day-sat').check();

  // #361: Every year turns the exception's dates into MM-DD, and back
  const exc = page.locator('#node-input-exceptions-list > li').first();
  await exc.locator('.sch-yearly').check();
  await expect(exc.locator('.sch-from')).toHaveValue('12-25');
  await exc.locator('.sch-yearly').uncheck();
  await expect(exc.locator('.sch-from')).toHaveValue(`${new Date().getFullYear()}-12-25`);
  await exc.locator('.sch-yearly').check();
  await expect(errors).toBeHidden();

  const tz = page.locator('#node-input-tz');
  await tz.fill('Mars/Olympus');
  await tz.dispatchEvent('change'); // the editor validates a field on change or keyup, not on input
  await expect(tz).toHaveClass(/input-error/);
  await tz.fill('');
  await tz.dispatchEvent('change');
  await expect(tz).not.toHaveClass(/input-error/);
  await page.locator('#node-dialog-ok').click();
  await expect(page.locator('#node-dialog-ok')).toHaveCount(0);

  expect(await node(page)).toEqual({
    slots: [
      { name: 'Morning', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '06:00', end: '14:00' },
      { name: 'Lunch', days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'], start: '14:00', end: '14:30' },
    ],
    exceptions: [{ from: '12-25', to: '', start: '', end: '', name: '' }],
    tz: '',
    valid: true,
  });
});
