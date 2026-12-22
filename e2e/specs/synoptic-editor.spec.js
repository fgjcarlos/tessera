// #114 U1/U2: "Edit synoptic" on a selected synoptic opens the full-screen editor, a chunk of its own (synoptic-editor-*)
// that only loads then. Flow: e2e/fixtures/synoptic-editor.flow.json (page "Synoptic editor", one synoptic with a tank and
// a pump on a 400 × 240 canvas). Untouched, Apply is off and Cancel just closes; a changed draft asks before it is
// discarded; Apply checks the diagram against the shared schema (the limit that is exceeded is shown and the editor stays
// open) and saves it as ONE undoable edit of the Node-RED editor. Then, in order: the canvas (select, move with snap, resize,
// rotate, flip, marquee, keys, undo), the Symbols, Layers and Tags panes, align and the clipboard, pipes and the flow
// suggestion, live editing and pins, and U9: a story from an empty synoptic (e2e_sye_story, own page) to the dashboard
// reacting, Tab on the canvas, and the icon rail and drawer below 1280 px. SHOTS_DIR=/some/dir also writes dark and light
// screenshots. useFlow puts the flow back.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, flows, useFlow, watchErrors } = require('../helpers');

const PAGE_ID = 'e2e_sye_page';
const NODE_ID = 'e2e_sye_syn';
const CHUNK = /\/assets\/synoptic-editor-[\w-]+\.js/;
test.use({ viewport: { width: 1600, height: 900 } });
useFlow(test, { each: true });

// Opens the builder from the editor's sidebar (it needs the editor window to apply) and selects the synoptic.
async function open(editor, context, problems, node = NODE_ID, page = PAGE_ID) {
  const chunks = [];
  context.on('request', (r) => CHUNK.test(r.url()) && chunks.push(r.url()));
  const watch = watchErrors(problems);
  watch(editor, 'editor');
  const edit = editor.locator(`.tessera-page[data-id="${page}"]`).getByRole('button', { name: 'Edit layout' });
  await expect(async () => {
    await openTesseraSidebar(editor);
    await expect(edit).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  const [builder] = await Promise.all([context.waitForEvent('page'), edit.click()]);
  watch(builder, 'builder');
  await expect(builder.getByText('No changes')).toBeVisible(); // the editor answered `hello`
  await expect(builder.locator('.skel')).toHaveCount(0);
  await builder
    .locator(`[data-cell="${node}"]`)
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
async function openEditor(editor, context, problems, node) {
  const { builder } = await open(editor, context, problems, node);
  await builder.getByRole('button', { name: 'Edit synoptic' }).click();
  const ed = dialog(builder);
  await expect(node ? ed.locator('[data-item]') : ed.locator('.ed-sym')).toHaveCount(node ? 1 : 2);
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

// ---------------------------------------------------------------------------------------------------- U5b: pipes
// The vertices of a drawn pipe, read back from its SVG path (move, each curve's control point, last line): the canvas
// is the only place the editor shows them. `n` picks the pipe (draw order).
async function pipePts(ed, n = 0) {
  const d = await ed.locator('.ed-wall').nth(n).getAttribute('d');
  const pt = (s) => s.trim().split(/[ ,]+/).slice(0, 2).map(Number);
  const cmds = d.match(/[MLQ][^MLQ]*/g);
  return [
    pt(cmds[0].slice(1)),
    ...cmds.filter((c) => c[0] === 'Q').map((c) => pt(c.slice(1))),
    pt(cmds.at(-1).slice(1)),
  ];
}
const isOrtho = (p) => p.every((q, i) => !i || q[0] === p[i - 1][0] || q[1] === p[i - 1][1]);
// does the polyline cross the inside of the box (touching its edge is fine)?
const crossesBox = (pts, b) =>
  pts.some((q, i) => {
    if (!i) return false;
    const a = pts[i - 1];
    const [x2, y2] = [b.x + b.w, b.y + b.h];
    if (!(
      Math.min(a[0], q[0]) < x2 &&
      Math.max(a[0], q[0]) > b.x &&
      Math.min(a[1], q[1]) < y2 &&
      Math.max(a[1], q[1]) > b.y
    ))
      return false;
    return a[1] === q[1] ? a[1] > b.y && a[1] < y2 : a[0] > b.x && a[0] < x2;
  });
const centre = async (loc) => {
  const b = await loc.boundingBox();
  return [b.x + b.width / 2, b.y + b.height / 2];
};
const PORTS = { 'tank.out': [60, 150], 'pump.in': [180, 123.36] };

// drag from one port to another with the pipe tool on; `hold` runs while the button is still down
async function connect(builder, ed, from, to, hold) {
  const [x0, y0] = await centre(ed.locator(`[data-port="${from}"]`));
  const [x1, y1] = await centre(ed.locator(`[data-port="${to}"]`));
  await builder.mouse.move(x0, y0);
  await builder.mouse.down();
  await builder.mouse.move(x1, y1, { steps: 8 });
  await hold?.();
  await builder.mouse.up();
}
const tool = (ed) => ed.getByRole('button', { name: 'Pipe tool' });
const canvasKeys = (ed) => ed.getByRole('application', { name: 'Diagram canvas' });
async function shots(builder, ed, name) {
  if (!process.env.SHOTS_DIR) return;
  for (const theme of ['dark', 'light']) {
    await builder.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await ed.screenshot({ path: `${process.env.SHOTS_DIR}/${name}-${theme}.png` });
  }
}

test('pipe tool (P): ports show with the tool; drag port to port draws an orthogonal pipe around a third item; Esc and a release off a port cancel; one undo', async ({
  page: editor,
  context,
}) => {
  const problems = [];
  const { builder, ed } = await openEditor(editor, context, problems);
  const undo = ed.getByRole('button', { name: 'Undo' });
  const { at } = await stage(ed);
  const items = ed.locator('[data-item]');

  // a valve below the straight route (drop centre 120, 185 → box 90,150 60×70)
  await ed.getByLabel('Search symbols').fill('valve');
  await ed
    .locator('.sc[title$="core/valve"]')
    .dragTo(ed.locator('.area'), { targetPosition: await target(ed, ...at(120, 185)) });
  await expect(items).toHaveCount(3);
  const valve = await geom(ed, 'valve');
  expect(valve).toMatchObject({ x: 90, y: 150, w: 60, h: 70 });
  await expect(ed.locator('[data-port]')).toHaveCount(0); // ports show only with the tool

  // P turns the tool on (the canvas has the keys) and off; the button says so
  await canvasKeys(ed).focus();
  await builder.keyboard.press('p');
  await expect(tool(ed)).toHaveAttribute('aria-pressed', 'true');
  await expect(ed.locator('[data-port]')).toHaveCount(6); // tank, pump and valve: two ports each
  await expect(ed.getByText('Pipe tool · drag from a port to another port')).toBeVisible();
  await builder.keyboard.press('p');
  await expect(tool(ed)).toHaveAttribute('aria-pressed', 'false');
  await expect(ed.locator('[data-port]')).toHaveCount(0);
  await tool(ed).click(); // the toolbar button too
  await expect(ed.locator('[data-port]')).toHaveCount(6);
  await canvasKeys(ed).focus();

  // the rubber band follows the pointer; Esc cancels the drag and keeps the tool; nothing was added
  const [x0, y0] = await centre(ed.locator('[data-port="tank.out"]'));
  await builder.mouse.move(x0, y0);
  await builder.mouse.down();
  await builder.mouse.move(...at(300, 200), { steps: 6 });
  await expect(ed.locator('[data-preview="pipe"]')).toHaveCount(1);
  await builder.keyboard.press('Escape');
  await expect(ed.locator('[data-preview="pipe"]')).toHaveCount(0);
  await builder.mouse.up();
  await expect(ed).toBeVisible(); // Esc did not close the editor
  await expect(tool(ed)).toHaveAttribute('aria-pressed', 'true');
  await expect(items).toHaveCount(3);

  // released on empty canvas, or on a port of the same item: no pipe (no dangling ends)
  await builder.mouse.move(x0, y0);
  await builder.mouse.down();
  await builder.mouse.move(...at(300, 200), { steps: 6 });
  await builder.mouse.up();
  await expect(items).toHaveCount(3);
  await connect(builder, ed, 'tank.out', 'tank.in');
  await expect(items).toHaveCount(3);
  await expect(ed.locator('[data-preview="pipe"]')).toHaveCount(0);

  // tank outlet → pump inlet: the preview is live and snaps to the target port; the release creates the pipe
  await connect(builder, ed, 'tank.out', 'pump.in', async () => {
    await expect(ed.locator('.pt-ghost.ok')).toHaveCount(1);
    await shots(builder, ed, 'pipe-draw');
  });
  await expect(items).toHaveCount(3); // the pipe is not a [data-item] (pipes are drawn apart)
  await expect(ed.getByText('4 items · limit 500')).toBeVisible();
  await expect(ed.locator('[data-sel="pipe"]')).toHaveCount(1); // selected
  await expect(ed.getByText('tank.out → pump.in')).toBeVisible();
  await expect(ed.getByRole('group', { name: 'Flow suggestion' })).toHaveCount(0); // the pump is downstream: nothing to suggest
  const pts = await pipePts(ed);
  expect(isOrtho(pts)).toBe(true);
  expect(pts[0]).toEqual(PORTS['tank.out']);
  expect(pts.at(-1)).toEqual(PORTS['pump.in']);
  expect(pts.length).toBeGreaterThan(3); // elbows: it goes round the valve
  expect(crossesBox(pts, { x: valve.x, y: valve.y, w: valve.w, h: valve.h })).toBe(false);
  expect(crossesBox(pts, { x: 20, y: 30, w: 80, h: 120 })).toBe(false);

  // one undo step takes it out, redo brings it back
  await undo.click();
  await expect(ed.getByText('3 items · limit 500')).toBeVisible();
  await expect(ed.locator('.ed-wall')).toHaveCount(0);
  await ed.getByRole('button', { name: 'Redo' }).click();
  await expect(ed.locator('.ed-wall')).toHaveCount(1);
  expect(await pipePts(ed)).toEqual(pts);

  // Esc with nothing being drawn leaves the tool (the editor stays); another Esc is the editor's again
  await canvasKeys(ed).focus();
  await builder.keyboard.press('Escape');
  await expect(tool(ed)).toHaveAttribute('aria-pressed', 'false');
  await expect(ed).toBeVisible();
  expect(problems).toEqual([]);
});

// opens the editor, draws tank.out → pump.in with the tool and leaves it (the pipe is selected)
async function withPipe(editor, context, problems) {
  const r = await openEditor(editor, context, problems);
  await tool(r.ed).click();
  await connect(r.builder, r.ed, 'tank.out', 'pump.in');
  await expect(r.ed.locator('.ed-wall')).toHaveCount(1);
  await tool(r.ed).click();
  return r;
}

test('moving or resizing equipment re-routes its pipes in the same undo step; a dragged segment pins the pipe, which keeps its interior', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  const { builder, ed } = await withPipe(editor, context, problems);
  const { k, at } = await stage(ed);
  const undo = ed.getByRole('button', { name: 'Undo' });
  const first = await pipePts(ed);
  expect(first.at(-1)).toEqual(PORTS['pump.in']);

  // the pump 10 down (select it, arrow): the pipe's end follows in the same step
  await builder.mouse.click(...at(215, 140));
  await expect(ed.locator('[data-sel="pump"]')).toHaveCount(1);
  await builder.keyboard.press('ArrowDown');
  expect(await geom(ed, 'pump')).toMatchObject({ y: 100 });
  const moved = await pipePts(ed);
  expect(isOrtho(moved)).toBe(true);
  expect(moved[0]).toEqual(PORTS['tank.out']);
  expect(moved.at(-1)).toEqual([180, 133.36]);
  await undo.click(); // ONE undo: the pump and the pipe go back together
  expect(await geom(ed, 'pump')).toMatchObject({ y: 90 });
  expect(await pipePts(ed)).toEqual(first);

  // a resize re-routes too (the tank's outlet moves with its bottom edge)
  await builder.mouse.click(...at(60, 90));
  const sh = await centre(ed.locator('[data-h="s"]'));
  await builder.mouse.move(...sh);
  await builder.mouse.down();
  await builder.mouse.move(sh[0], sh[1] + 20 * k, { steps: 6 });
  await builder.mouse.up();
  expect((await pipePts(ed))[0]).toEqual([60, 170]);
  await undo.click();
  expect(await pipePts(ed)).toEqual(first);

  // drag an interior segment (press and drag, the pipe was not selected): it moves across its direction and pins the pipe
  await expect(ed.locator('[data-pin]')).toHaveCount(0);
  const [a, b] = [first[1], first[2]];
  expect(a[1]).toBe(b[1]); // the second segment is horizontal
  await builder.mouse.move(...at((a[0] + b[0]) / 2, a[1]));
  await builder.mouse.down();
  await builder.mouse.move(...at((a[0] + b[0]) / 2 + 30, a[1] + 40), { steps: 8 });
  await expect(ed.locator('[data-preview="segment"]')).toHaveCount(1);
  await builder.mouse.up();
  const pinned = await pipePts(ed);
  expect(isOrtho(pinned)).toBe(true);
  expect(pinned[1][1]).toBe(a[1] + 40); // only across: y, to the grid
  expect(pinned[1][0]).toBe(a[0]); // x stays
  expect(pinned[0]).toEqual(first[0]);
  expect(pinned.at(-1)).toEqual(first.at(-1));
  await expect(ed.locator('[data-pin="pipe"]')).toHaveCount(1); // the marker
  await expect(ed.locator('[data-sel="pipe"]')).toHaveCount(1);
  await expect(ed.getByText('Pinned: it keeps the path you drew.')).toBeVisible();
  await shots(builder, ed, 'pipe-pinned');

  // the pump moves: the pinned pipe keeps its interior, only the end stub follows
  await builder.mouse.click(...at(215, 140));
  await builder.keyboard.press('ArrowDown');
  const follow = await pipePts(ed);
  expect(follow[1]).toEqual(pinned[1]);
  expect(follow[2]).toEqual(pinned[2]);
  expect(follow.at(-1)).toEqual([180, 133.36]);
  expect(isOrtho(follow)).toBe(true);
  await expect(ed.locator('[data-pin="pipe"]')).toHaveCount(1);
  await undo.click();
  expect(await pipePts(ed)).toEqual(pinned);

  // Unpin (re-route) is one step: auto-routed again, marker gone; undo pins it again
  await builder.mouse.click(...at((a[0] + b[0]) / 2, a[1] + 40)); // the pipe's dragged segment selects it
  await ed.getByRole('button', { name: 'Unpin (re-route)' }).click();
  await expect(ed.locator('[data-pin]')).toHaveCount(0);
  expect(await pipePts(ed)).toEqual(first);
  await undo.click();
  await expect(ed.locator('[data-pin="pipe"]')).toHaveCount(1);
  expect(await pipePts(ed)).toEqual(pinned);

  // undo the pin itself: the pipe is as it was drawn; redo it and Apply: the node holds from, to, pts and pin
  await undo.click();
  await expect(ed.locator('[data-pin]')).toHaveCount(0);
  expect(await pipePts(ed)).toEqual(first);
  await ed.getByRole('button', { name: 'Redo' }).click();
  expect(await pipePts(ed)).toEqual(pinned);
  await ed.getByRole('button', { name: 'Apply' }).click();
  await expect(ed).toHaveCount(0);
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect.poll(async () => (await diagram(request)).items.some((i) => i.id === 'pipe')).toBe(true);
  const stored = (await diagram(request)).items.find((i) => i.id === 'pipe');
  expect(stored).toMatchObject({ type: 'pipe', kind: 'pipe', from: ['tank', 'out'], to: ['pump', 'in'], pin: true });
  expect(stored.pts).toEqual(pinned);
  expect(problems).toEqual([]);
});

// draws pump.out → tank.in (the pump is upstream)
async function drawFromPump(builder, ed) {
  await tool(ed).click();
  await connect(builder, ed, 'pump.out', 'tank.in');
  await tool(ed).click();
}
const chip = (ed) => ed.getByRole('group', { name: 'Flow suggestion' });

test('flow suggestion: a pipe leaving a pump with a run tag offers "Flow follows <tag>"; dismiss or undo drop it; nothing is bound silently', async ({
  page: editor,
  context,
}) => {
  const problems = [];
  const { builder, ed } = await openEditor(editor, context, problems);
  await drawFromPump(builder, ed);
  await expect(ed.locator('.ed-wall')).toHaveCount(1);
  await expect(chip(ed).getByRole('button', { name: /Flow follows e2e_pump_run/ })).toBeVisible();
  await shots(builder, ed, 'pipe-suggest');
  await chip(ed).getByRole('button', { name: 'Dismiss suggestion' }).click();
  await expect(chip(ed)).toHaveCount(0);
  await expect(ed.locator('.ed-wall')).toHaveCount(1); // the pipe stays

  // undo takes the pipe and the chip with it
  await ed.getByRole('button', { name: 'Undo' }).click();
  await expect(ed.locator('.ed-wall')).toHaveCount(0);
  await drawFromPump(builder, ed);
  await expect(chip(ed)).toBeVisible();
  await ed.getByRole('button', { name: 'Undo' }).click();
  await expect(ed.locator('.ed-wall')).toHaveCount(0);
  await expect(chip(ed)).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("accepting the flow suggestion binds the pipe's flow to the pump's run tag in one undo step; Apply stores it", async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  const { builder, ed } = await openEditor(editor, context, problems);
  const undo = ed.getByRole('button', { name: 'Undo' });
  await drawFromPump(builder, ed);
  await chip(ed)
    .getByRole('button', { name: /Flow follows e2e_pump_run/ })
    .click();
  await expect(chip(ed)).toHaveCount(0);
  const pts = await pipePts(ed);

  // the accept is its own step: undoing it keeps the pipe, unbound
  await undo.click();
  await expect(ed.locator('.ed-wall')).toHaveCount(1);
  await expect(chip(ed)).toHaveCount(0); // and does not offer it again
  await ed.getByRole('button', { name: 'Redo' }).click();
  await ed.getByRole('button', { name: 'Apply' }).click();
  await expect(ed).toHaveCount(0);
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect.poll(async () => (await diagram(request)).items.some((i) => i.id === 'pipe')).toBe(true);
  const stored = (await diagram(request)).items.find((i) => i.id === 'pipe');
  expect(stored).toMatchObject({
    kind: 'pipe',
    from: ['pump', 'out'],
    to: ['tank', 'in'],
    bind: { flow: { tag: 'e2e_pump_run' } },
  });
  expect(stored.pin).toBeUndefined();
  expect(stored.pts).toEqual(pts);
  expect(problems).toEqual([]);
});

test('without accepting, nothing is bound: the stored pipe has no flow binding', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  const { builder, ed } = await openEditor(editor, context, problems);
  await drawFromPump(builder, ed);
  await expect(chip(ed)).toBeVisible();
  await ed.getByRole('button', { name: 'Apply' }).click();
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect.poll(async () => (await diagram(request)).items.some((i) => i.id === 'pipe')).toBe(true);
  expect((await diagram(request)).items.find((i) => i.id === 'pipe').bind).toBeUndefined();
  expect(problems).toEqual([]);
});

// ---------------------------------------------------------------------------------------------------- U7: live editing
// The canvas draws the DRAFT with live tag values (the deployed synoptic's socket state, and the editor's tag list for a tag
// only the draft binds). Pinned values are local: they preview a rule, are never saved and go when the editor closes.
// Commands are read-only while editing. Flow: tessera-tags node "SYE" (tags SYE/Level, SYE/Run) and its inject nodes.
const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const outputs = async (request) => (await request.get('/e2e/synoptic-editor-out')).json();
const styleOf = (ed, id) => ed.locator(`[data-item="${id}"]`).getAttribute('style');
const pill = (ed) => ed.getByRole('button', { name: /^Live/ });

test('live editing: bind a tag, see the value; edit a rule and the colour follows; pin a value; Apply stores the binding, not the pin', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  await inject(request, 'e2e_sye_lvl_62');
  const { builder, ed } = await openEditor(editor, context, problems);
  const { at } = await stage(ed);
  const tank = ed.locator('[data-item="tank"]');

  // nothing bound to a tag that has data: the design-time look (the part-full level), a pill that says so
  await expect(pill(ed)).toHaveText('Live · no data');
  await expect(pill(ed)).toHaveAttribute('aria-pressed', 'true');
  expect(await styleOf(ed, 'tank')).toBeNull();
  await expect(ed.getByRole('heading', { name: 'Canvas' })).toBeVisible(); // nothing selected: the canvas settings
  await expect(ed.getByLabel('Grid', { exact: true })).toHaveValue('10');
  await expect(ed.getByLabel('Theme')).toHaveValue('classic'); // Tessera, the default
  await expect(ed.locator('.cv')).toHaveAttribute('data-hmi', 'classic');
  // the canvas draws the viewer's Tessera look: the tank in the process hue (the accent), the pump in the machine hue (--series-2)
  const hue = (v) =>
    ed.locator('.cv').evaluate((el, name) => {
      const p = document.createElement('i');
      p.style.color = `var(${name})`;
      el.appendChild(p);
      const c = getComputedStyle(p).color;
      p.remove();
      return c;
    }, v);
  await expect(tank.locator('[data-part="body"]').first()).toHaveCSS('stroke', await hue('--accent'));
  await expect(ed.locator('[data-item="pump"] [data-part="body"]').first()).toHaveCSS(
    'stroke',
    await hue('--series-2'),
  );

  // select the tank: the binding panel and the preview rows take the right pane
  await builder.mouse.click(...at(60, 90));
  await expect(ed.getByText('1 selected.')).toBeVisible();
  await expect(ed.getByRole('heading', { name: 'Canvas' })).toHaveCount(0);

  // bind the level to a tag the draft alone holds: its value comes from the editor's tag list and draws the tank at once
  const level = ed.getByLabel('Tag of level');
  await level.fill('SYE/Level');
  await level.press('Tab');
  await expect(tank).toHaveAttribute('style', /--sym-level:\s*0\.62;/, { timeout: 10_000 });
  await expect(pill(ed)).toHaveText('Live');
  expect((await diagram(request)).items.find((i) => i.id === 'tank').bind).toBeUndefined(); // nothing was applied

  // inject a value: the canvas follows (no Apply, no reload)
  await inject(request, 'e2e_sye_lvl_95');
  await expect(tank).toHaveAttribute('style', /--sym-level:\s*0\.95;/, { timeout: 10_000 });
  await inject(request, 'e2e_sye_lvl_20');
  await expect(tank).toHaveAttribute('style', /--sym-level:\s*0\.2;/, { timeout: 10_000 });
  await expect(tank).not.toHaveClass(/is-bad|is-stale/);

  // a rule (≥ 50 → warn): the value is 20, so no colour; the threshold goes to 10 and the colour comes without Apply
  await ed.getByRole('button', { name: 'Add rule to level' }).click();
  expect(await styleOf(ed, 'tank')).not.toContain('--sym-state');
  await ed.getByLabel('Value of rule 1').fill('10');
  await ed.getByLabel('Value of rule 1').press('Tab');
  await expect(tank).toHaveAttribute('style', /--sym-state:\s*var\(--warn\);/);
  await ed.getByLabel('Colour of rule 1').selectOption('alarm-3');
  await expect(tank).toHaveAttribute('style', /--sym-state:\s*var\(--hmi-alarm-3\);/);
  await shots(builder, ed, 'live-rule');
  await ed.getByLabel('Value of rule 1').fill('70');
  await ed.getByLabel('Value of rule 1').press('Tab');
  await expect(tank).not.toHaveAttribute('style', /--sym-state/);
  await expect(ed.getByText('· draft')).toBeVisible(); // still a draft: nothing applied
  expect((await diagram(request)).items.find((i) => i.id === 'tank').bind).toBeUndefined();

  // pin 95: the canvas and the panel follow the pin, marked as local
  const pin = ed.getByLabel('Pin value for SYE/Level');
  await expect(pin).toHaveValue('');
  await expect(ed.getByText('local · never saved')).toBeVisible();
  await pin.fill('95');
  await pin.press('Tab');
  await expect(tank).toHaveAttribute('style', /--sym-state:\s*var\(--hmi-alarm-3\);\s*--sym-level:\s*0\.95;/);
  await expect(ed.getByText('1 pinned · not saved')).toBeVisible();
  await expect(ed.locator('[data-prop="level"] .live')).toHaveText('95.0%'); // SYE/Level is listed with unit % (U8)
  await inject(request, 'e2e_sye_lvl_62'); // the plant moves; the pin holds
  await builder.waitForTimeout(2500);
  await expect(tank).toHaveAttribute('style', /--sym-level:\s*0\.95;/);
  await shots(builder, ed, 'live-pinned');

  // Live off: a pin still previews; without pins the design-time look comes back; on again: the plant
  await pill(ed).click();
  await expect(pill(ed)).toHaveText('Live off');
  await expect(tank).toHaveAttribute('style', /--sym-level:\s*0\.95;/);
  await ed.getByRole('button', { name: 'Clear pins' }).click();
  await expect(ed.getByText(/pinned/)).toHaveCount(0);
  await expect(tank).not.toHaveClass(/ed-live/);
  expect(await styleOf(ed, 'tank')).toBeNull();
  await pill(ed).click();
  await expect(tank).toHaveAttribute('style', /--sym-level:\s*0\.62;/, { timeout: 10_000 }); // 62 < 70: no colour
  await shots(builder, ed, 'live-on');

  // pin again, Apply, reopen: the pin is gone, the binding stays
  await pin.fill('95');
  await pin.press('Tab');
  await expect(tank).toHaveAttribute('style', /--sym-state:\s*var\(--hmi-alarm-3\)/);
  await ed.getByRole('button', { name: 'Apply' }).click();
  await expect(ed).toHaveCount(0);
  await builder.getByRole('button', { name: 'Edit synoptic' }).click();
  await expect(ed).toBeVisible();
  await expect(ed.getByText(/pinned/)).toHaveCount(0);
  await builder.mouse.click(...(await stage(ed)).at(60, 90));
  await expect(ed.getByLabel('Pin value for SYE/Level')).toHaveValue('');
  await expect(ed.getByLabel('Tag of level')).toHaveValue('SYE/Level');
  await expect(ed.locator('[data-item="tank"]')).toHaveAttribute('style', /--sym-level:\s*0\.62;/, { timeout: 10_000 });
  await ed.getByRole('button', { name: 'Cancel' }).click();
  await expect(ed).toHaveCount(0);

  // Apply & deploy: the node holds the binding and its rule; no trace of the pinned 95
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect.poll(async () => (await diagram(request)).items.find((i) => i.id === 'tank').bind).toBeTruthy();
  const stored = await diagram(request);
  expect(stored.items.find((i) => i.id === 'tank').bind.level).toMatchObject({
    tag: 'SYE/Level',
    rules: [{ op: 'ge', v: 70, set: { color: 'alarm-3' } }],
  });
  expect(JSON.stringify(stored)).not.toMatch(/\b95\b/);
  expect(problems).toEqual([]);
});

test('a pin previews a tag that has no data; the real tag then drives the pump; grid and theme are editable', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  await inject(request, 'e2e_sye_run_on');
  const { builder, ed } = await openEditor(editor, context, problems);
  const { at } = await stage(ed);

  // the pump binds a tag no node serves (e2e_pump_run): no data, so the design-time look; a pin gives it a value
  const pump = ed.locator('[data-item="pump"]');
  expect(await styleOf(ed, 'pump')).toBeNull();
  await builder.mouse.click(...at(210, 120));
  const pin = ed.getByLabel('Pin value for e2e_pump_run');
  await pin.fill('true');
  await pin.press('Tab');
  await expect(pump).toHaveClass(/is-running/);
  await pin.fill('false');
  await pin.press('Tab');
  await expect(pump).toHaveClass(/is-off/);
  await expect(pump).not.toHaveClass(/is-bad/);
  await ed.getByRole('button', { name: 'Unpin e2e_pump_run' }).click();
  await expect(pump).not.toHaveClass(/ed-live/);

  // bind the pump's run to the real tag: running now, from the plant
  const run = ed.getByLabel('Tag of running');
  await run.fill('SYE/Run');
  await run.press('Tab');
  await expect(pump).toHaveClass(/is-running/, { timeout: 10_000 });
  await expect(pill(ed)).toHaveText('Live');

  // canvas settings (nothing selected): grid and theme are one undo step each
  await builder.mouse.click(...at(300, 20)); // an empty spot: deselects
  await ed.getByLabel('Grid', { exact: true }).fill('20');
  await ed.getByLabel('Grid', { exact: true }).press('Tab');
  await ed.getByLabel('Theme').selectOption('isa101');
  await expect(ed.locator('.cv')).toHaveAttribute('data-hmi', 'isa101');
  await ed.getByRole('button', { name: 'Undo' }).click();
  await expect(ed.locator('.cv')).toHaveAttribute('data-hmi', 'classic');
  await expect(ed.getByLabel('Grid', { exact: true })).toHaveValue('20');
  expect(problems).toEqual([]);
});

test('commands are read-only while editing: a click selects the command and nothing is sent', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  await inject(request, 'e2e_sye_run_on');
  // the control: on the dashboard the same command goes out
  const dash = await context.newPage();
  await dash.goto('/tessera/#/synoptic-editor');
  const before = (await outputs(request)).length;
  await dash.locator('[data-cell="e2e_sye_syn2"]').getByRole('button', { name: 'Toggle run' }).click();
  await expect.poll(async () => (await outputs(request)).length).toBe(before + 1);
  await dash.close();

  const { builder, ed } = await openEditor(editor, context, problems, 'e2e_sye_syn2');
  const btn = ed.locator('[data-item="btn"]');
  const box = await btn.boundingBox();
  await builder.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(ed.locator('[data-sel="btn"]')).toHaveCount(1); // selected, not fired
  await builder.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await builder.waitForTimeout(800); // nothing to wait for: a command would reach the flow within a few ms
  expect((await outputs(request)).length).toBe(before + 1);
  expect(problems).toEqual([]);
});

// S4: the click action of a symbol is in the binding panel, with a line on what Auto does; it is stored by Apply
test('the Click select: Auto says what it does, Faceplate is stored by Apply, Auto removes it again', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  const { builder, ed } = await openEditor(editor, context, problems);
  await builder.mouse.click(...(await stage(ed)).at(60, 90)); // the tank
  const click = ed.locator('#click-action');
  await expect(click).toHaveValue('auto');
  await expect(ed.locator('[data-click-hint]')).toHaveText('Auto: does nothing (no tags bound, no command)');
  const level = ed.getByLabel('Tag of level');
  await level.fill('SYE/Level');
  await level.press('Tab');
  await expect(ed.locator('[data-click-hint]')).toHaveText('Auto: opens its faceplate (it has bound tags)');
  await click.selectOption('faceplate');
  await expect(ed.locator('[data-click-hint]')).toContainText('Opens its faceplate');
  await ed.getByRole('button', { name: 'Apply' }).click();
  await expect(ed).toHaveCount(0);

  // reopened: the draft holds it; back to Auto and it is not stored at all
  await builder.getByRole('button', { name: 'Edit synoptic' }).click();
  await builder.mouse.click(...(await stage(ed)).at(60, 90));
  await expect(click).toHaveValue('faceplate');
  await click.selectOption('auto');
  await ed.getByRole('button', { name: 'Apply' }).click();
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect.poll(async () => (await diagram(request)).items.find((i) => i.id === 'tank').bind).toBeTruthy();
  expect('click' in (await diagram(request)).items.find((i) => i.id === 'tank')).toBe(false);
  expect(problems).toEqual([]);
});

// S5: "Go to page" in the Click select, with the dashboard's other pages by title; Apply stores `click: { page: <id> }`
test('the Click select: Go to page lists the other pages by title, says where it goes, and Apply stores the page id', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  const { builder, ed } = await openEditor(editor, context, problems);
  await builder.mouse.click(...(await stage(ed)).at(60, 90)); // the tank
  const click = ed.locator('#click-action');
  await expect(ed.locator('#click-page')).toHaveCount(0); // only for a link
  await click.selectOption({ label: 'Go to page' });
  const to = ed.locator('#click-page');
  await expect(to.locator('option', { hasText: /^Synoptic story$/ })).toHaveCount(1); // the other pages by title...
  await expect(to.locator('option', { hasText: /^Synoptic editor$/ })).toHaveCount(0); // ...not the one it is on
  await expect(to.locator('option').first()).toHaveJSProperty('selected', true); // it starts on the first
  await to.selectOption({ label: 'Synoptic story' });
  await expect(ed.locator('[data-click-hint]')).toHaveText('Goes to the page “Synoptic story”');
  await ed.getByRole('button', { name: 'Apply' }).click();
  await expect(ed).toHaveCount(0);
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect
    .poll(async () => (await diagram(request)).items.find((i) => i.id === 'tank').click)
    .toEqual({ page: 'e2e_sye_page2' });
  expect(problems).toEqual([]);
});

// ---------------------------------------------------------------------------------------------------- U8: tag-first
const tagRow = (ed, name) => ed.locator(`[data-tag="${name}"]`);
const tagField = (ed, prop) => ed.getByLabel(`Tag of ${prop}`);
const chooser = (ed, name) => ed.getByRole('menu', { name: `Bind ${name} to` });
const dropOn = async (ed, builder, name, x, y) => {
  const { at } = await stage(ed);
  await tagRow(ed, name).dragTo(ed.locator('.area'), { targetPosition: await target(ed, ...at(x, y)) });
};

test('the Tags pane: drag a tag onto a symbol (% binds level AND value), onto empty canvas (value item), ambiguous asks; Enter binds; each is one undo; Apply stores', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  await inject(request, 'e2e_sye_lvl_62');
  await inject(request, 'e2e_sye_run_on');
  const { builder, ed } = await openEditor(editor, context, problems);
  const undo = ed.getByRole('button', { name: 'Undo' });
  const items = ed.locator('[data-item]');
  const chip = (name) => ed.getByRole('group', { name: 'Tag filter' }).getByRole('button', { name: name });

  // the list: listed and live tags with type, live value and unit; Bound / Unbound counts of the draft
  await ed.getByLabel('Search tags').fill('SYE/');
  await expect(ed.locator('[data-tag]')).toHaveCount(4);
  await expect(tagRow(ed, 'SYE/Level')).toContainText('62');
  await expect(tagRow(ed, 'SYE/Level')).toContainText('%');
  await expect(tagRow(ed, 'SYE/Run')).toContainText('true');
  await expect(chip(/^Unbound/)).toContainText('4');
  await expect(chip(/^Bound/)).toContainText('0');

  // % on the tank: level AND value, the unit copied, selected so the panel shows it, the canvas shows the live value
  await dropOn(ed, builder, 'SYE/Level', 60, 90);
  await expect(ed.getByText('1 selected.')).toBeVisible();
  await expect(tagField(ed, 'level')).toHaveValue('SYE/Level');
  await expect(tagField(ed, 'value')).toHaveValue('SYE/Level');
  await expect(tank(ed)).toHaveAttribute('style', /--sym-level:\s*0\.62;/, { timeout: 10_000 });
  await expect(tank(ed).locator('[data-part="value"]')).toContainText('62');
  await expect(chip(/^Bound/)).toContainText('1');
  await expect(chip(/^Unbound/)).toContainText('3');
  await expect(tagRow(ed, 'SYE/Level').locator('.us')).toHaveText('1');
  await shots(builder, ed, 'tags-bound');

  // one undo takes both bindings off, redo puts both back
  await undo.click();
  await expect(tagField(ed, 'level')).toHaveValue('');
  await expect(tagField(ed, 'value')).toHaveValue('');
  await expect(undo).toBeDisabled();
  expect(await styleOf(ed, 'tank')).toBeNull();
  await ed.getByRole('button', { name: 'Redo' }).click();
  await expect(tagField(ed, 'level')).toHaveValue('SYE/Level');
  await expect(tagField(ed, 'value')).toHaveValue('SYE/Level');

  // a boolean on the pump: running (it held another tag), the pump runs from the plant
  await dropOn(ed, builder, 'SYE/Run', 210, 120);
  await expect(tagField(ed, 'running')).toHaveValue('SYE/Run');
  await expect(ed.locator('[data-item="pump"]')).toHaveClass(/is-running/, { timeout: 10_000 });
  await undo.click();
  await expect(tagField(ed, 'running')).toHaveValue('e2e_pump_run');
  await ed.getByRole('button', { name: 'Redo' }).click();
  await expect(tagField(ed, 'running')).toHaveValue('SYE/Run');

  // clicking a bound tag highlights (selects) the items that use it
  await tagRow(ed, 'SYE/Level').click();
  await expect(ed.locator('[data-sel]')).toHaveCount(1);
  await expect(ed.locator('[data-sel="tank"]')).toHaveCount(1);
  await tagRow(ed, 'SYE/Run').click();
  await expect(ed.locator('[data-sel="pump"]')).toHaveCount(1);
  await expect(ed.locator('[data-sel="tank"]')).toHaveCount(0);

  // empty canvas: a chooser at the drop point (a value display first, then the symbols that fit); Esc leaves no step
  await expect(items).toHaveCount(2);
  const showTemp = ed.getByRole('menu', { name: 'Show SYE/Temp as' });
  await dropOn(ed, builder, 'SYE/Temp', 300, 40);
  await expect(showTemp).toBeVisible();
  await expect(showTemp.getByRole('menuitem').first()).toHaveText(/^Value display/);
  await expect(showTemp.getByRole('menuitem').first()).toBeFocused();
  await showTemp.press('Escape');
  await expect(showTemp).toHaveCount(0);
  await expect(ed).toBeVisible();
  await expect(items).toHaveCount(2);

  // "Value display": a value item bound to the tag with its unit, on the drop point (snapped), selected; one undo
  await dropOn(ed, builder, 'SYE/Temp', 300, 40);
  await showTemp.getByRole('menuitem', { name: /^Value display/ }).click();
  await expect(showTemp).toHaveCount(0);
  await expect(items).toHaveCount(3);
  await expect(ed.locator('[data-sel="value"]')).toHaveCount(1);
  await expect(tagField(ed, 'value')).toHaveValue('SYE/Temp');
  await expect(ed.getByLabel('Unit of value')).toHaveValue('°C');
  const g = await ed.locator('[data-item="value"]').boundingBox();
  const { k, at } = await stage(ed);
  const [vx, vy] = at(300, 40);
  expect(Math.abs(g.x - vx)).toBeLessThan(12 * k);
  expect(Math.abs(g.y - vy)).toBeLessThan(12 * k);
  await undo.click();
  await expect(items).toHaveCount(2);
  await ed.getByRole('button', { name: 'Redo' }).click();
  await expect(items).toHaveCount(3);

  // a `%` tag offers the symbols that fit it, level + value ones first: the tank is placed centred on the drop point with
  // both bound, selected, in one undo step
  const showLevel = ed.getByRole('menu', { name: 'Show SYE/Level as' });
  await dropOn(ed, builder, 'SYE/Level', 300, 160);
  await expect(showLevel.getByRole('menuitem')).toHaveCount(7); // the value display and six symbols
  await expect(showLevel.getByRole('menuitem').nth(1)).toContainText('level + value');
  await shots(builder, ed, 'tags-empty-drop');
  await showLevel.getByRole('menuitem', { name: /^Tank/ }).click();
  await expect(items).toHaveCount(4);
  await expect(ed.locator('[data-sel="tank-2"]')).toHaveCount(1);
  await expect(tagField(ed, 'level')).toHaveValue('SYE/Level');
  await expect(tagField(ed, 'value')).toHaveValue('SYE/Level');
  const placed = await geom(ed, 'tank-2');
  expect(placed).toMatchObject({ w: 80, h: 120 });
  expect(Math.abs(placed.x + 40 - 300)).toBeLessThanOrEqual(10 + 1 / k);
  expect(Math.abs(placed.y + 60 - 160)).toBeLessThanOrEqual(10 + 1 / k);
  await expect(ed.locator('[data-item="tank-2"]')).toHaveAttribute('style', /--sym-level:\s*0\.62;/, {
    timeout: 10_000,
  });
  await undo.click();
  await expect(items).toHaveCount(3);
  await expect(ed.locator('[data-item="tank-2"]')).toHaveCount(0);

  // ambiguous (a number with no unit on a tank): a chooser at the drop point, nothing bound until a pick; Esc closes it
  await dropOn(ed, builder, 'SYE/Rate', 60, 90);
  const ask = chooser(ed, 'SYE/Rate');
  await expect(ask).toBeVisible();
  await expect(ask.getByRole('menuitem')).toHaveText([/^level/, /^value/]);
  await shots(builder, ed, 'tags-chooser');
  await ask.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(ed).toBeVisible(); // Esc did not close the editor
  await dropOn(ed, builder, 'SYE/Rate', 60, 90);
  await chooser(ed, 'SYE/Rate')
    .getByRole('menuitem', { name: /^value/ })
    .click();
  await expect(chooser(ed, 'SYE/Rate')).toHaveCount(0);
  await expect(tagField(ed, 'value')).toHaveValue('SYE/Rate');
  await expect(tagField(ed, 'level')).toHaveValue('SYE/Level'); // only the one that was picked
  await undo.click(); // the pick is one step; the cancelled drop left none
  await expect(tagField(ed, 'value')).toHaveValue('SYE/Level');
  await expect(items).toHaveCount(3);

  // keyboard: with the tank selected, Enter on a tag binds it; several fits ask, Enter on the first one picks it
  await builder.mouse.click(...at(60, 90));
  await expect(ed.locator('[data-sel="tank"]')).toHaveCount(1);
  await tagRow(ed, 'SYE/Temp').focus();
  await builder.keyboard.press('Enter');
  await expect(tagField(ed, 'value')).toHaveValue('SYE/Temp');
  await expect(ed.getByLabel('Unit of value')).toHaveValue('°C'); // the new tag's unit replaced %
  await tagRow(ed, 'SYE/Rate').focus();
  await builder.keyboard.press('Enter');
  await expect(chooser(ed, 'SYE/Rate')).toBeVisible();
  await expect(chooser(ed, 'SYE/Rate').getByRole('menuitem').first()).toBeFocused();
  await builder.keyboard.press('Enter');
  await expect(tagField(ed, 'level')).toHaveValue('SYE/Rate');
  await expect(tagField(ed, 'value')).toHaveValue('SYE/Temp');

  // Apply and deploy: the node holds the bindings (the tank's, the pump's and the value item's)
  await ed.getByRole('button', { name: 'Apply' }).click();
  await expect(ed).toHaveCount(0);
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect.poll(async () => (await diagram(request)).items.length).toBe(3);
  const stored = (await diagram(request)).items;
  const by = (id) => stored.find((i) => i.id === id);
  expect(by('tank').bind).toEqual({
    level: { tag: 'SYE/Rate', span: [0, 100], fmt: { unit: '%' } }, // the unit stays: Rate has none
    value: { tag: 'SYE/Temp', fmt: { unit: '°C' } },
  });
  expect(by('pump').bind).toEqual({ running: { tag: 'SYE/Run' } });
  expect(by('value')).toMatchObject({ type: 'value', bind: { value: { tag: 'SYE/Temp', fmt: { unit: '°C' } } } });
  expect(problems).toEqual([]);
});

test('a tag dropped on a pipe binds its flow (a boolean as a plain binding); one undo; Apply stores it', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  await inject(request, 'e2e_sye_run_on');
  const { builder, ed } = await withPipe(editor, context, problems);
  await ed.getByLabel('Search tags').fill('SYE/');
  const [a, b] = (await pipePts(ed)).slice(0, 2);
  const { at } = await stage(ed);
  await tagRow(ed, 'SYE/Run').dragTo(ed.locator('.area'), {
    targetPosition: await target(ed, ...at((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)),
  });
  await expect(tagField(ed, 'flow')).toHaveValue('SYE/Run');
  await expect(ed.getByRole('heading', { name: 'Pipe' })).toBeVisible(); // the pipe is selected
  await ed.getByRole('button', { name: 'Undo' }).click();
  await expect(tagField(ed, 'flow')).toHaveValue('');
  await ed.getByRole('button', { name: 'Redo' }).click();
  await expect(tagField(ed, 'flow')).toHaveValue('SYE/Run');
  await ed.getByRole('button', { name: 'Apply' }).click();
  await expect(ed).toHaveCount(0);
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect.poll(async () => (await diagram(request)).items.find((i) => i.type === 'pipe')?.bind).toBeTruthy();
  const pipe = (await diagram(request)).items.find((i) => i.type === 'pipe');
  expect(pipe.bind).toEqual({ flow: { tag: 'SYE/Run' } });
  expect(problems).toEqual([]);
});

// ---------------------------------------------------------------------------------------------------- U9: the story, Tab, the rail
// S11: a fresh synoptic (e2e_sye_story, on its own page) is drawn from nothing in the editor, saved, and then the
// DASHBOARD (not the editor) reacts to the tags. The pump is bound before the pipe so that the pipe leaving it offers the
// flow suggestion; the pipe runs pump → tank.
test('story: place a tank and a pump, bind two tags, connect a pipe, apply; the dashboard shows the plant react', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  await inject(request, 'e2e_sye_lvl_62');
  await inject(request, 'e2e_sye_run_on');
  const { builder } = await open(editor, context, problems, 'e2e_sye_story', 'e2e_sye_page2');
  await builder.getByRole('button', { name: 'Edit synoptic' }).click();
  const ed = dialog(builder);
  const items = ed.locator('[data-item]');
  await expect(items).toHaveCount(0);

  // 1. both symbols from the palette
  const search = ed.getByLabel('Search symbols');
  const { at } = await stage(ed);
  for (const [name, x, y] of [
    ['pump', 100, 110],
    ['tank', 300, 110],
  ]) {
    await search.fill(name);
    await ed
      .locator('.sc')
      .first()
      .dragTo(ed.locator('.area'), { targetPosition: await target(ed, ...at(x, y)) });
    await expect(ed.locator(`[data-item="${name}"]`)).toHaveCount(1);
  }

  // 2. tags dropped on them: % → level and value of the tank, a boolean → running of the pump
  await ed.getByLabel('Search tags').fill('SYE/');
  await dropOn(ed, builder, 'SYE/Level', 300, 110);
  await expect(tagField(ed, 'level')).toHaveValue('SYE/Level');
  await expect(tagField(ed, 'value')).toHaveValue('SYE/Level');
  await dropOn(ed, builder, 'SYE/Run', 100, 110);
  await expect(tagField(ed, 'running')).toHaveValue('SYE/Run');

  // 3. the pipe from the pump to the tank, and the offered flow tag, accepted
  await tool(ed).click();
  await connect(builder, ed, 'pump.out', 'tank.in');
  await tool(ed).click();
  await expect(ed.locator('.ed-wall')).toHaveCount(1);
  await chip(ed)
    .getByRole('button', { name: /Flow follows SYE\/Run/ })
    .click();
  await expect(tagField(ed, 'flow')).toHaveValue('SYE/Run');
  await expect(ed.getByText('3 items · limit 500')).toBeVisible();
  await shots(builder, ed, 'story');

  // 4. Apply & deploy: the node holds the three items with their bindings
  await ed.getByRole('button', { name: 'Apply' }).click();
  await expect(ed).toHaveCount(0);
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  const story = async () => (await flows(request)).find((n) => n.id === 'e2e_sye_story').diagram.items;
  await expect.poll(async () => (await story()).length).toBe(3);
  const stored = await story();
  expect(stored.find((i) => i.id === 'tank')).toMatchObject({
    sym: 'core/tank',
    bind: { level: { tag: 'SYE/Level' }, value: { tag: 'SYE/Level' } },
  });
  expect(stored.find((i) => i.id === 'pump')).toMatchObject({
    sym: 'core/pump',
    bind: { running: { tag: 'SYE/Run' } },
  });
  expect(stored.find((i) => i.type === 'pipe')).toMatchObject({
    from: ['pump', 'out'],
    to: ['tank', 'in'],
    bind: { flow: { tag: 'SYE/Run' } },
  });

  // 5. the dashboard: stopped and low, then running and 62 %
  await inject(request, 'e2e_sye_run_off');
  await inject(request, 'e2e_sye_lvl_20');
  const dash = await context.newPage();
  watchErrors(problems)(dash, 'dashboard');
  await dash.goto('/tessera/#/synoptic-story');
  const cell = dash.locator('[data-cell="e2e_sye_story"]');
  const part = (p) => cell.locator(`.sy-item:has([data-part="${p}"])`);
  const dots = cell.locator('.sy-dots');
  await expect(part('value')).toHaveAttribute('style', /--sym-level:\s*0\.2;/);
  await expect(part('rotor')).not.toHaveClass(/is-running/);
  await expect(dots).toHaveCSS('opacity', '0');
  await inject(request, 'e2e_sye_lvl_62');
  await inject(request, 'e2e_sye_run_on');
  await expect(part('value')).toHaveAttribute('style', /--sym-level:\s*0\.62;/);
  await expect(part('value').locator('[data-part="value"]')).toContainText('62');
  await expect(part('rotor')).toHaveClass(/is-running/);
  await expect(dots).toHaveCSS('opacity', '1');
  expect(problems).toEqual([]);
});

// S10: Tab on the canvas hides (shows) both side panes; in a text field or off the canvas it moves focus as usual
const library = (ed) => ed.getByRole('complementary', { name: 'Library' });
const inspector = (ed) => ed.getByRole('complementary', { name: 'Inspector' });
const widthOf = async (loc) => (await loc.boundingBox()).width;

test('Tab on the canvas hides both side panes and gives it the full width; text fields and the header button', async ({
  page: editor,
  context,
}) => {
  const problems = [];
  const { builder } = await open(editor, context, problems);
  await builder.setViewportSize({ width: 1440, height: 900 });
  await builder.getByRole('button', { name: 'Edit synoptic' }).click();
  const ed = dialog(builder);
  const area = ed.locator('.area');
  const centre = ed.getByRole('region', { name: 'Canvas' });
  const panes = ed.getByRole('button', { name: 'Side panes' });
  await expect(library(ed)).toBeVisible();
  await expect(inspector(ed)).toBeVisible();
  await expect(panes).toHaveAttribute('aria-pressed', 'true');
  const narrower = await widthOf(centre);
  expect(narrower).toBeLessThan(1440 - 500);
  await shots(builder, ed, 'panes-1440');

  // on the canvas: both go, the canvas takes the width, focus stays on it; the editor stays open
  await area.focus();
  await builder.keyboard.press('Tab');
  await expect(library(ed)).toBeHidden();
  await expect(inspector(ed)).toBeHidden();
  await expect(panes).toHaveAttribute('aria-pressed', 'false');
  expect(await widthOf(centre)).toBeGreaterThan(1430);
  await expect(area).toBeFocused();
  await expect(ed).toBeVisible();
  await shots(builder, ed, 'panes-hidden-1440');
  await builder.keyboard.press('Tab');
  await expect(library(ed)).toBeVisible();
  await expect(inspector(ed)).toBeVisible();
  expect(await widthOf(centre)).toBeCloseTo(narrower, 0);

  // Shift+Tab leaves the canvas as usual (the keyboard still reaches every control)
  await area.focus();
  await builder.keyboard.press('Shift+Tab');
  await expect(library(ed)).toBeVisible();
  await expect(area).not.toBeFocused();

  // in a text field, or on a button, Tab is a focus move
  const search = ed.getByLabel('Search symbols');
  await search.focus();
  await builder.keyboard.press('Tab');
  await expect(library(ed)).toBeVisible();
  await expect(search).not.toBeFocused();
  await ed.getByRole('button', { name: 'Undo' }).focus();
  await builder.keyboard.press('Tab');
  await expect(library(ed)).toBeVisible();
  expect(await ed.evaluate((el) => el.contains(document.activeElement))).toBe(true); // focus stayed in the editor

  // the header button does the same, for pointer and keyboard users
  await panes.click();
  await expect(library(ed)).toBeHidden();
  await expect(inspector(ed)).toBeHidden();
  await panes.click();
  await expect(library(ed)).toBeVisible();
  expect(problems).toEqual([]);
});

test('below 1280 px the library is an icon rail with a flyout over the canvas, the inspector a drawer; Esc and a click outside close the flyout, not the editor', async ({
  page: editor,
  context,
}) => {
  const problems = [];
  const { builder } = await open(editor, context, problems);
  await builder.setViewportSize({ width: 1024, height: 768 });
  await builder.getByRole('button', { name: 'Edit synoptic' }).click();
  const ed = dialog(builder);
  const rail = ed.getByRole('navigation', { name: 'Library sections' });
  const icon = (name) => rail.getByRole('button', { name });
  const items = ed.locator('[data-item]');
  await expect(items).toHaveCount(2);

  // rail: Symbols, Tags and Layers (the three sections) in a narrow column; panes folded away, the canvas has the rest
  await expect(rail.getByRole('button')).toHaveText(['Symbols', 'Tags', 'Layers']);
  expect(await widthOf(rail)).toBeLessThan(70);
  await expect(library(ed)).toBeHidden();
  await expect(inspector(ed)).toBeHidden();
  expect(await widthOf(ed.getByRole('region', { name: 'Canvas' }))).toBeGreaterThan(1024 - 70 - 1);
  // the header fits in the width
  expect(await ed.locator('header').evaluate((h) => h.scrollWidth <= h.clientWidth)).toBe(true);

  // an icon opens its section over the canvas (the canvas is not pushed), focus goes in, the others stay away
  const canvasWas = await widthOf(ed.getByRole('region', { name: 'Canvas' }));
  await icon('Symbols').click();
  await expect(library(ed)).toBeVisible();
  await expect(ed.getByLabel('Search symbols')).toBeFocused();
  await expect(icon('Symbols')).toHaveAttribute('aria-expanded', 'true');
  await expect(ed.getByLabel('Search tags')).toBeHidden();
  await expect(ed.locator('summary:visible')).toHaveCount(0);
  expect(await widthOf(ed.getByRole('region', { name: 'Canvas' }))).toBe(canvasWas);
  await shots(builder, ed, 'rail-1024');

  // Esc closes the flyout (focus goes back to its icon) and not the editor; Esc again would be Cancel
  await builder.keyboard.press('Escape');
  await expect(library(ed)).toBeHidden();
  await expect(ed).toBeVisible();
  await expect(icon('Symbols')).toBeFocused();

  // another section, closed by a click on the canvas; the click still selects what it hit
  await icon('Tags').click();
  await expect(ed.getByLabel('Search tags')).toBeVisible();
  await expect(ed.getByLabel('Search symbols')).toBeHidden();
  await builder.mouse.click(...(await stage(ed)).at(220, 120)); // the pump: the tank is under the flyout
  await expect(library(ed)).toBeHidden();
  await expect(ed).toBeVisible();
  await expect(ed.locator('[data-sel="pump"]')).toHaveCount(1);

  // the inspector is a drawer, opened by the selection (the pump) beside the canvas (which narrows); its button closes it
  const toggle = ed.getByRole('button', { name: 'Inspector' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(inspector(ed)).toBeVisible();
  await expect(tagField(ed, 'running')).toHaveValue('e2e_pump_run');
  expect(await widthOf(ed.getByRole('region', { name: 'Canvas' }))).toBeLessThan(1024 - 56 - 280);
  await shots(builder, ed, 'drawer-1024');
  await toggle.click();
  await expect(inspector(ed)).toBeHidden();

  // the icon again closes it too; a symbol added from the flyout closes it, and drag to place works from it
  await icon('Layers').click();
  await expect(ed.locator('[data-layer]').first()).toBeVisible();
  await icon('Layers').click();
  await expect(library(ed)).toBeHidden();
  await icon('Symbols').click();
  await ed.getByLabel('Search symbols').fill('tank');
  await ed.locator('.sc').first().click();
  await expect(items).toHaveCount(3);
  await expect(library(ed)).toBeHidden();
  await icon('Symbols').click();
  const { at } = await stage(ed);
  await ed
    .locator('.sc')
    .first()
    .dragTo(ed.locator('.area'), { targetPosition: await target(ed, ...at(330, 60)) });
  await expect(items).toHaveCount(4);
  await expect(library(ed)).toBeHidden();

  // Tab on the canvas takes the rail (and the drawer button) away, and brings them back
  await ed.locator('.area').focus();
  await builder.keyboard.press('Tab');
  await expect(rail).toBeHidden();
  await expect(toggle).toBeHidden();
  expect(await widthOf(ed.getByRole('region', { name: 'Canvas' }))).toBeGreaterThan(1020);
  await builder.keyboard.press('Tab');
  await expect(rail).toBeVisible();

  // widening the window back brings the two panes: no rail, no drawer button; the accordion is as it was
  await builder.setViewportSize({ width: 1440, height: 900 });
  await expect(rail).toHaveCount(0);
  await expect(library(ed)).toBeVisible();
  await expect(inspector(ed)).toBeVisible();
  await expect(ed.locator('summary', { hasText: 'Symbols' })).toBeVisible();
  await expect(ed.getByLabel('Search symbols')).toBeVisible();
  await expect(ed.getByLabel('Search tags')).toBeVisible();
  await expect(ed.locator('[data-layer]').first()).toBeHidden(); // Layers stays folded
  await expect(ed).toBeVisible();
  expect(problems).toEqual([]);
});

// ---------------------------------------------------------------------------------------------------- synoptic-ux S1: the inspector opens by itself
test('below 1280 px selecting an item or dropping a tag opens the inspector by itself; emptying the selection closes it; Tab is respected', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  await inject(request, 'e2e_sye_lvl_62');
  await inject(request, 'e2e_sye_run_on');
  const { builder } = await open(editor, context, problems);
  await builder.setViewportSize({ width: 1100, height: 800 });
  await builder.getByRole('button', { name: 'Edit synoptic' }).click();
  const ed = dialog(builder);
  const rail = ed.getByRole('navigation', { name: 'Library sections' });
  const toggle = ed.getByRole('button', { name: 'Inspector' });
  await expect(ed.locator('[data-item]')).toHaveCount(2);
  await expect(inspector(ed)).toBeHidden();
  // the drawer narrows the canvas: every point is measured again
  const click = async (x, y) => builder.mouse.click(...(await stage(ed)).at(x, y));
  const dropAt = async (name, x, y) => {
    // the rail button toggles: open the flyout only when it is closed (a row that is still being fetched is no sign of that)
    const search = ed.getByLabel('Search tags');
    if (!(await search.isVisible())) await rail.getByRole('button', { name: 'Tags' }).click();
    // the list shows the first 50 tags the shared instance has: the others come from the search, after a short delay
    await search.fill('SYE/');
    await expect(tagRow(ed, name)).toBeVisible();
    const { at } = await stage(ed);
    await tagRow(ed, name).dragTo(ed.locator('.area'), { targetPosition: await target(ed, ...at(x, y)) });
  };

  // select the pump: its binding panel is there, no click on the header icon; the focus stays where the click put it
  await click(210, 120);
  await expect(ed.locator('[data-sel="pump"]')).toHaveCount(1);
  await expect(inspector(ed)).toBeVisible();
  await expect(tagField(ed, 'running')).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(inspector(ed).locator(':focus')).toHaveCount(0);

  // an empty spot clears the selection and takes the drawer it opened away
  await click(250, 200);
  await expect(ed.locator('[data-sel]')).toHaveCount(0);
  await expect(inspector(ed)).toBeHidden();

  // a tag dropped on a symbol (from the Tags flyout): the binding shows the tag
  await dropAt('SYE/Run', 210, 120);
  await expect(inspector(ed)).toBeVisible();
  await expect(tagField(ed, 'running')).toHaveValue('SYE/Run');
  await click(250, 200);
  await expect(inspector(ed)).toBeHidden();

  // a tag dropped on empty canvas: the new value item is selected and its binding shows
  await dropAt('SYE/Temp', 330, 40);
  await ed
    .getByRole('menu', { name: 'Show SYE/Temp as' })
    .getByRole('menuitem', { name: /^Value display/ })
    .click();
  await expect(inspector(ed)).toBeVisible();
  await expect(tagField(ed, 'value')).toHaveValue('SYE/Temp');

  // opened by hand it stays when the selection empties; the button still closes it
  await click(250, 200);
  await expect(inspector(ed)).toBeHidden();
  await toggle.click();
  await click(210, 120);
  await click(250, 200);
  await expect(inspector(ed)).toBeVisible();
  await toggle.click();
  await expect(inspector(ed)).toBeHidden();

  // Tab (hide the side panes) is an explicit choice: selecting does not bring the drawer back
  await ed.locator('.area').focus();
  await builder.keyboard.press('Tab');
  await expect(rail).toBeHidden();
  await click(210, 120);
  await expect(ed.locator('[data-sel="pump"]')).toHaveCount(1);
  await expect(inspector(ed)).toBeHidden();
  expect(problems).toEqual([]);
});

test('a section of the library stays open when the editor redraws before its toggle event', async ({
  page: editor,
  context,
}) => {
  const problems = [];
  const { builder } = await open(editor, context, problems);
  await builder.getByRole('button', { name: 'Edit synoptic' }).click();
  const ed = dialog(builder);
  await expect(ed.locator('.ed-sym')).toHaveCount(2);
  const layers = ed.locator('[data-sec="layers"]');
  // the browser sends `toggle` in a later task: switching Live in the same one redraws the editor before it
  const both = () =>
    layers.evaluate((el) => {
      el.querySelector('summary').click();
      el.closest('[role="dialog"]').querySelector('button[title*="live tag values"]').click();
      return new Promise((done) => setTimeout(() => done(el.open), 200));
    });
  expect(await both()).toBe(true);
  expect(await both()).toBe(false);
  expect(problems).toEqual([]);
});

test('without a mouse: size, place and turn an item, draw a pipe and move a segment; Apply saves it (#97)', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  const { builder, ed } = await openEditor(editor, context, problems);
  const keys = builder.keyboard;
  const undo = ed.getByRole('button', { name: 'Undo' });
  const fields = ed.getByRole('region', { name: 'Position and size' });
  const type = async (field, value) => {
    await field.focus();
    await keys.press('Control+a');
    await keys.type(String(value));
    await keys.press('Enter');
  };

  await ed.locator('[data-sec="layers"] summary').focus(); // folded at first
  await keys.press('Enter');
  await ed.locator('[data-layer="tank"]').focus();
  await keys.press('Enter');
  await expect(ed.locator('[data-sel="tank"]')).toHaveCount(1);
  await type(fields.getByLabel('Width'), 100);
  await type(fields.getByLabel('Height'), 100);
  await type(fields.getByLabel('X'), 30);
  expect(await geom(ed, 'tank')).toMatchObject({ x: 30, y: 30, w: 100, h: 100 });
  await type(fields.getByLabel('Width'), 2); // below the smallest size: the field says what it became
  await expect(fields.getByLabel('Width')).toHaveValue('10');
  await undo.click();
  await expect(fields.getByLabel('Width')).toHaveValue('100');

  // turned a quarter, a new width keeps the middle of the opposite side in place
  await type(fields.getByLabel('Rotation'), 90);
  await type(fields.getByLabel('Width'), 120);
  expect(await geom(ed, 'tank')).toMatchObject({ x: 20, y: 40, w: 120, h: 100 });
  await undo.click();
  await undo.click();
  expect((await geom(ed, 'tank')).transform).toBeNull();

  // the pipe tool: both ports from the lists; a port of the same item is not offered
  await canvasKeys(ed).focus();
  await keys.press('p');
  const pipe = ed.getByRole('region', { name: 'New pipe' });
  await expect(pipe.getByRole('button', { name: 'Add pipe' })).toBeDisabled();
  await pipe.getByLabel('From').selectOption('tank.out');
  await expect(pipe.getByLabel('To').locator('option[value="tank.in"]')).toHaveCount(0);
  await pipe.getByLabel('To').selectOption('pump.in');
  await pipe.getByRole('button', { name: 'Add pipe' }).focus();
  await keys.press('Enter');
  await expect(ed.locator('[data-sel="pipe"]')).toHaveCount(1);
  await expect(pipe.getByLabel('From')).toBeFocused(); // ready for the next one

  // its segments have a place too: a new one pins the pipe
  const segment = ed.getByRole('region', { name: 'Pipe segments' }).getByRole('spinbutton').first();
  const was = Number(await segment.inputValue());
  await type(segment, was + 5);
  await expect(ed.getByText('Pinned: it keeps the path you drew.')).toBeVisible();
  await expect(segment).toHaveValue(String(was + 5));

  await ed.getByRole('button', { name: 'Apply' }).click();
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect.poll(async () => (await diagram(request)).items.length).toBe(3);
  const saved = (await diagram(request)).items;
  expect(saved[0]).toMatchObject({ id: 'tank', x: 30, y: 30, w: 100, h: 100 });
  expect(saved[2]).toMatchObject({ from: ['tank', 'out'], to: ['pump', 'in'], pin: true });
  expect(problems).toEqual([]);
});
