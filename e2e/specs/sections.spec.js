// #106 sections in the builder, on e2e/fixtures/sections.flow.json: page "Sections" with the section Zone
// (cols 0–5, rows 0–2) framing the gauges Sec A (0,0 3×1) and Sec B (3,1 3×2), and Sec C outside it (8,0).
// Moving a section moves its members; it can't shrink past them; duplicate, copy/paste and move to page
// take them along; deleting always asks (keep the widgets or delete them too). One undo step each.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, flows, useFlow, settledBox } = require('../helpers');

test.use({ viewport: { width: 1600, height: 900 } });

useFlow(test, { each: true });

const cell = (page, id) => page.locator(`[data-cell="e2e_sec_${id}"]`);
// [col, row, width, height] as the grid shows it
const geo = (page, id) =>
  cell(page, id).evaluate((el) => {
    const n = (k) => Number(el.style.getPropertyValue(k));
    return [n('--cs') - 1, n('--rs') - 1, n('--w'), n('--h')];
  });
const all = async (page) => ({
  zone: await geo(page, 'zone'),
  a: await geo(page, 'a'),
  b: await geo(page, 'b'),
  c: await geo(page, 'c'),
});
const START = { zone: [0, 0, 6, 3], a: [0, 0, 3, 1], b: [3, 1, 3, 2], c: [8, 0, 3, 1] };

async function open(page, hash = 'sections', n = 4) {
  await page.goto(`/tessera/?edit=1#/${hash}`);
  await expect(page.locator('[data-cell]')).toHaveCount(n);
  await expect(page.locator('.skel')).toHaveCount(0);
  await expect(page.getByText('No changes')).toBeVisible();
}
// an empty spot of the frame (below Sec A, left of Sec B): it takes the click, the members' own overlays stay on top
const pickZone = (page) => page.getByRole('button', { name: 'Move Zone' }).click({ position: { x: 40, y: 200 } });

test('a click inside the frame selects the section, a click on a member selects the member', async ({ page }) => {
  await open(page);
  expect(await all(page)).toEqual(START);
  await pickZone(page);
  await expect(page.getByText('1 selected')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Move Zone' })).toContainText('6×3');
  await page.getByRole('button', { name: 'Move Sec A' }).click();
  await expect(page.locator('.edit-overlay.selected')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Move Sec A' })).toHaveClass(/selected/);
});

test('moving a section (arrow keys) moves its members as one block, one undo step', async ({ page }) => {
  await open(page);
  await pickZone(page);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  expect(await all(page)).toEqual({
    zone: [1, 1, 6, 3],
    a: [1, 1, 3, 1],
    b: [4, 2, 3, 2],
    c: [8, 0, 3, 1],
  });
  await page.keyboard.press('Control+z');
  expect((await all(page)).zone).toEqual([1, 0, 6, 3]);
  expect((await all(page)).b).toEqual([4, 1, 3, 2]);
  await page.keyboard.press('Control+z');
  expect(await all(page)).toEqual(START);
  await expect(page.getByText('No changes')).toBeVisible();
});

test('dragging a section moves its members with it', async ({ page }) => {
  await open(page);
  const box = await page.getByRole('button', { name: 'Move Zone' }).boundingBox();
  const x = box.x + 40;
  const y = box.y + 200;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 330, { steps: 10 });
  await page.mouse.up();
  const now = await all(page);
  expect(now.zone[1]).toBeGreaterThan(0);
  expect(now.zone[0]).toBe(0);
  expect([now.a[0], now.a[1] - now.zone[1]]).toEqual([0, 0]);
  expect([now.b[0], now.b[1] - now.zone[1]]).toEqual([3, 1]);
  expect(now.c).toEqual([8, 0, 3, 1]);
  await page.keyboard.press('Control+z');
  expect(await all(page)).toEqual(START);
});

test('resizing: the section cannot shrink past its members, growing leaves them where they are', async ({ page }) => {
  await open(page);
  await pickZone(page);
  const handle = async () => {
    await cell(page, 'zone').hover({ position: { x: 40, y: 200 } });
    const b = await page.getByRole('button', { name: 'Resize Zone' }).boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const drag = async (dx, dy) => {
    const h = await handle();
    await page.mouse.move(h.x, h.y);
    await page.mouse.down();
    await page.mouse.move(h.x + dx, h.y + dy, { steps: 8 });
    await page.mouse.up();
  };
  await drag(-300, -200); // far past Sec B's right and bottom edges
  expect(await all(page)).toEqual(START);
  await drag(260, 140); // grow
  const grown = await all(page);
  expect(grown.zone[2]).toBeGreaterThan(6);
  expect(grown.zone[3]).toBeGreaterThan(3);
  expect([grown.a, grown.b, grown.c]).toEqual([START.a, START.b, START.c]);
  await page.keyboard.press('Control+z');
  expect(await all(page)).toEqual(START);
});

test('duplicate and copy/paste take the members along and keep their arrangement', async ({ page }) => {
  await open(page);
  await pickZone(page);
  await page.keyboard.press('Control+d');
  await expect(page.locator('[data-cell]')).toHaveCount(7);
  await expect(page.getByText('3 selected')).toBeVisible();
  const copies = await page.locator('[data-cell]').evaluateAll((els) =>
    els
      .filter((el) => !el.dataset.cell.startsWith('e2e_sec_'))
      .map((el) => {
        const n = (k) => Number(el.style.getPropertyValue(k));
        return [n('--cs') - 1, n('--rs') - 1, n('--w'), n('--h')];
      }),
  );
  const [zone] = copies.filter((g) => g[2] === 6 && g[3] === 3);
  const a = copies.find((g) => g[2] === 3 && g[3] === 1);
  const b = copies.find((g) => g[2] === 3 && g[3] === 2);
  expect([a[0] - zone[0], a[1] - zone[1], b[0] - zone[0], b[1] - zone[1]]).toEqual([0, 0, 3, 1]);
  expect(await all(page)).toEqual(START); // the originals stay
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-cell]')).toHaveCount(4);

  // copy / paste: the same block at the first free spot that fits all of it
  await pickZone(page);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(page.locator('[data-cell]')).toHaveCount(7);
  const pasted = await page.locator('[data-cell]').evaluateAll((els) =>
    els
      .filter((el) => !el.dataset.cell.startsWith('e2e_sec_'))
      .map((el) => {
        const n = (k) => Number(el.style.getPropertyValue(k));
        return [n('--cs') - 1, n('--rs') - 1, n('--w'), n('--h')];
      })
      .sort((p, q) => p[1] - q[1] || p[0] - q[0]),
  );
  expect(pasted).toEqual([
    [6, 1, 6, 3], // the first spot where the whole block fits: right of Sec A's row, under Sec C
    [6, 1, 3, 1],
    [9, 2, 3, 2],
  ]);
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-cell]')).toHaveCount(4);
});

test('move to page takes the members along, keeping their arrangement', async ({ page }) => {
  await open(page);
  await pickZone(page);
  // #196: with a selection the bar's Move-to select is in the More menu (R3 moves it there).
  await page.getByRole('toolbar', { name: 'Layout editor' }).getByRole('button', { name: 'More' }).click();
  const more = page.getByRole('menu', { name: 'More actions' });
  await more.getByRole('menuitem', { name: 'Move to page' }).click();
  await more
    .getByRole('menu', { name: 'Move to page' })
    .getByRole('menuitem', { name: 'Sections target', exact: true })
    .click();
  await expect(page.locator('[data-cell]')).toHaveCount(1); // Sec C stays
  await page.evaluate(() => (location.hash = '#/sections-target'));
  await expect(page.locator('[data-cell]')).toHaveCount(3);
  const there = await page.locator('[data-cell]').evaluateAll((els) =>
    els
      .map((el) => {
        const n = (k) => Number(el.style.getPropertyValue(k));
        return [n('--cs') - 1, n('--rs') - 1, n('--w'), n('--h')];
      })
      .sort((p, q) => p[1] - q[1] || p[0] - q[0] || q[2] - p[2]),
  );
  expect(there).toEqual([
    [0, 0, 6, 3],
    [0, 0, 3, 1],
    [3, 1, 3, 2],
  ]);
  await page.keyboard.press('Control+z');
  await page.evaluate(() => (location.hash = '#/sections'));
  await expect(page.locator('[data-cell]')).toHaveCount(4);
  expect(await all(page)).toEqual(START);
});

test('deleting a section always asks: keep its widgets, delete them too, or cancel (keyboard operable)', async ({
  page,
}) => {
  await open(page);
  await pickZone(page);
  const mover = page.getByRole('button', { name: 'Move Zone' });
  await mover.focus();
  await page.keyboard.press('Delete');
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('There are 2 more widgets framed');
  const names = ['Cancel', 'Delete with its widgets (2)', 'Delete section only'];
  await expect(dialog.getByRole('button')).toHaveText(names);
  await expect(dialog.getByRole('button', { name: 'Delete section only' })).toBeFocused(); // the safest choice
  await page.keyboard.press('Tab'); // the last one: Tab stays inside the dialog
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();

  // Cancel: Escape; nothing changed, and the focus is back where it was
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('[data-cell]')).toHaveCount(4);
  await expect(mover).toBeFocused();

  // keep the widgets: Enter on the focused button
  await pickZone(page);
  await page.keyboard.press('Delete');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('[data-cell]')).toHaveCount(3);
  await expect(cell(page, 'zone')).toHaveCount(0);
  expect(await geo(page, 'a')).toEqual(START.a);
  expect(await geo(page, 'b')).toEqual(START.b);
  await page.keyboard.press('Control+z'); // one undo step
  await expect(page.locator('[data-cell]')).toHaveCount(4);
  await expect(page.getByText('No changes')).toBeVisible();

  // delete them too
  await pickZone(page);
  await page.keyboard.press('Delete');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete with its widgets (2)' }).click();
  await expect(page.locator('[data-cell]')).toHaveCount(1);
  await expect(cell(page, 'c')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-cell]')).toHaveCount(4);
  expect(await all(page)).toEqual(START);
});

test('Apply & deploy: deleting the section only keeps its widgets on the nodes', async ({
  page: editor,
  context,
  request,
}) => {
  await openTesseraSidebar(editor);
  const row = editor.locator('.tessera-page[data-id="e2e_sec_page"]');
  await expect(row).toContainText('/sections · 4 widgets');
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    row.getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  await expect(builder.locator('[data-cell]')).toHaveCount(4);
  await pickZone(builder);
  await builder.keyboard.press('Delete');
  await builder.getByRole('alertdialog').getByRole('button', { name: 'Delete section only' }).click();
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();
  const nodes = async () => (await flows(request)).filter((n) => n.page === 'e2e_sec_page').map((n) => n.id);
  await expect.poll(nodes, { timeout: 15_000 }).toEqual(['e2e_sec_a', 'e2e_sec_b', 'e2e_sec_c']);
});

// ---------------------------------------------------------------- delete dialog: wires, counts, mixed selections
const dialogOf = (page) => page.getByRole('alertdialog');
const shiftPick = (page, label) => page.getByRole('button', { name: `Move ${label}` }).click({ modifiers: ['Shift'] });

test('a section selected with a widget: the dialog says what each choice deletes', async ({ page }) => {
  await open(page);
  await pickZone(page);
  await shiftPick(page, 'Sec C'); // a plain widget outside the frame, selected too
  await page.keyboard.press('Delete');
  const dialog = dialogOf(page);
  await expect(dialog).toContainText('There are 2 more widgets framed');
  await expect(dialog).toContainText('You also selected 1 widget: it is deleted either way.');
  await expect(dialog.getByRole('button')).toHaveText([
    'Cancel',
    'Delete the selection and what it frames (2)',
    'Delete selection, keep framed widgets',
  ]);
  await dialog.getByRole('button', { name: 'Delete selection, keep framed widgets' }).click();
  await expect(page.locator('[data-cell]')).toHaveCount(2); // Sec A and Sec B stay
  await expect(cell(page, 'a')).toHaveCount(1);
  await expect(cell(page, 'c')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-cell]')).toHaveCount(4);

  await pickZone(page);
  await shiftPick(page, 'Sec C');
  await page.keyboard.press('Delete');
  await dialogOf(page).getByRole('button', { name: 'Delete the selection and what it frames (2)' }).click();
  await expect(page.locator('[data-cell]')).toHaveCount(0);
});

test('Select all with a section: its widgets are in the selection, the dialog does not say it frames none', async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  const dialog = dialogOf(page);
  await expect(dialog).not.toContainText('frames no widgets');
  await expect(dialog).toContainText('Everything you selected will be deleted: sections (1) and widgets (3).');
  await expect(dialog.getByRole('button')).toHaveText(['Cancel', 'Delete selection']);
  await dialog.getByRole('button', { name: 'Delete selection' }).click();
  await expect(page.locator('[data-cell]')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-cell]')).toHaveCount(4);
});

test('the delete dialog keeps the wire warning: wired members, and wired widgets selected with the section', async ({
  page: editor,
  context,
}) => {
  await openTesseraSidebar(editor);
  const row = editor.locator('.tessera-page[data-id="e2e_sec_page"]');
  await expect(row).toBeVisible();
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    row.getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  await expect(builder.locator('[data-cell]')).toHaveCount(4);
  await expect(builder.getByText('No changes')).toBeVisible(); // the editor answered hello: wires are known

  // Sec B (inside the frame) is wired to an inject node: only deleting it with the section removes its wires
  await pickZone(builder);
  await builder.keyboard.press('Delete');
  const dialog = dialogOf(builder);
  await expect(dialog).toContainText('Framed widgets wired to other nodes in Node-RED: 1.');
  await expect(dialog).toContainText('Deleting them removes their wires');
  await builder.keyboard.press('Escape');

  // selected on its own with the section, the wired node is deleted either way
  await pickZone(builder);
  await shiftPick(builder, 'Sec B');
  await builder.keyboard.press('Delete');
  await expect(dialog).toContainText('Some of the nodes you are deleting are wired');
  await expect(dialog).toContainText('removes their wires when you apply');
  await expect(dialog.getByRole('button', { name: 'Delete the selection and what it frames (1)' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(builder.locator('[data-cell]')).toHaveCount(4);
});

test('the × of a section made in the builder asks too, as deleting it does', async ({ page }) => {
  await open(page);
  const palette = page.getByRole('complementary', { name: 'Components' });
  await palette.getByRole('searchbox').fill('section');
  const item = palette.getByRole('button', { name: 'Add Section' });
  const from = await settledBox(item, { expect });
  const target = await settledBox(cell(page, 'c'), { expect });
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 6, target.y + 6, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('[data-cell]')).toHaveCount(5);
  await expect(page.getByText('1 new')).toBeVisible();
  await page.getByRole('button', { name: 'Discard Section' }).click(); // it frames Sec C now
  const dialog = dialogOf(page);
  await expect(dialog).toContainText('There is 1 more widget framed');
  await dialog.getByRole('button', { name: 'Delete section only' }).click();
  await expect(page.locator('[data-cell]')).toHaveCount(4);
  await expect(cell(page, 'c')).toHaveCount(1);
  await expect(page.getByText('1 new')).toHaveCount(0); // the new section is gone, not just hidden
});

// ---------------------------------------------------------------- inspector fields and arrange
test('the inspector: Column and Row move the section with its members, Width and Height are clamped to them', async ({
  page,
}) => {
  await open(page);
  await pickZone(page);
  const field = async (name, value) => {
    const input = page.getByLabel(name, { exact: true });
    await input.fill(String(value));
    await input.press('Tab');
  };
  await field('Row', 3); // shown from 1: row 2
  expect(await all(page)).toEqual({ ...START, zone: [0, 2, 6, 3], a: [0, 2, 3, 1], b: [3, 3, 3, 2] });
  await field('Column', 2);
  expect((await all(page)).zone).toEqual([1, 2, 6, 3]);
  expect((await all(page)).b).toEqual([4, 3, 3, 2]);
  await field('Width', 2); // Sec B reaches the frame's right edge: it can't be narrower than 6
  await field('Height', 1);
  expect((await all(page)).zone).toEqual([1, 2, 6, 3]);
  await field('Width', 8); // growing leaves the members where they are
  expect((await all(page)).zone).toEqual([1, 2, 8, 3]);
  expect((await all(page)).a).toEqual([1, 2, 3, 1]);
  // one undo step per edit that changed something (the clamped ones changed nothing)
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Undo (Ctrl+Z)' }).click();
  expect(await all(page)).toEqual(START);
});

test('align on a selected section moves its members with it, one undo step', async ({ page }) => {
  await open(page);
  await pickZone(page);
  await shiftPick(page, 'Sec C');
  const group = page.getByRole('group', { name: 'Align and distribute' });
  await group.getByRole('button', { name: 'Align right edges' }).click();
  expect(await all(page)).toEqual({
    zone: [5, 0, 6, 3],
    a: [5, 0, 3, 1],
    b: [8, 1, 3, 2],
    c: [8, 0, 3, 1],
  });
  await page.keyboard.press('Control+z');
  expect(await all(page)).toEqual(START);
});

test('selecting a section with widgets of another region offers no arrange tools', async ({ page }) => {
  await open(page, 'sections-cols', 3);
  await page.keyboard.press('Control+a');
  await expect(page.getByText('3 selected')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Align and distribute' })).toHaveCount(0);
});
