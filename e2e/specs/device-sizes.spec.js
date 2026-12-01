// #136 device sizes: a device list, editable width × height, free resize of the frame, rotate swapping
// width and height, the frame height honoured (the page scrolls inside) and the choice remembered.
// Fixture e2e/fixtures/preview.flow.json (page "Preview": Alpha, Bravo, Side). The layout and the
// editing mode follow the frame's width: phone < 768, tablet 768–1023, desktop from 1024.
const { test, expect } = require('@playwright/test');
const { settledBox } = require('../helpers');

test.use({ viewport: { width: 1600, height: 1000 } });

const cell = (page, id) => page.locator(`[data-cell="e2e_pv_${id}"]`);
const frame = (page) => page.locator('[data-device-frame]');
const group = (page) => page.getByRole('group', { name: 'Device preview' });
const picker = (page) => group(page).getByRole('combobox', { name: 'Device' });
const width = (page) => group(page).getByRole('spinbutton', { name: 'Frame width' });
const height = (page) => group(page).getByRole('spinbutton', { name: 'Frame height' });
const near = (x, y, tol = 2) => Math.abs(x - y) <= tol;

async function open(page) {
  await page.goto('/tessera/?edit=1#/preview');
  await expect(cell(page, 's')).toBeVisible();
  await expect(page.locator('.skel')).toHaveCount(0);
}
// the layout the cells show: phone = stacked, tablet = Alpha and Bravo in a row, Side below, desktop = Side beside
async function layout(page) {
  const [a, b, s] = await Promise.all(['a', 'b', 's'].map((id) => settledBox(cell(page, id), { expect })));
  if (!near(a.y, b.y)) return 'phone';
  return s.y > a.y + a.height - 1 ? 'tablet' : 'desktop';
}
// frame content box in CSS px
const size = (page) =>
  frame(page).evaluate((el) => {
    const s = getComputedStyle(el);
    return [parseFloat(s.width), parseFloat(s.height)];
  });
const resizable = (page) => cell(page, 'a').getByRole('button', { name: /^Resize / });

test('pick a device from the list: frame size, layout class and the picker shows it', async ({ page }) => {
  await open(page);
  await expect(picker(page)).toHaveValue('');
  await picker(page).selectOption({ label: 'iPhone SE (375×667)' });
  await expect(frame(page)).toHaveAttribute('data-device-frame', 'iphone-se');
  expect(await size(page)).toEqual([375, 667]);
  await expect(width(page)).toHaveValue('375');
  await expect(height(page)).toHaveValue('667');
  expect(await layout(page)).toBe('phone');

  await picker(page).selectOption({ label: 'iPad Air (820×1180)' });
  expect(await size(page)).toEqual([820, 1180]);
  expect(await layout(page)).toBe('tablet');

  // the three quick buttons are still there and reset the size
  await group(page).getByRole('button', { name: 'Phone' }).click();
  expect(await size(page)).toEqual([390, 844]);
  await expect(picker(page)).toHaveValue('');
  await group(page).getByRole('button', { name: 'Desktop' }).click();
  await expect(frame(page)).toHaveCount(0);
  await expect(width(page)).toHaveCount(0);
});

test('type a custom size: the frame follows, the height is honoured and the page scrolls inside', async ({ page }) => {
  await open(page);
  await group(page).getByRole('button', { name: 'Phone' }).click();
  await width(page).fill('500');
  await width(page).press('Enter');
  await height(page).fill('240');
  await height(page).press('Enter');
  await expect(frame(page)).toHaveAttribute('data-device-frame', 'custom');
  await expect(picker(page)).toHaveValue('custom');
  expect(await size(page)).toEqual([500, 240]);
  expect(await layout(page)).toBe('phone');
  const scrolls = await frame(page).evaluate((el) => el.scrollHeight > el.clientHeight);
  expect(scrolls).toBe(true);
  expect(await page.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth)).toBe(true);

  // out of range values are clamped
  await width(page).fill('50');
  await width(page).press('Enter');
  expect((await size(page))[0]).toBe(240);

  // the frame's edge is a button: arrows resize it, Shift in steps of 50
  await page.getByRole('button', { name: 'Frame width' }).press('ArrowRight');
  await expect.poll(async () => (await size(page))[0]).toBe(250);
  await page.getByRole('button', { name: 'Frame width' }).press('Shift+ArrowRight');
  await expect.poll(async () => (await size(page))[0]).toBe(300);
});

test('drag the frame across 768 and 1024: the layout and the editing mode switch', async ({ page }) => {
  await open(page);
  await group(page).getByRole('button', { name: 'Phone' }).click();
  expect(await layout(page)).toBe('phone');
  const grab = async (name, dx, dy) => {
    const handle = page.getByRole('button', { name });
    await handle.scrollIntoViewIfNeeded();
    const box = await handle.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 8 });
    await page.mouse.up();
  };

  // the frame is centered: dragging its edge by dx changes the width by 2·dx
  await grab('Frame width', 205, 0); // 390 -> 800
  await expect.poll(async () => (await size(page))[0]).toBe(800);
  await expect(frame(page)).toHaveAttribute('data-device-frame', 'custom');
  expect(await layout(page)).toBe('tablet');
  await expect(resizable(page)).toBeHidden();

  await grab('Frame width', 150, 0); // 800 -> 1100
  await expect.poll(async () => (await size(page))[0]).toBe(1100);
  expect(await layout(page)).toBe('desktop');
  await expect(resizable(page)).toBeVisible();
  await expect(width(page)).toHaveValue('1100');

  await height(page).fill('500'); // short enough for its handle to clear the floating toolbar
  await height(page).press('Enter');
  await grab('Frame height', 0, -100);
  await expect.poll(async () => (await size(page))[1]).toBe(400);
  await expect(height(page)).toHaveValue('400');

  // the corner moves both (a frame wider than the page column has its edges under the inspector: type it)
  await width(page).fill('600');
  await width(page).press('Enter');
  expect(await layout(page)).toBe('phone');
  await grab('Frame size', 60, 40);
  await expect.poll(async () => size(page)).toEqual([720, 440]);
});

test('rotate swaps width and height, also for a custom size', async ({ page }) => {
  await open(page);
  await group(page).getByRole('button', { name: 'Phone' }).click();
  await width(page).fill('500');
  await width(page).press('Enter');
  await height(page).fill('900');
  await height(page).press('Enter');
  const rotate = group(page).getByRole('button', { name: /^Rotate to/ });
  await expect(rotate).toHaveAccessibleName('Rotate to landscape');
  await rotate.click();
  expect(await size(page)).toEqual([900, 500]);
  await expect(rotate).toHaveAccessibleName('Rotate to portrait');
  await expect(width(page)).toHaveValue('900');
  await expect(height(page)).toHaveValue('500');
  expect(await layout(page)).toBe('tablet');
  await rotate.click();
  expect(await size(page)).toEqual([500, 900]);
});

test('the choice is remembered in this browser', async ({ page }) => {
  await open(page);
  await picker(page).selectOption({ label: 'Pixel 8 (412×915)' });
  await width(page).fill('450');
  await width(page).press('Enter');
  await page.reload();
  await expect(cell(page, 's')).toBeVisible();
  await expect(frame(page)).toHaveAttribute('data-device-frame', 'custom');
  expect(await size(page)).toEqual([450, 915]);
  await group(page).getByRole('button', { name: 'Desktop' }).click();
  await page.reload();
  await expect(cell(page, 's')).toBeVisible();
  await expect(frame(page)).toHaveCount(0);
});
