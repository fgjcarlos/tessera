// Regressions found while verifying #92 (copy/paste and duplicate page), on e2e/fixtures/regressions.flow.json:
// "Regr" (a wired button + a gauge, one group) and "Regr2" (a gauge).
const { test, expect } = require('@playwright/test');

test.use({ viewport: { width: 1600, height: 900 } });

let original; // the flow as found: restored before each test and afterwards, the instance is shared with other specs
const flows = async (request) => (await request.get('/flows')).json();
const restore = async (request) => {
  const res = await request.post('/flows', { data: original, headers: { 'Node-RED-Deployment-Type': 'full' } });
  expect(res.ok()).toBe(true);
};

test.beforeAll(async ({ request }) => {
  original = await flows(request);
});
test.beforeEach(({ request }) => restore(request));
test.afterAll(({ request }) => restore(request));

async function openBuilder(editor, context) {
  await editor.addLocatorHandler(editor.getByRole('button', { name: 'No, do not enable notifications' }), (b) =>
    b.click(),
  );
  await editor.goto('/');
  await editor.locator('.red-ui-tab-link-button-menu').click();
  await editor.locator('#red-ui-tabs-menu-option-tessera').click();
  const row = editor.locator('.tessera-page[data-id="e2e_br_page"]');
  await expect(row).toBeVisible();
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    row.getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  await expect(builder).toHaveURL(/\?edit=1#\/regr$/);
  return builder;
}

const apply = async (builder) => {
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();
};

// The runtime has the new flow before the editor finishes its deploy (spinner, then no undeployed changes).
// Node-RED ignores a deploy requested in between, so wait before the next Apply & deploy.
const deployDone = async (editor) => {
  await expect(editor.locator('.red-ui-deploy-button-spinner')).toBeHidden();
  await expect.poll(() => editor.evaluate(() => RED.nodes.dirty())).toBe(false);
};

test('Ctrl+D copies the widget on the same page, in its group, without wires', async ({
  page: editor,
  context,
  request,
}) => {
  const builder = await openBuilder(editor, context);
  const cells = builder.locator('[data-cell]');
  await expect(cells).toHaveCount(2);
  await builder.getByRole('button', { name: 'Move Regr button' }).click();
  await builder.keyboard.press('Control+d');
  await expect(cells).toHaveCount(3);
  await apply(builder);
  const onPage = async () => (await flows(request)).filter((n) => n.page === 'e2e_br_page');
  await expect.poll(async () => (await onPage()).length, { timeout: 15_000 }).toBe(3);

  const all = await flows(request);
  const ws = await onPage();
  expect(new Set(ws.map((w) => w.g))).toEqual(new Set(['e2e_br_group']));
  const copy = ws.find((w) => !w.id.startsWith('e2e_'));
  expect([copy.type, copy.payload, copy.z]).toEqual(['tessera-button', 'regr-payload', 'e2e_br_tab']);
  expect(copy.wires.flat()).toEqual([]);
  expect(all.find((n) => n.id === 'e2e_br_button').wires).toEqual([['e2e_br_debug']]); // the original keeps its wire
});

test('a page from the "Control panel" template keeps its layout and widgets after Apply', async ({
  page: editor,
  context,
  request,
}) => {
  const builder = await openBuilder(editor, context);
  const template = builder.locator('li').filter({
    has: builder.getByRole('button', { name: 'Add template Control panel' }),
  });
  await template.getByTitle('New page from this template').click();
  await expect(builder).toHaveURL(/#\/control-panel$/);
  await apply(builder);
  await expect
    .poll(async () => (await flows(request)).some((n) => n.type === 'tessera-page' && n.path === 'control-panel'), {
      timeout: 15_000,
    })
    .toBe(true);

  const all = await flows(request);
  const p = all.find((n) => n.type === 'tessera-page' && n.path === 'control-panel');
  expect(p.layout).toBe('sidebar-right');
  const ws = all.filter((n) => n.page === p.id);
  expect(ws.length).toBeGreaterThan(0);
  expect(all.find((n) => n.id === ws[0].g)?.name).toBe(p.title);
});

test('paste keeps the node settings when the copied node was deleted and applied meanwhile', async ({
  page: editor,
  context,
  request,
}) => {
  const builder = await openBuilder(editor, context);
  const cells = builder.locator('[data-cell]');
  await expect(cells).toHaveCount(2);
  await builder.getByRole('button', { name: 'Move Regr button' }).click();
  await builder.keyboard.press('Control+c');
  await builder.keyboard.press('Delete');
  await builder.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click(); // it is wired: confirm
  await expect(cells).toHaveCount(1);
  await apply(builder);
  await expect
    .poll(async () => (await flows(request)).some((n) => n.id === 'e2e_br_button'), { timeout: 15_000 })
    .toBe(false);
  await deployDone(editor);

  await builder.evaluate(() => (location.hash = '#/regr2'));
  await expect(cells).toHaveCount(1);
  await builder.keyboard.press('Control+v');
  await expect(cells).toHaveCount(2);
  await apply(builder);
  await expect
    .poll(async () => (await flows(request)).filter((n) => n.page === 'e2e_br_page2').length, { timeout: 15_000 })
    .toBe(2);

  const b = (await flows(request)).find((n) => n.page === 'e2e_br_page2' && n.type === 'tessera-button');
  expect([b.label, b.payload, b.topic]).toEqual(['Regr button', 'regr-payload', 'regr-topic']);
  expect(b.wires.flat()).toEqual([]);
});
