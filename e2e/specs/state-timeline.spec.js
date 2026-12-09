// #89: the state timeline in a browser. Fixture e2e/fixtures/state-timeline.flow.json, page "State timeline":
// two machines over the last 8 h, loaded relative to now on every deploy; the node's output is kept in flow
// context and read from /e2e/state-timeline-click. The spec deploys nothing, so there is no flow to restore.
const { test, expect } = require('@playwright/test');

const H = 3600000;
const cell = (page) => page.locator('[data-cell="e2e_stl_node"]');
const band = (page, name) => cell(page).getByRole('button', { name });
const lastClick = async (request) => (await (await request.get('/e2e/state-timeline-click')).json()).click;

test.use({ locale: 'en-US', timezoneId: 'UTC', viewport: { width: 1200, height: 800 } });

const ready = async (page) => {
  await page.goto('/tessera/#/state-timeline');
  await expect(band(page, /^Line 2: maintenance/)).toHaveCount(1); // the history arrived
};

test('one row per machine, a band per change, coloured from the states; an unknown state is drawn as such', async ({
  page,
}) => {
  await ready(page);
  await expect(cell(page).getByRole('group', { name: 'Line 1' }).getByRole('button')).toHaveCount(3);
  await expect(cell(page).getByRole('group', { name: 'Line 2' }).getByRole('button')).toHaveCount(3);
  // colours are the theme's tokens, never literals: compare with the token itself
  const colour = (token) =>
    page.evaluate((t) => {
      const probe = document.createElement('i');
      probe.style.background = `var(${t})`;
      document.body.append(probe);
      const c = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return c;
    }, token);
  const bg = (loc) => loc.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await bg(band(page, /^Line 1: Run, .* – .*, 3 h 00 min$/))).toBe(await colour('--ok'));
  expect(await bg(band(page, /^Line 1: Fault/))).toBe(await colour('--alarm'));
  expect(await bg(band(page, /^Line 2: Stop/))).toBe(await colour('--muted'));
  expect(await bg(band(page, /^Line 2: maintenance/))).toBe(await colour('--surface-3'));
  await expect(band(page, /^Line 2: maintenance.*\(unknown state\)$/)).toHaveCount(1);
  // the widths follow the window: 3 h of 8 h
  const track = await cell(page).getByRole('group', { name: 'Line 1' }).boundingBox();
  const run = await band(page, /^Line 1: Run, .*3 h 00 min$/).boundingBox();
  expect(run.width / track.width).toBeCloseTo(3 / 8, 1);
});

// the history array is already in the server's state when the page opens (as in the Charts example): the widget's
// subscription replays it synchronously, which must not loop (effect_update_depth_exceeded)
test('opening the page with a loaded history logs no page error', async ({ page }) => {
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await ready(page);
  await page.waitForTimeout(1500); // past the 1 s clock tick
  expect(problems).toEqual([]);
});

test('hovering a band shows its duration; the legend totals the time per state', async ({ page }) => {
  await ready(page);
  const readout = cell(page).locator('.readout');
  await band(page, /^Line 1: Fault/).hover();
  await expect(readout).toContainText('Line 1: Fault');
  await expect(readout).toContainText('1 h 00 min');
  await page.mouse.move(0, 0);
  await expect(readout).toHaveText('');
  // Fault ran 1 h, the one closed band of that state; Line 1 ran 3 h + the open one, so Run is more than that
  const legend = cell(page).getByRole('list', { name: 'Time per state' });
  await expect(legend.getByRole('listitem').filter({ hasText: 'Fault' })).toContainText('1 h 00 min');
  for (const s of ['Run', 'Stop', 'maintenance'])
    await expect(legend.getByRole('listitem').filter({ hasText: s })).toHaveCount(1);
});

test('a click sends { series, state, from, to } built by the server; the open band has no `to`', async ({
  page,
  request,
}) => {
  await ready(page);
  await band(page, /^Line 1: Run, .*3 h 00 min$/).click();
  await expect.poll(() => lastClick(request)).toMatchObject({ series: 'Line 1', state: 'run' });
  const c = await lastClick(request);
  expect(Object.keys(c).sort()).toEqual(['from', 'series', 'state', 'to']);
  expect(c.to - c.from).toBe(3 * H);

  await band(page, /^Line 2: maintenance/).click();
  await expect.poll(() => lastClick(request)).toMatchObject({ series: 'Line 2', state: 'maintenance', to: null });
});

test('keyboard: one tab stop per row, arrows move along the bands, Enter sends the band', async ({ page, request }) => {
  await ready(page);
  const line1 = cell(page).getByRole('group', { name: 'Line 1' }).getByRole('button');
  await expect(line1.nth(2)).toHaveAttribute('tabindex', '0'); // the current state is the tab stop
  await expect(line1.nth(0)).toHaveAttribute('tabindex', '-1');
  await line1.nth(2).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(line1.nth(1)).toBeFocused();
  await expect(cell(page).locator('.readout')).toContainText('Line 1: Fault'); // focus shows the duration too
  await page.keyboard.press('Enter');
  await expect.poll(() => lastClick(request)).toMatchObject({ series: 'Line 1', state: 'fault' });
  await page.keyboard.press('ArrowLeft');
  await expect(line1.nth(0)).toBeFocused();
  await page.keyboard.press('ArrowLeft'); // the first band: stays
  await expect(line1.nth(0)).toBeFocused();
});

test.describe('touch', () => {
  test.use({ hasTouch: true });
  test('a tap shows the duration and keeps it, and sends the band', async ({ page, request }) => {
    await ready(page);
    await band(page, /^Line 1: Fault/).tap();
    const readout = cell(page).locator('.readout');
    await expect(readout).toContainText('Line 1: Fault');
    await expect(readout).toContainText('1 h 00 min');
    await expect.poll(() => lastClick(request)).toMatchObject({ series: 'Line 1', state: 'fault' });
  });
});
