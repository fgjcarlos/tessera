// S1 (builder): the inspector of an equipment widget has one Tag picker per signal of its kind; the prefix is the
// placeholder of the empty ones and what is picked or typed is saved as the node's `tags`. Flow: the equipment page of
// e2e/fixtures/equipment.flow.json (T-3 has its own tag for Temp). useFlow puts the flow back after each test.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, flows, useFlow, watchErrors } = require('../helpers');

test.use({ viewport: { width: 1600, height: 900 } });
useFlow(test, { each: true });

test('the inspector has a Tag picker per signal, the prefix as placeholder, and Apply & deploy saves `tags`', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  const watch = watchErrors(problems);
  watch(editor, 'editor');
  const edit = editor.locator('.tessera-page[data-id="e2e_eq_page"]').getByRole('button', { name: 'Edit layout' });
  await expect(async () => {
    await openTesseraSidebar(editor);
    await expect(edit).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  const [builder] = await Promise.all([context.waitForEvent('page'), edit.click()]);
  watch(builder, 'builder');
  await expect(builder.getByText('No changes')).toBeVisible();

  await builder.getByRole('button', { name: /^Move T-3/ }).click();
  const inspector = builder.getByRole('complementary', { name: 'Properties' });
  const sig = (name) => inspector.getByLabel(`Signal tags: ${name}`, { exact: true });
  await expect(sig('Temp')).toHaveValue('EQE/plc_t3_temp'); // its own tag
  await expect(sig('Temp')).toHaveAttribute('placeholder', 'EQE/T1/Temp');
  await expect(sig('Dissolved O₂')).toHaveValue('');
  await expect(sig('Dissolved O₂')).toHaveAttribute('placeholder', 'EQE/T1/O2'); // the prefix fills it
  await expect(sig('Run')).toHaveCount(0); // not a tank signal

  await sig('Level').focus(); // the known tags, as the Tag field
  await expect(builder.getByRole('listbox', { name: /Signal tags: Level: suggestions/ })).toBeVisible();
  await sig('Level').fill('PLC/level_t3');
  await sig('Level').blur();
  await sig('Temp').fill(''); // emptied: back to the prefix, and not saved
  await sig('Temp').blur();
  await expect(builder.getByText('1 changed')).toBeVisible();
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();
  await expect
    .poll(async () => (await flows(request)).find((n) => n.id === 'e2e_eq_mapped').tags, { timeout: 15_000 })
    .toEqual({ Level: 'PLC/level_t3' });
  expect(problems).toEqual([]);
});

// S2 (builder): the inspector has the template and the symbol of an equipment widget, and one tag picker per signal
// of the node's own signals (W-1); Apply & deploy saves the symbol.
test('the inspector has a Template and a Symbol select, and the signals of a card with its own: Apply & deploy saves the symbol', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  const watch = watchErrors(problems);
  watch(editor, 'editor');
  const edit = editor.locator('.tessera-page[data-id="e2e_eq_page"]').getByRole('button', { name: 'Edit layout' });
  await expect(async () => {
    await openTesseraSidebar(editor);
    await expect(edit).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  const [builder] = await Promise.all([context.waitForEvent('page'), edit.click()]);
  watch(builder, 'builder');
  await expect(builder.getByText('No changes')).toBeVisible();
  const inspector = builder.getByRole('complementary', { name: 'Properties' });

  await builder.getByRole('button', { name: /^Move W-1/ }).click();
  await expect(inspector.getByLabel('Template', { exact: true })).toHaveValue('custom');
  await expect(inspector.getByLabel('Signal tags: Salinity', { exact: true })).toHaveValue('EQE/plc_sal');
  await expect(inspector.getByLabel('Signal tags: Aerator', { exact: true })).toHaveValue('EQE/plc_aer');
  await expect(inspector.getByLabel('Signal tags: Value', { exact: true })).toHaveCount(0); // not the template's

  await builder.getByRole('button', { name: /^Move G-1/ }).click(); // the generic tank
  await expect(inspector.getByLabel('Template', { exact: true })).toHaveValue('tank');
  await expect(inspector.getByLabel('Signal tags: Pressure', { exact: true })).toHaveAttribute(
    'placeholder',
    'EQE/G1/Pressure',
  );
  await expect(inspector.getByLabel('Signal tags: Dissolved O₂', { exact: true })).toHaveCount(0);
  const groups = await inspector
    .getByLabel('Template', { exact: true })
    .locator('optgroup')
    .evaluateAll((gs) => gs.map((g) => [g.label, g.querySelectorAll('option').length]));
  expect(groups).toEqual([
    ['General', 11],
    ['Aquaculture', 2],
  ]); // General first

  await builder.getByRole('button', { name: /^Move B-1/ }).click();
  await expect(inspector.getByLabel('Template', { exact: true })).toHaveValue('blower');
  await expect(inspector.getByLabel('Symbol', { exact: true })).toHaveValue('');
  await expect(inspector.getByLabel('Signal tags: Pressure', { exact: true })).toHaveAttribute(
    'placeholder',
    'EQE/B1/Pressure',
  );
  await inspector.getByLabel('Symbol', { exact: true }).selectOption('compressor');
  await expect(builder.getByText('1 changed')).toBeVisible();
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();
  await expect
    .poll(async () => (await flows(request)).find((n) => n.id === 'e2e_eq_blower').symbol, { timeout: 15_000 })
    .toBe('compressor');
  expect(problems).toEqual([]);
});
