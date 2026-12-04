// #114 U1/U2: "Edit synoptic" on a selected synoptic opens the full-screen editor, a chunk of its own (synoptic-editor-*)
// that only loads then. Flow: e2e/fixtures/synoptic-editor.flow.json (page "Synoptic editor", one synoptic with a tank and
// a pump on a 400 × 240 canvas). Untouched, Apply is off and Cancel just closes; a changed draft asks before it is
// discarded; Apply checks the diagram against the shared schema (the limit that is exceeded is shown and the editor stays
// open) and saves it as ONE undoable edit of the Node-RED editor. The side panes are placeholders until U3+; the canvas
// (U2: select, move with snap, resize, rotate, flip, marquee, keys, undo) and the canvas size fields are what these tests
// change. SHOTS_DIR=/some/dir also writes dark and light screenshots of the canvas. useFlow puts the flow back.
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
  await expect(ed.locator('[data-item]')).toHaveCount(2); // the canvas draws the diagram
  await expect(ed.locator('.ed-sym')).toHaveCount(2); // with the symbols loaded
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

// The canvas in canvas units: `at(x, y)` is the screen point of a canvas point, `k` the screen pixels per unit.
async function stage(ed) {
  const page = await ed.locator('.page').boundingBox();
  const k = page.width / 400;
  return { k, at: (x, y) => [page.x + x * k, page.y + y * k] };
}
const tank = (ed) => ed.locator('[data-item="tank"]');
const geom = async (ed, id) => {
  const s = ed.locator(`[data-item="${id}"] > svg`);
  const [x, y, w, h] = await Promise.all(
    ['x', 'y', 'width', 'height'].map(async (a) => Number(await s.getAttribute(a))),
  );
  return { x, y, w, h, transform: await ed.locator(`[data-item="${id}"]`).getAttribute('transform') };
};

test('select, move with snap, resize, rotate and flip a symbol; four undos bring it back; Apply saves it', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  const { builder } = await open(editor, context, problems);
  await builder.getByRole('button', { name: 'Edit synoptic' }).click();
  const ed = dialog(builder);
  await expect(ed.locator('.ed-sym')).toHaveCount(2);
  const { k, at } = await stage(ed);
  const mouse = builder.mouse;
  const undo = ed.getByRole('button', { name: 'Undo' });

  // select: a click on the tank (its box is 20,30 80×120) shows the frame and the handles
  await mouse.click(...at(60, 90));
  await expect(ed.locator('[data-sel="tank"]')).toHaveCount(1);
  await expect(ed.locator('[data-h]')).toHaveCount(9); // 8 sizes and the rotation
  await expect(ed.getByText('1 selected.')).toBeVisible();
  await expect(undo).toBeDisabled(); // selecting is not an edit

  // move by (43, 23): the top-left corner snaps to the 10-unit grid → (60, 50)
  await mouse.move(...at(60, 90));
  await mouse.down();
  await mouse.move(...at(60 + 43, 90 + 23), { steps: 6 });
  await expect(ed.locator('.guide')).toHaveCount(0); // nothing of the pump lines up here
  await mouse.up();
  expect(await geom(ed, 'tank')).toMatchObject({ x: 60, y: 50, w: 80, h: 120 });
  await expect(undo).toBeEnabled();

  // resize with the south-east handle by (20, 20): its edges snap → 100 × 140
  const se = await ed.locator('[data-h="se"]').boundingBox();
  await mouse.move(se.x + se.width / 2, se.y + se.height / 2);
  await mouse.down();
  await mouse.move(se.x + se.width / 2 + 20 * k, se.y + se.height / 2 + 20 * k, { steps: 6 });
  await mouse.up();
  expect(await geom(ed, 'tank')).toMatchObject({ x: 60, y: 50, w: 100, h: 140 });

  // rotate 90° (button), flip (key, with the canvas focused)
  await ed.getByRole('button', { name: 'Rotate right' }).click();
  expect((await geom(ed, 'tank')).transform).toContain('rotate(90)');
  await ed.getByRole('application', { name: 'Diagram canvas' }).focus();
  await builder.keyboard.press('h');
  expect((await geom(ed, 'tank')).transform).toContain('scale(-1 1)');
  if (process.env.SHOTS_DIR) {
    for (const theme of ['dark', 'light']) {
      await builder.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
      await ed.screenshot({ path: `${process.env.SHOTS_DIR}/editor-${theme}.png` });
    }
  }

  // each of the four was one undo step
  for (const want of [
    { transform: expect.stringContaining('rotate(90)') },
    { w: 100, h: 140, transform: null },
    { x: 60, y: 50, w: 80, h: 120, transform: null },
    { x: 20, y: 30, w: 80, h: 120, transform: null },
  ]) {
    await undo.click();
    expect(await geom(ed, 'tank')).toMatchObject(want);
  }
  await expect(undo).toBeDisabled();
  await expect(ed.getByRole('button', { name: 'Apply' })).toBeDisabled(); // back to what was loaded

  // redo all four, Apply, deploy: the node holds the edited tank
  const redo = ed.getByRole('button', { name: 'Redo' });
  for (let i = 0; i < 4; i++) await redo.click();
  await ed.getByRole('button', { name: 'Apply' }).click();
  await expect(ed).toHaveCount(0);
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect
    .poll(async () => (await diagram(request)).items.find((i) => i.id === 'tank'))
    .toMatchObject({ x: 60, y: 50, w: 100, h: 140, rot: 90, flip: 'h' });
  expect((await diagram(request)).items.find((i) => i.id === 'pump')).toMatchObject({ x: 180, y: 90, w: 60, h: 60 });

  // the dashboard draws it the way the editor did: flipped inside its box, then turned about the centre
  const dash = await context.newPage();
  await dash.goto('/tessera/#/synoptic-editor');
  await expect(dash.locator('g.sy-item').first()).toHaveAttribute('transform', /rotate\(90\) scale\(-1 1\)/);
  await dash.close();
  expect(problems).toEqual([]);
});

test('marquee, shift-click, arrow keys, Delete and Escape on the canvas; each is one undo step', async ({
  page: editor,
  context,
}) => {
  const problems = [];
  const { builder } = await open(editor, context, problems);
  await builder.getByRole('button', { name: 'Edit synoptic' }).click();
  const ed = dialog(builder);
  await expect(ed.locator('.ed-sym')).toHaveCount(2);
  const { at } = await stage(ed);
  const mouse = builder.mouse;
  const selected = ed.locator('[data-sel]');

  // marquee from an empty corner over both symbols
  await mouse.move(...at(5, 5));
  await mouse.down();
  await mouse.move(...at(300, 200), { steps: 6 });
  await expect(ed.locator('.marq')).toHaveCount(1);
  await mouse.up();
  await expect(selected).toHaveCount(2);
  await expect(ed.locator('[data-h]')).toHaveCount(0); // handles are for one item
  await expect(ed.getByRole('button', { name: 'Undo' })).toBeDisabled();

  // arrows move by the grid step (10), Shift by ten times that
  await builder.keyboard.press('ArrowRight');
  expect(await geom(ed, 'tank')).toMatchObject({ x: 30 });
  expect(await geom(ed, 'pump')).toMatchObject({ x: 190 });
  await builder.keyboard.press('Shift+ArrowDown');
  expect(await geom(ed, 'tank')).toMatchObject({ y: 130 });

  // shift-click takes the pump out of the selection, Escape clears it and leaves the editor open
  await builder.keyboard.down('Shift');
  await mouse.click(...at(220, 220));
  await builder.keyboard.up('Shift');
  await expect(selected).toHaveCount(1);
  await builder.keyboard.press('Escape');
  await expect(selected).toHaveCount(0);
  await expect(ed).toBeVisible();

  // Delete removes what is selected, one step; Undo brings it back
  await mouse.click(...at(220, 220)); // the pump is at y 190–250 now
  await expect(selected).toHaveCount(1);
  await builder.keyboard.press('Delete');
  await expect(ed.getByText('1 item · limit 500')).toBeVisible();
  await ed.getByRole('button', { name: 'Undo' }).click();
  await expect(ed.getByText('2 items · limit 500')).toBeVisible();
  expect(problems).toEqual([]);
});

test('the Symbols pane: search, drag a symbol onto the canvas (selected, unique id, one undo), click and Enter add; Apply stores them', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  const { builder } = await open(editor, context, problems);
  await builder.getByRole('button', { name: 'Edit synoptic' }).click();
  const ed = dialog(builder);
  const items = ed.locator('[data-item]');
  await expect(items).toHaveCount(2);
  const undo = ed.getByRole('button', { name: 'Undo' });

  // the index loads, thumbnails come from the real SVGs, categories group them
  const cards = ed.locator('.sc');
  await expect(cards.first()).toBeVisible();
  await expect(ed.locator('.sc .th svg').first()).toBeVisible();
  await expect(ed.getByRole('heading', { name: /^Equipment/ })).toBeVisible();
  const all = await cards.count();
  expect(all).toBeGreaterThan(20);

  // search by label, id or tag; case and accents do not matter
  const search = ed.getByLabel('Search symbols');
  await search.fill('PÚMP');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toHaveAccessibleName(/Centrifugal pump/);
  await search.fill('zzzz');
  await expect(ed.getByText('No symbol matches “zzzz”.')).toBeVisible();
  await search.press('Escape'); // clears the search, the editor stays
  await expect(search).toHaveValue('');
  await expect(ed).toBeVisible();
  await expect(cards).toHaveCount(all);
  await search.fill('pump');

  // drag it onto the canvas: unique id (the diagram has a `pump`), selected, snapped, the manifest size, one undo step
  const { k, at } = await stage(ed);
  const [px, py] = at(300, 60);
  await cards.first().dragTo(ed.locator('.area'), { targetPosition: await target(ed, px, py) });
  await expect(items).toHaveCount(3);
  await expect(ed.locator('[data-sel="pump-2"]')).toHaveCount(1);
  await expect(ed.getByText('1 selected.')).toBeVisible();
  const placed = await geom(ed, 'pump-2');
  expect(placed).toMatchObject({ w: 80, h: 90 });
  expect(placed.x % 10).toBe(0);
  expect(placed.y % 10).toBe(0);
  expect(Math.abs(placed.x + 40 - 300)).toBeLessThanOrEqual(10 + 1 / k); // centred on the drop point
  expect(Math.abs(placed.y + 45 - 60)).toBeLessThanOrEqual(10 + 1 / k);
  await expect(ed.getByText('3 items · limit 500')).toBeVisible();
  await expect(ed.locator('[data-item="pump"]')).toHaveCount(1); // the existing ids are untouched
  await expect(ed.locator('[data-item="tank"]')).toHaveCount(1);

  // undo takes it out, redo brings it back
  await undo.click();
  await expect(items).toHaveCount(2);
  await expect(ed.locator('[data-sel]')).toHaveCount(0);
  await expect(undo).toBeDisabled();
  await expect(ed.getByRole('button', { name: 'Apply' })).toBeDisabled();
  await ed.getByRole('button', { name: 'Redo' }).click();
  await expect(items).toHaveCount(3);

  // click adds at the middle of the canvas, Enter on the focused thumbnail too; the ids go on from the existing ones
  await search.fill('tank');
  await ed.locator('.sc').first().click();
  await expect(ed.locator('[data-sel="tank-2"]')).toHaveCount(1);
  await ed.locator('.sc').first().focus();
  await builder.keyboard.press('Enter');
  await expect(ed.locator('[data-sel="tank-3"]')).toHaveCount(1);
  await expect(items).toHaveCount(5);
  const [a, b] = [await geom(ed, 'tank-2'), await geom(ed, 'tank-3')];
  expect([a.x, a.y]).not.toEqual([b.x, b.y]); // not stacked on each other
  expect(a).toMatchObject({ w: 80, h: 120 });

  if (process.env.SHOTS_DIR) {
    await search.fill('');
    for (const theme of ['dark', 'light']) {
      await builder.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
      await ed.screenshot({ path: `${process.env.SHOTS_DIR}/palette-${theme}.png` });
    }
  }

  // Apply and deploy: the node holds all three new symbols
  await ed.getByRole('button', { name: 'Apply' }).click();
  await expect(ed).toHaveCount(0);
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect.poll(async () => (await diagram(request)).items.length).toBe(5);
  const stored = (await diagram(request)).items;
  expect(stored.map((i) => i.id).sort()).toEqual(['pump', 'pump-2', 'tank', 'tank-2', 'tank-3']);
  expect(stored.find((i) => i.id === 'pump-2')).toMatchObject({ type: 'symbol', sym: 'core/pump', w: 80, h: 90 });
  expect(problems).toEqual([]);
});

// a screen point → a position inside the canvas area element (what dragTo wants)
async function target(ed, sx, sy) {
  const area = await ed.locator('.area').boundingBox();
  return { x: sx - area.x, y: sy - area.y };
}

// ---------------------------------------------------------------------------------------------------- U4: layers, arrange, clipboard
const layerIds = (ed) => ed.locator('[data-layer]').evaluateAll((els) => els.map((e) => e.dataset.layer));
const drawn = (ed) => ed.locator('[data-item]').evaluateAll((els) => els.map((e) => e.dataset.item));
async function openEditor(editor, context, problems) {
  const { builder } = await open(editor, context, problems);
  await builder.getByRole('button', { name: 'Edit synoptic' }).click();
  const ed = dialog(builder);
  await expect(ed.locator('.ed-sym')).toHaveCount(2);
  return { builder, ed };
}

test('Layers: top first, selection synced with the canvas, reorder by drag and by keys, rename; each is one undo step', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  const { builder, ed } = await openEditor(editor, context, problems);
  await ed.locator('summary', { hasText: 'Layers' }).click();
  const undo = ed.getByRole('button', { name: 'Undo' });
  expect(await layerIds(ed)).toEqual(['pump', 'tank']); // the pump is drawn last = on top
  expect(await drawn(ed)).toEqual(['tank', 'pump']);

  // selection goes both ways: a row selects on the canvas, Shift adds, a click on the canvas shows in the list
  await ed.locator('[data-layer="tank"]').click();
  await expect(ed.locator('[data-sel="tank"]')).toHaveCount(1);
  await expect(ed.getByText('1 selected.')).toBeVisible();
  await ed.locator('[data-layer="pump"]').click({ modifiers: ['Shift'] });
  await expect(ed.locator('[data-sel]')).toHaveCount(2);
  await ed.locator('[data-layer="pump"]').click({ modifiers: ['Shift'] });
  await expect(ed.locator('[data-sel]')).toHaveCount(1);
  const { at } = await stage(ed);
  await builder.mouse.click(...at(220, 120)); // the pump
  await expect(ed.locator('[data-layer="pump"]')).toHaveAttribute('aria-selected', 'true');
  await expect(ed.locator('[data-layer="tank"]')).toHaveAttribute('aria-selected', 'false');
  await expect(undo).toBeDisabled(); // selecting is not an edit

  // Ctrl+[ sends the pump backward, Ctrl+] brings it forward; Ctrl+Shift+[ / ] go to the back and the front
  await builder.keyboard.press('Control+[');
  expect(await layerIds(ed)).toEqual(['tank', 'pump']);
  expect(await drawn(ed)).toEqual(['pump', 'tank']);
  await builder.keyboard.press('Control+]');
  expect(await layerIds(ed)).toEqual(['pump', 'tank']);
  await builder.keyboard.press('Control+Shift+[');
  expect(await layerIds(ed)).toEqual(['tank', 'pump']);
  await builder.keyboard.press('Control+Shift+]');
  expect(await layerIds(ed)).toEqual(['pump', 'tank']);
  await undo.click(); // each was one step: four undos back to the start
  await undo.click();
  await undo.click();
  await undo.click();
  await expect(undo).toBeDisabled();
  expect(await layerIds(ed)).toEqual(['pump', 'tank']);

  // drag a row above another: the tank goes on top; one undo puts it back
  await ed
    .locator('[data-layer="tank"]')
    .dragTo(ed.locator('[data-layer="pump"]'), { targetPosition: { x: 40, y: 4 } });
  expect(await layerIds(ed)).toEqual(['tank', 'pump']);
  expect(await drawn(ed)).toEqual(['pump', 'tank']); // array order = z-order = the canvas
  if (process.env.SHOTS_DIR) {
    await ed.locator('summary', { hasText: 'Symbols' }).click(); // folded, so the Layers rows are in the picture
    for (const theme of ['dark', 'light']) {
      await builder.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
      await ed.screenshot({ path: `${process.env.SHOTS_DIR}/layers-${theme}.png` });
    }
  }
  await undo.click();
  expect(await layerIds(ed)).toEqual(['pump', 'tank']);
  await expect(undo).toBeDisabled();

  // rename: validated (schema rule, unique), Esc cancels without closing the editor, Enter renames in one step
  await ed.locator('[data-layer="pump"]').dblclick();
  const field = ed.getByLabel('Rename pump');
  await field.fill('tank');
  await field.press('Enter');
  await expect(ed.getByRole('alert')).toHaveText(/Can't rename: the id tank is already used/);
  await field.fill('Pump 1');
  await field.press('Enter');
  await expect(ed.getByRole('alert')).toHaveText(/must match \[a-z\]\[a-z0-9_-\]\{0,31\}/);
  await field.press('Escape');
  await expect(ed).toBeVisible();
  expect(await layerIds(ed)).toEqual(['pump', 'tank']);
  await expect(undo).toBeDisabled(); // refused renames change nothing
  await ed.locator('[data-layer="pump"]').focus();
  await builder.keyboard.press('F2');
  await ed.getByLabel('Rename pump').fill('pump-1');
  await builder.keyboard.press('Enter');
  expect(await layerIds(ed)).toEqual(['pump-1', 'tank']);
  await expect(ed.locator('[data-item="pump-1"]')).toHaveCount(1);
  await undo.click();
  expect(await layerIds(ed)).toEqual(['pump', 'tank']);
  await expect(undo).toBeDisabled();

  // the order is saved: Apply and deploy
  await ed.locator('[data-layer="pump"]').click();
  await builder.keyboard.press('Control+[');
  await ed.getByRole('button', { name: 'Apply' }).click();
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect.poll(async () => (await diagram(request)).items.map((i) => i.id)).toEqual(['pump', 'tank']);
  expect(problems).toEqual([]);
});

test('align left two items in one step; distribute needs three; undo puts them back', async ({
  page: editor,
  context,
}) => {
  const problems = [];
  const { builder, ed } = await openEditor(editor, context, problems);
  const undo = ed.getByRole('button', { name: 'Undo' });
  const left = ed.getByRole('button', { name: 'Align left' });
  await expect(left).toBeDisabled(); // nothing selected
  const { at } = await stage(ed);
  await builder.mouse.click(...at(60, 90)); // the tank
  await expect(left).toBeDisabled(); // one is not enough
  await ed.getByRole('application', { name: 'Diagram canvas' }).focus();
  await builder.keyboard.press('Control+a');
  await expect(ed.locator('[data-sel]')).toHaveCount(2);
  await expect(left).toBeEnabled();
  await expect(ed.getByRole('button', { name: 'Distribute horizontally' })).toBeDisabled(); // two are not enough

  expect(await geom(ed, 'pump')).toMatchObject({ x: 180, y: 90 });
  await left.click();
  expect(await geom(ed, 'pump')).toMatchObject({ x: 20, y: 90 }); // to the tank's left edge; y untouched
  expect(await geom(ed, 'tank')).toMatchObject({ x: 20, y: 30 });
  await ed.getByRole('button', { name: 'Align bottom' }).click();
  expect((await geom(ed, 'pump')).y).toBe(90); // the tank's bottom is 150, the pump's is 150 already
  await ed.getByRole('button', { name: 'Align top' }).click();
  expect(await geom(ed, 'pump')).toMatchObject({ x: 20, y: 30 });
  await undo.click(); // the last align only
  expect(await geom(ed, 'pump')).toMatchObject({ x: 20, y: 90 });
  await undo.click(); // the first align (bottom was a no-op: no step of its own)
  expect(await geom(ed, 'pump')).toMatchObject({ x: 180, y: 90 });
  await expect(undo).toBeDisabled();
  expect(problems).toEqual([]);
});

test('copy, paste and duplicate: new id, one grid step off; paste works after the editor is reopened', async ({
  page: editor,
  context,
}) => {
  const problems = [];
  const { builder, ed } = await openEditor(editor, context, problems);
  const undo = ed.getByRole('button', { name: 'Undo' });
  const items = ed.locator('[data-item]');
  const { at } = await stage(ed);

  await builder.mouse.click(...at(60, 90)); // the tank, 20,30 80×120
  await builder.keyboard.press('Control+c');
  await expect(undo).toBeDisabled(); // copying is not an edit
  await builder.keyboard.press('Control+v');
  await expect(items).toHaveCount(3);
  await expect(ed.locator('[data-sel="tank-2"]')).toHaveCount(1); // the copy is what is selected now
  expect(await geom(ed, 'tank-2')).toMatchObject({ x: 30, y: 40, w: 80, h: 120 });
  expect(await geom(ed, 'tank')).toMatchObject({ x: 20, y: 30 }); // the original stays
  await undo.click(); // one undo step
  await expect(items).toHaveCount(2);
  await expect(undo).toBeDisabled();

  // Ctrl+D duplicates the selection and leaves the clipboard alone; the copy can be duplicated again
  await builder.mouse.click(...at(60, 90));
  await builder.keyboard.press('Control+d');
  await expect(ed.locator('[data-sel="tank-2"]')).toHaveCount(1);
  expect(await geom(ed, 'tank-2')).toMatchObject({ x: 30, y: 40 });
  await builder.keyboard.press('Control+d');
  await expect(ed.locator('[data-sel="tank-3"]')).toHaveCount(1);
  expect(await geom(ed, 'tank-3')).toMatchObject({ x: 40, y: 50 });
  await expect(items).toHaveCount(4);
  await undo.click();
  await undo.click();
  await expect(items).toHaveCount(2);

  // the clipboard outlives the editor: the pump copied here is pasted after Cancel and reopening, with a fresh id
  await builder.mouse.click(...at(220, 120));
  await builder.keyboard.press('Control+c');
  await ed.getByRole('button', { name: 'Cancel' }).click();
  await expect(ed).toHaveCount(0);
  await builder.getByRole('button', { name: 'Edit synoptic' }).click();
  await expect(ed.locator('.ed-sym')).toHaveCount(2);
  await ed.getByRole('application', { name: 'Diagram canvas' }).focus();
  await builder.keyboard.press('Control+v');
  await expect(ed.locator('[data-sel="pump-2"]')).toHaveCount(1);
  expect(await geom(ed, 'pump-2')).toMatchObject({ x: 190, y: 100, w: 60, h: 60 });
  if (process.env.SHOTS_DIR) {
    await ed.locator('summary', { hasText: 'Symbols' }).click();
    await ed.locator('summary', { hasText: 'Layers' }).click();
    await ed.getByRole('application', { name: 'Diagram canvas' }).focus();
    await builder.keyboard.press('Control+a');
    for (const theme of ['dark', 'light']) {
      await builder.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
      await ed.screenshot({ path: `${process.env.SHOTS_DIR}/arrange-${theme}.png` });
    }
  }
  expect(problems).toEqual([]);
});
