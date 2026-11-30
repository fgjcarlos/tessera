// #100 inline editing: double-click (or Enter on the selected widget) edits a title, a text or a caption in place
// (e2e/fixtures/inline.flow.json, page "Inline": a button, a text and a stat). Enter / blur saves through the
// inspector's path, Esc cancels, one undo step (and redo), plain text only, shortcuts don't leak out of the editor,
// Apply & deploy writes the node config. A second test checks the phone width in the light theme.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, settledBox } = require('../helpers');

const PAGE_ID = 'e2e_inline_page';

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

async function openBuilder(editor, context, problems, pageId = PAGE_ID, path = 'inline', widgets = 3) {
  const watch = (p, where) => {
    p.on('console', (m) => m.type() === 'error' && problems.push(`${where} console: ${m.text()}`));
    p.on('pageerror', (e) => problems.push(`${where} pageerror: ${e.message}`));
  };
  watch(editor, 'editor');
  await openTesseraSidebar(editor);
  const row = editor.locator(`.tessera-page[data-id="${pageId}"]`);
  await expect(row).toContainText(`/${path} · ${widgets} widget`);
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    row.getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  watch(builder, 'builder');
  await expect(builder).toHaveURL(new RegExp(`\\?edit=1#/${path}$`));
  await expect(builder.locator('[data-cell]')).toHaveCount(widgets);
  return builder;
}

test.describe('desktop', () => {
  test.use({ viewport: { width: 1600, height: 900 } });

  test('builder: double-click or Enter edits in place, Esc cancels, undo/redo, Apply & deploy', async ({
    page: editor,
    context,
    request,
  }) => {
    const problems = [];
    const builder = await openBuilder(editor, context, problems);
    const cell = (id) => builder.locator(`[data-cell="e2e_inline_${id}"]`);
    const editorOf = (id) => cell(id).getByRole('textbox');
    const title = (id) => cell(id).locator('[data-inline="label"]');

    // --- double-click on a title: the editor opens over it with the text selected; Enter saves
    await title('stat').dblclick({ force: true }); // the move layer covers it: the pointer lands there
    await expect(editorOf('stat')).toBeFocused();
    await expect(editorOf('stat')).toHaveText('Flow');
    expect(await editorOf('stat').evaluate((e) => getComputedStyle(e).outlineStyle)).toBe('solid');
    await builder.keyboard.type('Rate');
    await builder.keyboard.press('Enter');
    await expect(editorOf('stat')).toHaveCount(0);
    await expect(title('stat')).toHaveText('Rate');
    await expect(builder.getByText('1 changed')).toBeVisible();

    // --- Esc cancels and restores; it neither clears the selection nor counts as a change
    await cell('btn').click();
    await builder.keyboard.press('Enter'); // Enter on the selected widget: its first inline key
    await expect(editorOf('btn')).toHaveText('Start');
    await builder.keyboard.type('Nope');
    await builder.keyboard.press('Escape');
    await expect(editorOf('btn')).toHaveCount(0);
    await expect(cell('btn').locator('[data-inline="label"]')).toHaveText('Start');
    await expect(builder.getByText('1 changed')).toBeVisible();
    await expect(builder.locator('.edit-overlay.selected')).toHaveCount(1);

    // --- the toolbar's shortcuts don't reach the caret: Backspace edits the text, doesn't delete the widget
    await builder.keyboard.press('Enter');
    await builder.keyboard.press('Backspace'); // the text was selected: now empty
    await builder.keyboard.press('Delete');
    await builder.keyboard.press('ArrowLeft');
    await expect(builder.getByRole('dialog')).toHaveCount(0);
    await expect(builder.locator('[data-cell]')).toHaveCount(3);
    // an empty caption is not saved: the button keeps it
    await builder.keyboard.press('Enter');
    await expect(cell('btn').locator('[data-inline="label"]')).toHaveText('Start');
    await expect(builder.getByText('1 changed')).toBeVisible();

    // --- plain text only: a rich paste becomes one line of text, Enter in the text saves
    await cell('btn').click();
    await builder.keyboard.press('Enter');
    await editorOf('btn').evaluate((el) => {
      const data = new DataTransfer();
      data.setData('text/plain', 'Run\n<b>now</b>');
      data.setData('text/html', '<b>bold</b>');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(editorOf('btn')).toHaveText('Run <b>now</b>');
    expect(await editorOf('btn').evaluate((el) => el.children.length)).toBe(0);
    await builder.keyboard.press('Control+a');
    await builder.keyboard.type('Run');
    await builder.keyboard.press('Enter');
    await expect(cell('btn').locator('[data-inline="label"]')).toHaveText('Run');
    await expect(builder.getByText('2 changed')).toBeVisible();

    // --- the text of a Text widget (its `format`), saved by blur (a click elsewhere)
    await cell('text').locator('[data-inline="format"]').dblclick({ force: true });
    await expect(editorOf('text')).toHaveText('RUN');
    await builder.keyboard.type('STOP');
    await builder
      .locator('.board')
      .first()
      .click({ position: { x: 5, y: 5 } });
    await expect(editorOf('text')).toHaveCount(0);
    await expect(cell('text').locator('[data-inline="format"]')).toHaveText('STOP');
    await expect(builder.getByText('3 changed')).toBeVisible();

    // --- one undo step per edit, and redo brings each back
    await builder.keyboard.press('Control+z');
    await expect(cell('text').locator('[data-inline="format"]')).toHaveText('RUN');
    await builder.keyboard.press('Control+z');
    await expect(cell('btn').locator('[data-inline="label"]')).toHaveText('Start');
    await builder.keyboard.press('Control+z');
    await expect(title('stat')).toHaveText('Flow');
    await expect(builder.getByText('No changes')).toBeVisible();
    await builder.keyboard.press('Control+Shift+z');
    await expect(title('stat')).toHaveText('Rate');
    await builder.keyboard.press('Control+Shift+z');
    await builder.keyboard.press('Control+Shift+z');
    await expect(cell('btn').locator('[data-inline="label"]')).toHaveText('Run');
    await expect(cell('text').locator('[data-inline="format"]')).toHaveText('STOP');
    await expect(builder.getByText('3 changed')).toBeVisible();

    // --- Apply & deploy
    await builder.getByRole('button', { name: 'Apply & deploy' }).click();
    await expect(builder.getByText('Applied and deploying…')).toBeVisible();
    const node = async (id) => (await flows(request)).find((n) => n.id === `e2e_inline_${id}`);
    await expect.poll(async () => (await node('stat')).label, { timeout: 15_000 }).toBe('Rate');
    const btn = await node('btn');
    expect([btn.label, btn.payload]).toEqual(['Run', 'go']);
    const text = await node('text');
    expect([text.format, text.label]).toEqual(['STOP', 'Status']);
    const stat = await node('stat');
    expect([stat.label, stat.unit]).toEqual(['Rate', 'l/s']);

    expect(problems).toEqual([]);
  });
});

test.describe('phone, light theme', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('builder: the editor fits the tile and shows its outline', async ({ page: editor, context }) => {
    await context.addInitScript(() => localStorage.setItem('tessera.theme', 'light'));
    const problems = [];
    const builder = await openBuilder(editor, context, problems);
    await expect(builder.locator('html')).toHaveAttribute('data-theme', 'light');
    const cell = builder.locator('[data-cell="e2e_inline_btn"]');
    const box = await settledBox(cell, { expect });

    const before = await cell.locator('[data-inline="label"]').textContent(); // the desktop test deploys its edits
    await cell.locator('[data-inline="label"]').dblclick({ force: true });
    const input = cell.getByRole('textbox');
    await expect(input).toBeFocused();
    const at = await settledBox(input, { expect });
    expect(at.x).toBeGreaterThanOrEqual(box.x - 1);
    expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width + 1);
    expect(at.y).toBeGreaterThanOrEqual(box.y - 1);
    expect(at.y + at.height).toBeLessThanOrEqual(box.y + box.height + 1);
    // the outline is the accent token, not a hard-coded color
    const [outline, accent] = await input.evaluate((el) => {
      const probe = document.createElement('i');
      probe.style.color = 'var(--accent)';
      document.body.append(probe);
      const accent = getComputedStyle(probe).color;
      probe.remove();
      return [getComputedStyle(el).outlineColor, accent];
    });
    expect(outline).toBe(accent);

    await builder.keyboard.type('Go');
    await builder.keyboard.press('Enter');
    await expect(cell.locator('[data-inline="label"]')).toHaveText('Go');
    await builder.keyboard.press('Control+z');
    await expect(cell.locator('[data-inline="label"]')).toHaveText(before);
    expect(problems).toEqual([]);
  });
});

test.describe('extension widget', () => {
  test.use({ viewport: { width: 1600, height: 900 } });

  // example-knob lists `inline: ['label']` in its catalog entry: its title edits in place like a built-in one
  test('builder: an extension widget that opts in edits its title in place, Apply & deploy', async ({
    page: editor,
    context,
    request,
  }) => {
    const problems = [];
    const builder = await openBuilder(editor, context, problems, 'e2e_page_knob', 'knob', 1);
    const cell = builder.locator('[data-cell="e2e_knob"]');
    const title = cell.locator('[data-inline="label"]');
    await expect(title).toHaveText('Setpoint');
    await title.dblclick({ force: true });
    await expect(cell.getByRole('textbox')).toBeFocused();
    await builder.keyboard.type('Target');
    await builder.keyboard.press('Enter');
    await expect(title).toHaveText('Target');
    await expect(builder.getByText('1 changed')).toBeVisible();
    await builder.getByRole('button', { name: 'Apply & deploy' }).click();
    await expect(builder.getByText('Applied and deploying…')).toBeVisible();
    await expect
      .poll(async () => (await flows(request)).find((n) => n.id === 'e2e_knob').label, { timeout: 15_000 })
      .toBe('Target');
    expect(problems).toEqual([]);
  });
});
