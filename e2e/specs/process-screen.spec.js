// S3 (synoptic UX): the `screen` page layout. The first widget of the page fills the area under the header as in a
// SCADA, the others stack below it, a page with another layout is untouched and the builder opens a screen page.
// Fixture: e2e/fixtures/process-screen.flow.json (page "Process screen" with a synoptic and a stat; page "Process grid"
// with the same on the grid layout). The spec changes no flow.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, watchErrors } = require('../helpers');

test.use({ viewport: { width: 1280, height: 800 } });

const box = (page, id) => page.locator(`[data-cell="${id}"]`).boundingBox();
const ready = async (page, path) => {
  await page.goto(`/tessera/#/${path}`);
  await expect(page.locator('.skel')).toHaveCount(0);
  await expect(page.locator('[data-cell]').first()).toBeVisible();
};
// the area the page owns: right of the sidebar nav and below the header, when the navigation style shows them
const available = (page) =>
  page.evaluate(() => {
    const edge = (sel, side) => {
      const el = document.querySelector(sel);
      return el && getComputedStyle(el).display !== 'none' ? el.getBoundingClientRect()[side] : 0;
    };
    const left = edge('.side-nav', 'right');
    const top = edge('header', 'bottom');
    return { width: innerWidth - left, height: innerHeight - top };
  });

test('the synoptic of a process screen covers the area under the header; the next widget still renders below it', async ({
  page,
}) => {
  await ready(page, 'scr');
  const area = await available(page);
  const syn = await box(page, 'e2e_scr_syn');
  expect((syn.width * syn.height) / (area.width * area.height)).toBeGreaterThanOrEqual(0.9);
  // its drawing fills the tile height too (not a fixed tile height): the svg is nearly as tall as the tile
  const svg = await page.locator('[data-cell="e2e_scr_syn"] svg').first().boundingBox();
  expect(svg.height / syn.height).toBeGreaterThan(0.9);
  // the second widget is rendered (after the first, below the fold) and the page scrolls to it
  const stat = page.locator('[data-cell="e2e_scr_stat"]');
  await expect(stat).toHaveCount(1);
  expect((await stat.boundingBox()).y).toBeGreaterThanOrEqual(syn.y + syn.height);
  await stat.scrollIntoViewIfNeeded();
  await expect(stat).toBeInViewport();
});

test('the first widget ends at the bottom of the viewport: no page scroll to see the whole graphic', async ({
  page,
}) => {
  await ready(page, 'scr');
  const { top, bottom, vh } = await page.evaluate(() => {
    const r = document.querySelector('[data-cell="e2e_scr_syn"]').getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, vh: innerHeight };
  });
  expect(top).toBeGreaterThanOrEqual(0);
  expect(bottom).toBeLessThanOrEqual(vh);
  expect(bottom).toBeGreaterThanOrEqual(vh - 16); // 8 px of page padding
});

test('on a phone the first widget keeps a 4:3 box at full width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await ready(page, 'scr');
  const syn = await box(page, 'e2e_scr_syn');
  expect(syn.width).toBeGreaterThan(390 - 40);
  expect(syn.width / syn.height).toBeCloseTo(4 / 3, 1);
});

test('a page with the grid layout is unchanged', async ({ page }) => {
  await ready(page, 'scr-grid');
  const syn = await box(page, 'e2e_scr_gsyn');
  const stat = await box(page, 'e2e_scr_gstat');
  // 6 of 12 columns and 4 rows of 104 px (+3 gaps of 16 px), the stat next to it: a grid, not a screen
  expect(syn.width).toBeLessThan(1280 * 0.55);
  expect(syn.height).toBeCloseTo(4 * 104 + 3 * 16, 0);
  expect(stat.x).toBeGreaterThanOrEqual(syn.x + syn.width);
  await expect(page.locator('main h1')).toHaveText('Process grid');
});

test('the builder opens a process screen page without errors and shows that its first widget fills the screen', async ({
  page: editor,
  context,
}) => {
  const problems = [];
  const watch = watchErrors(problems);
  watch(editor, 'editor');
  await openTesseraSidebar(editor);
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator('.tessera-page[data-id="e2e_scr_page"]').getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  watch(builder, 'builder');
  await expect(builder).toHaveURL(/\?edit=1#\/scr$/);
  await expect(builder.getByText('No changes')).toBeVisible();
  const cell = builder.locator('[data-cell="e2e_scr_syn"]');
  await expect(cell).toBeVisible();
  // the filling widget has no resize handle and says why; the other one is a column cell with its own height
  await cell.locator('.edit-overlay').click();
  await expect(cell.locator('.chip-size')).toHaveText('fills the screen');
  await expect(cell.getByRole('button', { name: /^Resize / })).toHaveCount(0);
  const other = builder.locator('[data-cell="e2e_scr_stat"]');
  await expect(other.locator('.chip-size')).toHaveText('↕1');
  await expect(other.getByRole('button', { name: /^Resize / })).toHaveCount(1);
  expect(problems).toEqual([]);
});
