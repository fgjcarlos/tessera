// #92 copy/paste: Ctrl+C on one page, Ctrl+V on another (e2e/fixtures/duplicate.flow.json is the source
// page "Dup": a wired button and a gauge; paste.flow.json the target "Paste target": a gauge on its
// first row). The block keeps its relative positions at the first free spot, the copies are unwired,
// join the target page's group, and undo/redo cover the paste.
const { test, expect } = require('@playwright/test');

const PAGE_ID = 'e2e_dup_page';
test.use({ viewport: { width: 1600, height: 900 } });

let original; // the flow as found: restored afterwards, the instance is shared with other specs
const flows = async (request) => (await request.get('/flows')).json();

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

test('builder: copy on one page, paste on another, undo/redo, Apply & deploy', async ({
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
  await editor.addLocatorHandler(editor.getByRole('button', { name: 'No, do not enable notifications' }), (b) =>
    b.click(),
  );
  await editor.goto('/');
  await editor.locator('.red-ui-tab-link-button-menu').click();
  await editor.locator('#red-ui-tabs-menu-option-tessera').click();
  const row = editor.locator(`.tessera-page[data-id="${PAGE_ID}"]`);
  await expect(row).toContainText('/dup · 2 widgets');
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    row.getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  watch(builder, 'builder');
  await expect(builder).toHaveURL(/\?edit=1#\/dup$/);
  const cells = builder.locator('[data-cell]');
  await expect(cells).toHaveCount(2);

  // --- Ctrl+C on the source page (everything selected), Ctrl+V on another page
  await builder.keyboard.press('Control+a');
  await builder.keyboard.press('Control+c');
  await builder.evaluate(() => (location.hash = '#/paste-target'));
  await expect(cells).toHaveCount(1); // the gauge that is already there
  await builder.keyboard.press('Control+v');
  await expect(cells).toHaveCount(3);
  await expect(builder.getByText('2 selected')).toBeVisible(); // the pasted widgets are the selection
  // undo is one step, redo brings the paste back
  await builder.keyboard.press('Control+z');
  await expect(cells).toHaveCount(1);
  await expect(builder.getByText('No changes')).toBeVisible();
  await builder.keyboard.press('Control+Shift+z');
  await expect(cells).toHaveCount(3);

  // --- Apply & deploy
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();
  const targetNodes = async () => (await flows(request)).filter((n) => n.page === 'e2e_paste_page');
  await expect.poll(async () => (await targetNodes()).length, { timeout: 15_000 }).toBe(3);

  const all = await flows(request);
  const ws = await targetNodes();
  const button = ws.find((w) => w.type === 'tessera-button');
  const gauge = ws.find((w) => w.type === 'tessera-gauge' && w.unit === 'kW');
  expect(button.label).toBe('Dup button');
  expect([button.payload, button.topic]).toEqual(['dup-payload', 'dup']); // a full copy of the node
  // the target's first row is taken by "Already here" (cols 0–5): the block lands next to it, offsets kept
  expect([button.col, button.row, gauge.col, gauge.row]).toEqual([6, 0, 9, 0]);
  const pasted = [button, gauge];
  pasted.forEach((w) => expect(w.wires.flat()).toEqual([])); // no wires
  // both in the target page's group, in the Tessera UI flow
  expect(button.g).toBeTruthy();
  expect(gauge.g).toBe(button.g);
  expect(all.find((n) => n.id === button.g)?.name).toBe('Paste target');
  const tab = all.find((n) => n.type === 'tab' && n.label === 'Tessera UI');
  expect(pasted.every((w) => w.z === tab.id)).toBe(true);
  // the originals are untouched, wire included
  expect(all.find((n) => n.id === 'e2e_dup_button').wires).toEqual([['e2e_dup_debug']]);
  expect(all.filter((n) => n.page === PAGE_ID)).toHaveLength(2);

  expect(problems).toEqual([]);
});
