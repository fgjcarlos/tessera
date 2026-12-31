// #115: an SVG of the media library (e2e/fixtures/e2e-pid.svg, put in the library by global-setup, sanitised like an upload)
// is an `image` item of a synoptic whose elements are bound by id. Flow: e2e/fixtures/synoptic-svg.flow.json.
//  - the dashboard: the file is drawn inline (its script and handler are gone), a tag change recolours, clips, rotates and
//    re-texts its elements and shows a hidden layer; two images of the same file do not share ids; a click or Enter on an
//    element with a command reaches the flow as { item, part, action, value } (an element without one does nothing);
//  - the synoptic editor: "Add image" picks from the library, the list of elements highlights one on the canvas, it is
//    bound with the same panel as a symbol, and Apply stores `parts`.
// The spec uploads the SVG to the media library through the admin API (the way the builder does, so it is sanitised) before
// its tests and deletes it after them: the media specs expect an empty library. The runtime reads the ids of the file when
// the flow is deployed, so useFlow's deploy before each test is what makes the parts of the fixture count.
// It sends through inject nodes and restores the flow (useFlow) after each test.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, flows, useFlow, watchErrors } = require('../helpers');

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const outputs = async (request) => (await request.get('/e2e/svg-out')).json();
test.use({ viewport: { width: 1600, height: 900 } });
const FILE = 'e2e-pid.svg';
test.beforeAll(async ({ request }) => {
  const body = fs.readFileSync(path.join(__dirname, '..', 'fixtures', FILE));
  const res = await request.post(`/tessera/media/${FILE}`, { data: body });
  expect(res.status(), 'the SVG goes into the library').toBe(201);
});
test.afterAll(async ({ request }) => {
  await request.post(`/tessera/media/${FILE}/delete`); // before useFlow's restore, which is declared next
});
useFlow(test, { each: true });

const cell = (page) => page.locator('[data-cell="e2e_svg"]');
// an element of an image, found by the id the file gives it (ids are scoped per image: sv<n>-<id>)
const parts = (page, id) => cell(page).locator(`g.sp [id$="-${id}"]`);

test.describe('dashboard', () => {
  test.beforeEach(async ({ page, request }) => {
    await inject(request, 'e2e_svg_reset');
    await inject(request, 'e2e_svg_on'); // Fill 95, Open true, Angle 45, Alarm true, Other 0
    await page.goto('/tessera/#/svg-import');
    await expect(parts(page, 'tank-body')).toHaveCount(2); // the two images, drawn inline
  });

  test('a tag change recolours, clips, rotates and re-texts the elements; a layer hidden in the file is shown by a tag', async ({
    page,
    request,
  }) => {
    const body = parts(page, 'tank-body').first();
    const disc = parts(page, 'valve-disc').first();
    await expect(body).toHaveAttribute('style', /--sp-fill:\s*var\(--alarm\)/); // 95 ≥ 90
    await expect(parts(page, 'tank-level').first()).toHaveAttribute('style', /--sp-lv:\s*0\.95/);
    await expect(parts(page, 'tank-level').first()).toHaveCSS('clip-path', /inset\(/);
    await expect(parts(page, 'reading').first()).toHaveText('95%');
    await expect(disc).toHaveAttribute('style', /rotate:\s*45deg/);
    await expect(disc).toHaveAttribute('style', /--sp-fill:\s*var\(--ok\)/);
    await expect(parts(page, 'alarm-layer').first()).toHaveCSS('display', 'inline'); // `display:none` in the file
    const loud = await body.evaluate((el) => getComputedStyle(el).fill);

    await inject(request, 'e2e_svg_off'); // Fill 20, Open false, Angle 0, Alarm false, Other 1
    await expect(body).toHaveAttribute('style', /--sp-fill:\s*var\(--ok\)/);
    expect(await body.evaluate((el) => getComputedStyle(el).fill)).not.toBe(loud); // the colour really changed
    await expect(parts(page, 'tank-level').first()).toHaveAttribute('style', /--sp-lv:\s*0\.2/);
    await expect(parts(page, 'reading').first()).toHaveText('20%');
    await expect(disc).toHaveAttribute('style', /--sp-fill:\s*var\(--muted\)/);
    await expect(parts(page, 'alarm-layer').first()).toHaveCSS('display', 'none');
  });

  test('#478: an element whose command needs a role is dimmed and says which one instead of sending', async ({
    page,
    request,
  }) => {
    const before = (await outputs(request)).length;
    const disc = parts(page, 'reading').nth(1);
    await expect(disc).toHaveAttribute('aria-disabled', 'true');
    await expect(disc).toHaveAttribute('aria-label', 'reading. You need the role supervisor');
    await expect(disc).toHaveCSS('opacity', '0.45');
    await disc.focus();
    await page.keyboard.press('Enter');
    await expect(cell(page).getByRole('alertdialog')).toContainText('You need the role supervisor');
    await page.keyboard.press('Enter');
    await expect(cell(page).getByRole('alertdialog')).toHaveCount(0);
    expect((await outputs(request)).length).toBe(before);
  });

  test('two images of one file do not share ids and are bound independently', async ({ page, request }) => {
    const ids = await parts(page, 'tank-body').evaluateAll((els) => els.map((e) => e.id));
    expect(new Set(ids).size).toBe(2);
    const [first, second] = [parts(page, 'tank-body').nth(0), parts(page, 'tank-body').nth(1)];
    await expect(first).toHaveAttribute('style', /--sp-fill:\s*var\(--alarm\)/);
    await expect(second).not.toHaveAttribute('style', /--sp-fill:\s*var\(--warn\)/); // Other is 0: its rule does not apply
    await inject(request, 'e2e_svg_off'); // Other 1
    await expect(second).toHaveAttribute('style', /--sp-fill:\s*var\(--warn\)/);
    await expect(first).toHaveAttribute('style', /--sp-fill:\s*var\(--ok\)/);
    // a gradient the file defines is still referenced by its own scoped id
    const fill = await first.getAttribute('fill');
    expect(fill).toMatch(/^url\(#sv\d+-shade\)$/);
    await expect(page.locator(`g.sp [id="${fill.slice(5, -1)}"]`)).toHaveCount(1);
  });

  test('the file is inlined sanitised: no script, no handler, nothing of the dashboard styles it', async ({ page }) => {
    const svg = cell(page).locator('g.sp').first();
    await expect(svg.locator('script')).toHaveCount(0);
    expect(await svg.evaluate((g) => g.innerHTML)).not.toMatch(/alert|onclick|inkscape|data-part/);
  });

  test('a click on an element with a command sends { item, part, action, value } with the browser; one without sends nothing', async ({
    page,
    request,
  }) => {
    const disc = parts(page, 'valve-disc').first();
    await expect(disc).toHaveAttribute('role', 'button');
    await expect(parts(page, 'tank-level').first()).not.toHaveAttribute('role', 'button');
    await parts(page, 'tank-level').first().click(); // no command
    await disc.click();
    await expect.poll(async () => (await outputs(request)).length).toBe(1);
    const [out] = await outputs(request);
    expect(out.payload).toEqual({ item: 'pid', part: 'valve-disc', action: 'set', value: 'open' });
    expect(out.topic).toBe('svg');
    expect(out.client).toBeTruthy();
    // the keyboard works too, and the other image's copy of the same element is its own (no command there)
    await disc.focus();
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await outputs(request)).length).toBe(2);
    await parts(page, 'valve-disc').nth(1).click(); // the second image's copy has no command
    expect(await outputs(request)).toHaveLength(2);
  });

  test('a command for an element that is not in the stored diagram is refused by the runtime', async ({
    page,
    request,
  }) => {
    // the browser may name anything: only what the stored diagram says is sent
    const sent = await page.evaluate(
      () =>
        new Promise((done) => {
          const ws = new WebSocket(`${location.origin.replace('http', 'ws')}/tessera/ws`);
          ws.onopen = () => {
            for (const item of ['pid/ghost', 'pid/tank-body', 'pid2/valve-disc', 'pid/valve-disc/x', 'nope/valve-disc'])
              ws.send(JSON.stringify({ t: 'event', id: 'e2e_svg', event: 'command', value: { item } }));
            setTimeout(() => (ws.close(), done(true)), 500);
          };
        }),
    );
    expect(sent).toBe(true);
    expect(await outputs(request)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------- the editor
const PAGE_ID = 'e2e_svg_page2';
const NODE_ID = 'e2e_svg_ed';

test('editor: add an image from the library, list the elements, highlight one, bind it like a symbol; Apply stores parts', async ({
  page: editor,
  context,
  request,
}) => {
  test.setTimeout(180_000);
  const problems = [];
  const watch = watchErrors(problems);
  watch(editor, 'editor');
  await inject(request, 'e2e_svg_on');
  const edit = editor.locator(`.tessera-page[data-id="${PAGE_ID}"]`).getByRole('button', { name: 'Edit layout' });
  await expect(async () => {
    await openTesseraSidebar(editor);
    await expect(edit).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  const [builder] = await Promise.all([context.waitForEvent('page'), edit.click()]);
  watch(builder, 'builder');
  await expect(builder.getByText('No changes')).toBeVisible();
  await expect(builder.locator('.skel')).toHaveCount(0);
  await builder
    .locator(`[data-cell="${NODE_ID}"]`)
    .getByRole('button', { name: /^Move / })
    .click();
  await builder.getByRole('button', { name: 'Edit synoptic' }).click();
  const ed = builder.getByRole('dialog', { name: 'Synoptic editor' });
  await expect(ed.locator('[data-item="pid"]')).toBeVisible();

  // S6: "Add image" opens the media library over the editor; the file picked is added as an item (one undo step), selected
  await ed.getByRole('button', { name: 'Add image' }).click();
  const lib = builder.getByRole('dialog', { name: 'Media library' });
  await expect(lib).toBeVisible();
  await lib.getByRole('button', { name: 'Use e2e-pid.svg' }).click();
  await expect(lib).toHaveCount(0);
  await expect(ed).toBeVisible(); // the editor is still there
  await expect(ed.locator('[data-item="e2e-pid"]')).toBeVisible();
  await expect(ed.getByText('1 selected.')).toBeVisible();
  await expect(ed.getByText('2 items · limit 500')).toBeVisible();
  await ed.getByRole('button', { name: 'Undo' }).click();
  await expect(ed.locator('[data-item="e2e-pid"]')).toHaveCount(0);
  await expect(ed.getByText('1 item · limit 500')).toBeVisible();

  // S7: select the image: its elements with an id are listed (no ones for gradients), a click highlights it on the canvas
  const box = await ed.locator('.page').boundingBox();
  await builder.mouse.click(box.x + box.width / 2, box.y + (box.height * 100) / 240);
  await expect(ed.getByText('1 selected.')).toBeVisible();
  const list = ed.getByRole('listbox', { name: 'Elements with an id' });
  expect(await list.locator('.id').allTextContents()).toEqual([
    'tank',
    'tank-body',
    'tank-level',
    'valve',
    'valve-disc',
    'reading',
    'alarm-layer',
    'clicker',
  ]);
  await expect(ed.locator('.sec', { hasText: 'Bindings' })).toBeVisible();
  await list.locator('[data-el="tank-body"]').click();
  await expect(ed.locator('.sp-hl')).toHaveCount(1);
  await expect(ed.locator('.sp-hl')).toHaveAttribute('id', /-tank-body$/);
  await list.locator('[data-el="valve-disc"]').click();
  await expect(ed.locator('.sp-hl')).toHaveAttribute('id', /-valve-disc$/);

  // the panel of the element: the six properties of a part and a command, no Click section
  for (const p of ['fill', 'stroke', 'show', 'text', 'rotate', 'level'])
    await expect(ed.locator(`[data-prop="${p}"]`)).toBeVisible();
  await expect(ed.locator('[data-click]')).toHaveCount(0);

  // bind the fill of the body to a tag the draft alone holds: it has data (95), a rule recolours it on the canvas, live;
  // with no span the first rule starts at that value, ≥ 95 (#390)
  await list.locator('[data-el="tank-body"]').click();
  const fill = ed.getByLabel('Tag of fill');
  await fill.fill('SVG/Fill');
  await fill.press('Tab');
  await ed.getByRole('button', { name: 'Add rule to fill' }).click();
  await ed.getByLabel('Colour of rule 1').selectOption('alarm');
  await expect(ed.locator('g.sp [id$="-tank-body"]')).toHaveAttribute('style', /--sp-fill:\s*var\(--alarm\)/, {
    timeout: 10_000,
  });
  await expect(list.locator('[data-el="tank-body"] .dot')).toBeVisible(); // marked as bound
  expect((await flows(request)).find((n) => n.id === NODE_ID).diagram.items[0].parts).toBeUndefined(); // nothing applied yet

  // the valve gets a command: pulse by default (nothing bound to toggle)
  await list.locator('[data-el="valve-disc"]').click();
  await ed.getByRole('button', { name: 'Add command' }).click();
  await ed.getByLabel('Confirm').fill('Open the valve?');
  await ed.getByLabel('Confirm').press('Tab');

  // one undo step per edit: the confirmation, then the command; redo brings both back
  await ed.getByRole('button', { name: 'Undo' }).click();
  await expect(ed.getByLabel('Confirm')).toHaveValue('');
  await ed.getByRole('button', { name: 'Undo' }).click();
  await expect(ed.getByRole('button', { name: 'Add command' })).toBeVisible();
  await ed.getByRole('button', { name: 'Redo' }).click();
  await ed.getByRole('button', { name: 'Redo' }).click();
  await expect(ed.getByLabel('Confirm')).toHaveValue('Open the valve?');

  // Apply stores them as `parts` of the image
  await ed.getByRole('button', { name: 'Apply' }).click();
  await expect(ed).toHaveCount(0);
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect
    .poll(async () => (await flows(request)).find((n) => n.id === NODE_ID).diagram.items[0].parts, { timeout: 15_000 })
    .toEqual({
      'tank-body': { bind: { fill: { tag: 'SVG/Fill', rules: [{ op: 'ge', v: 95, set: { color: 'alarm' } }] } } },
      'valve-disc': { cmd: { action: 'pulse', value: true, ms: 500, confirm: 'Open the valve?' } },
    });
  expect(problems).toEqual([]);
});
