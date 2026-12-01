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
