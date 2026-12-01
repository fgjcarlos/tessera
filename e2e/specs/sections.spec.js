// #106 sections in the builder, on e2e/fixtures/sections.flow.json: page "Sections" with the section Zone
// (cols 0–5, rows 0–2) framing the gauges Sec A (0,0 3×1) and Sec B (3,1 3×2), and Sec C outside it (8,0).
// Moving a section moves its members; it can't shrink past them; duplicate, copy/paste and move to page
// take them along; deleting always asks (keep the widgets or delete them too). One undo step each.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, flows, useFlow } = require('../helpers');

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
  await page.getByLabel('Move selection to page').selectOption({ label: 'Sections target' });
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
  await page.keyboard.press('Delete');
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('frames 2 widgets');
  const names = ['Cancel', 'Delete section and 2 widgets', 'Delete section only'];
  await expect(dialog.getByRole('button')).toHaveText(names);
  await expect(dialog.getByRole('button', { name: 'Delete section only' })).toBeFocused(); // the safest choice

  // Cancel: Escape; nothing changed
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('[data-cell]')).toHaveCount(4);

  // keep the widgets: Enter on the focused button (Escape also cleared the selection)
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
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete section and 2 widgets' }).click();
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
