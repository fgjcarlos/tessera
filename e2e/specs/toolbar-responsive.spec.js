// #196: the builder toolbar is responsive. It groups its actions and collapses along a ladder
// (R0 full → R10 phone bar) keyed to the room the bar actually has, so nothing is clipped or
// unreachable from 360 px up — with and without the side panels — and every action keeps an
// accessible name and its keyboard shortcut, in the bar or in the More menu.
const { test, expect } = require('@playwright/test');

const toolbar = (page) => page.getByRole('toolbar', { name: 'Layout editor' });
const moreButton = (page) => toolbar(page).getByRole('button', { name: 'More' });
const moreMenu = (page) => page.getByRole('menu', { name: 'More actions' });
const selected = (page) => page.locator('[data-cell] .edit-overlay.selected');
const cellOf = (page, i) => page.locator('[data-cell]').nth(i);

async function openBuilder(page, { width, height = 900, hash = '#/overview', theme = 'dark' } = {}) {
  await page.addInitScript((t) => localStorage.setItem('tessera.theme', t), theme);
  await page.setViewportSize({ width, height });
  await page.goto(`/tessera/?edit=1${hash}`);
  await expect(page.locator('[data-cell]').first()).toBeVisible();
  await expect(page.locator('.skel')).toHaveCount(0);
}

// Every row of the floating toolbar (the align row and the bar): its box must sit inside the
// viewport, and nothing inside may be wider than the row (a squeezed or overflowing row is a bug).
async function rowsOutOfBounds(page) {
  return page.locator('.toolbar-wrap .toolbar').evaluateAll((rows) => {
    const vw = document.documentElement.clientWidth;
    return rows
      .filter((row) => !row.closest('.sizer')) // the hidden sizer copies are not rows
      .map((row) => {
        const r = row.getBoundingClientRect();
        return {
          label: row.getAttribute('aria-label') || 'bar',
          left: Math.round(r.left * 10) / 10,
          right: Math.round(r.right * 10) / 10,
          scrollWidth: row.scrollWidth,
          clientWidth: row.clientWidth,
        };
      })
      .filter(
        (r) =>
          r.right <= 0 ||
          r.left >= vw ||
          r.left < -0.5 ||
          r.right > vw + 0.5 ||
          r.scrollWidth > r.clientWidth + 1 ||
          r.clientWidth <= 0,
      )
      .map((r) => ({ ...r, viewport: vw }));
  });
}

async function expectRowsInside(page) {
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  const bad = await rowsOutOfBounds(page);
  expect(bad, `rows outside the ${width}px viewport`).toEqual([]);
}

const bar = (page) => page.locator('.rows > .toolbar').last();
const alignRow = (page) => toolbar(page).getByRole('group', { name: 'Align and distribute' });

for (const width of [360, 390]) {
  test(`phone ${width}: the bar and the align row fit the viewport, with and without a selection`, async ({ page }) => {
    await openBuilder(page, { width, height: 800 });
    await expect(toolbar(page)).toHaveAttribute('data-rung', 'R10');
    await expectRowsInside(page);

    // The phone bar is the four actions that must stay: Undo, Redo, Apply & deploy (labeled) and More.
    await expect(bar(page).getByRole('button', { name: 'Undo (Ctrl+Z)' })).toBeVisible();
    await expect(bar(page).getByRole('button', { name: 'Redo (Ctrl+Shift+Z)' })).toBeVisible();
    await expect(bar(page).getByRole('button', { name: 'Apply & deploy' })).toBeVisible();
    await expect(moreButton(page)).toBeVisible();

    await cellOf(page, 0).click();
    await expect(selected(page)).toHaveCount(1);
    await expectRowsInside(page);

    await cellOf(page, 1).click({ modifiers: ['Shift'] });
    await expect(selected(page)).toHaveCount(2);
    await expectRowsInside(page);
    // Two selected: the align row does not fit either, so it is gone (its items are in the menu).
    await expect(alignRow(page)).toHaveCount(0);
  });
}

test('phone: the More menu reaches the actions the bar dropped, and shields the shortcuts while open', async ({
  page,
}) => {
  await openBuilder(page, { width: 390, height: 844 });

  // The page select, Pages panel, preview data and the device picker are in the menu at R10.
  await expect(bar(page).getByLabel('Page')).toHaveCount(0);
  await moreButton(page).click();
  await expect(moreMenu(page)).toBeVisible();
  await expect(moreMenu(page).getByRole('menuitem', { name: 'Manage pages…' })).toBeVisible();
  await expect(moreMenu(page).getByRole('menuitemradio', { name: 'Phone', exact: true })).toBeVisible();
  await expect(moreMenu(page).getByRole('menuitem', { name: 'View live dashboard' })).toBeVisible();
  await expect(moreMenu(page).getByRole('menuitem', { name: 'Keyboard shortcuts…' })).toBeVisible();
  await expect(moreMenu(page).getByRole('menuitem', { name: 'Revert unapplied changes' })).toBeDisabled();

  // Nothing is selected: the menu offers no align actions at all, exactly like the bar's align row,
  // which is not rendered without a selection.
  await expect(moreMenu(page).locator('.label', { hasText: 'Align and distribute' })).toHaveCount(0);
  await expect(moreMenu(page).getByRole('menuitem', { name: 'Align left edges' })).toHaveCount(0);

  // Escape closes the menu and gives the focus back to its button.
  await page.keyboard.press('Escape');
  await expect(moreMenu(page)).toHaveCount(0);
  await expect(moreButton(page)).toBeFocused();

  // A page radio switches the page.
  await moreButton(page).click();
  await moreMenu(page).getByRole('menuitemradio', { name: 'Control', exact: true }).click();
  await expect(page).toHaveURL(/#\/control$/);
  await expect(moreMenu(page)).toHaveCount(0);

  // "Manage pages…" opens the Pages panel (the bar's Pages button is not in the bar at R10).
  await page.evaluate(() => (location.hash = '#/overview'));
  await moreButton(page).click();
  await moreMenu(page).getByRole('menuitem', { name: 'Manage pages…' }).click();
  await expect(page.getByRole('dialog', { name: 'Pages' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Pages' })).toHaveCount(0);
  await expect(moreButton(page)).toBeFocused(); // the menu entry is gone: the focus goes back to More

  // "Version history…" opens the panel the same way, and its button is not in the bar at R10 either.
  await moreButton(page).click();
  await moreMenu(page).getByRole('menuitem', { name: 'Version history…' }).click();
  await expect(page.getByRole('dialog', { name: 'Version history' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Version history' })).toHaveCount(0);
  await expect(moreButton(page)).toBeFocused();

  // Dashboard settings too: at R10 its bar button does not exist, so More is what the focus returns to.
  await moreButton(page).click();
  await moreMenu(page).getByRole('menuitem', { name: 'Dashboard settings…' }).click();
  await expect(page.getByRole('dialog', { name: /Dashboard settings/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: /Dashboard settings/ })).toHaveCount(0);
  await expect(moreButton(page)).toBeFocused();

  // Ctrl+Z while the menu is open must not undo behind it: the shortcut is shielded.
  await cellOf(page, 0).click();
  const before = await page.locator('[data-cell]').count();
  await moreButton(page).click();
  await moreMenu(page).getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect(page.locator('[data-cell]')).toHaveCount(before + 1);
  await moreButton(page).click();
  await page.keyboard.press('Control+z');
  await expect(moreMenu(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-cell]')).toHaveCount(before + 1); // not undone
  await bar(page).getByRole('button', { name: 'Undo (Ctrl+Z)' }).click();
  await expect(page.locator('[data-cell]')).toHaveCount(before);
});

test('desktop 1600 with both panels open: the bar fits between them and keeps the frequent actions', async ({
  page,
}) => {
  await openBuilder(page, { width: 1600, height: 1000 });
  await expectRowsInside(page);

  // The palette (280) and the inspector (300) are open by default in edit mode: the bar stays in between.
  const box = await bar(page).boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(280);
  expect(box.x + box.width).toBeLessThanOrEqual(1600 - 300);

  for (const name of ['Pages', 'Dashboard settings', 'Version history']) {
    await expect(toolbar(page).getByRole('button', { name, exact: true })).toBeVisible();
  }
  await expect(toolbar(page).getByRole('group', { name: 'Device preview' })).toBeVisible();
  // Live | Sample left the bar at this rung; it is in the menu, still one click away.
  await expect(toolbar(page).getByRole('group', { name: 'Preview data' })).toHaveCount(0);
  await moreButton(page).click();
  await expect(moreMenu(page).getByRole('menuitemradio', { name: 'Sample', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bar(page).getByRole('button', { name: 'Apply & deploy' })).toBeVisible();
});

test('desktop 1600 with the panels hidden: the bar has room again and the wider rung comes back', async ({ page }) => {
  await openBuilder(page, { width: 1600, height: 1000 });
  await page.getByRole('button', { name: 'Hide components' }).click();
  await page.getByRole('button', { name: 'Hide properties' }).click();
  await expect(toolbar(page)).toHaveAttribute('data-rung', 'R0');

  await expect(bar(page).locator('.count')).toBeVisible();
  await expect(bar(page).getByRole('button', { name: 'Keyboard shortcuts' })).toBeVisible();
  await expect(bar(page).getByRole('link')).toContainText('View');
  await expectRowsInside(page);
});

test('1280 with a selection: the panels group demotes to the menu, selection actions stay reachable', async ({
  page,
}) => {
  await openBuilder(page, { width: 1280, height: 800 });
  await cellOf(page, 0).click();
  await expect(selected(page)).toHaveCount(1);
  await expect(toolbar(page)).toHaveAttribute('data-rung', 'R8');
  await expectRowsInside(page);

  // Pages and Settings left the bar (R8); they are in the menu, with the same names.
  await expect(toolbar(page).getByRole('button', { name: 'Pages', exact: true })).toHaveCount(0);
  await moreButton(page).click();
  await expect(moreMenu(page).getByRole('menuitem', { name: 'Dashboard settings…' })).toBeVisible();
  await expect(moreMenu(page).getByRole('menuitem', { name: 'Manage pages…' })).toBeVisible();
  await page.keyboard.press('Escape');

  // The selection group is still in the bar at R8 and does a real, undoable edit.
  const n = await page.locator('[data-cell]').count();
  await bar(page).getByRole('button', { name: 'Duplicate (Ctrl+D)' }).click();
  await expect(page.locator('[data-cell]')).toHaveCount(n + 1);
  await expect(bar(page).getByRole('button', { name: 'Undo (Ctrl+Z)' })).toBeEnabled();
});

test('phone with two selected: the align row goes into the menu and its actions still work', async ({ page }) => {
  await openBuilder(page, { width: 390, height: 844 });
  await cellOf(page, 0).click();
  await cellOf(page, 1).click({ modifiers: ['Shift'] });
  await expect(selected(page)).toHaveCount(2);
  await expect(alignRow(page)).toHaveCount(0);
  await expectRowsInside(page);

  const ids = await selected(page).evaluateAll((o) => o.map((el) => el.closest('[data-cell]').dataset.cell));
  const boxes = () => Promise.all(ids.map((id) => page.locator(`[data-cell="${id}"]`).boundingBox()));
  const before = await boxes();

  await moreButton(page).click();
  await expect(moreMenu(page).getByRole('menuitem', { name: 'Align left edges' })).toBeVisible();
  await expect(
    moreMenu(page).getByRole('menuitem', { name: 'Match width and height to the first selected' }),
  ).toBeVisible();
  await moreMenu(page).getByRole('menuitem', { name: 'Align left edges' }).click();

  // The menu item runs the real arrange action: one undoable edit, reversed by Undo.
  const near = (a, b) => a.every((box, k) => Math.abs(box.x - b[k].x) <= 1 && Math.abs(box.y - b[k].y) <= 1);
  await expect.poll(async () => near(await boxes(), before)).toBe(false);
  await expect(bar(page).getByRole('button', { name: 'Undo (Ctrl+Z)' })).toBeEnabled();
  await bar(page).getByRole('button', { name: 'Undo (Ctrl+Z)' }).click();
  await expect.poll(async () => near(await boxes(), before)).toBe(true);
});

test('phone preview with the align row collapsed: the menu align items are disabled, not silent edits', async ({
  page,
}) => {
  await openBuilder(page, { width: 390, height: 844 });
  await cellOf(page, 0).click();
  await cellOf(page, 1).click({ modifiers: ['Shift'] });
  await expect(selected(page)).toHaveCount(2);
  await expect(alignRow(page)).toHaveCount(0); // it does not fit: its items live in the menu

  const ids = await selected(page).evaluateAll((o) => o.map((el) => el.closest('[data-cell]').dataset.cell));
  const boxes = () => Promise.all(ids.map((id) => page.locator(`[data-cell="${id}"]`).boundingBox()));
  const before = await boxes(); // the desktop geometry, which the phone preview does not show

  // Show the phone layout: an align action edits the desktop cells, so the menu keeps the actions
  // (same names) but disables them, like the bar's align row does.
  await moreButton(page).click();
  await moreMenu(page).getByRole('menuitemradio', { name: 'Phone', exact: true }).click();
  await expect(moreMenu(page)).toHaveCount(0);

  await moreButton(page).click();
  const alignLeft = moreMenu(page).getByRole('menuitem', { name: 'Align left edges' });
  await expect(alignLeft).toBeVisible();
  await expect(alignLeft).toHaveAttribute('aria-disabled', 'true');
  // Playwright refuses to click a disabled control (which is the point); force the event so the
  // test proves the handler itself rejects it, not just the attribute.
  await alignLeft.click({ force: true });
  await expect(moreMenu(page)).toBeVisible(); // a disabled entry does nothing, not even close the menu
  await page.keyboard.press('Escape');

  // Back on the desktop layout the cells are exactly where they were: no edit landed behind the preview.
  await moreButton(page).click();
  await moreMenu(page).getByRole('menuitemradio', { name: 'Desktop', exact: true }).click();
  const same = async () => {
    const now = await boxes();
    return now.every((b, k) => Math.abs(b.x - before[k].x) <= 1 && Math.abs(b.y - before[k].y) <= 1);
  };
  await expect.poll(same).toBe(true);
});

test('the ladder picks a rung that fits at every anchor width', async ({ page }) => {
  // Each rung is the shallowest that fits the bar's own room (the panels shift it at ≥1024):
  // 1920 R1, 1600 R5, 1440 R7, 1280 R7, 1024 R10, 768 R7, 640 R7, 390/360 R10.
  for (const [width, rung] of [
    [1920, 'R1'],
    [1600, 'R5'],
    [1440, 'R7'],
    [1280, 'R7'],
    [1024, 'R10'],
    [768, 'R7'],
    [640, 'R7'],
    [390, 'R10'],
    [360, 'R10'],
  ]) {
    await openBuilder(page, { width, height: 900 });
    await expect(toolbar(page)).toHaveAttribute('data-rung', rung);
    await expectRowsInside(page);
  }
});

test('keyboard: one Tab stop, arrows walk the toolbar across both rows, and they never nudge the widget', async ({
  page,
}) => {
  await openBuilder(page, { width: 1600, height: 1000 });
  await cellOf(page, 0).click();
  await cellOf(page, 1).click({ modifiers: ['Shift'] });
  await expect(selected(page)).toHaveCount(2);
  await expect(alignRow(page)).toBeVisible();

  // One Tab stop for the whole toolbar: Tab from a bar button leaves it.
  const undo = bar(page).getByRole('button', { name: 'Undo (Ctrl+Z)' });
  await undo.focus();
  const stops = await toolbar(page).evaluate(
    (el) =>
      [...el.querySelectorAll('a[href], button, select, input')].filter((c) => !c.disabled && c.tabIndex === 0).length,
  );
  expect(stops).toBe(1);
  await page.keyboard.press('Tab');
  const inside = await page.evaluate(() => !!document.activeElement?.closest?.('[role="toolbar"]'));
  expect(inside).toBe(false);

  // Focusing a control (a click focuses it too) moves that one Tab stop with it: Tab must leave from
  // the control the user is on, not from a stale one.
  const pageSelect = bar(page).getByLabel('Page');
  await pageSelect.focus();
  await expect(pageSelect).toHaveAttribute('tabindex', '0');
  const stopsNow = await toolbar(page).evaluate(
    (el) =>
      [...el.querySelectorAll('a[href], button, select, input')].filter((c) => !c.disabled && c.tabIndex === 0).length,
  );
  expect(stopsNow).toBe(1);

  // Arrows walk the toolbar in DOM order and cross into the align row above the bar.
  await undo.focus();
  await page.keyboard.press('Home');
  const inAlign = await page.evaluate(
    () => document.activeElement?.closest?.('[role="group"]')?.getAttribute('aria-label') ?? '',
  );
  expect(inAlign).toBe('Align and distribute');
  await page.keyboard.press('End');
  await expect(moreButton(page)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  const stillInside = await page.evaluate(() => !!document.activeElement?.closest?.('[role="toolbar"]'));
  expect(stillInside).toBe(true);

  // Arrows from a toolbar button navigate it: the selected widget must not move.
  await cellOf(page, 0).click(); // one selected: the nudge shortcut applies to a single widget
  await expect(selected(page)).toHaveCount(1);
  const before = await cellOf(page, 0).boundingBox();
  await bar(page).getByRole('button', { name: 'Undo (Ctrl+Z)' }).focus();
  await page.keyboard.press('ArrowRight');
  expect(await cellOf(page, 0).boundingBox()).toEqual(before);

  // From the canvas they still nudge the selection (the builder's own shortcut).
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await cellOf(page, 0).boundingBox()).x).toBeGreaterThan(before.x);
});

test('both themes at phone width: nothing is clipped', async ({ page }) => {
  for (const theme of ['dark', 'light']) {
    // A fresh document per theme: the init script only runs on a load, not on a same-URL navigation.
    await page.goto('about:blank');
    await openBuilder(page, { width: 390, height: 844, theme });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expectRowsInside(page);
    await expect(bar(page).getByRole('button', { name: 'Apply & deploy' })).toBeVisible();
  }
});
