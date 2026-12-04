// #112: the synoptic follows the tag table in the browser (tank level and text, pump `is-running`, per-element
// `is-bad`), commands reach the flow as { item, action, value } with the browser in `_client`, and double-click fits.
// Page and flow: e2e/fixtures/synoptic.flow.json. The spec sends through inject nodes and changes no flow, so there is
// nothing to restore. The tag table of the shared Node-RED outlives it: the tags of the node SYN are named so that the
// searches of tags-builder.spec.js ("lev") do not match them, and each test starts by writing known values.
const { test, expect } = require('@playwright/test');

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const outputs = async (request) => (await request.get('/e2e/synoptic-out')).json();

test.beforeEach(async ({ page, request }) => {
  await inject(request, 'e2e_syn_reset');
  await inject(request, 'e2e_syn_on'); // Run, Open true, Fill 62, good quality
  await page.goto('/tessera/#/synoptic');
});

const cell = (page) => page.locator('[data-cell="e2e_syn"]');
const item = (page, part) => cell(page).locator(`.sy-item:has([data-part="${part}"])`);
const stage = (page) => cell(page).locator('.sy > svg > g');

test('a tag change moves the tank level and text and the pump; bad quality is per element', async ({
  page,
  request,
}) => {
  const tank = item(page, 'value'); // the valve has a level part too (its stem)
  const lamp = item(page, 'lamp'); // only the stack light has lamp parts
  const pump = item(page, 'rotor');
  const valve = item(page, 'flow');
  await expect(tank.locator('[data-part="value"]')).toHaveText('62%');
  await expect(tank).toHaveAttribute('style', /--sym-level:\s*0\.62;/);
  await expect(pump).toHaveClass(/is-running/);
  await expect(valve).toHaveClass(/is-open/);
  await expect(lamp).toHaveAttribute('style', /--sym-green:\s*1;/); // a boolean tag lights a numeric lamp
  const dots = cell(page).locator('.sy-dots'); // the flow dots of p1: faded in by the motion loop while Run is on
  await expect(dots).toHaveCSS('opacity', '1');
  await expect(cell(page).locator('.is-bad')).toHaveCount(0);

  await inject(request, 'e2e_syn_off');
  await expect(tank.locator('[data-part="value"]')).toHaveText('20%');
  await expect(tank).toHaveAttribute('style', /--sym-level:\s*0\.2;/);
  await expect(pump).not.toHaveClass(/is-running/);
  await expect(lamp).toHaveAttribute('style', /--sym-green:\s*0;/);
  await expect(dots).toHaveCSS('opacity', '0');

  // bad quality on Fill only: the tank shows no data, the pump and the valve keep their state
  await inject(request, 'e2e_syn_bad');
  await expect(tank).toHaveClass(/is-bad/);
  await expect(tank.locator('[data-part="value"]')).toHaveText('—');
  await expect(pump).not.toHaveClass(/is-bad/);
  await expect(valve).not.toHaveClass(/is-bad/);

  // a good message brings it back
  await inject(request, 'e2e_syn_on');
  await expect(tank).not.toHaveClass(/is-bad/);
  await expect(tank.locator('[data-part="value"]')).toHaveText('62%');
});

// #113 (S9): the loop spins a running rotor up and coasts it down, and the level eases (a registered --lv). With the user's
// reduced-motion setting nothing moves and the end state is drawn at once.
const rotor = (page) => item(page, 'rotor').locator('[data-part="rotor"]');
const angle = (page) => rotor(page).evaluate((el) => parseFloat(el.style.rotate) || 0);

test('motion: a running pump spins with inertia and coasts to a stop; the level settles on its value', async ({
  page,
  request,
}) => {
  const level = item(page, 'value').locator('[data-part="level"]');
  await expect(level).toHaveCSS('scale', '1 0.62');
  await expect
    .poll(
      async () =>
        new Set([
          await angle(page),
          await page.waitForTimeout(120).then(() => angle(page)),
          await page.waitForTimeout(120).then(() => angle(page)),
        ]).size,
    )
    .toBeGreaterThan(1); // the rotor transform changes over time

  await inject(request, 'e2e_syn_off');
  await expect(level).toHaveCSS('scale', '1 0.2');
  await expect(item(page, 'rotor')).not.toHaveClass(/is-running/);
  const still = async () => (await angle(page)) === (await page.waitForTimeout(400).then(() => angle(page)));
  await expect.poll(still, { timeout: 15000 }).toBe(true); // coasted down, it holds its angle
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('nothing moves: no rotor transform over time, the dots and the level are drawn in their end state', async ({
    page,
  }) => {
    await expect(item(page, 'rotor')).toHaveClass(/is-running/);
    await expect(cell(page).locator('.sy-dots')).toHaveCSS('opacity', '1'); // flowing, shown, not moving
    await expect(item(page, 'value').locator('[data-part="level"]')).toHaveCSS('scale', '1 0.62');
    await page.waitForTimeout(600);
    expect(await angle(page)).toBe(0);
    expect(
      await cell(page)
        .locator('.sy-dots')
        .evaluate((el) => el.style.strokeDashoffset),
    ).toMatch(/^-?0(px)?$/);
  });
});

// #113 (S11): the node SYS of the fixture goes stale 1.5 s after its last message
test('a stale tag keeps its last value, dimmed; only bad shows "—"', async ({ page, request }) => {
  const age = cell(page).locator('.sy-item:has(.sy-val)');
  await expect(age).toContainText('21.5');
  await expect(age).toHaveClass(/is-stale/);
  await expect(age).toContainText('21.5');
  await expect(age).not.toHaveClass(/is-bad/);
  await expect(age).toHaveCSS('opacity', '0.6');

  await inject(request, 'e2e_syn_temp_bad');
  await expect(age).toHaveClass(/is-bad/);
  await expect(age).not.toHaveClass(/is-stale/);
  await expect(age).toContainText('—');
});

test('a browser opened later gets the tag state, including the quality, in init', async ({ page, request }) => {
  await inject(request, 'e2e_syn_bad');
  await page.reload();
  await expect(item(page, 'value')).toHaveClass(/is-bad/);
  await expect(item(page, 'rotor')).toHaveClass(/is-running/);
});

test('a command with confirmation sends { item, action, value } only after Confirm', async ({ page, request }) => {
  const send = cell(page).getByRole('button', { name: 'Send 42' });
  await send.click();
  const dialog = cell(page).getByRole('alertdialog', { name: 'Send 42 to the plant?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await outputs(request)).toEqual([]); // cancelled: nothing went out

  await send.click();
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => outputs(request)).toHaveLength(1);
  const [out] = await outputs(request);
  expect(out.payload).toEqual({ item: 'send', action: 'set', value: 42 });
  expect(out.topic).toBe('syn');
  expect(out.client).toEqual(expect.any(String)); // _client.id: the browser that did it
});

test('a toggle command sends the opposite of the tag, and is refused without good data', async ({ page, request }) => {
  const pump = cell(page).getByRole('button', { name: 'pump pump' });
  await pump.click(); // Run is true: the opposite goes out, no confirmation on this one
  await expect.poll(() => outputs(request)).toHaveLength(1);
  expect((await outputs(request))[0].payload).toEqual({ item: 'pump', action: 'toggle', value: false });

  await inject(request, 'e2e_syn_reset');
  await inject(request, 'e2e_syn_run_bad');
  await expect(item(page, 'rotor')).toHaveClass(/is-bad/);
  await pump.click();
  await page.waitForTimeout(500); // nothing to wait for: the runtime refuses, so no message comes
  expect(await outputs(request)).toEqual([]);
});

test('double-click on the background fits the diagram after zooming', async ({ page }) => {
  const fit = 'translate(0 0) scale(1)';
  await expect(stage(page)).toHaveAttribute('transform', fit);
  await cell(page).getByRole('button', { name: 'Zoom in' }).click();
  await expect(stage(page)).not.toHaveAttribute('transform', fit);
  expect(Number((await stage(page).getAttribute('transform')).match(/scale\(([\d.]+)\)/)[1])).toBeGreaterThan(1);

  await cell(page)
    .locator('.sy > svg')
    .dblclick({ position: { x: 6, y: 6 } });
  await expect(stage(page)).toHaveAttribute('transform', fit);

  // the wheel zooms too, and the Fit button does the same as the double-click
  await cell(page)
    .locator('.sy > svg')
    .hover({ position: { x: 150, y: 60 } });
  await page.mouse.wheel(0, -400);
  await expect(stage(page)).not.toHaveAttribute('transform', fit);
  await cell(page).getByRole('button', { name: 'Fit to tile' }).click();
  await expect(stage(page)).toHaveAttribute('transform', fit);
});
