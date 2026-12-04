// #114 U1: "Edit synoptic" on a selected synoptic opens the full-screen editor, a chunk of its own (synoptic-editor-*)
// that only loads then. Flow: e2e/fixtures/synoptic-editor.flow.json (page "Synoptic editor", one synoptic with a tank and
// a pump on a 400 × 240 canvas). Untouched, Apply is off and Cancel just closes; a changed draft asks before it is
// discarded; Apply checks the diagram against the shared schema (the limit that is exceeded is shown and the editor stays
// open) and saves it as ONE undoable edit of the Node-RED editor. The panes are placeholders until U2+; the canvas size
// fields are the one real edit, which is what these tests change. useFlow puts the flow back.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, flows, useFlow, watchErrors } = require('../helpers');

const PAGE_ID = 'e2e_sye_page';
const NODE_ID = 'e2e_sye_syn';
const CHUNK = /\/assets\/synoptic-editor-[\w-]+\.js/;
test.use({ viewport: { width: 1600, height: 900 } });
useFlow(test, { each: true });

// Opens the builder from the editor's sidebar (it needs the editor window to apply) and selects the synoptic.
async function open(editor, context, problems) {
  const chunks = [];
  context.on('request', (r) => CHUNK.test(r.url()) && chunks.push(r.url()));
  const watch = watchErrors(problems);
  watch(editor, 'editor');
  const edit = editor.locator(`.tessera-page[data-id="${PAGE_ID}"]`).getByRole('button', { name: 'Edit layout' });
  await expect(async () => {
    await openTesseraSidebar(editor);
    await expect(edit).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  const [builder] = await Promise.all([context.waitForEvent('page'), edit.click()]);
  watch(builder, 'builder');
  await expect(builder.getByText('No changes')).toBeVisible(); // the editor answered `hello`
  await expect(builder.locator('.skel')).toHaveCount(0);
  await builder
    .locator(`[data-cell="${NODE_ID}"]`)
    .getByRole('button', { name: /^Move / })
    .click();
  return { builder, chunks };
}
const dialog = (builder) => builder.getByRole('dialog', { name: 'Synoptic editor' });
const diagram = async (request) => (await flows(request)).find((n) => n.id === NODE_ID).diagram;

test('Edit synoptic loads the editor chunk on demand; untouched, Apply is off and Cancel closes', async ({
  page: editor,
  context,
}) => {
  const problems = [];
  const { builder, chunks } = await open(editor, context, problems);
  expect(chunks, 'the builder alone does not load the editor').toEqual([]);

  const props = builder.getByRole('complementary', { name: 'Properties' });
  await props.getByRole('button', { name: 'Edit synoptic' }).click();
  const ed = dialog(builder);
  await expect(ed).toBeVisible();
  expect(chunks).toHaveLength(1); // its JS (the CSS is requested with it)
  await expect(ed.getByText('2 items · limit 500')).toBeVisible();
  await expect(ed.locator('.sy-item')).toHaveCount(2); // the read-only canvas draws the diagram
  await expect(ed.getByRole('button', { name: 'Apply' })).toBeDisabled();
  await expect(ed.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await expect(ed.getByRole('button', { name: 'Redo' })).toBeDisabled();
  await expect(ed.getByLabel('Width')).toHaveValue('400');
  await expect(ed.getByLabel('Height')).toHaveValue('240');

  // Apply while untouched does nothing (force: it is disabled), Cancel closes without asking
  await ed.getByRole('button', { name: 'Apply' }).click({ force: true });
  await expect(ed).toBeVisible();
  await ed.getByRole('button', { name: 'Cancel' }).click();
  await expect(ed).toHaveCount(0);
  await expect(builder.getByText('No changes')).toBeVisible();

  // Esc closes it too, and it opens again (the chunk is requested once)
  await props.getByRole('button', { name: 'Edit synoptic' }).click();
  await expect(ed).toBeVisible();
  await builder.keyboard.press('Escape');
  await expect(ed).toHaveCount(0);
  expect(chunks).toHaveLength(1);
  expect(problems).toEqual([]);
});

test('a changed draft asks before Cancel discards it; undo and redo walk it', async ({ page: editor, context }) => {
  const problems = [];
  const { builder } = await open(editor, context, problems);
  await builder.getByRole('button', { name: 'Edit synoptic' }).click();
  const ed = dialog(builder);
  await ed.getByLabel('Width').fill('500');
  await ed.getByLabel('Width').press('Tab'); // change fires on blur
  await expect(ed.getByText('· draft')).toBeVisible();
  await expect(ed.getByRole('button', { name: 'Apply' })).toBeEnabled();

  await ed.getByRole('button', { name: 'Undo' }).click();
  await expect(ed.getByLabel('Width')).toHaveValue('400');
  await expect(ed.getByRole('button', { name: 'Apply' })).toBeDisabled(); // back to what was loaded: clean again
  await ed.getByRole('button', { name: 'Redo' }).click();
  await expect(ed.getByLabel('Width')).toHaveValue('500');

  await ed.getByRole('button', { name: 'Cancel' }).click();
  await expect(ed.getByRole('alertdialog', { name: 'Discard changes' })).toBeVisible();
  await ed.getByRole('button', { name: 'Keep editing' }).click();
  await expect(ed.getByRole('alertdialog')).toHaveCount(0);
  await expect(ed.getByLabel('Width')).toHaveValue('500');
  await ed.getByRole('button', { name: 'Cancel' }).click();
  await ed.getByRole('button', { name: 'Discard' }).click();
  await expect(ed).toHaveCount(0);
  await expect(builder.getByText('No changes')).toBeVisible(); // nothing was saved
  expect(problems).toEqual([]);
});

test('Apply shows the limit that is exceeded and stays open; a valid diagram is one undoable editor edit', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  const { builder } = await open(editor, context, problems);
  await builder.getByRole('button', { name: 'Edit synoptic' }).click();
  const ed = dialog(builder);

  await ed.getByLabel('Width').fill('20000');
  await ed.getByLabel('Width').press('Tab');
  await ed.getByRole('button', { name: 'Apply' }).click();
  await expect(ed.getByRole('alert')).toHaveText(/Can't apply: canvas too large: 20000 × 240, limit 10000 × 10000/);
  await expect(ed).toBeVisible();
  await expect(builder.getByText('No changes')).toBeVisible(); // nothing reached the drafts

  await ed.getByLabel('Width').fill('500');
  await ed.getByLabel('Width').press('Tab');
  await expect(ed.getByRole('alert')).toHaveCount(0); // a new edit clears the message
  await ed.getByRole('button', { name: 'Apply' }).click();
  await expect(ed).toHaveCount(0);
  await expect(builder.getByText('1 changed')).toBeVisible();

  // the builder's Apply & deploy puts it in the editor as one edit, with the defaults the schema fills in, and deploys it
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect.poll(async () => (await diagram(request)).canvas.w).toBe(500);
  expect((await diagram(request)).items).toHaveLength(2);
  const width = () => editor.evaluate((id) => RED.nodes.node(id).diagram.canvas.w, NODE_ID);
  expect(await width()).toBe(500);
  await editor.evaluate(() => RED.actions.invoke('core:undo')); // one Ctrl+Z of the editor takes it back
  expect(await width()).toBe(400);
  expect(problems).toEqual([]);
});
