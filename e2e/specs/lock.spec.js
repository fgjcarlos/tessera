// #107 lock, on e2e/fixtures/lock.flow.json: page "Lock" with the gauges Lock A (0,0), Lock B (4,0), Lock C (0,2),
// Lock D (8,0, locked in its node) and the section Lock Zone (0,4, 6×3) framing Lock In (0,4). A locked widget can't be
// moved, resized or deleted from the canvas (drag, handle, arrows, inspector, Delete, phone preview) until unlocked,
// the members of a locked section are locked, a widget dragged or grown onto a locked one stops short of it, and
// Apply writes `locked` to the node (never to the widget's props).
const WebSocket = require('ws');
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, settledBox, flows, useFlow } = require('../helpers');

test.use({ viewport: { width: 1600, height: 1300 } });

useFlow(test, { each: true });

const cell = (page, id) => page.locator(`[data-cell="e2e_lock_${id}"]`);
const mover = (page, name) => page.getByRole('button', { name: new RegExp(`^Move ${name}`) });
// [col, row, width, height] as the grid shows it
const geo = (page, id) =>
  cell(page, id).evaluate((el) => {
    const n = (k) => Number(el.style.getPropertyValue(k));
    return [n('--cs') - 1, n('--rs') - 1, n('--w'), n('--h')];
  });
const START = { a: [0, 0, 3, 1], b: [4, 0, 3, 1], c: [0, 2, 3, 1], in: [0, 4, 3, 1] };
const badges = (page) => page.getByRole('img', { name: /^Locked/ });
const hint = (page) => page.getByText(/Locked: unlock it|A locked widget is in the way/);

async function open(page) {
  await page.goto('/tessera/?edit=1#/lock');
  await expect(page.locator('[data-cell]')).toHaveCount(6);
  await expect(page.locator('.skel')).toHaveCount(0);
  await expect(page.getByText('No changes')).toBeVisible();
}
const pick = (page, name) => mover(page, name).click();
const lockToggle = (page) => page.getByRole('checkbox', { name: 'Lock position and size' });
async function menu(page, name, item, at) {
  await mover(page, name).click({ button: 'right', position: at });
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}
async function drag(page, name, dx, dy, at = { x: 40, y: 40 }) {
  const box = await settledBox(mover(page, name), { expect });
  const x = box.x + at.x;
  const y = box.y + at.y;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 12 });
  await page.mouse.up();
}
const ZONE = { x: 40, y: 280 }; // an empty spot of the frame: below Lock In, where no member takes the click

test('lock from the inspector: drag, handle, arrows, size fields and Delete do nothing; unlock gives it all back', async ({
  page,
}) => {
  await open(page);
  await pick(page, 'Lock A');
  await lockToggle(page).check();
  await expect(badges(page)).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^Resize Lock A/ })).toHaveCount(0);
  await expect(page.getByRole('spinbutton', { name: 'Width' })).toBeDisabled();
  await expect(page.getByText('Unlock to change size, position or region.')).toBeVisible();

  await pick(page, 'Lock A');
  await page.evaluate(() => document.activeElement.blur()); // a click on a widget keeps the focus where it was: the keys go to the page
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect(hint(page)).toBeVisible();
  await drag(page, 'Lock A', 400, 200);
  await page.keyboard.press('Delete');
  await page.keyboard.press('Backspace');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page.locator('[data-cell]')).toHaveCount(6);
  expect(await geo(page, 'a')).toEqual(START.a);
  await expect(page.getByText('1 changed')).toBeVisible(); // only the lock itself

  // a click still selects it, and the toggle gives everything back
  await lockToggle(page).uncheck();
  await expect(badges(page)).toHaveCount(0);
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('ArrowRight');
  expect(await geo(page, 'a')).toEqual([1, 0, 3, 1]);

  // each is one undo step: the move, the unlock, the lock
  await page.keyboard.press('Control+z');
  expect(await geo(page, 'a')).toEqual(START.a);
  await expect(badges(page)).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(badges(page)).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(badges(page)).toHaveCount(0);
  await expect(page.getByText('No changes')).toBeVisible();
});

test('context menu: Lock / Unlock; a mixed selection deletes only the unlocked', async ({ page }) => {
  await open(page);
  await menu(page, 'Lock A', 'Lock');
  await expect(badges(page)).toHaveCount(1);
  await mover(page, 'Lock A').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Unlock', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  await mover(page, 'Lock C').click({ modifiers: ['Shift'] });
  await expect(page.getByText('2 selected')).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(cell(page, 'c')).toHaveCount(0);
  await expect(cell(page, 'a')).toHaveCount(1);
  await expect(hint(page)).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(cell(page, 'c')).toHaveCount(1);

  await menu(page, 'Lock A', 'Unlock');
  await expect(badges(page)).toHaveCount(0);
});

test('a locked section keeps its frame and its members fixed; unlocked, they move as a block', async ({ page }) => {
  await open(page);
  await menu(page, 'Lock Zone', 'Lock', ZONE);
  await expect(page.getByRole('img', { name: 'Locked', exact: true })).toHaveCount(1);
  await expect(page.getByRole('img', { name: 'Locked by its section' })).toHaveCount(1); // Lock In

  await pick(page, 'Lock In');
  await page.keyboard.press('ArrowRight');
  await drag(page, 'Lock In', 300, 0);
  await expect(page.getByRole('button', { name: /^Resize Lock In/ })).toHaveCount(0);
  await mover(page, 'Lock Zone').click({ position: ZONE });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Delete');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Resize Lock Zone/ })).toHaveCount(0);
  await expect(page.locator('[data-cell]')).toHaveCount(6);
  expect(await geo(page, 'in')).toEqual(START.in);
  expect(await geo(page, 'zone')).toEqual([0, 4, 6, 3]);

  await menu(page, 'Lock Zone', 'Unlock', ZONE);
  await expect(badges(page)).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  expect(await geo(page, 'zone')).toEqual([1, 4, 6, 3]);
  expect(await geo(page, 'in')).toEqual([1, 4, 3, 1]);
});

test('a widget locked inside a section keeps the section from moving too', async ({ page }) => {
  await open(page);
  await menu(page, 'Lock In', 'Lock');
  await mover(page, 'Lock Zone').click({ position: ZONE });
  await page.keyboard.press('ArrowRight');
  expect(await geo(page, 'zone')).toEqual([0, 4, 6, 3]);
  expect(await geo(page, 'in')).toEqual(START.in);
  await expect(hint(page)).toBeVisible();
  await page.keyboard.press('Delete'); // the section asks, and offers only what it can delete
  await expect(page.getByRole('alertdialog')).toContainText('Lock Zone');
  await expect(page.getByRole('alertdialog')).toContainText('frames no widgets');
});

test('a widget dragged, nudged or grown onto a locked one stops short of it: the locked one never moves', async ({
  page,
}) => {
  await open(page);
  await menu(page, 'Lock C', 'Lock');
  await pick(page, 'Lock A');
  await page.keyboard.press('ArrowDown'); // row 1: right above Lock C
  expect((await geo(page, 'a'))[1]).toBe(1);
  await page.keyboard.press('ArrowDown'); // would cover it: refused
  expect(await geo(page, 'a')).toEqual([0, 1, 3, 1]);
  await expect(page.getByText('A locked widget is in the way')).toBeVisible();

  // the size field: three rows would cover it
  await page.getByRole('spinbutton', { name: 'Height' }).fill('3');
  await page.getByRole('spinbutton', { name: 'Height' }).press('Enter');
  expect((await geo(page, 'a'))[3]).toBe(1);

  // the size handle, and a drag onto its cell
  const handle = await settledBox(page.getByRole('button', { name: /^Resize Lock A/ }), { expect });
  await page.mouse.move(handle.x + 9, handle.y + 9);
  await page.mouse.down();
  await page.mouse.move(handle.x + 9, handle.y + 9 + 200, { steps: 10 });
  await page.mouse.up();
  expect((await geo(page, 'a'))[3]).toBe(1);
  await drag(page, 'Lock A', 0, 120); // its pointer cell is Lock C's: it waits at row 1
  const [, row, , height] = await geo(page, 'a');
  expect([row, height]).toEqual([1, 1]);
  expect(await geo(page, 'c')).toEqual(START.c);
});

test('Phone preview: a locked widget has no size handle and a drag does not reorder it', async ({ page }) => {
  await open(page);
  await menu(page, 'Lock A', 'Lock');
  await page.getByRole('group', { name: 'Device preview' }).getByRole('button', { name: 'Phone' }).click();
  await expect(page.locator('[data-device-frame="phone"]')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Resize Lock A/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Resize Lock B/ })).toHaveCount(1);
  const order = () =>
    page.locator('[data-cell]').evaluateAll((cs) =>
      cs
        .map((c) => ({ id: c.dataset.cell, y: c.getBoundingClientRect().y, w: c.getBoundingClientRect().width }))
        .filter((c) => c.w)
        .sort((p, q) => p.y - q.y)
        .map((c) => c.id),
    );
  const before = await order();
  const c = await settledBox(mover(page, 'Lock C'), { expect });
  await drag(page, 'Lock A', 0, c.y - (await settledBox(mover(page, 'Lock A'), { expect })).y + 20, { x: 30, y: 20 });
  expect(await order()).toEqual(before);
  await expect(page.getByText('1 changed')).toBeVisible(); // the lock only: no phoneOrder
});

// What the live dashboard receives in `init`: the widgets as the runtime sends them to a browser
function initOf() {
  const sock = new WebSocket(`${process.env.E2E_BASE_URL.replace(/^http/, 'ws')}/tessera/ws`);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no init from the dashboard')), 15_000);
    sock.on('error', reject);
    sock.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.t !== 'init') return;
      clearTimeout(timer);
      sock.close();
      resolve(m);
    });
  });
}

test('Apply & deploy writes `locked` to the node (read from it too, also from a flow saved without it); the browser never gets it', async ({
  page: editor,
  context,
  request,
}) => {
  await openTesseraSidebar(editor);
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator('.tessera-page[data-id="e2e_lock_page"]').getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  await expect(builder.locator('[data-cell]')).toHaveCount(6);
  await expect(builder.getByText('No changes')).toBeVisible(); // the editor answered hello
  // Lock D is locked in its node: it shows (undeployed preview config), and does not move
  await expect(badges(builder)).toHaveCount(1);
  await pick(builder, 'Lock D');
  const d0 = await geo(builder, 'd');
  await builder.keyboard.press('ArrowLeft');
  expect(await geo(builder, 'd')).toEqual(d0);

  await menu(builder, 'Lock A', 'Lock'); // its node has no `locked` at all
  await menu(builder, 'Lock D', 'Unlock');
  await expect(builder.getByText('2 changed')).toBeVisible();
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();
  const lock = async (id) => (await flows(request)).find((n) => n.id === id)?.locked;
  await expect.poll(() => lock('e2e_lock_a'), { timeout: 15_000 }).toBe(true);
  expect(await lock('e2e_lock_d')).toBe(false);
  expect(await lock('e2e_lock_b')).toBeUndefined();

  // the runtime and the browser never see it: not in `init`, no badge on the live dashboard
  await expect.poll(async () => (await flows(request)).find((n) => n.id === 'e2e_lock_a')?.label).toBe('Lock A');
  const init = await initOf();
  expect(init.widgets.map((w) => w.id)).toContain('e2e_lock_a');
  expect(JSON.stringify(init)).not.toContain('locked');
  const live = await context.newPage();
  await live.goto('/tessera/#/lock');
  await expect(live.locator('[data-cell]')).toHaveCount(6);
  await expect(live.getByRole('img', { name: /^Locked/ })).toHaveCount(0);
  await expect(live.getByRole('button', { name: /^Move / })).toHaveCount(0);
});

test('a locked widget made in this builder session stays locked after Apply (duplicate of a locked one)', async ({
  page: editor,
  context,
}) => {
  await openTesseraSidebar(editor);
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator('.tessera-page[data-id="e2e_lock_page"]').getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  await expect(builder.locator('[data-cell]')).toHaveCount(6);
  await expect(builder.getByText('No changes')).toBeVisible();
  await menu(builder, 'Lock A', 'Lock');
  await menu(builder, 'Lock A', 'Duplicate');
  await expect(builder.locator('[data-cell]')).toHaveCount(7);
  await expect(builder.getByRole('button', { name: 'Move Lock A (locked)' })).toHaveCount(2);
  await builder
    .getByRole('button', { name: /^Apply/ })
    .first()
    .click();
  await expect(builder.getByText(/Applied/)).toBeVisible();
  await expect(builder.getByRole('button', { name: 'Move Lock A (locked)' })).toHaveCount(2);
});

test('align with a locked reference: the locked widget stays, the others move to it, with a notice', async ({
  page,
}) => {
  await open(page);
  await menu(page, 'Lock B', 'Lock');
  await pick(page, 'Lock B');
  await mover(page, 'Lock C').click({ modifiers: ['Shift'] });
  await page
    .getByRole('group', { name: 'Align and distribute' })
    .getByRole('button', { name: 'Align right edges' })
    .click();
  expect(await geo(page, 'b')).toEqual(START.b); // locked: stays
  expect(await geo(page, 'c')).toEqual([4, 2, 3, 1]); // C's right edge is B's
  await expect(hint(page)).toBeVisible();
  await page.keyboard.press('Control+z'); // one undo step
  expect(await geo(page, 'c')).toEqual(START.c);
});

test('Move to page with a mixed selection takes only the unlocked widgets', async ({ page }) => {
  await open(page);
  await menu(page, 'Lock A', 'Lock');
  await pick(page, 'Lock A');
  await mover(page, 'Lock C').click({ modifiers: ['Shift'] });
  // #196: with a selection the bar's Move-to select is in the More menu (R3 moves it there).
  await page.getByRole('toolbar', { name: 'Layout editor' }).getByRole('button', { name: 'More' }).click();
  const more = page.getByRole('menu', { name: 'More actions' });
  await more.getByRole('menuitem', { name: 'Move to page' }).click();
  await more
    .getByRole('menu', { name: 'Move to page' })
    .getByRole('menuitem', { name: 'Lock target', exact: true })
    .click();
  await expect(cell(page, 'c')).toHaveCount(0);
  await expect(cell(page, 'a')).toHaveCount(1);
  expect(await geo(page, 'a')).toEqual(START.a);
  await expect(hint(page)).toBeVisible();
  await page.getByLabel('Page', { exact: true }).selectOption('lock-target');
  await expect(cell(page, 'c')).toHaveCount(1);
  await expect(cell(page, 'side')).toHaveCount(1);
});

test('the inspector: Region and the phone order and rows are disabled while the widget is locked', async ({ page }) => {
  await page.goto('/tessera/?edit=1#/lock-target');
  await expect(cell(page, 'side')).toBeVisible();
  const region = page.locator('.field', { has: page.locator('.lbl', { hasText: 'Region' }) }).locator('select');
  await pick(page, 'Lock Side');
  await expect(region).toBeEnabled();
  await expect(page.getByRole('spinbutton', { name: 'Phone order' })).toBeEnabled();
  await lockToggle(page).check();
  await expect(region).toBeDisabled();
  await expect(page.getByRole('spinbutton', { name: 'Phone order' })).toBeDisabled();
  await expect(page.getByRole('spinbutton', { name: 'Phone rows' })).toBeDisabled();
  await expect(page.getByRole('spinbutton', { name: 'Column' })).toBeDisabled();
  await lockToggle(page).uncheck();
  await expect(region).toBeEnabled();
  await expect(page.getByRole('spinbutton', { name: 'Phone rows' })).toBeEnabled();
});

test('the × of a new widget: a copy of a locked widget is locked and has none, unlocked it discards the copy', async ({
  page,
}) => {
  await open(page);
  await menu(page, 'Lock A', 'Lock');
  await menu(page, 'Lock A', 'Duplicate');
  await expect(page.locator('[data-cell]')).toHaveCount(7);
  await expect(page.getByRole('button', { name: 'Move Lock A (locked)' })).toHaveCount(2);
  await expect(page.getByRole('button', { name: /^Discard / })).toHaveCount(0);
  await page.keyboard.press('Delete'); // the duplicate is the selection: locked, so it stays
  await expect(page.locator('[data-cell]')).toHaveCount(7);
  await lockToggle(page).uncheck();
  await page.getByRole('button', { name: 'Discard Lock A' }).click();
  await expect(page.locator('[data-cell]')).toHaveCount(6);
  await expect(page.getByRole('button', { name: 'Move Lock A (locked)' })).toHaveCount(1);
});

test('a repeated notice lasts 3.5 s from the last one, not from the first', async ({ page }) => {
  await open(page);
  await menu(page, 'Lock A', 'Lock');
  await pick(page, 'Lock A');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('ArrowRight');
  await expect(hint(page)).toBeVisible();
  await page.waitForTimeout(2500);
  await page.keyboard.press('ArrowRight'); // renews it
  await page.waitForTimeout(2000); // 4.5 s after the first, 2 s after the second
  await expect(hint(page)).toBeVisible();
  await expect(hint(page)).toBeHidden({ timeout: 5000 });
});
