// A dashboard without pages still offers a way in from the editor sidebar: "Add page" creates the
// first page (undoable), then Edit layout opens the builder on it. The runtime has one app, so the
// spec deploys e2e/fixtures/pageless.json (a lone dashboard; not a *.flow.json, global-setup would
// load it) over the shared flows and restores them afterwards.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, settledBox } = require('../helpers');

const fixture = require('../fixtures/pageless.json');
const BASE_ID = fixture[0].id;
const deploy = (request, data) => request.post('/flows', { data, headers: { 'Node-RED-Deployment-Type': 'full' } });
test.use({ viewport: { width: 1600, height: 900 } });

let original; // the flow as found: restored afterwards, the instance is shared with other specs
const flows = async (request) => (await request.get('/flows')).json();

test.beforeAll(async ({ request }) => {
  original = await flows(request);
  expect((await deploy(request, fixture)).ok()).toBe(true);
});

test.afterAll(async ({ request }) => {
  expect((await deploy(request, original)).ok()).toBe(true);
});

test('sidebar: Add page on a dashboard without pages, then Edit layout in the builder', async ({
  page: editor,
  context,
  request,
}) => {
  await openTesseraSidebar(editor);
  const app = editor.locator('.tessera-app', { hasText: 'e2e empty app' });
  await expect(app).toContainText('No pages yet');
  await expect(app.locator('.tessera-page')).toHaveCount(0);

  // the empty state offers the action, and the ⋯ menu has it too
  await app.getByRole('button', { name: 'Add page' }).click();
  const row = app.locator('.tessera-page');
  await expect(row).toContainText('/home · 0 widgets');
  await expect(app).not.toContainText('No pages yet');

  // one undo step removes the page
  const pages = () =>
    editor.evaluate((id) => {
      const out = [];
      RED.nodes.eachConfig((n) => {
        if (n.type === 'tessera-page' && n.base === id) out.push(n.path);
      });
      return out;
    }, BASE_ID);
  expect(await pages()).toEqual(['home']);
  await editor.evaluate(() => RED.history.pop());
  await expect(app).toContainText('No pages yet');
  await app.getByRole('button', { name: 'Add page' }).click();
  await expect(row).toContainText('/home · 0 widgets');

  // the ⋯ menu adds a second one
  await app.locator('.tessera-app-head button[title="Dashboard actions"]').click();
  await editor.getByText('Add page', { exact: true }).click();
  await expect(app.locator('.tessera-page')).toHaveCount(2);
  expect((await pages()).sort()).toEqual(['home', 'page-2']);

  // Edit layout on the first page → builder → drop a widget → Apply & deploy
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    app.locator('.tessera-page').first().getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  await expect(builder).toHaveURL(/tessera\/\?edit=1#\/home$/);
  const palette = builder.getByRole('complementary', { name: 'Components' });
  const board = builder.locator('[data-region="main"]');
  const target = await settledBox(board, { expect });
  const btn = await settledBox(palette.getByRole('button', { name: 'Add Gauge' }), { expect });
  await builder.mouse.move(btn.x + btn.width / 2, btn.y + btn.height / 2);
  await builder.mouse.down();
  await builder.mouse.move(target.x + target.width / 2, target.y + 80, { steps: 8 });
  await builder.mouse.up();
  await expect(builder.locator('[data-cell]')).toHaveCount(1);
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();
  await expect
    .poll(async () => (await flows(request)).filter((n) => n.type === 'tessera-gauge').length, { timeout: 15_000 })
    .toBeGreaterThan(0);
  const all = await flows(request);
  const home = all.find((n) => n.type === 'tessera-page' && n.base === BASE_ID && n.path === 'home');
  expect(home).toBeTruthy();
  expect(all.some((n) => n.type === 'tessera-gauge' && n.page === home.id)).toBe(true);
});
