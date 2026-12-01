// #105 editing in the builder's device previews (e2e/fixtures/phone-edit.flow.json, page "Phone edit":
// Alpha, Bravo / Charlie, Delta, two per row, 6 columns each). In the Phone preview a drag reorders
// (`phoneOrder`), the corner handle sets `phoneHeight`, "Hide on phone" shows a ghost; Apply & deploy
// writes those three keys and leaves the desktop geometry alone, and the plain dashboard at 390 px
// shows the result. The Tablet preview selects but does not move or resize.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, settledBox, deployFlows } = require('../helpers');

const PAGE_ID = 'e2e_pe_page';
const IDS = ['a', 'b', 'c', 'd'];
const DESKTOP = ['col', 'row', 'width', 'height', 'order', 'region', 'page'];
test.use({ viewport: { width: 1600, height: 1000 } });

let original; // the flow as found: restored afterwards, the instance is shared with other specs
const flows = async (request) => (await request.get('/flows')).json();
const widgets = async (request) =>
  Object.fromEntries((await flows(request)).filter((n) => n.page === PAGE_ID).map((n) => [n.id, n]));
const cell = (page, id) => page.locator(`[data-cell="e2e_pe_${id}"]`);
const center = async (locator) => {
  const b = await settledBox(locator, { expect });
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
// The widgets that are shown (not display:none), top to bottom.
async function shown(page) {
  await expect(page.locator('.skel')).toHaveCount(0);
  const boxes = [];
  for (const id of IDS) {
    const box = await settledBox(cell(page, id), { expect }).catch(() => null);
    if (box?.width) boxes.push({ id, ...box });
  }
  return boxes.sort((x, y) => x.y - y.y || x.x - y.x).map((b) => b.id);
}
const cssVar = (page, id, name) => cell(page, id).evaluate((el, n) => el.style.getPropertyValue(n), name);

test.beforeAll(async ({ request }) => {
  original = await flows(request);
});
test.afterAll(async ({ request }) => {
  await deployFlows(request, original);
});

async function openBuilder(editor, context) {
  await openTesseraSidebar(editor);
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator(`.tessera-page[data-id="${PAGE_ID}"]`).getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  await expect(builder.getByText('No changes')).toBeVisible(); // the editor answered `hello`
  await expect(cell(builder, 'd')).toBeVisible();
  await expect(builder.locator('.skel')).toHaveCount(0);
  return builder;
}
const device = (builder, name) =>
  builder.getByRole('group', { name: 'Device preview' }).getByRole('button', { name }).click();

test('phone preview: reorder, resize, hide, undo, Apply & deploy, then the dashboard at 390 px', async ({
  page: editor,
  context,
  request,
}) => {
  const before = await widgets(request);
  const builder = await openBuilder(editor, context);
  expect(await shown(builder)).toEqual(['a', 'b', 'c', 'd']); // desktop: two per row

  await device(builder, 'Phone');
  await expect(builder.locator('[data-device-frame="phone"]')).toBeVisible();
  expect(await shown(builder)).toEqual(['a', 'b', 'c', 'd']); // phone: one column, reading order

  // --- drag Charlie onto the top half of Alpha: Charlie goes first
  const alpha = await settledBox(cell(builder, 'a'), { expect });
  const grab = await center(cell(builder, 'c').getByRole('button', { name: /^Move / }));
  await builder.mouse.move(grab.x, grab.y);
  await builder.mouse.down();
  await builder.mouse.move(alpha.x + alpha.width / 2, alpha.y + 12, { steps: 10 });
  await builder.mouse.up();
  await expect.poll(() => shown(builder)).toEqual(['c', 'a', 'b', 'd']);
  await expect(builder.getByText('3 changed')).toBeVisible();

  // one undo step: back to reading order and nothing to apply; redo brings it back
  await builder.keyboard.press('Control+z');
  await expect.poll(() => shown(builder)).toEqual(['a', 'b', 'c', 'd']);
  await expect(builder.getByText('No changes')).toBeVisible();
  await builder.keyboard.press('Control+Shift+z');
  await expect.poll(() => shown(builder)).toEqual(['c', 'a', 'b', 'd']);

  // --- resize Bravo with its corner handle: three rows on the phone, same width
  const widthBefore = (await settledBox(cell(builder, 'b'), { expect })).width;
  await cell(builder, 'b').hover();
  const handle = await center(cell(builder, 'b').getByRole('button', { name: /^Resize / }));
  await builder.mouse.move(handle.x, handle.y);
  await builder.mouse.down();
  await builder.mouse.move(handle.x + 60, handle.y + 232, { steps: 10 }); // two rows (104 + 12 gap)
  await builder.mouse.up();
  await expect.poll(() => cssVar(builder, 'b', '--h-sm')).toBe('3');
  expect(await cssVar(builder, 'b', '--h')).toBe('1'); // desktop height untouched
  expect(await cssVar(builder, 'b', '--w')).toBe('6');
  expect((await settledBox(cell(builder, 'b'), { expect })).width).toBeCloseTo(widthBefore, 0);

  // --- Hide on phone (inspector): Delta stays on the page as a ghost
  await cell(builder, 'd')
    .getByRole('button', { name: /^Move / })
    .click();
  await builder.getByLabel('Hide on phone').check();
  const ghost = cell(builder, 'd').locator('[data-ghost="phone"]');
  await expect(ghost).toBeVisible();
  await expect(ghost).toContainText('hidden on phone');
  await expect(cell(builder, 'c').locator('[data-ghost]')).toHaveCount(0);
  await expect(builder.getByLabel('Hide on tablet')).not.toBeChecked();
  // the phone fields are there too, clearable back to automatic
  await expect(builder.getByLabel('Phone rows')).toHaveValue('');
  await cell(builder, 'b')
    .getByRole('button', { name: /^Move / })
    .click();
  await expect(builder.getByLabel('Phone rows')).toHaveValue('3');
  await expect(builder.getByLabel('Hide on phone')).not.toBeChecked();

  // the ghost only exists in the phone preview: the tablet one shows Delta plainly
  await device(builder, 'Tablet');
  await expect(cell(builder, 'd').locator('[data-ghost]')).toHaveCount(0);
  await device(builder, 'Phone');
  await expect(ghost).toBeVisible();

  // --- Apply & deploy
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();
  await expect.poll(async () => (await widgets(request)).e2e_pe_c?.phoneOrder, { timeout: 15_000 }).toBe(0);
  const after = await widgets(request);
  expect(after.e2e_pe_a.phoneOrder).toBe(1);
  expect(after.e2e_pe_b.phoneOrder).toBe(2);
  expect(after.e2e_pe_d.phoneOrder ?? '').toBe(''); // Delta kept its reading position (3)
  expect(after.e2e_pe_b.phoneHeight).toBe(3);
  expect(after.e2e_pe_d.hideOn).toEqual(['phone']);
  expect(after.e2e_pe_a.hideOn ?? []).toEqual([]);
  // desktop geometry: not one key changed
  for (const id of Object.keys(before))
    for (const k of DESKTOP) expect(String(after[id][k])).toBe(String(before[id][k]));

  // --- the plain dashboard at 390 px: new order, Bravo three rows, Delta gone, no ghosts
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto('/tessera/#/phone-edit');
  await expect(cell(phone, 'a')).toBeVisible();
  await expect(cell(phone, 'd')).toBeHidden();
  expect(await shown(phone)).toEqual(['c', 'a', 'b']);
  expect((await cell(phone, 'b').boundingBox()).height).toBeGreaterThan(300); // 3 × 104 + 2 gaps
  await expect(phone.locator('[data-ghost], .edit-overlay')).toHaveCount(0);
  // and at desktop width everything is as it was: two per row, in reading order, all shown
  await phone.setViewportSize({ width: 1280, height: 900 });
  await expect(cell(phone, 'd')).toBeVisible();
  expect(await shown(phone)).toEqual(['a', 'b', 'c', 'd']);
  const [a, b, c] = await Promise.all(['a', 'b', 'c'].map((id) => cell(phone, id).boundingBox()));
  expect(Math.abs(a.y - b.y)).toBeLessThan(2);
  expect(c.y).toBeGreaterThan(a.y + 50);
  expect(b.height).toBeLessThan(120);

  // --- the apply is one undo step in the Node-RED editor, like any geometry
  const inEditor = () =>
    editor.evaluate(() => {
      const n = (id) => RED.nodes.node(id);
      return [n('e2e_pe_c').phoneOrder, n('e2e_pe_b').phoneHeight, n('e2e_pe_d').hideOn];
    });
  expect(await inEditor()).toEqual([0, 3, ['phone']]);
  await editor.evaluate(() => RED.history.pop());
  expect(await inEditor()).toEqual([undefined, undefined, undefined]); // as the nodes were (the fixture has no such keys)
});

test('tablet preview: selecting works, dragging and resizing change nothing', async ({ page: editor, context }) => {
  const builder = await openBuilder(editor, context);
  await device(builder, 'Tablet');
  await expect(builder.locator('[data-device-frame="tablet"]')).toBeVisible();
  const alpha = cell(builder, 'a');
  const box = await settledBox(alpha, { expect });
  await expect(alpha.getByRole('button', { name: /^Resize / })).toBeHidden();

  // a drag shows a hint and moves nothing
  const grab = await center(alpha.getByRole('button', { name: /^Move / }));
  await builder.mouse.move(grab.x, grab.y);
  await builder.mouse.down();
  await builder.mouse.move(grab.x + 200, grab.y + 200, { steps: 8 });
  await expect(builder.getByText('Tablet shows the desktop layout')).toBeVisible();
  await builder.mouse.up();
  await expect(builder.getByText('Tablet shows the desktop layout')).toHaveCount(0);
  expect(await settledBox(alpha, { expect })).toEqual(box);
  await expect(builder.getByText('No changes')).toBeVisible();

  // a click selects, and the inspector's hide toggle gives a tablet ghost
  await alpha.getByRole('button', { name: /^Move / }).click();
  await builder.getByLabel('Hide on tablet').check();
  await expect(alpha.locator('[data-ghost="tablet"]')).toContainText('hidden on tablet');
  await builder.keyboard.press('Escape'); // clear the selection, then undo from the page
  await builder.locator('main').click({ position: { x: 5, y: 5 } });
  await builder.keyboard.press('Control+z');
  await expect(alpha.locator('[data-ghost]')).toHaveCount(0);
  await expect(builder.getByText('No changes')).toBeVisible();
});

// S3 (landscape): the width class the frame shows drives the editing. A landscape phone (844 px) shows
// the tablet layout, so it behaves like the Tablet preview: no phone gestures, no phone ghosts, and
// nothing a gesture could write. A landscape tablet (1024 px) shows the desktop layout: desktop gestures.
test('landscape phone edits like the tablet preview; landscape tablet like desktop', async ({
  page: editor,
  context,
}) => {
  const builder = await openBuilder(editor, context);
  const group = builder.getByRole('group', { name: 'Device preview' });
  await device(builder, 'Phone');
  await group.getByRole('button', { name: 'Rotate to landscape' }).click();
  await expect(builder.locator('[data-device-frame="phone"]')).toHaveCSS('width', '844px');
  const alpha = cell(builder, 'a');
  const box = await settledBox(alpha, { expect });
  await expect(alpha.getByRole('button', { name: /^Resize / })).toBeHidden();

  // a drag only shows the tablet hint: no phoneOrder, no col/row, nothing to apply
  const grab = await center(alpha.getByRole('button', { name: /^Move / }));
  await builder.mouse.move(grab.x, grab.y);
  await builder.mouse.down();
  await builder.mouse.move(grab.x + 200, grab.y + 200, { steps: 8 });
  await expect(builder.getByText('Tablet shows the desktop layout')).toBeVisible();
  await builder.mouse.up();
  expect(await settledBox(alpha, { expect })).toEqual(box);
  await expect(builder.getByText('No changes')).toBeVisible();

  // hidden on phone is not a ghost here (the layout shown is the tablet one); hidden on tablet is
  await alpha.getByRole('button', { name: /^Move / }).click();
  await builder.getByLabel('Hide on phone').check();
  await expect(alpha.locator('[data-ghost]')).toHaveCount(0);
  await builder.getByLabel('Hide on phone').uncheck();
  await builder.getByLabel('Hide on tablet').check();
  await expect(alpha.locator('[data-ghost="tablet"]')).toBeVisible();
  await builder.getByLabel('Hide on tablet').uncheck();
  await expect(alpha.locator('[data-ghost]')).toHaveCount(0);

  // the landscape tablet shows the desktop layout: its drag moves cells, never phoneOrder
  await device(builder, 'Tablet');
  await group.getByRole('button', { name: 'Rotate to landscape' }).click();
  await expect(builder.locator('[data-device-frame="tablet"]')).toHaveCSS('width', '1024px');
  await expect(alpha.getByRole('button', { name: /^Resize / })).toBeVisible();
  await alpha.getByRole('button', { name: /^Move / }).click();
  await builder.getByLabel('Hide on tablet').check();
  await expect(alpha.locator('[data-ghost]')).toHaveCount(0);
  await builder.getByLabel('Hide on tablet').uncheck();
  const grab2 = await center(alpha.getByRole('button', { name: /^Move / }));
  const d = await settledBox(cell(builder, 'd'), { expect });
  await builder.mouse.move(grab2.x, grab2.y);
  await builder.mouse.down();
  await builder.mouse.move(d.x + d.width / 2, d.y + d.height / 2, { steps: 10 });
  await builder.mouse.up();
  await expect(builder.getByText(/changed/)).toBeVisible();
  await builder.locator('main').click({ position: { x: 5, y: 5 } }); // focus off the inspector's checkbox
  await builder.keyboard.press('Control+z');
  await expect(builder.getByText('No changes')).toBeVisible();
});
