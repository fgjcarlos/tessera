// The uPlot stylesheet ships with the Chart widget's chunk, not the core (#150): a chart still gets it.
// Expected values are what the stylesheet gave when it was in the core (the same elements, compared one by one).
const { test, expect } = require('@playwright/test');

test('a chart has the uPlot styles although the core does not load them', async ({ page }) => {
  const sheets = [];
  page.on('response', (r) => /\/assets\/.*\.css$/.test(r.url()) && sheets.push(r.url()));
  await page.goto('/tessera/#/overview');
  await expect(page.locator('.uplot').first()).toBeVisible();
  // found and measured in one go: the plot is built again when a new series arrives, and an element that was found before
  // that has no computed style any more
  const style = (sel, props) =>
    page.evaluate(
      ([sel, props]) => {
        const s = getComputedStyle(document.querySelector(sel));
        return Object.fromEntries(props.map((p) => [p, s[p]]));
      },
      [sel, props],
    );

  expect(await style('.u-wrap', ['position', 'userSelect'])).toEqual({ position: 'relative', userSelect: 'none' });
  expect(await style('.u-under', ['position', 'overflow'])).toEqual({ position: 'absolute', overflow: 'hidden' });
  expect(await style('.u-over', ['position'])).toEqual({ position: 'absolute' });
  expect(await style('.u-cursor-x', ['position', 'pointerEvents'])).toEqual({
    position: 'absolute',
    pointerEvents: 'none',
  });
  expect(await style('.u-select', ['pointerEvents'])).toEqual({ pointerEvents: 'none' });
  expect(await style('.u-axis', ['position'])).toEqual({ position: 'absolute' });
  // the tile's font wins over uPlot's own (Chart.svelte)
  expect((await style('.u-wrap', ['fontFamily'])).fontFamily).toContain('Inter');
  // and it came with the chart's chunk
  expect(sheets.some((u) => /\/assets\/Chart-/.test(u))).toBe(true);
});
