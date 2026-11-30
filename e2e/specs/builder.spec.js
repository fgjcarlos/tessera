// S5: open the builder from the editor's Tessera sidebar, drop a widget from the palette, move,
// resize, undo, Apply & deploy, and find the node in the flow. Both windows (editor and builder)
// must stay free of console errors: that is what catches regressions like the DataCloneError of #69.
const { test, expect } = require('@playwright/test');

const PAGE_ID = 'e2e_page_builder'; // e2e/fixtures/builder.flow.json (empty page "Builder")
test.use({ viewport: { width: 1600, height: 900 } });

let original; // the flow as found: restored afterwards, the instance is shared with other specs
const flows = async (request) => (await request.get('/flows')).json();
const gauges = async (request) =>
  (await flows(request)).filter((n) => n.type === 'tessera-gauge' && n.page === PAGE_ID);
const center = async (locator) => {
  const b = await locator.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

test.beforeAll(async ({ request }) => {
  original = await flows(request);
});

test.afterAll(async ({ request }) => {
  const res = await request.post('/flows', {
    data: original,
    headers: { 'Node-RED-Deployment-Type': 'full' },
  });
  expect(res.ok()).toBe(true);
});

test('builder: palette drop, move, resize, undo, Apply & deploy', async ({ page: editor, context, request }) => {
  const problems = [];
  const watch = (p, where) => {
    p.on('console', (m) => m.type() === 'error' && problems.push(`${where} console: ${m.text()}`));
    p.on('pageerror', (e) => problems.push(`${where} pageerror: ${e.message}`));
  };
  watch(editor, 'editor');
  expect(await gauges(request)).toHaveLength(0);

  // --- open the builder from the sidebar (it opens a window named tessera-layout)
  // a fresh userDir asks about update notifications (a modal): answer it whenever it shows up
  await editor.addLocatorHandler(editor.getByRole('button', { name: 'No, do not enable notifications' }), (b) =>
    b.click(),
  );
  await editor.goto('/');
  // Node-RED 4 collapses the sidebar tabs into a menu and 5 uses an icon bar: open the tab through
  // the editor API, which both have.
  await editor.waitForFunction(() => window.RED?.sidebar?.show);
  await editor.evaluate(() => RED.sidebar.show('tessera'));
  const row = editor.locator(`.tessera-page[data-id="${PAGE_ID}"]`);
  await expect(row).toContainText('/builder · 0 widgets');
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    row.getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  watch(builder, 'builder');
  await expect(builder).toHaveURL(/\?edit=1#\/builder$/);
  const palette = builder.getByRole('complementary', { name: 'Components' });
  await expect(palette).toBeVisible();
  await expect(builder.getByText('No changes')).toBeVisible(); // the editor answered `hello`

  // --- drop a Gauge from the palette onto the empty page
  const board = builder.locator('[data-region="main"]');
  const target = await board.boundingBox();
  const item = palette.getByRole('button', { name: 'Add Gauge' });
  const from = await center(item);
  await builder.mouse.move(from.x, from.y);
  await builder.mouse.down();
  await builder.mouse.move(target.x + 40, target.y + 40, { steps: 8 });
  await builder.mouse.up();

  const cell = builder.locator('[data-cell]');
  // The cell's grid placement as the dashboard styles it (1-based start, spans). Bounding boxes
  // would jump around while the FLIP animation runs.
  const geom = () =>
    cell.evaluate((el) => {
      const v = (k) => Number(el.style.getPropertyValue(k));
      return { col: v('--cs'), row: v('--rs'), w: v('--w'), h: v('--h') };
    });
  await expect(cell).toHaveCount(1);
  const overlay = cell.getByRole('button', { name: /^Move / });
  await expect(overlay).toContainText('3×3'); // the catalog size of a gauge
  await expect(builder.getByText('1 new')).toBeVisible();
  await expect.poll(geom).toMatchObject({ col: 1, row: 1, w: 3, h: 3 });

  // --- move it to another cell
  const grab = await center(overlay);
  await builder.mouse.move(grab.x, grab.y);
  await builder.mouse.down();
  await builder.mouse.move(grab.x + 320, grab.y + 140, { steps: 8 });
  await builder.mouse.up();
  await expect.poll(async () => (await geom()).col).toBeGreaterThan(1);
  await expect.poll(async () => (await geom()).row).toBeGreaterThan(1);
  const moved = await geom();
  expect([moved.w, moved.h]).toEqual([3, 3]);

  // --- resize it (corner handle): wider and taller, in place
  await cell.hover(); // the handle only shows on hover
  const handle = await center(cell.getByRole('button', { name: /^Resize / }));
  await builder.mouse.move(handle.x, handle.y);
  await builder.mouse.down();
  await builder.mouse.move(handle.x + 250, handle.y + 150, { steps: 8 });
  await builder.mouse.up();
  await expect(overlay).not.toContainText('3×3');
  const resized = await geom();
  expect(resized.w).toBeGreaterThan(3);
  expect(resized.h).toBeGreaterThan(3);
  expect([resized.col, resized.row]).toEqual([moved.col, moved.row]);

  // --- Ctrl+Z undoes the last change (the resize) and only that one
  await builder.keyboard.press('Control+z');
  await expect(overlay).toContainText('3×3');
  await expect.poll(geom).toEqual(moved); // the move is still there

  // --- Apply & deploy
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();

  // --- the node is in the deployed flow, on the page, with the undone resize (default size)
  await expect.poll(async () => (await gauges(request)).length, { timeout: 15_000 }).toBe(1);
  const [node] = await gauges(request);
  expect(node.page).toBe(PAGE_ID);
  expect([node.width, node.height]).toEqual([3, 3]);
  expect([Number(node.col), Number(node.row)]).toEqual([moved.col - 1, moved.row - 1]); // 0-based in the node
  await expect(row).toContainText('/builder · 1 widget'); // the editor shows it too

  expect(problems).toEqual([]);
});
