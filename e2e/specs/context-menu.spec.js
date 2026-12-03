// #101 builder context menu (e2e/fixtures/menu.flow.json, page "Menu": gauges A and B, a styled button C, a plain
// button D and a switch S; page "Menu target" with one gauge). Right-click on a widget or the empty page, Shift+F10 /
// the Menu key on the selection; arrows, Home/End, Enter, Esc inside and across the submenus; disabled (not hidden)
// entries; each entry's effect; it stays inside the viewport and closes on scroll or an outside click. The builder
// runs without the Node-RED editor ("preview only"): the drafts and the toolbar summary show every effect, nothing
// is applied, so the shared instance is left alone.
const { test, expect } = require('@playwright/test');
const { settledBox } = require('../helpers');

test.use({ viewport: { width: 1600, height: 900 } });

const ENTRIES = [
  'Duplicate',
  'Copy',
  'Paste',
  'Copy style',
  'Paste style',
  'Move to page',
  'Arrange',
  'Hide on phone',
  'Hide on tablet',
  'Lock',
  'Delete',
];

async function open(page, hash = 'menu', widgets = 5) {
  await page.goto(`/tessera/?edit=1#/${hash}`);
  await expect(page.locator('[data-cell]')).toHaveCount(widgets);
  await expect(page.locator('.skel')).toHaveCount(0);
  await expect(page.getByText('No changes')).toBeVisible();
}
const cell = (page, id) => page.locator(`[data-cell="e2e_menu_${id}"]`);
const menu = (page, name = 'Widget menu') => page.getByRole('menu', { name });
// #196: at 1600 with both panels open, a selection plus an active preview device takes the bar to the
// rung that moves the device group into the More menu. These two tests drive those buttons and read
// nothing from the inspector, so they give the bar its 300 px.
const widenBar = (page) => page.getByRole('button', { name: 'Hide properties' }).click();
const item = (page, name, within = menu(page)) => within.getByRole('menuitem', { name, exact: true });
// a point of the page's grid with no widget: row 1, left of Menu B
const emptySpot = async (page) => {
  const a = await settledBox(cell(page, 'a'), { expect });
  return { x: a.x + 20, y: a.y + a.height + 16 + 40 };
};
const rightClickEmpty = async (page) => {
  const { x, y } = await emptySpot(page);
  await page.mouse.click(x, y, { button: 'right' });
};
// [col, row, width, height] as the grid shows it
const geo = (page, id) =>
  cell(page, id).evaluate((el) => {
    const n = (k) => Number(el.style.getPropertyValue(k));
    return [n('--cs') - 1, n('--rs') - 1, n('--w'), n('--h')];
  });

test('right-click opens the widget menu with its entries, shortcut hints and the disabled ones', async ({ page }) => {
  const problems = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(e.message));
  await open(page);

  await cell(page, 'a').click({ button: 'right' });
  await expect(menu(page)).toBeVisible();
  await expect(menu(page).getByRole('menuitem')).toHaveCount(ENTRIES.length);
  for (const name of ENTRIES) await expect(item(page, name)).toBeVisible();
  await expect(page.getByText('1 selected')).toBeVisible(); // right-click selects the widget
  // the shortcuts are the ones that already exist
  for (const [name, keys] of [
    ['Duplicate', 'Control+D'],
    ['Copy', 'Control+C'],
    ['Paste', 'Control+V'],
    ['Copy style', 'Control+Alt+C'],
    ['Paste style', 'Control+Alt+V'],
    ['Delete', 'Delete'],
  ])
    await expect(item(page, name)).toHaveAttribute('aria-keyshortcuts', keys);

  // disabled, not hidden: nothing copied yet, one widget selected
  for (const name of ['Paste', 'Paste style', 'Arrange'])
    await expect(item(page, name)).toHaveAttribute('aria-disabled', 'true');
  for (const name of [
    'Duplicate',
    'Copy',
    'Copy style',
    'Move to page',
    'Hide on phone',
    'Hide on tablet',
    'Lock',
    'Delete',
  ])
    await expect(item(page, name)).not.toHaveAttribute('aria-disabled', 'true');
  await item(page, 'Paste').click({ force: true }); // a disabled entry does nothing and keeps the menu open
  await expect(menu(page)).toBeVisible();
  await expect(page.locator('[data-cell]')).toHaveCount(5);
  await expect(page.getByText('No changes')).toBeVisible();

  // a widget whose type has no style (the switch): Copy style does not apply
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await cell(page, 's').click({ button: 'right' });
  await expect(item(page, 'Copy style')).toHaveAttribute('aria-disabled', 'true');
  await expect(item(page, 'Copy')).not.toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');

  expect(problems).toEqual([]);
});

test('right-click on an unselected widget selects it; inside a multi-selection it keeps the selection', async ({
  page,
}) => {
  await open(page);
  const selected = (id) => cell(page, id).locator('.edit-overlay.selected');
  await cell(page, 'a').click();
  await cell(page, 'b').click({ button: 'right' });
  await expect(menu(page)).toBeVisible();
  await expect(page.getByText('1 selected')).toBeVisible();
  await expect(selected('b')).toHaveCount(1);
  await expect(selected('a')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await cell(page, 'a').click({ modifiers: ['Shift'] });
  await expect(page.getByText('2 selected')).toBeVisible();
  await cell(page, 'a').click({ button: 'right' });
  await expect(menu(page)).toBeVisible();
  await expect(page.getByText('2 selected')).toBeVisible(); // kept
  await expect(item(page, 'Arrange')).not.toHaveAttribute('aria-disabled', 'true'); // 2+ widgets of one region
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(page.getByText('2 selected')).toBeVisible(); // Esc closed the menu, not the selection
});

test('Shift+F10 and the Menu key open the menu on the selection; the arrows, Home, End, Enter and Esc drive it', async ({
  page,
}) => {
  await open(page);
  await cell(page, 'a').click();
  await page.keyboard.press('Shift+F10');
  await expect(menu(page)).toBeVisible();
  await expect(item(page, 'Duplicate')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(item(page, 'Copy')).toBeFocused();
  await page.keyboard.press('End');
  await expect(item(page, 'Delete')).toBeFocused();
  await page.keyboard.press('ArrowDown'); // wraps
  await expect(item(page, 'Duplicate')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(item(page, 'Delete')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(item(page, 'Duplicate')).toBeFocused();

  // disabled entries are reachable but Enter does nothing
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown'); // Paste
  await expect(item(page, 'Paste')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu(page)).toBeVisible();

  // Esc closes the menu and keeps the selection
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(page.getByText('1 selected')).toBeVisible();

  // the Menu key does the same; Enter runs the focused entry (Duplicate)
  await page.keyboard.press('ContextMenu');
  await expect(menu(page)).toBeVisible();
  await expect(item(page, 'Duplicate')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu(page)).toHaveCount(0);
  await expect(page.locator('[data-cell]')).toHaveCount(6);
});

test('submenus: Right arrow enters, Left and Esc come back to the entry', async ({ page }) => {
  await open(page);
  await cell(page, 'a').click();
  await page.keyboard.press('Shift+F10');
  await item(page, 'Move to page').focus();
  await expect(item(page, 'Move to page')).toHaveAttribute('aria-haspopup', 'menu');
  await expect(item(page, 'Move to page')).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('ArrowRight');
  const sub = menu(page, 'Move to page');
  await expect(sub).toBeVisible();
  await expect(sub.getByRole('menuitem').first()).toBeFocused(); // the other pages, in order
  await page.keyboard.press('ArrowDown');
  await expect(sub.getByRole('menuitem').nth(1)).toBeFocused();
  await expect(item(page, 'Move to page')).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(sub).toHaveCount(0);
  await expect(item(page, 'Move to page')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(sub).toBeVisible();
  await page.keyboard.press('Escape'); // closes the submenu only
  await expect(sub).toHaveCount(0);
  await expect(menu(page)).toBeVisible();
  await expect(item(page, 'Move to page')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
});

test('Duplicate, Copy + Paste, Delete and Select all / Paste on the empty page', async ({ page }) => {
  await open(page);
  const cells = page.locator('[data-cell]');

  // Duplicate: a copy right after the original, selected
  await cell(page, 'c').click({ button: 'right' });
  await item(page, 'Duplicate').click();
  await expect(menu(page)).toHaveCount(0);
  await expect(cells).toHaveCount(6);
  await expect(page.getByText('1 selected')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(cells).toHaveCount(5); // one undo step

  // Copy on a widget, Paste on the empty page
  await cell(page, 'a').click({ button: 'right' });
  await item(page, 'Copy').click();
  await expect(cells).toHaveCount(5);
  await rightClickEmpty(page);
  await expect(menu(page, 'Page menu')).toBeVisible();
  await expect(menu(page, 'Page menu').getByRole('menuitem')).toHaveCount(3);
  await item(page, 'Paste', menu(page, 'Page menu')).click();
  await expect(cells).toHaveCount(6);
  await expect(page.getByText('1 selected')).toBeVisible();
  // and Paste is now enabled on a widget's menu too
  await cell(page, 'b').click({ button: 'right' });
  await expect(item(page, 'Paste')).not.toHaveAttribute('aria-disabled', 'true');
  await item(page, 'Paste').click();
  await expect(cells).toHaveCount(7);

  // Select all
  await rightClickEmpty(page);
  await item(page, 'Select all', menu(page, 'Page menu')).click();
  await expect(page.getByText('7 selected')).toBeVisible();

  // Delete (the whole selection)
  await cell(page, 'a').click({ button: 'right' });
  await expect(page.getByText('7 selected')).toBeVisible();
  await item(page, 'Delete').click();
  await expect(cells).toHaveCount(0);
});

test('the empty page menu: Paste is disabled until something is copied, Add widget… opens the Components palette', async ({
  page,
}) => {
  await open(page);
  await rightClickEmpty(page);
  const canvas = menu(page, 'Page menu');
  await expect(canvas).toBeVisible();
  await expect(item(page, 'Paste', canvas)).toHaveAttribute('aria-disabled', 'true');
  await expect(item(page, 'Select all', canvas)).not.toHaveAttribute('aria-disabled', 'true');
  // the palette is hidden: Add widget… shows it and focuses its search
  await page.getByRole('button', { name: 'Hide components' }).click();
  await expect(page.getByRole('complementary', { name: 'Components' })).toHaveCount(0);
  await rightClickEmpty(page);
  await item(page, 'Add widget…', canvas).click();
  await expect(page.getByRole('searchbox', { name: 'Search components' })).toBeFocused();
  await expect(canvas).toHaveCount(0);
  // Shift+F10 with nothing selected opens the same menu
  const { x, y } = await emptySpot(page);
  await page.mouse.click(x, y); // the focus leaves the search box
  await page.keyboard.press('Shift+F10');
  await expect(canvas).toBeVisible();
});

test('Copy style + Paste style, Move to page, Hide on phone / tablet', async ({ page }) => {
  await open(page);
  await widenBar(page);
  const cells = page.locator('[data-cell]');

  // style of the styled button onto the plain one: one change
  await cell(page, 'c').click({ button: 'right' });
  await item(page, 'Copy style').click();
  await cell(page, 'd').click({ button: 'right' });
  await expect(item(page, 'Paste style')).not.toHaveAttribute('aria-disabled', 'true');
  await item(page, 'Paste style').click();
  await expect(page.getByText('1 changed')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.getByText('No changes')).toBeVisible();
  // the gauge has none of a button's keys: Paste style does not apply there
  await cell(page, 'a').click({ button: 'right' });
  await expect(item(page, 'Paste style')).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');

  // Hide on phone: shown as a ghost in the phone preview, and the entry becomes "Show on phone"
  await cell(page, 'a').click({ button: 'right' });
  await item(page, 'Hide on phone').click();
  await expect(page.getByText('1 changed')).toBeVisible();
  await cell(page, 'a').click({ button: 'right' });
  await expect(item(page, 'Show on phone')).toBeVisible();
  await expect(item(page, 'Hide on tablet')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Phone (390 px)' }).click();
  await expect(cell(page, 'a').getByText('hidden on phone')).toBeVisible();
  await cell(page, 'a').click({ button: 'right' });
  await item(page, 'Show on phone').click();
  await expect(cell(page, 'a').getByText('hidden on phone')).toHaveCount(0);
  await expect(page.getByText('No changes')).toBeVisible(); // back to the start
  await page.getByRole('button', { name: 'Tablet (768 px)' }).click();
  await cell(page, 'b').click({ button: 'right' });
  await item(page, 'Hide on tablet').click();
  await expect(cell(page, 'b').getByText('hidden on tablet')).toBeVisible();
  await page.getByRole('button', { name: 'Desktop' }).click();
  await page.keyboard.press('Control+z');
  await expect(page.getByText('No changes')).toBeVisible();

  // Move to page ›: the widget goes to the other page
  await cell(page, 'b').click({ button: 'right' });
  await item(page, 'Move to page').click();
  await expect(menu(page, 'Move to page')).toBeVisible();
  await item(page, 'Menu target', menu(page, 'Move to page')).click();
  await expect(menu(page)).toHaveCount(0);
  await expect(cells).toHaveCount(4);
  await expect(cell(page, 'b')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Page' }).selectOption('menu-target');
  await expect(cells).toHaveCount(2);
  await expect(cell(page, 'b')).toHaveCount(1);
});

test('Arrange: align the selection from the menu (one undo step), disabled in the phone preview', async ({ page }) => {
  await open(page);
  expect(await geo(page, 'b')).toEqual([6, 1, 3, 1]);
  await cell(page, 'a').click();
  await cell(page, 'b').click({ modifiers: ['Shift'] });
  await cell(page, 'b').click({ button: 'right' });
  await item(page, 'Arrange').click();
  const sub = menu(page, 'Arrange');
  await expect(sub).toBeVisible();
  await expect(sub.getByRole('menuitem')).toHaveCount(11);
  // distribute needs 3+ widgets
  await expect(item(page, 'Distribute horizontally', sub)).toHaveAttribute('aria-disabled', 'true');
  await expect(item(page, 'Distribute vertically', sub)).toHaveAttribute('aria-disabled', 'true');
  await item(page, 'Align left edges', sub).click();
  await expect(menu(page)).toHaveCount(0);
  expect(await geo(page, 'a')).toEqual([0, 0, 3, 1]);
  expect(await geo(page, 'b')).toEqual([0, 1, 3, 1]);
  await page.keyboard.press('Control+z');
  expect(await geo(page, 'b')).toEqual([6, 1, 3, 1]);

  // match width to the first selected, by keyboard
  await cell(page, 'a').click();
  await cell(page, 'd').click({ modifiers: ['Shift'] });
  await page.keyboard.press('Shift+F10');
  await item(page, 'Arrange').focus();
  await page.keyboard.press('Enter');
  await item(page, 'Match height to the first selected', sub).focus();
  await page.keyboard.press('Enter');
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.press('Control+z');

  // the phone preview doesn't move cells: Arrange (and Add widget…) are disabled there
  await page.getByRole('button', { name: 'Phone (390 px)' }).click();
  await page.keyboard.press('Control+a');
  await cell(page, 'a').click({ button: 'right' });
  await expect(item(page, 'Arrange')).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
});

test('it stays inside the viewport, even its submenu, and closes on scroll, outside click, resize and Esc', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 520 });
  await open(page);
  const fits = async (locator) => {
    const b = await locator.boundingBox();
    const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    return b.x >= 0 && b.y >= 0 && b.x + b.width <= w && b.y + b.height <= h;
  };
  // right-click at the very bottom-right corner (an event with those coordinates: the corner holds the inspector)
  const at = (x, y) =>
    cell(page, 'a').evaluate(
      (el, [px, py]) =>
        el
          .querySelector('.edit-overlay')
          .dispatchEvent(
            new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: px, clientY: py }),
          ),
      [x, y],
    );
  await at(1278, 518);
  await expect(menu(page)).toBeVisible();
  expect(await fits(menu(page))).toBe(true);
  await item(page, 'Move to page').hover();
  await expect(menu(page, 'Move to page')).toBeVisible();
  expect(await fits(menu(page, 'Move to page'))).toBe(true);
  await page.keyboard.press('Escape');
  await at(2, 2);
  await expect(menu(page)).toBeVisible();
  expect(await fits(menu(page))).toBe(true);

  // an outside click closes it
  await page.mouse.click(700, 300);
  await expect(menu(page)).toHaveCount(0);

  // scrolling closes it (the short window makes the page scroll)
  await cell(page, 'a').click({ button: 'right' });
  await expect(menu(page)).toBeVisible();
  await page.evaluate(() => scrollBy(0, 40));
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await expect(menu(page)).toHaveCount(0);

  // resizing closes it
  await page.evaluate(() => scrollTo(0, 0));
  await cell(page, 'a').click({ button: 'right' });
  await expect(menu(page)).toBeVisible();
  await page.setViewportSize({ width: 1200, height: 520 });
  await expect(menu(page)).toHaveCount(0);
});

test('plain behaviour is intact: double-click edits in place, a drag still moves, the native menu stays in the panels', async ({
  page,
}) => {
  await open(page);
  // inline edit (#100) still works and a right-click inside its editor is the browser's
  await cell(page, 'c').locator('[data-inline]').first().dblclick({ force: true });
  const editor = cell(page, 'c').getByRole('textbox');
  await expect(editor).toBeFocused();
  await editor.click({ button: 'right' });
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.press('Escape');

  // a drag still moves the widget (a right-click did not start one)
  await cell(page, 'a').click({ button: 'right' });
  await page.keyboard.press('Escape');
  const before = await geo(page, 'a');
  const box = await settledBox(cell(page, 'a'), { expect });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 200, box.y + box.height / 2 + 140, { steps: 8 });
  await page.mouse.up();
  expect(await geo(page, 'a')).not.toEqual(before);

  // outside the page (the palette) there is no builder menu
  await page.getByRole('complementary', { name: 'Components' }).click({ button: 'right', position: { x: 20, y: 20 } });
  await expect(menu(page)).toHaveCount(0);
  await expect(menu(page, 'Page menu')).toHaveCount(0);
});

test('rotating a preview: a landscape tablet shows the desktop layout (Arrange and Add widget… work), a landscape phone the tablet one (they do not)', async ({
  page,
}) => {
  await open(page);
  await widenBar(page);
  const rotate = page.getByRole('button', { name: 'Rotate to landscape' });
  const enabled = async (on) => {
    await page.keyboard.press('Control+a');
    await cell(page, 'a').click({ button: 'right' });
    const arrange = item(page, 'Arrange');
    if (on) await expect(arrange).not.toHaveAttribute('aria-disabled', 'true');
    else await expect(arrange).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
    // the page itself (the board), whatever the layout puts under a point
    await page
      .locator('.board')
      .first()
      .evaluate((el) => {
        const r = el.getBoundingClientRect();
        const init = { bubbles: true, cancelable: true, button: 2, clientX: r.left + 4, clientY: r.bottom - 4 };
        el.dispatchEvent(new MouseEvent('contextmenu', init));
      });
    const add = item(page, 'Add widget…', menu(page, 'Page menu'));
    if (on) await expect(add).not.toHaveAttribute('aria-disabled', 'true');
    else await expect(add).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
  };

  await page.getByRole('button', { name: 'Tablet (768 px)' }).click();
  await enabled(false); // portrait: the tablet layout
  await rotate.click();
  await enabled(true); // 1024 px: the desktop layout

  await page.getByRole('button', { name: 'Phone (390 px)' }).click(); // back to portrait
  await enabled(false);
  await page.getByRole('button', { name: 'Rotate to landscape' }).click();
  await enabled(false); // 844 px: the tablet layout
});
