// #107 layers panel, on e2e/fixtures/layers.flow.json: page "Layers" (sidebar-left) with the section Pumps (6×3, framing Pump A
// and Pump B), the loose gauges Tank 1 and Tank 2, twelve Filler gauges below them and Side switch in
// the sidebar region. The "Widgets | Layers" tab pair of the palette column lists the page as a tree (page → region →
// section → widgets, in the canvas's reading order, regions without widgets left out) that selects on the canvas and shows
// its selection (both ways), filters by label or type, hides tiles in the editor (this session only: Apply stays at "No
// changes", a reload shows everything) and locks from the tree, with the keyboard of an ARIA tree. Nothing here applies.
const { test, expect } = require('@playwright/test');

test.use({ viewport: { width: 1600, height: 640 } }); // short: the 22 rows don't fit, the tree has to scroll

const cell = (page, id) => page.locator(`[data-cell="e2e_layers_${id}"]`);
const mover = (page, name) => page.getByRole('button', { name: new RegExp(`^Move ${name}`) });
const tree = (page) => page.getByRole('tree', { name: /^Layers/ });
const row = (page, name) => tree(page).getByRole('treeitem', { name, exact: true });
const rows = (page) => tree(page).getByRole('treeitem');
const toggle = (page, verb, name) => page.getByRole('button', { name: `${verb} ${name}`, exact: true });
const marked = (page, id) => cell(page, id).locator('.edit-overlay.selected');
const badges = (page) => page.getByRole('img', { name: /^Locked/ });

const FILLERS = Array.from({ length: 12 }, (_, i) => `Filler ${i + 1}`);
const ALL = ['Layers', 'Sidebar', 'Side switch', 'Main', 'Pumps', 'Pump A', 'Pump B', 'Tank 1', 'Tank 2', ...FILLERS];

async function open(page) {
  await page.goto('/tessera/?edit=1#/layers');
  await expect(page.locator('[data-cell]')).toHaveCount(18);
  await expect(page.locator('.skel')).toHaveCount(0);
  await expect(page.getByText('No changes')).toBeVisible();
  await page.getByRole('tab', { name: 'Layers' }).click();
  await expect(rows(page)).toHaveCount(ALL.length);
}

test('a Widgets | Layers tab pair in the palette column: Widgets is the palette as before, the choice is builder-local', async ({
  page,
}) => {
  await page.goto('/tessera/?edit=1#/layers');
  await expect(page.getByText('No changes')).toBeVisible();
  const widgets = page.getByRole('tab', { name: 'Widgets' });
  const layers = page.getByRole('tab', { name: 'Layers' });
  await expect(widgets).toHaveAttribute('aria-selected', 'true');
  await expect(layers).toHaveAttribute('aria-selected', 'false');
  await expect(page.getByLabel('Search components')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add Gauge' })).toBeVisible();
  await expect(tree(page)).toHaveCount(0);

  await layers.click();
  await expect(layers).toHaveAttribute('aria-selected', 'true');
  await expect(tree(page)).toBeVisible();
  await expect(page.getByLabel('Search components')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add Gauge' })).toHaveCount(0);

  // the arrows switch tabs; the palette is back with its search
  await layers.press('ArrowLeft');
  await expect(widgets).toHaveAttribute('aria-selected', 'true');
  await expect(widgets).toBeFocused();
  await expect(page.getByLabel('Search components')).toBeVisible();
  await expect(page.getByText('No changes')).toBeVisible();

  // the palette still adds: dropping a gauge on the page makes a new widget, listed in the tree
  const box = await mover(page, 'Tank 1').boundingBox();
  const from = await page.getByRole('button', { name: 'Add Gauge' }).boundingBox();
  await page.mouse.move(from.x + 40, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 200, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('[data-cell]')).toHaveCount(19);
  await layers.click();
  await expect(rows(page)).toHaveCount(ALL.length + 1);
});

test('the tree: page → region → section → widgets in reading order, the type icon and the label, levels and expanded state', async ({
  page,
}) => {
  await open(page);
  // reading order of the canvas: the sidebar region, then main (the section first, then the loose widgets by row and column)
  await expect(rows(page)).toHaveText(ALL);
  const level = { Layers: 1, Sidebar: 2, Main: 2, 'Side switch': 3, Pumps: 3, 'Tank 1': 3, 'Pump A': 4, 'Pump B': 4 };
  for (const [name, n] of Object.entries(level)) await expect(row(page, name)).toHaveAttribute('aria-level', String(n));
  await expect(row(page, 'Main')).toHaveAttribute('aria-expanded', 'true');
  await expect(row(page, 'Pumps')).toHaveAttribute('aria-expanded', 'true');
  await expect(row(page, 'Tank 1')).not.toHaveAttribute('aria-expanded');
  await expect(tree(page)).toHaveAttribute('aria-multiselectable', 'true');
  // a widget's row has its catalog icon (a lazy SVG file)
  await expect(row(page, 'Tank 1').locator('.ico svg > *').first()).toBeAttached();
  await expect(row(page, 'Pumps').locator('.ico svg > *').first()).toBeAttached();

  // a group closes and opens again
  await toggle(page, 'Collapse', 'Pumps').click();
  await expect(row(page, 'Pumps')).toHaveAttribute('aria-expanded', 'false');
  await expect(row(page, 'Pump A')).toHaveCount(0);
  await row(page, 'Main').click(); // a region row opens and closes on a click
  await expect(rows(page)).toHaveText(['Layers', 'Sidebar', 'Side switch', 'Main']);
  await row(page, 'Main').click();
  await expect(row(page, 'Tank 1')).toBeVisible();
  await expect(row(page, 'Pump A')).toHaveCount(0); // Pumps is still closed
  await expect(page.getByText('No changes')).toBeVisible();
});

test('click selects on the canvas (Shift and Ctrl add), the canvas selection shows in the tree, scrolled into view and opened', async ({
  page,
}) => {
  await open(page);
  await row(page, 'Tank 1').click();
  await expect(row(page, 'Tank 1')).toHaveAttribute('aria-selected', 'true');
  await expect(marked(page, 't1')).toBeVisible();
  await expect(marked(page, 't2')).toHaveCount(0);

  await row(page, 'Pump A').click({ modifiers: ['Shift'] });
  await row(page, 'Tank 2').click({ modifiers: ['Control'] });
  await expect(page.getByText('3 selected')).toBeVisible();
  for (const id of ['t1', 'pa', 't2']) await expect(marked(page, id)).toBeVisible();
  await row(page, 'Tank 2').click({ modifiers: ['Control'] }); // again: out of the selection, like on the canvas
  await expect(page.getByText('2 selected')).toBeVisible();
  await expect(row(page, 'Tank 2')).toHaveAttribute('aria-selected', 'false');

  // the other way: a click on the canvas
  await mover(page, 'Tank 2').click();
  await expect(row(page, 'Tank 2')).toHaveAttribute('aria-selected', 'true');
  await expect(row(page, 'Tank 1')).toHaveAttribute('aria-selected', 'false');
  await expect(row(page, 'Pump A')).toHaveAttribute('aria-selected', 'false');

  // the last widget is far down: its row is scrolled into view
  await expect(row(page, 'Filler 12')).not.toBeInViewport();
  await mover(page, 'Filler 12').click();
  await expect(row(page, 'Filler 12')).toHaveAttribute('aria-selected', 'true');
  await expect(row(page, 'Filler 12')).toBeInViewport();

  // a closed group is opened to show it
  await toggle(page, 'Collapse', 'Pumps').click();
  await toggle(page, 'Collapse', 'Sidebar').click();
  await expect(row(page, 'Pump A')).toHaveCount(0);
  await mover(page, 'Pump A').click();
  await expect(row(page, 'Pump A')).toHaveAttribute('aria-selected', 'true');
  await expect(row(page, 'Pump A')).toBeVisible();
  await expect(row(page, 'Side switch')).toHaveCount(0); // the other one stays closed
  await expect(page.getByText('No changes')).toBeVisible();
});

test('search by label or type, any case, keeps the ancestors of the matches', async ({ page }) => {
  await open(page);
  const search = page.getByLabel('Search layers');
  await search.fill('TANK');
  await expect(rows(page)).toHaveText(['Layers', 'Main', 'Tank 1', 'Tank 2']);
  await search.fill('PUMP B'); // every word has to match: not Pump A
  await expect(rows(page)).toHaveText(['Layers', 'Main', 'Pumps', 'Pump B']);
  await search.fill('section'); // a type
  await expect(rows(page)).toHaveText(['Layers', 'Main', 'Pumps']);
  await search.fill('Switch');
  await expect(rows(page)).toHaveText(['Layers', 'Sidebar', 'Side switch']);
  await search.fill('nothing like this');
  await expect(rows(page)).toHaveText(['Layers']);
  await expect(page.getByText('No layers match')).toBeVisible();

  // a closed group is open while searching, and a found row selects like any other
  await search.fill('');
  await toggle(page, 'Collapse', 'Pumps').click();
  await search.fill('pump b');
  await expect(rows(page)).toHaveText(['Layers', 'Main', 'Pumps', 'Pump B']);
  await row(page, 'Pump B').click();
  await expect(marked(page, 'pb')).toBeVisible();
  await search.press('Escape'); // clears the search, not the selection
  await expect(search).toHaveValue('');
  await expect(rows(page)).toHaveCount(ALL.length); // Pumps was opened to show the selected Pump B
  await expect(marked(page, 'pb')).toBeVisible();
});

test('hide in editor: the tile is gone from the canvas (and not hit-testable) but not from the flow, Apply or the live dashboard; a reload shows it', async ({
  page,
}) => {
  await open(page);
  const box = await cell(page, 't1').boundingBox();
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const under = () =>
    page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-cell]')?.dataset.cell ?? null, at);
  expect(await under()).toBe('e2e_layers_t1');

  await toggle(page, 'Hide', 'Tank 1').click();
  await expect(toggle(page, 'Hide', 'Tank 1')).toHaveAttribute('aria-pressed', 'true');
  await expect(cell(page, 't1')).toBeHidden();
  expect(await under()).not.toBe('e2e_layers_t1');
  await expect(cell(page, 't2')).toBeVisible();
  await expect(row(page, 'Tank 1')).toBeVisible(); // still listed, to show it again
  await expect(page.getByText('No changes')).toBeVisible();

  // the live dashboard is untouched
  const live = await page.context().newPage();
  await live.goto('/tessera/#/layers');
  await expect(live.locator('[data-cell="e2e_layers_t1"]')).toBeVisible();
  await live.close();

  // a hidden section hides its frame only: its members stay
  await toggle(page, 'Hide', 'Pumps').click();
  await expect(cell(page, 'zone')).toBeHidden();
  await expect(cell(page, 'pa')).toBeVisible();
  await expect(cell(page, 'pb')).toBeVisible();
  await expect(page.getByText('No changes')).toBeVisible();

  // showing it again, then a reload: everything is back
  await toggle(page, 'Hide', 'Tank 1').click();
  await expect(cell(page, 't1')).toBeVisible();
  await expect(toggle(page, 'Hide', 'Tank 1')).toHaveAttribute('aria-pressed', 'false');
  await toggle(page, 'Hide', 'Tank 2').click();
  await expect(cell(page, 't2')).toBeHidden();
  await page.reload();
  await expect(page.locator('[data-cell]')).toHaveCount(18);
  await expect(page.locator('.skel')).toHaveCount(0);
  for (const id of ['t1', 't2', 'zone']) await expect(cell(page, id)).toBeVisible();
  await page.getByRole('tab', { name: 'Layers' }).click();
  await expect(toggle(page, 'Hide', 'Tank 2')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('No changes')).toBeVisible();
});

test('lock from the tree: the state shows, the members of a locked section show it too', async ({ page }) => {
  await open(page);
  await expect(toggle(page, 'Lock', 'Tank 1')).toHaveAttribute('aria-pressed', 'false');
  await expect(badges(page)).toHaveCount(0);

  await toggle(page, 'Lock', 'Tank 1').click();
  await expect(toggle(page, 'Lock', 'Tank 1')).toHaveAttribute('aria-pressed', 'true');
  await expect(badges(page)).toHaveCount(1);
  await expect(page.getByText('1 changed')).toBeVisible();
  await page.keyboard.press('Control+z'); // one undo step, like the inspector's toggle
  await expect(toggle(page, 'Lock', 'Tank 1')).toHaveAttribute('aria-pressed', 'false');
  await expect(badges(page)).toHaveCount(0);
  await expect(page.getByText('No changes')).toBeVisible();
  await toggle(page, 'Lock', 'Tank 2').click();

  // a section locks its frame and what it frames: the members show it, derived (their own switch is untouched)
  await toggle(page, 'Lock', 'Pumps').click();
  await expect(toggle(page, 'Lock', 'Pumps')).toHaveAttribute('aria-pressed', 'true');
  for (const name of ['Pump A', 'Pump B']) {
    await expect(toggle(page, 'Lock', name)).toHaveAttribute('title', 'Locked by its section');
    await expect(toggle(page, 'Lock', name)).toHaveAttribute('aria-pressed', 'false');
  }
  await expect(badges(page)).toHaveCount(4); // Tank 2, the section, its two members
  await expect(toggle(page, 'Lock', 'Tank 1')).not.toHaveAttribute('title', 'Locked by its section');

  await toggle(page, 'Lock', 'Pumps').click();
  await expect(toggle(page, 'Lock', 'Pump A')).not.toHaveAttribute('title', 'Locked by its section');
  await expect(badges(page)).toHaveCount(1); // Tank 2 only
});

test('keyboard: an ARIA tree with a roving tabindex; arrows move, Right/Left open and close, Home/End, Enter selects', async ({
  page,
}) => {
  await open(page);
  const focusable = tree(page).locator('[role="treeitem"][tabindex="0"]');
  await expect(focusable).toHaveCount(1);
  await expect(focusable).toHaveAccessibleName('Layers');

  await row(page, 'Tank 1').focus();
  await expect(focusable).toHaveAccessibleName('Tank 1');
  await page.keyboard.press('ArrowDown');
  await expect(row(page, 'Tank 2')).toBeFocused();
  await expect(focusable).toHaveAccessibleName('Tank 2');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(row(page, 'Pump B')).toBeFocused();
  await page.keyboard.press('End');
  await expect(row(page, 'Filler 12')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(row(page, 'Filler 12')).toBeFocused(); // stops at the end
  await page.keyboard.press('Home');
  await expect(row(page, 'Layers')).toBeFocused();

  // Left closes an open group, Right opens it, Right again enters it, Left goes back to the parent
  await row(page, 'Pumps').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(row(page, 'Pumps')).toHaveAttribute('aria-expanded', 'false');
  await expect(row(page, 'Pump A')).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await expect(row(page, 'Pumps')).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(row(page, 'Pump A')).toBeFocused();
  await page.keyboard.press('ArrowLeft'); // a leaf: its parent
  await expect(row(page, 'Pumps')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft'); // closed: its parent, the region
  await expect(row(page, 'Main')).toBeFocused();
  await page.keyboard.press('Enter'); // a group: opens and closes
  await expect(row(page, 'Main')).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await expect(row(page, 'Main')).toHaveAttribute('aria-expanded', 'true');

  // Enter selects, as a click does (Shift adds)
  await row(page, 'Tank 1').focus();
  await page.keyboard.press('Enter');
  await expect(marked(page, 't1')).toBeVisible();
  await expect(row(page, 'Tank 1')).toHaveAttribute('aria-selected', 'true');
  // with one widget selected the arrows would nudge it on the canvas: in the tree they only move the focus
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect(row(page, 'Tank 2')).toBeFocused();
  await expect(page.getByText('1 selected')).toBeVisible();
  await expect(page.getByText('No changes')).toBeVisible();
  await row(page, 'Filler 1').focus();
  await page.keyboard.press('Shift+Enter');
  await expect(page.getByText('2 selected')).toBeVisible();

  // the keys belong to the tree: they didn't nudge the selected widgets or start an inline edit, nothing changed
  await expect(page.getByText('No changes')).toBeVisible();
  await expect(row(page, 'Filler 1')).toBeFocused();

  // the toggles are reachable with Tab from their row, with their own names
  await row(page, 'Tank 2').focus();
  await page.keyboard.press('Tab');
  await expect(toggle(page, 'Hide', 'Tank 2')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(cell(page, 't2')).toBeHidden();
  await page.keyboard.press('Tab');
  await expect(toggle(page, 'Lock', 'Tank 2')).toBeFocused();
  await expect(page.getByText('No changes')).toBeVisible();
});

// ---------------------------------------------------------------- drag and reorder in the tree (T3)
// e2e/fixtures/layers-drag.flow.json: page "Layers drag" (sidebar-left): Side 1-3 (stack), in main the sections Zone (0,0 6×3, framing
// Mem A and Mem B) and Zone 2 (0,4 6×2, framing Mem C), the loose Loose 1-3 (col 8, rows 0-2) and Wide (12 wide, row 8).
// A row is dragged onto another (top half: before it; bottom half: after it; over a section: into its frame; over a region:
// the end of it) or moved with Alt+Up / Alt+Down; the widget takes the cell of the sibling it goes before and the page settles as
// for a canvas drag. One undo step; locked widgets neither move nor are pushed; nothing here applies.
const { settledBox } = require('../helpers');

test.describe('drag and reorder in the tree', () => {
  test.use({ viewport: { width: 1600, height: 900 } });

  const cellOf = (page, id) => page.locator(`[data-cell="e2e_ld_${id}"]`);
  // [col, row, width, height] as the grid shows it
  const geo = (page, id) =>
    cellOf(page, id).evaluate((el) => {
      const n = (k) => Number(el.style.getPropertyValue(k));
      return [n('--cs') - 1, n('--rs') - 1, n('--w'), n('--h')];
    });
  // the order of some rows (the others left out)
  const among = (page, list) =>
    expect.poll(async () => (await rows(page).allTextContents()).map((t) => t.trim()).filter((t) => list.includes(t)));
  const inRegion = (page, region, id) => page.locator(`[data-region="${region}"] [data-cell="e2e_ld_${id}"]`);
  const START = [
    'Layers drag',
    'Sidebar',
    'Side 1',
    'Side 2',
    'Side 3',
    'Main',
    'Zone',
    'Mem A',
    'Mem B',
    'Zone 2',
    'Mem C',
    'Loose 1',
    'Loose 2',
    'Loose 3',
    'Wide',
  ];

  async function openDrag(page) {
    await page.goto('/tessera/?edit=1#/layers-drag');
    await expect(page.locator('[data-cell]')).toHaveCount(12);
    await expect(page.locator('.skel')).toHaveCount(0);
    await expect(page.getByText('No changes')).toBeVisible();
    await page.getByRole('tab', { name: 'Layers' }).click();
    await expect(rows(page)).toHaveText(START);
  }

  // Drags the row `from` over the row `to` (frac: 0 top … 1 bottom of it) and drops it there, or leaves it there with `hold`.
  async function drag(page, from, to, frac = 0.25, hold = false) {
    const a = await settledBox(row(page, from), { expect });
    const b = await settledBox(row(page, to), { expect });
    await page.mouse.move(a.x + 70, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 70, b.y + b.height * frac, { steps: 10 });
    if (!hold) await page.mouse.up();
  }
  const hint = (page, text) => page.getByText(text);

  test('reorder within a region: the dropped widget takes the place before the row under it, the canvas follows, one undo restores', async ({
    page,
  }) => {
    await openDrag(page);
    await drag(page, 'Loose 3', 'Loose 1', 0.2, true);
    await expect(tree(page).locator('.drop-before')).toHaveCount(1); // the indicator, with the colour of the theme
    await expect(row(page, 'Loose 1')).toHaveClass(/drop-before/);
    await page.mouse.up();
    await expect(rows(page)).toHaveText([...START.slice(0, 11), 'Loose 3', 'Loose 1', 'Loose 2', 'Wide']);
    expect(await geo(page, 'l3')).toEqual([8, 0, 3, 1]); // it took the cell, the others yielded below it
    expect((await geo(page, 'l1'))[1]).toBeLessThan((await geo(page, 'l2'))[1]);
    await expect(page.getByText(/changed/)).toBeVisible();
    await expect(tree(page).locator('.drop-before, .drop-after, .drop-into')).toHaveCount(0);

    await page.keyboard.press('Control+z'); // one step
    await expect(rows(page)).toHaveText(START);
    expect(await geo(page, 'l3')).toEqual([8, 2, 3, 1]);
    await expect(page.getByText('No changes')).toBeVisible();

    // the bottom half of a row: after it
    await drag(page, 'Loose 1', 'Loose 2', 0.8);
    await expect(rows(page)).toHaveText([...START.slice(0, 11), 'Loose 2', 'Loose 1', 'Loose 3', 'Wide']);
    await page.keyboard.press('Control+z');
    // a drop that goes nowhere (on the page, on itself, where it is) changes nothing
    await drag(page, 'Loose 1', 'Loose 1', 0.5);
    await drag(page, 'Loose 1', 'Loose 2', 0.2);
    const box = await cellOf(page, 'wide').boundingBox();
    await drag(page, 'Loose 2', 'Loose 3', 0.5, true);
    await page.mouse.move(box.x + 200, box.y + 20, { steps: 5 });
    await expect(tree(page).locator('.drop-before, .drop-after, .drop-into')).toHaveCount(0);
    await page.mouse.up();
    await expect(rows(page)).toHaveText(START);
    await expect(page.getByText('No changes')).toBeVisible();
    // a plain click still selects
    await row(page, 'Loose 2').click();
    await expect(row(page, 'Loose 2')).toHaveAttribute('aria-selected', 'true');
  });

  test('move to another region: onto its row (the end of it) or a row of it (before it); stack regions keep their order', async ({
    page,
  }) => {
    await openDrag(page);
    await drag(page, 'Loose 2', 'Sidebar', 0.5);
    await expect(inRegion(page, 'side', 'l2')).toHaveCount(1);
    await expect(rows(page)).toHaveText([
      ...START.slice(0, 5),
      'Loose 2',
      'Main',
      ...START.slice(6, 12),
      'Loose 3',
      'Wide',
    ]);
    await page.keyboard.press('Control+z');
    await expect(inRegion(page, 'main', 'l2')).toHaveCount(1);
    await expect(rows(page)).toHaveText(START);

    // a stack widget to the grid: it gets a cell below everything
    await drag(page, 'Side 1', 'Main', 0.5);
    await expect(inRegion(page, 'main', 's1')).toHaveCount(1);
    expect((await geo(page, 's1'))[1]).toBeGreaterThanOrEqual(9);
    await expect(row(page, 'Side 1')).toHaveAttribute('aria-level', '3');
    await page.keyboard.press('Control+z');

    // inside a stack region: order
    await drag(page, 'Side 3', 'Side 1', 0.2);
    await expect(rows(page)).toHaveText(['Layers drag', 'Sidebar', 'Side 3', 'Side 1', 'Side 2', ...START.slice(5)]);
    await page.keyboard.press('Control+z');
    // before a row of another region
    await drag(page, 'Loose 1', 'Side 2', 0.2);
    await expect(inRegion(page, 'side', 'l1')).toHaveCount(1);
    await expect(rows(page)).toHaveText([
      'Layers drag',
      'Sidebar',
      'Side 1',
      'Loose 1',
      'Side 2',
      'Side 3',
      ...START.slice(5, 11),
      ...START.slice(12),
    ]);
    await page.keyboard.press('Control+z');
    await expect(page.getByText('No changes')).toBeVisible();
  });

  test('a section moves with its members; a section does not go in a stack region', async ({ page }) => {
    await openDrag(page);
    const before = await Promise.all(['zone', 'ma', 'mb', 'zone2', 'mc'].map((id) => geo(page, id)));
    expect(before.map((g) => g.slice(0, 2))).toEqual([
      [0, 0],
      [0, 0],
      [3, 1],
      [0, 4],
      [0, 4],
    ]);

    // Zone 2 before Zone: it takes its cell, Zone yields with Mem A and Mem B
    await drag(page, 'Zone 2', 'Zone', 0.1);
    await among(page, ['Zone 2', 'Mem C', 'Zone', 'Mem A', 'Mem B']).toEqual([
      'Zone 2',
      'Mem C',
      'Zone',
      'Mem A',
      'Mem B',
    ]);
    expect((await geo(page, 'zone2')).slice(0, 2)).toEqual([0, 0]);
    expect((await geo(page, 'mc')).slice(0, 2)).toEqual([0, 0]);
    const zone = await geo(page, 'zone');
    expect(zone[1]).toBeGreaterThan(0);
    // its members moved by the same offset
    expect((await geo(page, 'ma')).slice(0, 2)).toEqual([0, zone[1]]);
    expect((await geo(page, 'mb')).slice(0, 2)).toEqual([3, zone[1] + 1]);
    await page.keyboard.press('Control+z');
    expect(await Promise.all(['zone', 'ma', 'mb', 'zone2', 'mc'].map((id) => geo(page, id)))).toEqual(before);

    // onto the region row: the end of the region, below everything
    await drag(page, 'Zone', 'Main', 0.5);
    const z = await geo(page, 'zone');
    expect(z[1]).toBeGreaterThanOrEqual(9);
    expect((await geo(page, 'ma')).slice(0, 2)).toEqual([0, z[1]]);
    expect((await geo(page, 'mb')).slice(0, 2)).toEqual([3, z[1] + 1]);
    await expect(row(page, 'Mem A')).toHaveAttribute('aria-level', '4'); // still its members
    await page.keyboard.press('Control+z');
    await expect(page.getByText('No changes')).toBeVisible();

    // not into a stack region, not over widgets or into a frame
    await drag(page, 'Zone', 'Sidebar', 0.5);
    await expect(hint(page, 'Sections go in grid regions')).toBeVisible();
    await expect(rows(page)).toHaveText(START);
    await drag(page, 'Zone', 'Loose 1', 0.2, true);
    await expect(tree(page).locator('.drop-before, .drop-after, .drop-into')).toHaveCount(0);
    await page.mouse.up();
    await drag(page, 'Zone', 'Mem C', 0.5);
    await expect(rows(page)).toHaveText(START);
    await expect(page.getByText('No changes')).toBeVisible();
  });

  test('into and out of a section: a widget dropped on a section row takes a free spot in its frame, if it fits', async ({
    page,
  }) => {
    await openDrag(page);
    await drag(page, 'Loose 1', 'Zone', 0.5);
    await expect(row(page, 'Loose 1')).toHaveAttribute('aria-level', '4');
    await among(page, ['Zone', 'Mem A', 'Loose 1', 'Mem B']).toEqual(['Zone', 'Mem A', 'Loose 1', 'Mem B']);
    expect((await geo(page, 'l1')).slice(0, 2)).toEqual([3, 0]); // the first free spot: next to Mem A
    await page.keyboard.press('Control+z');
    await expect(row(page, 'Loose 1')).toHaveAttribute('aria-level', '3');

    // the frame is full (or the widget too wide): nothing happens, and it says why
    await drag(page, 'Wide', 'Zone', 0.5);
    await expect(hint(page, 'It does not fit inside that section')).toBeVisible();
    await expect(rows(page)).toHaveText(START);
    await expect(page.getByText('No changes')).toBeVisible();

    // among the members: a member row, before it; the member leaves a frame onto a loose row
    await drag(page, 'Loose 2', 'Mem A', 0.2);
    await expect(row(page, 'Loose 2')).toHaveAttribute('aria-level', '4');
    await among(page, ['Zone', 'Loose 2', 'Mem A', 'Mem B']).toEqual(['Zone', 'Loose 2', 'Mem A', 'Mem B']);
    await page.keyboard.press('Control+z');
    await drag(page, 'Mem B', 'Loose 3', 0.2);
    await expect(row(page, 'Mem B')).toHaveAttribute('aria-level', '3'); // out of its frame
    await expect(row(page, 'Mem A')).toHaveAttribute('aria-level', '4');
    expect((await geo(page, 'mb')).slice(0, 2)).toEqual([8, 2]);
    await page.keyboard.press('Control+z');
    await expect(rows(page)).toHaveText(START);
  });

  test('locked rows are not draggable and nothing is pushed over a locked widget', async ({ page }) => {
    await openDrag(page);
    await page.getByRole('button', { name: 'Lock Loose 1', exact: true }).click();
    await expect(row(page, 'Loose 1')).toHaveAttribute('data-fixed', 'true');
    await expect(row(page, 'Loose 2')).not.toHaveAttribute('data-fixed');
    await drag(page, 'Loose 1', 'Loose 3', 0.8);
    await expect(hint(page, /Locked: unlock it/)).toBeVisible();
    await expect(rows(page)).toHaveText(START);
    expect(await geo(page, 'l1')).toEqual([8, 0, 3, 1]);

    // a drop that would take the cell of a locked widget is refused
    await drag(page, 'Loose 3', 'Loose 1', 0.2);
    await expect(hint(page, 'A locked widget is in the way')).toBeVisible();
    await expect(rows(page)).toHaveText(START);
    expect(await geo(page, 'l3')).toEqual([8, 2, 3, 1]);
    await expect(page.getByText('1 changed')).toBeVisible(); // only the lock

    // the members of a locked section are locked too
    await page.getByRole('button', { name: 'Lock Zone', exact: true }).click();
    await expect(row(page, 'Mem A')).toHaveAttribute('data-fixed', 'true');
    await drag(page, 'Mem A', 'Loose 2', 0.2);
    await expect(rows(page)).toHaveText(START);
    await drag(page, 'Loose 2', 'Zone', 0.5); // into a locked section
    await expect(rows(page)).toHaveText(START);
    expect(await geo(page, 'l2')).toEqual([8, 1, 3, 1]);
  });

  test('keyboard: Alt+Up / Alt+Down move a row one place among its siblings, the focus stays on it, one undo restores', async ({
    page,
  }) => {
    await openDrag(page);
    await row(page, 'Loose 2').click();
    await row(page, 'Loose 2').focus();
    await page.keyboard.press('Alt+ArrowUp');
    await expect(rows(page)).toHaveText([...START.slice(0, 11), 'Loose 2', 'Loose 1', 'Loose 3', 'Wide']);
    await expect(row(page, 'Loose 2')).toBeFocused();
    expect(await geo(page, 'l2')).toEqual([8, 0, 3, 1]); // not nudged on top of it
    await page.keyboard.press('Alt+ArrowUp'); // first of its kind: nothing
    await expect(rows(page)).toHaveText([...START.slice(0, 11), 'Loose 2', 'Loose 1', 'Loose 3', 'Wide']);
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Alt+ArrowDown');
    await expect(rows(page)).toHaveText([...START.slice(0, 11), 'Loose 1', 'Loose 3', 'Loose 2', 'Wide']);
    await expect(row(page, 'Loose 2')).toBeFocused();
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await expect(rows(page)).toHaveText(START);
    await expect(page.getByText('No changes')).toBeVisible();

    // in a stack region, among the members of a section, among the sections
    await row(page, 'Side 1').focus();
    await page.keyboard.press('Alt+ArrowDown');
    await expect(rows(page)).toHaveText(['Layers drag', 'Sidebar', 'Side 2', 'Side 1', 'Side 3', ...START.slice(5)]);
    await row(page, 'Mem B').focus();
    await page.keyboard.press('Alt+ArrowUp');
    await among(page, ['Mem B', 'Mem A']).toEqual(['Mem B', 'Mem A']);
    await row(page, 'Zone 2').focus();
    await page.keyboard.press('Alt+ArrowUp');
    await among(page, ['Zone 2', 'Zone']).toEqual(['Zone 2', 'Zone']);
    await expect(row(page, 'Zone 2')).toBeFocused();

    // a region row, a locked widget: nothing moves (the locked one says why)
    await row(page, 'Main').focus();
    await page.keyboard.press('Alt+ArrowDown');
    await expect(row(page, 'Main')).toBeFocused();
    await page.getByRole('button', { name: 'Lock Loose 1', exact: true }).click();
    await row(page, 'Loose 1').focus();
    await page.keyboard.press('Alt+ArrowDown');
    await expect(hint(page, /Locked: unlock it/)).toBeVisible();
  });
});
