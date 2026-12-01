// #104 device preview: the builder's Desktop / Tablet (768 px) / Phone (390 px) buttons render the
// page inside a frame of that width and the page lays out for that width while the browser window
// stays wide (the breakpoints react to the page's container, not the window). Fixture
// e2e/fixtures/preview.flow.json: page "Preview" (sidebar-right) with Alpha and Bravo (6 columns
// each) in main and Side in the sidebar. Dashboards outside the builder keep the window-width layout.
const { test, expect } = require('@playwright/test');
const { settledBox } = require('../helpers');

const cell = (page, id) => page.locator(`[data-cell="e2e_pv_${id}"]`);
const frame = (page) => page.locator('[data-device-frame]');

async function ready(page) {
  await expect(cell(page, 's')).toBeVisible();
  await expect(page.locator('.skel')).toHaveCount(0);
}
// Alpha, Bravo and Side positions once the layout has settled (the builder animates shifts).
async function boxes(page) {
  const out = {};
  for (const id of ['a', 'b', 's']) out[id] = await settledBox(cell(page, id), { expect });
  return out;
}
const near = (x, y, tol = 2) => Math.abs(x - y) <= tol;

// desktop: Alpha and Bravo share a row, Side is right of them
function expectDesktop(b) {
  expect(near(b.a.y, b.b.y)).toBe(true);
  expect(b.b.x).toBeGreaterThan(b.a.x + b.a.width / 2);
  expect(b.s.x).toBeGreaterThan(b.b.x + b.b.width - 1);
}
// tablet: the same row of two, Side stacked below
function expectTablet(b) {
  expect(near(b.a.y, b.b.y)).toBe(true);
  expect(near(b.a.width, b.b.width, 3)).toBe(true);
  expect(b.s.y).toBeGreaterThan(b.a.y + b.a.height - 1);
}
// phone: everything stacked, full width
function expectPhone(b, width) {
  expect(b.b.y).toBeGreaterThan(b.a.y + b.a.height - 1);
  expect(b.s.y).toBeGreaterThan(b.b.y + b.b.height - 1);
  for (const x of [b.a, b.b, b.s]) expect(near(x.width, width, 2)).toBe(true);
}

for (const theme of ['dark', 'light']) {
  test.describe(`builder preview, ${theme} theme`, () => {
    test.use({ viewport: { width: 1600, height: 1000 } });

    test('Desktop, Tablet, Phone and back', async ({ page }, testInfo) => {
      await page.addInitScript((t) => localStorage.setItem('tessera.theme', t), theme);
      await page.goto('/tessera/?edit=1#/preview');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await ready(page);
      const buttons = page.getByRole('group', { name: 'Device preview' });
      const pick = (name) => buttons.getByRole('button', { name }).click();
      const shot = async (name) =>
        testInfo.attach(`${theme}-${name}`, { body: await page.screenshot(), contentType: 'image/png' });

      // desktop: no frame, today's layout
      await expect(buttons.getByRole('button', { name: 'Desktop' })).toHaveAttribute('aria-pressed', 'true');
      await expect(frame(page)).toHaveCount(0);
      expectDesktop(await boxes(page));
      await shot('desktop');

      // tablet: a 768 px frame, centered, with the tablet layout inside; the window stays wide
      await pick('Tablet');
      await expect(buttons.getByRole('button', { name: 'Tablet' })).toHaveAttribute('aria-pressed', 'true');
      await expect(frame(page)).toHaveAttribute('data-device-frame', 'tablet');
      await expect(frame(page)).toHaveCSS('width', '768px');
      expect(await page.evaluate(() => innerWidth)).toBe(1600);
      await ready(page);
      expectTablet(await boxes(page));
      const main = await settledBox(page.locator('main'), { expect });
      const f = await settledBox(frame(page), { expect });
      expect(near(f.x + f.width / 2, main.x + main.width / 2, 2)).toBe(true);
      // visibly a device frame: a border and rounded corners, from tokens
      await expect(frame(page)).not.toHaveCSS('border-top-width', '0px');
      await expect(frame(page)).not.toHaveCSS('border-top-left-radius', '0px');
      await shot('tablet');

      // phone: a 390 px frame, everything stacked at the frame's width
      await pick('Phone');
      await expect(frame(page)).toHaveAttribute('data-device-frame', 'phone');
      await expect(frame(page)).toHaveCSS('width', '390px');
      expect(await page.evaluate(() => innerWidth)).toBe(1600);
      await ready(page);
      expectPhone(await boxes(page), 390);
      await shot('phone');

      // back to desktop
      await pick('Desktop');
      await expect(frame(page)).toHaveCount(0);
      await ready(page);
      expectDesktop(await boxes(page));
    });
  });

  test.describe(`builder preview rotation, ${theme} theme`, () => {
    test.use({ viewport: { width: 1600, height: 1000 } });

    test('rotate Phone and Tablet to landscape', async ({ page }, testInfo) => {
      await page.addInitScript((t) => localStorage.setItem('tessera.theme', t), theme);
      await page.goto('/tessera/?edit=1#/preview');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await ready(page);
      const buttons = page.getByRole('group', { name: 'Device preview' });
      const pick = (name) => buttons.getByRole('button', { name }).click();
      const rotate = buttons.getByRole('button', { name: /^Rotate to/ });
      const shot = async (name) =>
        testInfo.attach(`${theme}-${name}`, { body: await page.screenshot(), contentType: 'image/png' });

      // no rotation on Desktop
      await expect(rotate).toHaveCount(0);

      // phone: landscape is 844 px wide and, like a real device, shows the tablet layout
      await pick('Phone');
      await expect(rotate).toHaveAccessibleName('Rotate to landscape');
      await expect(rotate).toHaveAttribute('aria-pressed', 'false');
      await expect(frame(page)).toHaveCSS('width', '390px');
      await rotate.click();
      await expect(rotate).toHaveAccessibleName('Rotate to portrait');
      await expect(rotate).toHaveAttribute('aria-pressed', 'true');
      await expect(frame(page)).toHaveAttribute('data-device-frame', 'phone');
      await expect(frame(page)).toHaveCSS('width', '844px');
      expect(await page.evaluate(() => innerWidth)).toBe(1600);
      await ready(page);
      expectTablet(await boxes(page));
      await shot('phone-landscape');
      await rotate.click();
      await expect(frame(page)).toHaveCSS('width', '390px');
      await ready(page);
      expectPhone(await boxes(page), 390);

      // tablet: landscape is 1024 px wide and shows the desktop layout
      await pick('Tablet');
      await expect(frame(page)).toHaveCSS('width', '768px');
      await rotate.click();
      await expect(frame(page)).toHaveAttribute('data-device-frame', 'tablet');
      await expect(frame(page)).toHaveCSS('width', '1024px');
      await ready(page);
      expectDesktop(await boxes(page));
      await shot('tablet-landscape');

      // another device starts in portrait again, and Desktop has no rotation
      await pick('Phone');
      await expect(frame(page)).toHaveCSS('width', '390px');
      await pick('Desktop');
      await expect(frame(page)).toHaveCount(0);
      await expect(rotate).toHaveCount(0);
    });
  });
}

// Outside the builder the layout follows the window, as before: the page is next to the sidebar nav
// at 1100 px (its column is narrower than 1024 px but the window is not) and at 1440 px.
for (const [width, kind] of [
  [390, 'phone'],
  [800, 'tablet'],
  [1100, 'desktop'],
  [1440, 'desktop'],
]) {
  test.describe(`dashboard at ${width} px`, () => {
    test.use({ viewport: { width, height: 900 } });
    test(`lays out as ${kind}`, async ({ page }) => {
      await page.goto('/tessera/#/preview');
      await ready(page);
      await expect(frame(page)).toHaveCount(0);
      const b = await boxes(page);
      if (kind === 'phone') expectPhone(b, (await settledBox(page.locator('.page-grid'), { expect })).width);
      else if (kind === 'tablet') expectTablet(b);
      else expectDesktop(b);
    });
  });
}
