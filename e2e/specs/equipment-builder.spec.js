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
  await expect(builder.getByRole('listbox', { name: /Signal tags: Level suggestions/ })).toBeVisible();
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
