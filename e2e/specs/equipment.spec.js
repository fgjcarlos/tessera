// HMI spike (#118): the equipment card follows the tags <prefix>/<Signal> (a missing one is "—"), a limit violation turns it
// abnormal, bad quality is no data, the faceplate opens on a click and closes with Esc (focus back on the card), a tank's
// faceplate is read-only and a pump's Start sends a command to the flow after a confirmation.
// Page and flow: e2e/fixtures/equipment.flow.json. The spec changes no flow; the tags it writes (the node EQE) have no
// Level, so the searches of tags-builder.spec.js ("lev") do not find them.
const { test, expect } = require('@playwright/test');

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const outputs = async (request) => (await request.get('/e2e/equipment-out')).json();

test.beforeEach(async ({ page, request }) => {
  await inject(request, 'e2e_eq_reset');
  await inject(request, 'e2e_eq_ok');
  await page.goto('/tessera/#/equipment');
});

const tank = (page) => page.locator('[data-cell="e2e_eq_tank"] .eq');
const pump = (page) => page.locator('[data-cell="e2e_eq_pump"] .eq');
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
  await expect(c.locator('.big')).toHaveCSS('color', 'rgb(247, 144, 9)'); // --hmi-alarm-2 (dark theme, the demo's)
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
