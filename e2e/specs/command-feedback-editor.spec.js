// #479: the option in the Node-RED dialog and in the builder: `waitFor` adds the second output of a control, clearing it
// removes the output with its wires, and undo brings both back. A control saved before the option opens with no change.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, settledBox, useFlow } = require('../helpers');

const ID = 'e2e_ce_slider';
const fixture = [
  { id: 'e2e_ce_tab', type: 'tab', label: 'e2e feedback editor' },
  { id: 'e2e_ce_base', type: 'tessera-base', title: 'Editor', path: 'tessera' },
  { id: 'e2e_ce_page', type: 'tessera-page', base: 'e2e_ce_base', name: 'Ce', path: 'ce', order: 0, layout: 'grid' },
  {
    id: ID, // saved before #479: no waitFor, stateTag, tolerance nor outputs
    type: 'tessera-slider',
    z: 'e2e_ce_tab',
    page: 'e2e_ce_page',
    label: 'Setpoint',
    width: 4,
    height: 1,
    col: 0,
    row: 0,
    wires: [['e2e_ce_plc']],
  },
  { id: 'e2e_ce_plc', type: 'debug', z: 'e2e_ce_tab', name: 'plc', active: false, wires: [] },
  { id: 'e2e_ce_log', type: 'debug', z: 'e2e_ce_tab', name: 'log', active: false, wires: [] },
];
useFlow(test, { fixture });
test.use({ viewport: { width: 1600, height: 1000 } });

// what the editor has of the control: its settings, and each wire as "port>target"
const node = (editor) =>
  editor.evaluate((id) => {
    const n = RED.nodes.node(id);
    const wires = RED.nodes.filterLinks({ source: n }).map((l) => `${l.sourcePort}>${l.target.name}`);
    return { waitFor: String(n.waitFor ?? ''), outputs: n.outputs, wires: wires.sort() };
  }, ID);
const wireNotice = (editor) =>
  editor.evaluate((id) => {
    const [source, target] = [RED.nodes.node(id), RED.nodes.node('e2e_ce_log')];
    RED.nodes.addLink({ source, sourcePort: 1, target });
  }, ID);
const OFF = { waitFor: '', outputs: 1, wires: ['0>plc'] };
const ON = { waitFor: '5', outputs: 2, wires: ['0>plc', '1>log'] };

test('the dialog of a control', async ({ page: editor }) => {
  await openTesseraSidebar(editor);
  const wait = editor.locator('#node-input-waitFor');
  const open = async () => {
    await expect(editor.locator('.red-ui-tray')).toHaveCount(0); // a closing dialog still owns the ids for 250 ms
    await editor.evaluate((id) => RED.editor.edit(RED.nodes.node(id)), ID);
    await expect(wait).toBeVisible();
  };
  const done = () => editor.locator('#node-dialog-ok').click();

  await open();
  await expect(editor.locator('#node-input-stateTag')).toBeHidden();
  await expect(editor.locator('#node-input-tolerance')).toBeHidden();
  await done();
  await expect(editor.locator('.red-ui-tray')).toHaveCount(0);
  const changes = await editor.evaluate(() => Object.keys(RED.history.peek()?.changes ?? {}));
  for (const key of ['waitFor', 'stateTag', 'tolerance', 'outputs']) expect(changes).not.toContain(key);
  expect(await node(editor)).toEqual(OFF);

  await open();
  await wait.fill('5');
  await expect(editor.locator('#node-input-stateTag')).toBeVisible();
  await expect(editor.locator('#node-input-tolerance')).toBeVisible();
  await done();
  await expect.poll(() => node(editor)).toEqual({ ...ON, wires: ['0>plc'] });
  await wireNotice(editor);

  await open();
  await expect(wait).toHaveValue('5'); // the dialog is filled in
  await expect(editor.locator('#node-input-outputs')).toHaveValue('2');
  await wait.fill('');
  await expect(editor.locator('#node-input-outputs')).toHaveValue('1');
  await done();
  await expect.poll(() => node(editor)).toEqual(OFF);
  await editor.evaluate(() => RED.history.pop());
  expect(await node(editor)).toEqual(ON);
});

test('the inspector of the builder, and undo in the editor', async ({ page: editor, context }) => {
  const edit = editor.locator('.tessera-page[data-id="e2e_ce_page"]').getByRole('button', { name: 'Edit layout' });
  await expect(async () => {
    await openTesseraSidebar(editor);
    await expect(edit).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  const [builder] = await Promise.all([context.waitForEvent('page'), edit.click()]);
  await builder.setViewportSize({ width: 1600, height: 900 });
  await expect(builder.getByText('No changes')).toBeVisible();
  const select = () => builder.getByRole('button', { name: /^Move Setpoint/ }).click(); // Apply clears the selection
  const wait = builder.getByRole('complementary', { name: 'Properties' }).getByLabel(/^Wait for the value/);
  const apply = () => builder.getByRole('button', { name: 'Apply', exact: true }).click();

  await select();
  await wait.fill('5');
  await apply();
  await expect.poll(() => node(editor)).toEqual({ ...ON, wires: ['0>plc'] });
  await wireNotice(editor);
  await expect(builder.getByText('No changes')).toBeVisible();

  await select();
  await expect(wait).toHaveValue('5');
  await wait.fill('');
  await apply();
  await expect.poll(() => node(editor)).toEqual(OFF);
  await editor.evaluate(() => RED.history.pop());
  expect(await node(editor)).toEqual(ON);
  await builder.close();
});

test.describe('synoptic', () => {
  useFlow(test, { fixture: require('../../examples/04 HMI/Wait for the equipment.json') });

  test('the State tag and the Tolerance of a command in the synoptic editor', async ({ page: editor, context }) => {
    const edit = editor.locator('.tessera-page[data-id="ex_wait_page"]').getByRole('button', { name: 'Edit layout' });
    await expect(async () => {
      await openTesseraSidebar(editor);
      await expect(edit).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 60_000 });
    const [builder] = await Promise.all([context.waitForEvent('page'), edit.click()]);
    await builder.setViewportSize({ width: 1600, height: 900 });
    await expect(builder.getByText('No changes')).toBeVisible();
    await builder
      .locator('[data-cell="ex_wait_drawing"]')
      .getByRole('button', { name: /^Move / })
      .click();
    const props = builder.getByRole('complementary', { name: 'Properties' });
    await expect(props.getByLabel(/^Wait for the value/)).toHaveValue('4');
    await props.getByRole('button', { name: 'Edit synoptic' }).click();
    const ed = builder.getByRole('dialog', { name: 'Synoptic editor' });
    const valve = ed.locator('[data-item="v101"]');
    await expect(valve).toBeVisible();
    const box = await settledBox(valve, { expect });
    await builder.mouse.click(box.x + box.width / 2, box.y + box.height / 2); // the canvas takes the pointer
    const state = ed.getByLabel(/^State tag/);
    await state.fill('WAIT1/V101/Position');
    await state.press('Enter');
    await expect(ed.getByLabel(/^Tolerance/)).toHaveCount(0); // a toggle sends no number
    await ed.getByRole('button', { name: 'Apply' }).click();
    await builder.getByRole('button', { name: 'Apply', exact: true }).click();
    const cmd = () =>
      editor.evaluate(() => RED.nodes.node('ex_wait_drawing').diagram.items.find((i) => i.id === 'v101').cmd);
    await expect.poll(cmd).toEqual({ action: 'toggle', tag: 'WAIT1/V101/Open', stateTag: 'WAIT1/V101/Position' });
    await builder.close();
  });
});
