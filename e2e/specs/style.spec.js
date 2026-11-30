// #103 copy / paste style: Ctrl+Alt+C on a styled button, Ctrl+Alt+V on a plain button, a text widget and a
// gauge (e2e/fixtures/style.flow.json, page "Style"). Each takes only the style keys its type has (the text
// gets color and size, the gauge nothing), data stays (payload, label), undo/redo cover the paste as one
// step, and Apply & deploy writes it to the nodes.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar } = require('../helpers');

const PAGE_ID = 'e2e_style_page';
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

test('builder: copy style, paste on other widgets, undo/redo, Apply & deploy', async ({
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
  await expect(row).toContainText('/style · 4 widgets');
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    row.getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  watch(builder, 'builder');
  await expect(builder).toHaveURL(/\?edit=1#\/style$/);
  const cell = (id) => builder.locator(`[data-cell="e2e_style_${id}"]`);
  await expect(builder.locator('[data-cell]')).toHaveCount(4);

  // --- copy the style of the styled button, paste it on the other three
  await cell('src').click();
  await builder.keyboard.press('Control+Alt+c');
  await cell('btn').click();
  await cell('text').click({ modifiers: ['Shift'] });
  await cell('gauge').click({ modifiers: ['Shift'] });
  await expect(builder.getByText('3 selected')).toBeVisible();
  await builder.keyboard.press('Control+Alt+v');
  await expect(builder.getByText('2 changed')).toBeVisible(); // the gauge has none of those keys
  // undo is one step, redo brings the paste back
  await builder.keyboard.press('Control+z');
  await expect(builder.getByText('No changes')).toBeVisible();
  await builder.keyboard.press('Control+Shift+z');
  await expect(builder.getByText('2 changed')).toBeVisible();

  // --- Apply & deploy
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();
  const node = async (id) => (await flows(request)).find((n) => n.id === `e2e_style_${id}`);
  await expect.poll(async () => (await node('btn')).variant, { timeout: 15_000 }).toBe('soft');

  const btn = await node('btn');
  expect([btn.variant, btn.color, btn.size, btn.fullWidth, btn.uiIcon]).toEqual([
    'soft',
    'danger',
    'lg',
    false,
    'play',
  ]);
  expect([btn.label, btn.payload, btn.topic]).toEqual(['Plain', 'keep', '']); // data stays
  const text = await node('text');
  expect([text.color, text.size, text.align, text.label]).toEqual(['danger', 'lg', 'left', 'Text']);
  const gauge = await node('gauge');
  expect([gauge.decimals, gauge.unit, gauge.label]).toEqual([1, 'W', 'Gauge']);
  const src = await node('src');
  expect([src.variant, src.color, src.size]).toEqual(['soft', 'danger', 'lg']); // the source is untouched

  expect(problems).toEqual([]);
});
