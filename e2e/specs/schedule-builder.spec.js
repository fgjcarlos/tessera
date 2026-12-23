// #296: the schedule dialog of the builder, a real round trip through its UI: open it from the toolbar's More menu, edit the week
// grid and the exceptions, Apply to the Node-RED editor (one undo step), create one with New + Apply & deploy.
// Flow: e2e/fixtures/schedule-builder.flow.json (loaded with the others by global-setup).
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, settledBox, flows, useFlow } = require('../helpers');

test.use({ viewport: { width: 1600, height: 900 } });
useFlow(test, { each: true });

const ID = 'e2e_sbd_a';
const MORNING = { name: 'Morning', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '06:00', end: '14:00' };
const XMAS = { from: '2026-12-25', to: '', start: '', end: '', name: '' };

const nodeOf = (editor, id) =>
  editor.evaluate((nid) => {
    const n = RED.nodes.node(nid);
    return n && { name: n.name, tag: n.tag, tz: n.tz, slots: n.slots, exceptions: n.exceptions, changed: n.changed };
  }, id);

// Opens the builder from the editor and the Schedules dialog from its More menu; returns the builder and the dialog.
async function openDialog(editor, context) {
  await openTesseraSidebar(editor);
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator('.tessera-page[data-id="p1"]').getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  await expect(builder.locator('[data-cell]').first()).toBeVisible(); // its hello is answered by now
  await builder.getByRole('toolbar', { name: 'Layout editor' }).getByRole('button', { name: 'More' }).click();
  await builder.getByRole('menu', { name: 'More actions' }).getByRole('menuitem', { name: 'Schedules…' }).click();
  const dialog = builder.getByRole('dialog', { name: 'Schedules', exact: true });
  await expect(dialog).toBeVisible();
  return { builder, dialog };
}

const pickAlpha = (dialog) => dialog.getByRole('button', { name: 'e2e sbd Alpha' }).click();

test('drag a slot, rename it, fix an overlap, add an exception, Apply, one undo', async ({ page: editor, context }) => {
  const { builder, dialog } = await openDialog(editor, context);
  await pickAlpha(dialog);
  const apply = dialog.getByRole('button', { name: 'Apply', exact: true });
  await expect(dialog.getByRole('button', { name: /^Morning/ }).first()).toBeVisible();
  await expect(apply).toBeDisabled(); // nothing changed yet

  // (a) drag on empty space of Saturday (the grid starts scrolled at 06:00: 10:00 and 12:00 are in view)
  const sat = await settledBox(dialog.locator('.col').nth(5), { expect });
  const x = sat.x + sat.width / 2;
  await builder.mouse.move(x, sat.y + 10 * 32 + 1);
  await builder.mouse.down();
  await builder.mouse.move(x, sat.y + 12 * 32 + 1, { steps: 6 });
  await builder.mouse.up();
  const pop = dialog.getByRole('dialog', { name: 'Slot fields' });
  await expect(pop).toBeVisible();
  await expect(pop.getByLabel('Starts')).toHaveValue('10:00');
  await expect(pop.getByLabel('Ends')).toHaveValue('12:00');
  await pop.getByLabel('Name').fill('Weekend');
  await expect(dialog.getByRole('button', { name: /^Weekend, Sat 10:00 to 12:00/ })).toBeVisible();
  await expect(apply).toBeEnabled();

  // an overlap with Morning is an error and Apply waits
  await pop.getByLabel('Mon').check();
  await expect(dialog.getByRole('alert', { name: 'Errors' })).toContainText('slot "Weekend" overlaps "Morning"');
  await expect(apply).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Apply & deploy' })).toBeDisabled();
  await expect(
    dialog.getByRole('button', { name: /^Weekend, Mon, Sat .*overlaps another slot/ }).first(),
  ).toBeVisible();
  await pop.getByLabel('Mon').uncheck();
  await expect(dialog.getByRole('alert', { name: 'Errors' })).toHaveCount(0);
  await expect(apply).toBeEnabled();
  await pop.getByRole('button', { name: 'Done' }).click();

  // (b) an exception row, drawn over the week it falls in
  await dialog.getByRole('button', { name: 'Add exception' }).click();
  const row = dialog.locator('.exrow').nth(1);
  await row.getByLabel('From').fill('2027-01-01');
  await row.getByLabel('Name').fill('New year');
  await dialog.getByLabel('Week shown (any day of it)').fill('2027-01-01');
  await expect(dialog.getByText('Week of 2026-12-28 – 2027-01-03')).toBeVisible();
  await expect(dialog.locator('.exc[title="Exception: New year"]')).toBeVisible();
  // #361: Every year drops the year; the band stays, it falls in this week every year
  await row.getByLabel('Every year').check();
  await expect(row.getByLabel('From')).toHaveValue('01-01');
  await expect(dialog.locator('.exc[title="Exception: New year"]')).toBeVisible();

  // (c) Apply: the editor node has the config, changed; one undo gives the previous one back
  await expect.poll(() => nodeOf(editor, ID)).toMatchObject({ changed: false });
  await apply.click();
  const WEEKEND = { name: 'Weekend', days: ['sat'], start: '10:00', end: '12:00' };
  const NEWYEAR = { from: '01-01', to: '', start: '', end: '', name: 'New year' };
  await expect
    .poll(() => nodeOf(editor, ID))
    .toMatchObject({
      name: 'e2e sbd Alpha',
      tag: 'sbd.alpha',
      tz: 'Europe/Madrid',
      slots: [MORNING, WEEKEND],
      exceptions: [XMAS, NEWYEAR],
      changed: true,
    });
  await expect(apply).toBeDisabled(); // the drafts were applied
  await editor.evaluate(() => RED.history.pop());
  await expect
    .poll(() => nodeOf(editor, ID))
    .toMatchObject({ slots: [MORNING], exceptions: [XMAS], name: 'e2e sbd Alpha' });
});

test('New + Apply & deploy creates a deployed schedule node', async ({ page: editor, context, request }) => {
  const { dialog } = await openDialog(editor, context);
  await dialog.getByRole('button', { name: 'New', exact: true }).click();
  await dialog.getByLabel('Name', { exact: true }).first().fill('e2e sbd Created');
  await dialog.getByLabel('Tag').fill('sbd.created');
  await dialog.getByRole('button', { name: 'Add slot' }).click();
  await dialog.getByRole('dialog', { name: 'Slot fields' }).getByRole('button', { name: 'Done' }).click();
  await dialog.getByRole('button', { name: 'Apply & deploy' }).click();

  const deployed = async () =>
    (await flows(request)).find((n) => n.type === 'tessera-schedule' && n.name === 'e2e sbd Created');
  await expect.poll(deployed, { timeout: 20_000 }).toMatchObject({
    tag: 'sbd.created',
    slots: [{ name: 'Slot 1', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '08:00', end: '16:00' }],
    exceptions: [],
  });
  // the editor knows it under a real id, and the dialog follows it
  await expect(dialog.getByRole('button', { name: 'e2e sbd Created' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
});

test('keyboard: Enter on a slot opens its fields, Escape closes them and then the dialog', async ({
  page: editor,
  context,
}) => {
  const { builder, dialog } = await openDialog(editor, context);
  await pickAlpha(dialog);
  const slot = dialog.locator('[data-slot="0-0"]'); // Morning on Monday
  await slot.focus();
  await builder.keyboard.press('Enter');
  const pop = dialog.getByRole('dialog', { name: 'Slot fields' });
  await expect(pop).toBeVisible();
  await expect(pop.getByLabel('Name')).toBeFocused();
  await expect(pop.getByLabel('Name')).toHaveValue('Morning');
  await builder.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(slot).toBeFocused();
  await builder.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
