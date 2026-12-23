// #158 S7 (builder): the Tags tab of the palette (search, live value, quality, type), a tag dragged onto the page
// becomes a widget already bound to it (boolean → Status LED, number → Stat), and the inspector's Tag picker. Flow:
// e2e/fixtures/tags-builder.flow.json (page "Tags builder" with one unbound Stat, and a tessera-tags node "TB").
// The builder asks the editor window for the tags (postMessage), so every test opens it from the sidebar. The tag
// table of the shared Node-RED outlives a test: each one begins by writing a known value. useFlow puts the flow
// back after the Apply & deploy of the tests.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, settledBox, flows, useFlow, watchErrors } = require('../helpers');

const PAGE_ID = 'e2e_tb_page';
test.use({ viewport: { width: 1600, height: 900 } });
useFlow(test, { each: true });

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const added = async (request, type) =>
  (await flows(request)).filter((n) => n.type === type && n.page === PAGE_ID && n.id !== 'e2e_tb_stat');

// `theme`: what the builder window starts with (the editor and the builder share a localStorage).
async function openBuilder(editor, context, problems, theme) {
  const watch = watchErrors(problems);
  watch(editor, 'editor');
  // Node-RED can switch the sidebar back to Info after the Tessera tab was shown (seen on Node-RED 4 in CI, with the
  // page's row not there to click): show it again until the page's button is there, as design-panel.spec.js does.
  const edit = editor.locator(`.tessera-page[data-id="${PAGE_ID}"]`).getByRole('button', { name: 'Edit layout' });
  await expect(async () => {
    await openTesseraSidebar(editor);
    await expect(edit).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  if (theme) await editor.evaluate((t) => localStorage.setItem('tessera.theme', t), theme);
  const [builder] = await Promise.all([context.waitForEvent('page'), edit.click()]);
  watch(builder, 'builder');
  await expect(builder.getByText('No changes')).toBeVisible(); // the editor answered `hello`
  await builder.getByRole('tab', { name: 'Tags' }).click();
  await builder.getByLabel('Search tags').fill('tb/'); // the shared table holds the tags of other specs too
  return builder;
}

// Where a tag row is grabbed (inside its button) and where it is dropped, from the top-left of the main region: two
// spots to the right of the fixture's Stat, far enough apart (a Stat is one row high) that the new widgets do not overlap.
const GRAB = { x: 30, y: 15 };
const DROP_LED = { x: 520, y: 40 };
const DROP_STAT = { x: 520, y: 220 };

async function drag(builder, name, drop) {
  const board = await settledBox(builder.locator('[data-region="main"]'), { expect });
  const from = await settledBox(builder.getByRole('button', { name: `Add tag ${name}` }), { expect });
  await builder.mouse.move(from.x + GRAB.x, from.y + GRAB.y);
  await builder.mouse.down();
  await builder.mouse.move(board.x + drop.x, board.y + drop.y, { steps: 8 });
  await builder.mouse.up();
}

test('the Tags tab lists the known tags with their live value, quality and type', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  await inject(request, 'e2e_tb_on');
  const builder = await openBuilder(editor, context, problems);
  const row = (name) => builder.getByRole('button', { name: `Add tag ${name}` });
  await expect(builder.getByRole('tab', { name: 'Tags' })).toHaveAttribute('aria-selected', 'true');
  await expect(builder.getByRole('list', { name: 'Known tags' }).getByRole('listitem')).toHaveCount(3);
  await expect(row('TB/Run')).toContainText('true');
  await expect(row('TB/Run')).toContainText('good · boolean → Status');
  await expect(row('TB/Level')).toContainText('62.5');
  await expect(row('TB/Level')).toContainText('good · number → Stat');
  await expect(row('TB/Mode')).toContainText('auto');
  await expect(row('TB/Mode')).toContainText('good · string → Text');

  // the search narrows it down, in any case
  await builder.getByLabel('Search tags').fill('TB/LEV'); // keeps the TB/ prefix: other specs' tags (SYE/Level) also contain "lev"
  await expect(builder.getByRole('list', { name: 'Known tags' }).getByRole('listitem')).toHaveCount(1);
  await builder.getByLabel('Search tags').fill('no-such-tag');
  await expect(builder.getByText('No tags match “no-such-tag”.')).toBeVisible();
  await builder.getByLabel('Search tags').fill('tb/run');

  // the value is live: a new value in the flow reaches the open panel within a poll or two
  await inject(request, 'e2e_tb_off');
  await expect(row('TB/Run')).toContainText('false', { timeout: 10_000 });
  await inject(request, 'e2e_tb_on');
  await expect(row('TB/Run')).toContainText('true', { timeout: 10_000 });

  // nothing was changed by looking
  await expect(builder.getByText('No changes')).toBeVisible();
  expect(problems).toEqual([]);
});

test('drag a boolean and a number onto the page: a bound LED and a bound Stat, applied as editor nodes', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  await inject(request, 'e2e_tb_on');
  const builder = await openBuilder(editor, context, problems);
  await expect(builder.locator('[data-cell]')).toHaveCount(1);

  await drag(builder, 'TB/Run', DROP_LED);
  await expect(builder.locator('[data-cell]')).toHaveCount(2);
  await drag(builder, 'TB/Level', DROP_STAT);
  await expect(builder.locator('[data-cell]')).toHaveCount(3);
  await expect(builder.getByText('2 new', { exact: true })).toBeVisible();

  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();
  await expect.poll(async () => (await added(request, 'tessera-status')).length, { timeout: 15_000 }).toBe(1);
  await expect.poll(async () => (await added(request, 'tessera-stat')).length).toBe(1);
  const [led] = await added(request, 'tessera-status');
  const [stat] = await added(request, 'tessera-stat');
  expect([led.tag, led.label, led.style]).toEqual(['TB/Run', 'Run', 'led']);
  expect([stat.tag, stat.label]).toEqual(['TB/Level', 'Level']);

  // on the dashboard they show the tag, and the LED follows it (no wire)
  const dash = await context.newPage();
  await dash.goto('/tessera/#/tags-builder');
  const ledCell = dash.locator(`[data-cell="${led.id}"]`);
  await expect(ledCell.getByText('On', { exact: true })).toBeVisible();
  await expect(dash.locator(`[data-cell="${stat.id}"]`)).toContainText('62.5');
  await inject(request, 'e2e_tb_off');
  await expect(ledCell.getByText('Off', { exact: true })).toBeVisible();
  await inject(request, 'e2e_tb_on');
  await expect(ledCell.getByText('On', { exact: true })).toBeVisible();
  expect(problems).toEqual([]);
});

test('the inspector has a Tag picker over the known tags, and free text stays allowed', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  await inject(request, 'e2e_tb_on');
  const builder = await openBuilder(editor, context, problems);
  await builder.getByRole('button', { name: /^Move Existing/ }).click();
  const inspector = builder.getByRole('complementary', { name: 'Properties' });
  const tag = inspector.getByLabel('Tag', { exact: true });
  await expect(tag).toHaveValue('');
  await tag.focus(); // the list opens without typing
  const list = builder.getByRole('listbox', { name: 'Tag: suggestions' });
  const option = (name) => list.getByRole('option', { name, exact: false });
  await expect(list).toBeVisible(); // which 50 come first depends on the tags other specs left in the shared table
  await tag.fill('tb/lev'); // narrowing asks again: the picker is not limited to the first page
  await expect(option('TB/Run')).toHaveCount(0);
  await expect(option('TB/Level')).toHaveCount(1);

  await tag.fill('Later/Free'); // not a known tag: allowed
  await expect(builder.getByText('1 changed')).toBeVisible();
  await tag.fill('TB/Level');
  await tag.blur();
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();
  await expect
    .poll(async () => (await flows(request)).find((n) => n.id === 'e2e_tb_stat').tag, { timeout: 15_000 })
    .toBe('TB/Level');

  const dash = await context.newPage();
  await dash.goto('/tessera/#/tags-builder');
  await expect(dash.locator('[data-cell="e2e_tb_stat"]')).toContainText('62.5');
  expect(problems).toEqual([]);
});

async function openPicker(builder) {
  await builder.getByRole('button', { name: /^Move Existing/ }).click();
  const tag = builder.getByRole('complementary', { name: 'Properties' }).getByLabel('Tag', { exact: true });
  await tag.focus();
  return { tag, list: builder.getByRole('listbox', { name: 'Tag: suggestions' }) };
}

test('the Tag picker opens on focus with 50 tags, loads 50 more at the bottom, filters on typing and a pick is saved', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  await inject(request, 'e2e_tb_big'); // 120 tags BG/T001…BG/T120, on top of the other specs' tags
  const builder = await openBuilder(editor, context, problems);
  const { tag, list } = await openPicker(builder);
  const items = list.getByRole('option');
  await expect(items).toHaveCount(50);
  await list.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(items).toHaveCount(100);
  await tag.fill('bg/t07'); // T070…T079: typing filters and starts again from the top
  await expect(items).toHaveCount(10);
  await expect(items.first()).toContainText('BG/T070');
  await expect(items.first()).toContainText('number · good');
  await items.filter({ hasText: 'BG/T073' }).click();
  await expect(tag).toHaveValue('BG/T073');
  await expect(list).toHaveCount(0);
  await expect(builder.getByText('1 changed')).toBeVisible();
  await tag.blur();
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();
  await expect
    .poll(async () => (await flows(request)).find((n) => n.id === 'e2e_tb_stat').tag, { timeout: 15_000 })
    .toBe('BG/T073');
  expect(problems).toEqual([]);
});

test('the Tag picker by keyboard: arrows move, Enter picks, Escape closes the list and keeps the text', async ({
  page: editor,
  context,
  request,
}) => {
  await inject(request, 'e2e_tb_big');
  const builder = await openBuilder(editor, context, []);
  const { tag, list } = await openPicker(builder);
  const items = list.getByRole('option');
  await expect(items).toHaveCount(50);
  await tag.press('ArrowDown');
  await tag.press('ArrowDown');
  await expect(items.nth(1)).toHaveAttribute('aria-selected', 'true');
  const second = (await items.nth(1).locator('.n').textContent()).trim();
  await tag.press('Enter');
  await expect(tag).toHaveValue(second);
  await expect(list).toHaveCount(0);
  await tag.fill('Free/Text');
  await tag.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(tag).toHaveValue('Free/Text');
  await expect(builder.getByRole('complementary', { name: 'Properties' })).toBeVisible(); // Escape did not close anything else
  await tag.click(); // a click opens it again, from the first page
  await expect(items).toHaveCount(50);
  // the last row is reachable by keys and loads the next page
  for (let i = 0; i < 50; i++) await tag.press('ArrowDown');
  await expect(items).toHaveCount(100);
});

test('the Tag picker leaves no list behind: not on a new selection, not on scrolling or resizing', async ({
  page: editor,
  context,
  request,
}) => {
  await inject(request, 'e2e_tb_big');
  const builder = await openBuilder(editor, context, []);
  const { tag, list } = await openPicker(builder);
  await expect(list.getByRole('option')).toHaveCount(50);
  await list.evaluate((el) => el.scrollTo(0, 100)); // its own scrolling is fine
  await expect(list).toBeVisible();
  // the inspector scrolls: the list does not follow the field, it closes
  await tag.evaluate((el) => {
    let p = el.parentElement;
    while (p && p.scrollHeight <= p.clientHeight) p = p.parentElement;
    p.scrollTop = p.scrollHeight;
  });
  await expect(list).toHaveCount(0);
  await tag.click(); // it opens again
  await expect(list.getByRole('option')).toHaveCount(50);
  const size = builder.viewportSize();
  await builder.setViewportSize({ width: size.width - 40, height: size.height });
  await expect(list).toHaveCount(0);
  await builder.setViewportSize(size);
  // another selection (here: nothing, clicking the empty page): no list in the DOM
  await tag.click();
  await expect(list.getByRole('option')).toHaveCount(50);
  await builder.mouse.click(700, 600); // empty canvas below the board
  await expect(list).toHaveCount(0);
  await expect(builder.getByRole('listbox')).toHaveCount(0);
});

test('Enter on a tag adds its widget, bound to it (#97)', async ({ page: editor, context, request }) => {
  await inject(request, 'e2e_tb_on');
  const builder = await openBuilder(editor, context, []);
  const cells = builder.locator('[data-cell]');
  const before = await cells.count();
  await builder.getByRole('button', { name: 'Add tag TB/Level' }).focus();
  await builder.keyboard.press('Enter');
  await expect(cells).toHaveCount(before + 1);
  await expect(
    builder.getByRole('complementary', { name: 'Properties' }).getByLabel('Tag', { exact: true }),
  ).toHaveValue('TB/Level');
});

for (const theme of ['dark', 'light']) {
  test(`${theme}: the Tags tab reads well`, async ({ page: editor, context, request }, testInfo) => {
    await inject(request, 'e2e_tb_on');
    const builder = await openBuilder(editor, context, [], theme);
    const palette = builder.getByRole('complementary', { name: 'Components' });
    await expect(palette.getByRole('button', { name: 'Add tag TB/Run' })).toContainText('true');
    // text and background are different colours in the panel: tokens, not fixed values
    const [fg, bg] = await palette.getByRole('button', { name: 'Add tag TB/Run' }).evaluate((el) => {
      const s = getComputedStyle(el);
      return [getComputedStyle(el.querySelector('.tag')).color, s.backgroundColor];
    });
    expect(fg).not.toBe(bg);
    await testInfo.attach(`tags-${theme}.png`, { body: await palette.screenshot(), contentType: 'image/png' });
  });

  test(`${theme}: the Tag picker list reads well`, async ({ page: editor, context, request }) => {
    await inject(request, 'e2e_tb_on');
    const builder = await openBuilder(editor, context, [], theme);
    const { list } = await openPicker(builder);
    const row = list.getByRole('option').first();
    await expect(row).toBeVisible();
    const [fg, bg] = await row.evaluate((el) => [
      getComputedStyle(el).color,
      getComputedStyle(el.parentElement).backgroundColor,
    ]);
    expect(fg).not.toBe(bg); // tokens: text and panel differ in both themes
  });
}
