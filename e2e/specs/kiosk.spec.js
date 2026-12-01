// #151: kiosk is a display mode, separate from the navigation. `?kiosk` turns it on for a screen, `?kiosk=0` off,
// "Kiosk by default" decides otherwise; the page fills the screen, the dashboard's own navigation shows while the
// pointer moves, and the rotation and the arrow keys only visit the pages included in kiosk. A dashboard saved with
// the old `nav: 'kiosk'` is the top bar in kiosk by default. Each describe deploys its own dashboard (pages A, B, C;
// B is left out of the kiosk) over the shared flows; useFlow restores them.
const { test, expect } = require('@playwright/test');
const { deployFlows, useFlow } = require('../helpers');

useFlow(test);
test.use({ viewport: { width: 1400, height: 900 } });

const dashboard = (base) => [
  { id: 'e2e_k_tab', type: 'tab', label: 'e2e kiosk' },
  { id: 'e2e_k_base', type: 'tessera-base', title: 'Kiosk e2e', path: 'tessera', ...base },
  ...[
    ['a', 'Alpha', true],
    ['b', 'Bravo', false],
    ['c', 'Charlie', true],
  ].flatMap(([id, title, kiosk], i) => [
    {
      id: `e2e_k_page_${id}`,
      type: 'tessera-page',
      base: 'e2e_k_base',
      title,
      path: id,
      order: i,
      layout: 'grid',
      kiosk,
    },
    {
      id: `e2e_k_stat_${id}`,
      type: 'tessera-stat',
      z: 'e2e_k_tab',
      page: `e2e_k_page_${id}`,
      label: `Stat ${title}`,
      width: 3,
      height: 1,
      order: 0,
      wires: [],
    },
  ]),
  // controls on page A: the arrow keys belong to them in kiosk
  {
    id: 'e2e_k_input',
    type: 'tessera-input',
    z: 'e2e_k_tab',
    page: 'e2e_k_page_a',
    label: 'Note',
    width: 4,
    height: 1,
    order: 1,
    wires: [],
  },
  {
    id: 'e2e_k_slider',
    type: 'tessera-slider',
    z: 'e2e_k_tab',
    page: 'e2e_k_page_a',
    label: 'Level',
    min: 0,
    max: 100,
    step: 1,
    width: 4,
    height: 1,
    order: 2,
    wires: [],
  },
];
const deploy = (base) => test.beforeAll(({ request }) => deployFlows(request, dashboard(base)));

const pagesNav = (page) => page.getByRole('navigation', { name: 'Pages' });
const hashes = (page) => page.evaluate(() => window.__hashes.slice());
const track = (page) =>
  page.evaluate(() => {
    window.__hashes = [];
    addEventListener('hashchange', () => window.__hashes.push(location.hash));
  });

test.describe('Sidebar dashboard, rotating every second', () => {
  deploy({ nav: 'sidebar', kioskRotate: 1 });

  test('without ?kiosk: the normal app, nothing rotates', async ({ page }) => {
    await page.goto('/tessera/#/a');
    await expect(pagesNav(page)).toBeVisible();
    await track(page);
    await page.waitForTimeout(2500);
    expect(await hashes(page)).toEqual([]);
  });

  test('?kiosk: no chrome, the page fills the screen and the rotation skips the page left out', async ({ page }) => {
    await page.goto('/tessera/?kiosk#/a');
    await expect(page.locator('[data-cell="e2e_k_stat_a"]')).toBeVisible();
    await expect(pagesNav(page)).toBeHidden();
    expect((await page.locator('main').boundingBox()).x).toBe(0); // no room kept for the sidebar
    await track(page);
    await expect.poll(async () => (await hashes(page)).length, { timeout: 8000 }).toBeGreaterThanOrEqual(3);
    expect((await hashes(page)).slice(0, 3)).toEqual(['#/c', '#/a', '#/c']); // never #/b
  });

  test('pointer move shows the sidebar, any page is reachable, then it hides again and the rotation waits', async ({
    page,
  }) => {
    await page.goto('/tessera/?kiosk#/a');
    await expect(page.locator('[data-cell="e2e_k_stat_a"]')).toBeVisible();
    await expect(pagesNav(page)).toBeHidden();
    await page.mouse.move(200, 200);
    await expect(pagesNav(page)).toBeVisible();
    await pagesNav(page).getByRole('link', { name: 'Bravo' }).click(); // not included in kiosk
    await expect(page.locator('[data-cell="e2e_k_stat_b"]')).toBeVisible();
    await expect(pagesNav(page)).toBeHidden({ timeout: 8000 }); // a few seconds after the last movement
    expect(page.url()).toMatch(/#\/b$/); // the rotation (1 s) pauses 30 s after interaction
  });

  test('arrow keys step through the included pages, also from one left out', async ({ page }) => {
    await page.goto('/tessera/?kiosk#/a');
    await expect(page.locator('[data-cell="e2e_k_stat_a"]')).toBeVisible();
    const stat = (id) => page.locator(`[data-cell="e2e_k_stat_${id}"]`);
    await page.keyboard.press('ArrowRight');
    await expect(stat('c')).toBeVisible(); // B is skipped
    await page.keyboard.press('ArrowLeft');
    await expect(stat('a')).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(stat('c')).toBeVisible(); // wraps
    await page.goto('/tessera/?kiosk#/b');
    await expect(stat('b')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(stat('c')).toBeVisible(); // from a page left out: the next included one
  });

  test('arrow keys belong to the control being used: a text input, a slider, a modifier', async ({ page }) => {
    await page.goto('/tessera/?kiosk#/a');
    const stat = page.locator('[data-cell="e2e_k_stat_a"]');
    await expect(stat).toBeVisible();
    await page.mouse.move(600, 600); // someone is here: the 1 s rotation waits 30 s
    // typing: the caret moves, the page stays
    const note = page.getByRole('textbox', { name: 'Note' });
    await note.fill('abc');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.type('X');
    await expect(note).toHaveValue('aXbc');
    // a slider: the arrow changes its value
    const level = page.getByRole('slider', { name: 'Level' });
    const before = Number(await level.inputValue());
    await level.focus();
    await page.keyboard.press('ArrowRight');
    await expect(level).toHaveValue(String(before + 1));
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/#\/a$/);
    await expect(stat).toBeVisible();
    // a modifier keeps the browser's own shortcut (Alt+← is "back")
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Shift+ArrowRight');
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/#\/a$/);
    // and without a control, the same key steps pages
    await page.keyboard.press('ArrowRight');
    await expect(page).toHaveURL(/#\/c$/);
  });

  test('arrow keys do nothing outside kiosk', async ({ page }) => {
    await page.goto('/tessera/#/a');
    await expect(page.locator('[data-cell="e2e_k_stat_a"]')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(300);
    expect(page.url()).toMatch(/#\/a$/);
  });
});

test.describe('Sidebar + top bar dashboard, Kiosk by default, no rotation', () => {
  deploy({ nav: 'sidebar-topbar', kioskDefault: true });

  test('kiosk without a query; ?kiosk=0 turns it off on that screen; pointer move shows both bars', async ({
    page,
  }) => {
    await page.goto('/tessera/#/a');
    await expect(page.locator('[data-cell="e2e_k_stat_a"]')).toBeVisible();
    await expect(pagesNav(page)).toBeHidden();
    await expect(page.getByRole('banner')).toBeHidden();
    await page.mouse.move(300, 300);
    await expect(pagesNav(page)).toBeVisible();
    await expect(page.getByRole('banner')).toBeVisible();
    await expect(page.getByRole('main').getByRole('heading', { name: 'Alpha' })).toBeVisible(); // the page title stays in the page

    await page.goto('/tessera/?kiosk=0#/a');
    await expect(pagesNav(page)).toBeVisible();
    await expect(page.getByRole('banner')).toBeVisible();
    expect((await page.locator('main').boundingBox()).x).toBeGreaterThan(200);
    await page.waitForTimeout(3500);
    await expect(pagesNav(page)).toBeVisible(); // the normal app keeps its navigation
  });
});

test.describe('dashboard saved with the old nav "kiosk"', () => {
  deploy({ nav: 'kiosk', kioskRotate: 1 });

  test('still a kiosk: no chrome, rotating; the top bar and the status show on interaction', async ({ page }) => {
    await page.goto('/tessera/#/a');
    await expect(page.locator('[data-cell="e2e_k_stat_a"]')).toBeVisible();
    await expect(pagesNav(page)).toBeHidden();
    await track(page);
    await expect.poll(async () => (await hashes(page)).length, { timeout: 8000 }).toBeGreaterThanOrEqual(2);
    expect((await hashes(page)).slice(0, 2)).toEqual(['#/c', '#/a']);
    await page.mouse.move(300, 300);
    await expect(pagesNav(page)).toBeVisible();
    await expect(page.getByText('Live')).toBeVisible();
    // slides over the page (it doesn't push it down)
    await expect.poll(() => page.evaluate(() => document.querySelector('header').getBoundingClientRect().top)).toBe(0);
    expect((await page.locator('main').boundingBox()).y).toBe(0);
  });

  test('?kiosk=0 shows it as a top bar dashboard', async ({ page }) => {
    await page.goto('/tessera/?kiosk=0#/a');
    await expect(pagesNav(page)).toBeVisible();
    await page.waitForTimeout(3500);
    await expect(pagesNav(page)).toBeVisible();
  });
});
