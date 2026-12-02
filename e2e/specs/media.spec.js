// #108 (S4, S5): the media library in the builder. From the editor, open the builder of the "Media" page
// (e2e/fixtures/media.flow.json: one image widget with no source), open the library from the image field, upload a
// PNG (file picker) and a malicious SVG (drag & drop), see the thumbnails, pick one, Apply & deploy and find the
// picture on the dashboard. Then rename and delete in the dialog, and see a refused type reported. Both windows must
// stay free of console errors: the admin calls cross the editor bridge.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, flows, useFlow, watchErrors } = require('../helpers');

const PAGE_ID = 'e2e_media_page';
const WIDGET = 'e2e_media_img';
const PNG_NAME = 'My-logo-v2.png'; // `My logo.v2.PNG` as a dropped file is called
const SVG_NAME = 'evil.svg';

// A real 2×2 PNG (the store checks the content, not just the name).
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGM4EWBzIsCGIeBERcCJCgAnqgXJK0OYtgAAAABJRU5ErkJggg==',
  'base64',
);
// S3: stored SVGs are sanitised (the script and the handler never reach the disk).
const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" onload="alert(1)">' +
    '<script>alert(2)</script><rect width="8" height="8" fill="red"/></svg>',
);

const image = (files) => files.find((n) => n.id === WIDGET);

useFlow(test);

test('media library: upload by picker and drop, pick, Apply & deploy, rename, delete, refused type', async ({
  page: editor,
  context,
  request,
}) => {
  test.setTimeout(180_000);
  const problems = [];
  const watch = watchErrors(problems);
  watch(editor, 'editor');

  // --- open the builder of the Media page from the editor sidebar
  await openTesseraSidebar(editor);
  const row = editor.locator(`.tessera-page[data-id="${PAGE_ID}"]`);
  await expect(row).toContainText('/media-library · 1 widget');
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    row.getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  watch(builder, 'builder');
  await expect(builder).toHaveURL(/\?edit=1#\/media-library$/);
  await expect(builder.getByText('No changes')).toBeVisible(); // the editor answered `hello`

  // --- the image widget: its source is an image field with a button that opens the library
  await builder.locator(`[data-cell="${WIDGET}"]`).click();
  const src = builder.getByRole('textbox', { name: 'Image' });
  await expect(src).toHaveValue('');
  await builder.getByRole('button', { name: 'Choose Image from the media library' }).click();
  const dialog = builder.getByRole('dialog', { name: 'Media library' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('No images yet. Drop a picture here or upload one.')).toBeVisible();

  // --- upload a PNG with the file picker: a name the store refuses is turned into one it takes
  await dialog
    .locator('input[type=file]')
    .setInputFiles({ name: 'My logo.v2.PNG', mimeType: 'image/png', buffer: PNG });
  const png = dialog.getByRole('button', { name: `Use ${PNG_NAME}` });
  await expect(png).toBeVisible();
  await expect(dialog.getByRole('img', { name: PNG_NAME })).toBeVisible();
  // the thumbnail comes from the dashboard's own /<path>/media/ (S5: nothing external)
  await expect
    .poll(() => dialog.getByRole('img', { name: PNG_NAME }).evaluate((el) => el.naturalWidth))
    .toBeGreaterThan(0);

  // --- drop a malicious SVG on the library
  await builder.evaluate((svg) => {
    const bytes = Uint8Array.from(atob(svg), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'evil.svg', { type: 'image/svg+xml' }));
    const zone = document.querySelector('[role="dialog"] [aria-label="Drop images here"]');
    zone.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, SVG.toString('base64'));
  await expect(dialog.getByRole('button', { name: `Use ${SVG_NAME}` })).toBeVisible();
  // S3 through the whole path: what the dashboard serves has no script and no on* handler
  const stored = await (await request.get(`/tessera/media/${SVG_NAME}`)).text();
  expect(stored).toContain('<rect');
  expect(stored).not.toMatch(/script|onload/i);

  // --- a same-origin window that only took the builder's window name is not a builder: its media call is refused
  // (the name fallback exists to reopen a builder after a reload, not to authenticate the admin API)
  await editor.evaluate(() => {
    const f = document.createElement('iframe');
    f.id = 'e2e-forged-builder';
    f.name = 'tessera-layout'; // the one thing the editor's name fallback looks at
    f.src = '/tessera/icons/index.json'; // a document of this origin, like any window the editor serves
    f.style.display = 'none';
    document.body.appendChild(f);
  });
  let forged;
  for (let i = 0; i < 40 && !forged; i++) {
    forged = editor.frames().find((fr) => fr !== editor.mainFrame() && fr.name() === 'tessera-layout');
    if (!forged) await editor.waitForTimeout(50);
  }
  expect(forged, 'the forged window').toBeTruthy();
  await expect.poll(() => forged.url(), { timeout: 10_000 }).toContain('icons/index.json');
  const refused = await forged.evaluate(
    (name) =>
      new Promise((resolve) => {
        addEventListener('message', (e) => resolve(e.data));
        parent.postMessage({ source: 'tessera', type: 'media', id: 7, op: 'delete', name }, location.origin);
        setTimeout(() => resolve('no answer'), 5000);
      }),
    PNG_NAME,
  );
  await editor.evaluate(() => document.getElementById('e2e-forged-builder')?.remove());
  expect(refused).toMatchObject({ type: 'media', ok: false, status: 403 });
  expect((await request.get(`/tessera/media/${PNG_NAME}`)).status(), 'the file is still there').toBe(200);
  await expect(png).toBeVisible();

  // --- pick the PNG: the field holds its URL relative to the dashboard, the dialog closes
  await png.click();
  await expect(dialog).toHaveCount(0);
  await expect(src).toHaveValue(`media/${PNG_NAME}`);

  // --- Apply & deploy, then the dashboard shows the picture
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect
    .poll(async () => (await image(await flows(request)))?.src, { timeout: 15_000 })
    .toBe(`media/${PNG_NAME}`);
  const dash = await context.newPage();
  watch(dash, 'dashboard');
  await dash.setViewportSize({ width: 1280, height: 800 });
  await dash.goto('/tessera/#/media-library');
  const shown = dash.locator(`[data-cell="${WIDGET}"] img`);
  await expect(shown).toHaveAttribute('alt', 'Floor plan');
  await expect.poll(() => shown.evaluate((el) => el.naturalWidth)).toBeGreaterThan(0);
  expect(await shown.evaluate((el) => new URL(el.src).pathname)).toBe(`/tessera/media/${PNG_NAME}`);
  await dash.close();

  // --- reopen the library (Apply cleared the selection): rename the SVG, then delete it
  await builder.locator(`[data-cell="${WIDGET}"]`).click();
  await expect(src).toHaveValue(`media/${PNG_NAME}`);
  await builder.getByRole('button', { name: 'Choose Image from the media library' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: `Rename ${SVG_NAME}` }).click();
  await dialog.getByRole('textbox', { name: `New name of ${SVG_NAME}` }).fill('E2e plan');
  await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Use E2e-plan.svg' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: `Use ${SVG_NAME}` })).toHaveCount(0);

  await dialog.getByRole('button', { name: 'Delete E2e-plan.svg' }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Use E2e-plan.svg' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: `Use ${PNG_NAME}` })).toBeVisible();
  const names = (await (await request.get('/tessera/media')).json()).map((e) => e.name);
  expect(names).toContain(PNG_NAME);
  expect(names).not.toContain('E2e-plan.svg');

  // --- the same name again: the dialog offers the next free one (and the retried upload keeps its bytes)
  await dialog
    .locator('input[type=file]')
    .setInputFiles({ name: 'My logo.v2.PNG', mimeType: 'image/png', buffer: PNG });
  await expect(dialog.getByRole('alert')).toContainText('already exists');
  await dialog.getByRole('button', { name: 'Upload as “My-logo-v2-2.png”' }).click();
  await expect(dialog.getByRole('button', { name: 'Use My-logo-v2-2.png' })).toBeVisible();

  // --- a type the store takes, with bytes it does not: the server's error is shown in the dialog
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'broken.png',
    mimeType: 'image/png',
    buffer: Buffer.from('this is not a picture'),
  });
  await expect(dialog.getByRole('alert')).toContainText('unsupported media type');
  // --- and a type nobody accepts is refused before any request
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('hello'),
  });
  await expect(dialog.getByRole('alert')).toContainText('Only PNG, JPEG, WebP, GIF or SVG');

  // --- Escape closes the dialog and the builder keeps working (focus back on the field's button)
  await builder.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(builder.getByRole('button', { name: 'Choose Image from the media library' })).toBeFocused();

  // the refused uploads are on purpose: Chromium logs the 415 and the 409 the editor's fetch got, nothing else may be
  expect(problems.filter((p) => !/\b(409|415) \(/.test(p))).toEqual([]);
});

test.afterAll(async ({ request }) => {
  // the shared Node-RED keeps the media folder: leave it as found
  for (const name of [SVG_NAME, 'E2e-plan.svg', PNG_NAME, 'My-logo-v2-2.png'])
    await request.post(`/tessera/media/${name}/delete`);
});
