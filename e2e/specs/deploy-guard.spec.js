// HMI-16: Apply & deploy from the builder must not claim a deploy Node-RED did not do. Node-RED's own
// Deploy stops with a modal in the editor tab when a node is not properly configured; the builder window
// never sees it. So the editor bridge checks first and reports the nodes, and the builder says
// "Deployed" only once Node-RED confirms (its `deploy` event).
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, settledBox, flows, useFlow } = require('../helpers');

const PAGE_ID = 'e2e_dg_page'; // e2e/fixtures/deploy.flow.json (empty page "Deploy")
test.use({ viewport: { width: 1600, height: 900 } });

useFlow(test, { each: true });

const rev = async (request) =>
  (await (await request.get('/flows', { headers: { 'Node-RED-API-Version': 'v2' } })).json()).rev;
const gauges = async (request) =>
  (await flows(request)).filter((n) => n.type === 'tessera-gauge' && n.page === PAGE_ID);
const gaugesInEditor = (editor) =>
  editor.evaluate((page) => {
    let n = 0;
    // a callback that returns false stops eachNode: no `&&` chain
    RED.nodes.eachNode((x) => {
      if (x.type === 'tessera-gauge' && x.page === page) n++;
    });
    return n;
  }, PAGE_ID);

// Opens the builder on the page and drops a Gauge on it (an unapplied change).
async function builderWithChange(editor, context) {
  await openTesseraSidebar(editor);
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator(`.tessera-page[data-id="${PAGE_ID}"]`).getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  const palette = builder.getByRole('complementary', { name: 'Components' });
  await expect(builder.getByText('No changes')).toBeVisible();
  const target = await settledBox(builder.locator('[data-region="main"]'), { expect });
  const from = await settledBox(palette.getByRole('button', { name: 'Add Gauge' }), { expect });
  await builder.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await builder.mouse.down();
  await builder.mouse.move(target.x + 40, target.y + 40, { steps: 8 });
  await builder.mouse.up();
  await expect(builder.locator('[data-cell]')).toHaveCount(1);
  return builder;
}

// A page whose Dashboard is empty is invalid (the field is required): Node-RED's Deploy asks to confirm.
const addBrokenPage = (editor) =>
  editor.evaluate(() => {
    RED.nodes.import([{ id: 'e2e_dg_bad', type: 'tessera-page', base: '', title: 'Broken page', path: 'broken' }], {
      generateIds: false,
      markChanged: true,
    });
    const n = RED.nodes.node('e2e_dg_bad');
    RED.editor.validateNode(n);
    return n.valid;
  });

test('a node that is not properly configured blocks the deploy and the builder names it', async ({
  page: editor,
  context,
  request,
}) => {
  const before = await rev(request);
  const builder = await builderWithChange(editor, context);
  expect(await addBrokenPage(editor)).toBe(false);

  await builder.getByRole('button', { name: 'Apply & deploy' }).click();

  const notice = builder.getByText(/^Not deployed: 1 node in the Node-RED editor is not properly configured/);
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Broken page (tessera-page)');
  await expect(notice).toContainText('Search for invalid nodes');
  await expect(builder.getByText('Applied and deploying…')).toHaveCount(0);
  // the change is applied in the editor (undoable there), but nothing was deployed and no modal waits
  expect(await gaugesInEditor(editor)).toBe(1);
  await expect(editor.getByText('Are you sure you want to deploy?')).toHaveCount(0); // Node-RED's own modal
  expect(await editor.evaluate(() => RED.nodes.dirty())).toBe(true);
  await editor.waitForTimeout(1000);
  expect(await rev(request)).toBe(before);
  expect(await gauges(request)).toHaveLength(0);
});

test('the builder says Deployed only after Node-RED deployed', async ({ page: editor, context, request }) => {
  const builder = await builderWithChange(editor, context);
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();

  const done = builder.getByText('Deployed to Node-RED.');
  await expect(done).toBeVisible();
  // by the time it says so, the flow is live and the editor has nothing pending
  expect(await gauges(request)).toHaveLength(1);
  expect(await editor.evaluate(() => RED.nodes.dirty())).toBe(false);
});

test('a deploy Node-RED never confirms is reported, not shown as deployed', async ({
  page: editor,
  context,
  request,
}) => {
  test.setTimeout(60_000); // the bridge waits 15 s for Node-RED's confirmation
  const before = await rev(request);
  const builder = await builderWithChange(editor, context);
  await editor.route('**/flows', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()));
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();

  const notice = builder.getByText(/^Applied, but Node-RED did not confirm the deploy/);
  await expect(notice).toBeVisible({ timeout: 30_000 });
  await expect(builder.getByText('Deployed to Node-RED.')).toHaveCount(0);
  expect(await rev(request)).toBe(before);
});

// "Deployed" waits up to 1 s so that "deploying…" can be read. A second Apply & deploy in that second is still being
// deployed: the first one's confirmation must not replace its notice. The page that opens the builder plays the editor.
test('the confirmation of a deploy never covers the next one', async ({ page, context }) => {
  await page.goto('/tessera/');
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    page.evaluate(() => void (window.builder = window.open('/tessera/?edit=1#/overview'))),
  ]);
  await expect(builder.getByRole('toolbar', { name: 'Layout editor' })).toBeVisible();
  const send = (m) =>
    page.evaluate((msg) => window.builder.postMessage({ source: 'tessera', ...msg }, location.origin), m);
  const applied = { type: 'applied', count: 1, deploying: true, created: {}, createdPages: {} };
  const deploying = builder.getByText('Applied and deploying…');
  const done = builder.getByText('Deployed to Node-RED.');

  await send(applied);
  await send({ type: 'deployed', ok: true });
  await send(applied);
  await builder.waitForTimeout(1500); // past the delay of the first confirmation
  await expect(deploying).toBeVisible();
  await expect(done).toHaveCount(0);
  await send({ type: 'deployed', ok: true });
  await expect(done).toBeVisible();
});
