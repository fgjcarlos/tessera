// HMI spike (#118): the equipment card follows the tags <prefix>/<Signal> (a missing one is "—"), a limit violation turns it
// abnormal, bad quality is no data, the faceplate opens on a click and closes with Esc (focus back on the card), a tank's
// faceplate is read-only and a pump's Start sends a command to the flow after a confirmation. The colour style (T2):
// `classic` is the default (state colours, blue water, one ink per quantity), `isa101` (the node T-2) is grey, and an
// alarm or no data never looks like a normal coloured card.
// Page and flow: e2e/fixtures/equipment.flow.json. The spec changes no flow; the tags it writes (the node EQE) have no
// Level, so the searches of tags-builder.spec.js ("lev") do not find them.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar } = require('../helpers');

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const outputs = async (request) => (await request.get('/e2e/equipment-out')).json();

test.beforeEach(async ({ page, request }) => {
  await inject(request, 'e2e_eq_reset');
  await inject(request, 'e2e_eq_ok');
  await page.goto('/tessera/#/equipment');
});

const tank = (page) => page.locator('[data-cell="e2e_eq_tank"] .eq');
const pump = (page) => page.locator('[data-cell="e2e_eq_pump"] .eq');
const grey = (page) => page.locator('[data-cell="e2e_eq_grey"] .eq');
const dialog = (page) => page.getByRole('dialog');

test('the card shows the values of its tags, "—" for the one that does not exist, and a normal state in grey', async ({
  page,
}) => {
  const c = tank(page);
  await expect(c.locator('.big')).toContainText('9.1');
  await expect(c.locator('.big')).toContainText('mg/L');
  await expect(c.locator('.row')).toContainText('14.2');
  await expect(c.locator('.row')).toContainText('On'); // Feed
  await expect(c.locator('.row span').filter({ hasText: 'Level' }).locator('b')).toHaveText('—'); // no such tag
  await expect(c.locator('.state')).toHaveText('Normal');
  await expect(c).not.toHaveClass(/alarm/);
  await expect(c.locator('.pri')).toHaveCount(0);
  await expect(c).toHaveAccessibleName(/T-1, culture tank\. Normal\. Dissolved O₂ 9\.1 mg\/L/);
  await expect(pump(page).locator('.state')).toHaveText('Stopped');
});

// dark theme (the demo's), tokens.css: --ok, --muted, --series-5 (water, level), --series-1 (O₂), --warn, --alarm and
// --hmi-normal (isa101)
const RUN = 'rgb(52, 211, 153)';
const STOP = 'rgb(138, 146, 157)'; // --muted: a stopped pump, and the state text of a normal card
const WATER = 'rgb(56, 189, 248)';
const O2 = 'rgb(45, 212, 191)';
const GREY = 'rgb(142, 152, 164)';
const AMBER = 'rgb(251, 191, 36)';
const RED = 'rgb(248, 113, 113)';
const P2 = AMBER; // priority 2 and 3 are --warn in classic

test('classic is the default: the state in colour (running green, stopped grey), blue water and the ink of each quantity', async ({
  page,
  request,
}) => {
  const c = tank(page);
  await expect(c).toHaveAttribute('data-eq', 'classic'); // the node has no `theme`
  await expect(c.locator('.gl svg .line').first()).toHaveCSS('stroke', RUN); // the state colour is in the glyph
  await expect(c.locator('.lvl')).toHaveCSS('fill', WATER);
  await expect(c.locator('.eb .mk')).toHaveCSS('background-color', O2);
  await expect(c.locator('.eb .tick:not(.x)').first()).toHaveCSS('background-color', AMBER); // limit ticks always visible
  await expect(c.locator('.eb .tick.x').first()).toHaveCSS('background-color', RED);
  await expect(c.locator('.big span')).toHaveCSS('color', STOP); // text stays --muted: the ink is for marks only
  await expect(pump(page).locator('.gl svg .line').first()).toHaveCSS('stroke', STOP);
  await inject(request, 'e2e_eq_run');
  await expect(pump(page).locator('.state')).toHaveText('Running');
  await expect(pump(page).locator('.gl svg .line').first()).toHaveCSS('stroke', RUN);
  await expect(pump(page).locator('svg.run')).toHaveCount(1);
});

test('theme isa101 is grey: no state colour, the water and the marker are not coloured', async ({ page }) => {
  const c = grey(page);
  await expect(c).not.toHaveAttribute('data-eq', /.*/);
  await expect(c.locator('.state')).toHaveText('Normal');
  await expect(c.locator('.state')).toHaveCSS('color', 'rgb(138, 146, 157)'); // --muted, as before the colour style
  await expect(c.locator('.lvl')).toHaveCSS('fill', GREY); // --hmi-normal
  await expect(c.locator('.eb .mk')).not.toHaveCSS('background-color', O2);
  await expect(c.locator('.big span')).toHaveCSS('color', 'rgb(138, 146, 157)');
});

test('an alarm stays the loudest thing in classic: its own colour, badge and full stripe, and no data is grey', async ({
  page,
  request,
}) => {
  const c = tank(page);
  const normalShadow = await c.evaluate((el) => getComputedStyle(el).boxShadow);
  await inject(request, 'e2e_eq_low');
  await expect(c).toHaveClass(/alarm/);
  await expect(c).toHaveAttribute('data-eq', 'classic');
  await expect(c.locator('.state')).toHaveCSS('color', P2);
  await expect(c.locator('.pri')).toHaveText('P2');
  await expect(c.locator('.pri')).toHaveCSS('color', 'rgb(43, 29, 2)'); // --warn-fg on --warn
  await expect(c).toHaveCSS('background-color', 'rgb(18, 21, 25)'); // the plain card surface: colour is in the border only
  await expect(grey(page)).not.toHaveCSS('background-color', 'rgb(18, 21, 25)'); // isa101 still tints its alarm
  await expect(c.locator('.lvl')).toHaveCSS('fill', WATER); // the water stays; the alarm is not in the water
  expect(await c.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe(normalShadow); // the stripe and the ring
  expect(await c.evaluate((el) => getComputedStyle(el).boxShadow)).toMatch(/0px 0px 0px 1px inset/); // the ring
  await inject(request, 'e2e_eq_bad');
  await expect(c).not.toHaveAttribute('data-eq', /.*/); // no data is grey, not green
  await expect(c.locator('.state')).toHaveCSS('color', 'rgb(138, 146, 157)');
  await expect(c).toHaveCSS('border-style', 'dashed');
  await expect(c.locator('.lvl')).not.toHaveCSS('fill', WATER);
});

test('a limit violation turns the card abnormal (priority and words), and bad quality is no data, not an alarm', async ({
  page,
  request,
}) => {
  const c = tank(page);
  await inject(request, 'e2e_eq_low'); // 5.8 mg/L, below the low low limit (6)
  await expect(c).toHaveClass(/alarm/);
  await expect(c.locator('.pri')).toHaveText('P2');
  await expect(c.locator('.state')).toHaveText('O₂ low low');
  await expect(c.locator('.big')).toContainText('5.8');
  await expect(c.locator('.big')).toHaveCSS('color', P2); // --warn through --hmi-alarm-2 (classic, dark theme, the demo's)
  await expect(c.locator('.rail i.on')).toHaveCount(3);
  await inject(request, 'e2e_eq_ok'); // back to normal
  await expect(c).not.toHaveClass(/alarm/);
  await expect(c.locator('.state')).toHaveText('Normal');

  await inject(request, 'e2e_eq_bad');
  await expect(c).toHaveClass(/nodata/);
  await expect(c.locator('.state')).toHaveText('No data');
  await expect(c.locator('.big')).toContainText('—');
  await expect(c.locator('.pri')).toHaveCount(0);
});

test('the faceplate opens on a click, traps the focus, closes with Esc and gives the focus back; a tank is read-only', async ({
  page,
}) => {
  const c = tank(page);
  await c.click();
  const d = dialog(page);
  await expect(d).toBeVisible();
  await expect(d).toHaveAccessibleName('T-1');
  await expect(d).toContainText('Dissolved O₂');
  await expect(d).toContainText('9.1');
  await expect(d).toContainText('L 6.5'); // the limits
  await expect(d).toContainText('Read-only');
  await expect(d.getByRole('button', { name: 'Close faceplate' })).toBeFocused();
  for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
  expect(await d.evaluate((el) => el.contains(document.activeElement))).toBe(true); // the focus stays inside
  await page.keyboard.press('Shift+Tab');
  expect(await d.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(d).toHaveCount(0);
  await expect(c).toBeFocused();

  await c.press('Enter'); // the keyboard opens it too
  await expect(d).toBeVisible();
  await d.getByRole('button', { name: 'Close faceplate' }).click();
  await expect(d).toHaveCount(0);
});

test('a pump faceplate asks to confirm Start, Esc cancels the question first, and the confirmed Start goes to the flow', async ({
  page,
  request,
}) => {
  await pump(page).click();
  const d = dialog(page);
  await expect(d).toBeVisible();
  await expect(d.getByRole('button', { name: 'Stop…' })).toBeDisabled(); // it is not running
  await d.getByRole('button', { name: 'Start…' }).click();
  await expect(d.getByRole('group', { name: 'Confirm start' })).toContainText('Start P-1?');
  await expect(d.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await page.keyboard.press('Escape'); // cancels the question, the faceplate stays
  await expect(d).toBeVisible();
  await expect(d.getByRole('group', { name: 'Confirm start' })).toHaveCount(0);
  expect(await outputs(request)).toEqual([]);

  await d.getByRole('button', { name: 'Start…' }).click();
  await d.getByRole('button', { name: 'Start', exact: true }).click();
  await expect.poll(() => outputs(request)).toHaveLength(1);
  const [out] = await outputs(request);
  expect(out.payload).toEqual({ item: 'EQE/P1', action: 'start', value: true });
  expect(out.topic).toBe('eqp');
  expect(out.client).toBeTruthy();
});

// S1: each signal has its own tag, the prefix fills the empty ones. T-3 has the prefix EQE/T1 and its own tag for Temp
// (EQE/plc_t3_temp = 12.6, the prefix's EQE/T1/Temp is 14.2).
test("a signal with its own tag shows that tag's value; the others follow the prefix", async ({ page }) => {
  const c = page.locator('[data-cell="e2e_eq_mapped"] .eq');
  await expect(c.locator('.big')).toContainText('9.1'); // O2: EQE/T1/O2, from the prefix
  await expect(c.locator('.row')).toContainText('12.6'); // Temp: its own tag
  await expect(c.locator('.row')).not.toContainText('14.2');
  await expect(tank(page).locator('.row')).toContainText('14.2'); // T-1 has no own tags: unchanged
});

test('the dialog has a tag field per signal: the prefix is the placeholder, "not bound" without it, the kind changes the rows', async ({
  page,
}) => {
  await openTesseraSidebar(page);
  await page.evaluate(() => RED.editor.edit(RED.nodes.node('e2e_eq_mapped')));
  const f = (sig) => page.locator(`#dialog-form #node-input-sigtag-${sig}`);
  await expect(f('Temp')).toHaveValue('EQE/plc_t3_temp');
  await expect(f('O2')).toHaveValue('');
  await expect(f('O2')).toHaveAttribute('placeholder', 'EQE/T1/O2'); // the empty ones follow the prefix
  await expect(page.locator('#dialog-form #node-input-sighint-O2')).toHaveText('');
  await page.locator('#dialog-form #node-input-prefix').fill('');
  await expect(f('O2')).toHaveAttribute('placeholder', 'not bound');
  await expect(page.locator('#dialog-form #node-input-sighint-O2')).toHaveText('not bound');
  await expect(page.locator('#dialog-form #node-input-sighint-Temp')).toHaveText(''); // it has its own tag
  await page.locator('#dialog-form #node-input-kind').selectOption('pump');
  await expect(f('Run')).toBeVisible();
  await expect(f('O2')).toHaveCount(0);
  await f('Run').fill(' PLC/p1_run ');
  await page.locator('#dialog-form #node-input-kind').selectOption('tank');
  await expect(f('Temp')).toHaveValue('EQE/plc_t3_temp'); // what was typed is kept while the dialog is open
  await page.locator('#node-dialog-ok').click();
  await expect(page.locator('#node-dialog-ok')).toHaveCount(0);
  expect(await page.evaluate(() => RED.nodes.node('e2e_eq_mapped').tags)).toEqual({ Temp: 'EQE/plc_t3_temp' });
});
