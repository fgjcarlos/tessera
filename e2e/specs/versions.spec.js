// #109 (S2, S3, D3): the builder's Versions panel. The fixture (e2e/fixtures/versions.flow.json) adds a "Versioned"
// page to the dashboard: a text "Original" and a switch wired to a function. The spec changes it by deploying
// (text renamed, the switch deleted, a widget added), opens the panel from the builder, previews the earlier version
// read-only, names it, sees Restore blocked while the builder holds an unapplied change, restores it and finds the
// dashboard back as it was, the switch recreated without its wire. One Ctrl+Z in the editor undoes the restore.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, flows, useFlow, deployFlows, watchErrors, revert } = require('../helpers');

const PAGE_ID = 'e2e_ver_page';
const APP = 'base';
const versionsOf = async (request) => (await request.get(`/tessera/versions/${APP}`)).json();
const node = (list, id) => list.find((n) => n.id === id);

useFlow(test);

test('versions panel: preview, name, restore, dashboard back, one Ctrl+Z undoes it', async ({
  page: editor,
  context,
  request,
}) => {
  test.setTimeout(180_000);
  const problems = [];
  const watch = watchErrors(problems);
  watch(editor, 'editor');
  const original = await flows(request);

  // --- version 1 is the flow as found (the latest version); then a change is deployed: version 2
  await deployFlows(request, original);
  const latest = async () => (await versionsOf(request))[0];
  await expect
    .poll(async () => {
      const v = await latest();
      const got = v && (await (await request.get(`/tessera/versions/${APP}/${v.id}`)).json());
      return node(got?.nodes ?? [], 'e2e_ver_text')?.label;
    })
    .toBe('Original');
  const v1 = (await latest()).id;
  const changed = original
    .filter((n) => n.id !== 'e2e_ver_switch')
    .map((n) => (n.id === 'e2e_ver_text' ? { ...n, label: 'Changed' } : n))
    .concat({ ...node(original, 'e2e_ver_text'), id: 'e2e_ver_added', label: 'Added', col: 0, row: 3, wires: [] });
  await deployFlows(request, changed);
  await expect.poll(async () => (await latest()).id).not.toBe(v1);
  const versionsBefore = await versionsOf(request);
  expect(versionsBefore[1].id).toBe(v1);

  // --- the builder of that page, from the editor
  await openTesseraSidebar(editor);
  const row = editor.locator(`.tessera-page[data-id="${PAGE_ID}"]`);
  await expect(row).toBeVisible();
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    row.getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  watch(builder, 'builder');
  await expect(builder.getByText('No changes')).toBeVisible();
  await expect(builder.locator('[data-cell="e2e_ver_added"]')).toBeVisible();

  // --- a builder edit that is not applied yet blocks Restore (and says why)
  await builder.locator('[data-cell="e2e_ver_text"]').click();
  await builder.keyboard.press('ArrowRight');
  await expect(builder.getByText(/\d+ changed/)).toBeVisible();
  await builder.getByRole('button', { name: 'Version history' }).click();
  const dialog = builder.getByRole('dialog', { name: 'Version history' });
  await expect(dialog).toBeVisible();
  const items = dialog.locator('li');
  await expect(items).toHaveCount(versionsBefore.length);
  await expect(items.first()).toContainText('Latest');
  await expect(dialog).toContainText(/unapplied changes?/);
  await expect(items.nth(1).getByRole('button', { name: 'Restore' })).toBeDisabled();
  await builder.keyboard.press('Escape'); // the dialog owns Escape: it closes, the selection stays
  await expect(dialog).toBeHidden();
  await revert(builder);
  await expect(builder.getByText('No changes')).toBeVisible();

  // --- preview version 1, read-only
  await builder.getByRole('button', { name: 'Version history' }).click();
  await expect(dialog).toBeVisible();
  await items.nth(1).getByRole('button', { name: 'Preview' }).click();
  await expect(dialog.getByText('Read-only preview')).toBeVisible();
  await dialog.getByLabel('Page of the version').selectOption({ label: 'Versioned' });
  const stage = dialog.locator('[inert]');
  await expect(stage.getByRole('heading', { name: 'Versioned' })).toBeVisible();
  await expect(stage.locator('[data-cell="version:e2e_ver_text"]')).toContainText('Original');
  await expect(stage.locator('[data-cell="version:e2e_ver_switch"]')).toBeVisible();
  await expect(stage.locator('[data-cell="version:e2e_ver_added"]')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Back to the versions' }).click();
  await expect(items.first()).toBeVisible();

  // --- name it (empty would clear it), through the editor bridge
  await items.nth(1).getByRole('button', { name: 'Name' }).click();
  const input = dialog.getByRole('textbox', { name: /^Name of the version of/ });
  await expect(input).toBeFocused();
  await input.fill('before the change');
  await input.press('Enter');
  await expect(items.nth(1)).toContainText('before the change');
  expect((await versionsOf(request))[1]).toMatchObject({ id: v1, name: 'before the change' });

  // --- restore: the confirmation says what it does; Cancel changes nothing
  await items.nth(1).getByRole('button', { name: 'Restore' }).click();
  const confirm = dialog.getByRole('alertdialog', { name: 'Confirm restore' });
  await expect(confirm).toContainText('added since are removed');
  await expect(confirm).toContainText('without wires');
  await expect(confirm).toContainText('Ctrl+Z');
  await expect(confirm).toContainText('deploys');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  expect(node(await flows(request), 'e2e_ver_text').label).toBe('Changed');
  await items.nth(1).getByRole('button', { name: 'Restore' }).click();
  await dialog.getByRole('button', { name: 'Restore and deploy' }).click();
  await expect(dialog.getByRole('status')).toContainText('1 changed, 1 recreated, 1 removed');

  // --- the refresh that follows a restore (the deploy saves a version of its own) re-renders the list under the
  // focus: the keyboard stays inside the dialog, so Escape still closes it and the user does not land on the toolbar
  await expect(items).toHaveCount(versionsBefore.length + 1);
  expect(await builder.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);

  // --- the flow is back to version 1 (the switch recreated without its wire), and the builder follows
  await expect.poll(async () => node(await flows(request), 'e2e_ver_text')?.label).toBe('Original');
  const after = await flows(request);
  expect(node(after, 'e2e_ver_added')).toBeUndefined();
  expect(node(after, 'e2e_ver_switch')).toMatchObject({ page: PAGE_ID, wires: [[]] });
  await builder.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(builder.locator('[data-cell="e2e_ver_text"]')).toContainText('Original');
  await expect(builder.locator('[data-cell="e2e_ver_switch"]')).toBeVisible();
  await expect(builder.locator('[data-cell="e2e_ver_added"]')).toHaveCount(0);
  await expect(builder.getByText('No changes')).toBeVisible();

  // --- the dashboard shows it
  const live = await context.newPage();
  await live.goto('/tessera/#/versioned');
  await expect(live.locator('[data-cell="e2e_ver_text"]')).toContainText('Original');
  await expect(live.locator('[data-cell="e2e_ver_switch"]')).toBeVisible();
  await expect(live.locator('[data-cell="e2e_ver_added"]')).toHaveCount(0);

  // --- one Ctrl+Z in the editor undoes the whole restore
  await editor.bringToFront();
  await editor.locator('#red-ui-workspace-chart').click({ position: { x: 5, y: 5 } });
  await editor.keyboard.press('Control+z');
  await expect
    .poll(() =>
      editor.evaluate(() => ({
        text: RED.nodes.node('e2e_ver_text')?.label,
        added: !!RED.nodes.node('e2e_ver_added'),
        sw: !!RED.nodes.node('e2e_ver_switch'),
      })),
    )
    .toEqual({ text: 'Changed', added: true, sw: false });
  expect(problems).toEqual([]);
});

test('versions panel: exact restore clears added settings, a second restore is a no-op; preview and name are safe', async ({
  page: editor,
  context,
  request,
}) => {
  test.setTimeout(180_000);
  const original = await flows(request);
  await deployFlows(request, original);
  const latest = async () => (await versionsOf(request))[0];
  await expect
    .poll(async () => {
      const v = await latest();
      const got = v && (await (await request.get(`/tessera/versions/${APP}/${v.id}`)).json());
      return node(got?.nodes ?? [], 'e2e_ver_text')?.label;
    })
    .toBe('Original');
  const v1 = (await latest()).id;
  // settings the version did not have: restore must clear them, not leave them behind
  const extra = { label: 'Changed', locked: true, phoneHeight: 2, hideOn: ['phone'] };
  await deployFlows(
    request,
    original.map((n) => (n.id === 'e2e_ver_text' ? { ...n, ...extra } : n)),
  );
  await expect.poll(async () => (await latest()).id).not.toBe(v1);

  await openTesseraSidebar(editor);
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator(`.tessera-page[data-id="${PAGE_ID}"]`).getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  const sent = [];
  builder.on('websocket', (ws) => ws.on('framesent', (f) => sent.push(String(f.payload))));
  await expect(builder.getByText('No changes')).toBeVisible();
  await builder.getByRole('button', { name: 'Version history' }).click();
  const dialog = builder.getByRole('dialog', { name: 'Version history' });
  const items = dialog.locator('li');
  await expect(items.first()).toContainText('Latest');
  await expect(items.first().getByRole('button', { name: 'Preview' })).toBeFocused(); // focus lands on the list

  // --- preview: the page select shows the page of the stage, a click sends no event
  await items.nth(1).getByRole('button', { name: 'Preview' }).click();
  const select = dialog.getByLabel('Page of the version');
  await expect(select.locator('option:checked')).toHaveCount(1);
  const shown = await dialog.locator('[inert] h3').innerText();
  await expect(select.locator('option:checked')).toHaveText(shown);
  await select.selectOption({ label: 'Versioned' });
  const sw = dialog.locator('[inert] [data-cell="version:e2e_ver_switch"]');
  await expect(sw).toBeVisible();
  const before = sent.length;
  const box = await sw.boundingBox();
  await builder.mouse.click(box.x + 10, box.y + 10);
  await builder.waitForTimeout(500);
  expect(sent.slice(before).filter((s) => s.includes('event'))).toEqual([]);
  await dialog.getByRole('button', { name: 'Back to the versions' }).click();

  // --- the name field stops at 80 characters
  await items.nth(1).getByRole('button', { name: 'Name' }).click();
  const input = dialog.getByRole('textbox', { name: /^Name of the version of/ });
  await input.pressSequentially('x'.repeat(85));
  expect(await input.inputValue()).toHaveLength(80);
  await input.fill('exact base');
  await input.press('Enter');
  const older = items.filter({ hasText: 'exact base' }); // the restore deploys a newer copy of it: find it by name

  // --- exact restore: the label is back and the added settings are gone
  const history = () => editor.evaluate(() => RED.history.list().length);
  const restore = async () => {
    await older.getByRole('button', { name: 'Restore' }).click();
    await dialog.getByRole('button', { name: 'Restore and deploy' }).click();
  };
  await restore();
  await expect(dialog.getByRole('status')).toContainText('changed');
  await expect
    .poll(async () => {
      const n = node(await flows(request), 'e2e_ver_text');
      return [n?.label, 'locked' in n, 'phoneHeight' in n, 'hideOn' in n];
    })
    .toEqual(['Original', false, false, false]);

  // --- the same version again: already matching, nothing deployed, history untouched
  await expect.poll(async () => (await versionsOf(request))[0].id).not.toBe(v1); // the deploy saved its version
  await expect(older.getByRole('button', { name: 'Restore' })).toBeEnabled({ timeout: 10_000 });
  const entries = await history();
  await restore();
  await expect(dialog.getByRole('status')).toContainText('nothing to restore');
  expect(await history()).toBe(entries);
});
