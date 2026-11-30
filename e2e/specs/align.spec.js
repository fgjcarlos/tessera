// #102 align / distribute / match size, on e2e/fixtures/align.flow.json: page "Align" with three gauges on
// row 0 of a 12-column grid (A col 0 3×1, B col 3 2×1, C col 10 2×2). With all three selected: distribute
// horizontally (equal gaps), match height to the first selected, align left (the others are pushed
// down); undo/redo cover each action, then Apply & deploy writes the cells to the nodes.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar } = require('../helpers');

const PAGE_ID = 'e2e_align_page';
test.use({ viewport: { width: 1600, height: 900 } });

let original; // the flow as found: restored afterwards, the instance is shared with other specs
const flows = async (request) => (await request.get('/flows')).json();

test.beforeAll(async ({ request }) => {
  original = await flows(request);
});

test.afterAll(async ({ request }) => {
  const res = await request.post('/flows', { data: original, headers: { 'Node-RED-Deployment-Type': 'full' } });
  expect(res.ok()).toBe(true);
});

test('builder: distribute, match size and align a multi-selection, undo/redo, Apply & deploy', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  const watch = (p, where) => {
    p.on('console', (m) => m.type() === 'error' && problems.push(`${where} console: ${m.text()}`));
    p.on('pageerror', (e) => problems.push(`${where} pageerror: ${e.message}`));
  };
  watch(editor, 'editor');
  await openTesseraSidebar(editor);
  const row = editor.locator(`.tessera-page[data-id="${PAGE_ID}"]`);
  await expect(row).toContainText('/align · 3 widgets');
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    row.getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  watch(builder, 'builder');
  await expect(builder).toHaveURL(/\?edit=1#\/align$/);
  await expect(builder.locator('[data-cell]')).toHaveCount(3);

  // [col, row, width, height] as the grid shows it (1-based CSS lines in the cell's custom properties)
  const geo = (id) =>
    builder.locator(`[data-cell="${id}"]`).evaluate((el) => {
      const n = (k) => Number(el.style.getPropertyValue(k));
      return [n('--cs') - 1, n('--rs') - 1, n('--w'), n('--h')];
    });
  const all = async () => [await geo('e2e_align_a'), await geo('e2e_align_b'), await geo('e2e_align_c')];
  const group = builder.getByRole('group', { name: 'Align and distribute' });
  const tool = (name) => group.getByRole('button', { name });

  await expect(group).toHaveCount(0); // nothing selected: no tools
  await builder.getByRole('button', { name: 'Move Align A' }).click();
  await expect(group).toHaveCount(0); // one widget: no tools
  await builder.keyboard.press('Control+a');
  await expect(builder.getByText('3 selected')).toBeVisible();
  await expect(group).toBeVisible();
  expect(await all()).toEqual([
    [0, 0, 3, 1],
    [3, 0, 2, 1],
    [10, 0, 2, 2],
  ]);

  // distribute: widths 3+2+2 in 12 cells → gaps of 2 and 3, the outer widgets stay
  await tool('Distribute horizontally').click();
  expect(await all()).toEqual([
    [0, 0, 3, 1],
    [5, 0, 2, 1],
    [10, 0, 2, 2],
  ]);
  // match height to the first selected (A)
  await tool('Match height to the first selected').click();
  expect(await all()).toEqual([
    [0, 0, 3, 1],
    [5, 0, 2, 1],
    [10, 0, 2, 1],
  ]);
  const good = await all();

  // align left: all three at col 0, the first keeps its row, the others are pushed down
  await tool('Align left edges').click();
  expect(await all()).toEqual([
    [0, 0, 3, 1],
    [0, 1, 2, 1],
    [0, 2, 2, 1],
  ]);
  // one undo step each, redo brings it back
  await builder.keyboard.press('Control+z');
  expect(await all()).toEqual(good);
  await builder.keyboard.press('Control+Shift+z');
  expect(await all()).toEqual([
    [0, 0, 3, 1],
    [0, 1, 2, 1],
    [0, 2, 2, 1],
  ]);
  await builder.keyboard.press('Control+z');
  expect(await all()).toEqual(good);

  // --- Apply & deploy: the cells and sizes are on the nodes
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();
  const cellsOnNodes = async () =>
    (await flows(request))
      .filter((n) => n.page === PAGE_ID)
      .sort((a, b) => a.order - b.order)
      .map((n) => [n.col, n.row, n.width, n.height]);
  await expect.poll(cellsOnNodes, { timeout: 15_000 }).toEqual(good);

  expect(problems).toEqual([]);
});
