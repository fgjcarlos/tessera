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
  // #196: the toolbar collapses to a narrower rung while the side panels take its room, and one of
  // them drops the frame's width × height fields. With the palette closed the full device group is
  // in the bar. The inspector stays open: two tests below drive the page's Layout select there.
  await page.getByRole('button', { name: 'Hide components' }).click();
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
  await picker(page).selectOption({ label: 'iPhone SE' });
  await expect(frame(page)).toHaveAttribute('data-device-frame', 'iphone-se');
  expect(await size(page)).toEqual([375, 667]);
  await expect(width(page)).toHaveValue('375');
  await expect(height(page)).toHaveValue('667');
  expect(await layout(page)).toBe('phone');

  await picker(page).selectOption({ label: 'iPad Air' });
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
  await picker(page).selectOption({ label: 'Pixel 8' });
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

// The device picker is a closed <select>: the chosen device's name must fit in it, and the open list
// groups the devices under Phones and Tablets.
test('the picker shows every device name unclipped and groups phones and tablets', async ({ page }) => {
  await open(page);
  const groups = await picker(page).evaluate((el) =>
    [...el.querySelectorAll('optgroup')].map((g) => [g.label, [...g.querySelectorAll('option')].map((o) => o.label)]),
  );
  expect(groups.map((g) => g[0])).toEqual(['Phones', 'Tablets']);
  expect(groups[0][1]).toContain('iPhone SE');
  expect(groups[1][1]).toContain('iPad Air');
  const names = groups.flatMap((g) => g[1]);
  expect(names.length).toBe(7);
  for (const label of names) {
    await picker(page).selectOption({ label });
    await expect(picker(page)).not.toHaveValue('');
    const [sw, cw] = await picker(page).evaluate((el) => [el.scrollWidth, el.clientWidth]);
    expect(sw, `${label} fits`).toBeLessThanOrEqual(cw);
    // the text itself, not the select's padding: a long name must not be cut by the select box
    const fits = await picker(page).evaluate((el) => {
      const c = document.createElement('canvas').getContext('2d');
      const s = getComputedStyle(el);
      c.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      const text = el.selectedOptions[0].label;
      return (
        el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - 24 >= // 24: the arrow
        c.measureText(text).width
      );
    });
    expect(fits, `${label} is not clipped`).toBe(true);
  }
});

// Changing the page layout in a phone or tablet preview: the region handles are desktop chrome (the page
// is one column there) and must not stick out of the frame and make it scroll sideways.
for (const [name, w] of [
  ['Phone', 390],
  ['Tablet', 768],
]) {
  test(`${name} preview: no layout makes the frame scroll sideways`, async ({ page }) => {
    await open(page);
    await group(page).getByRole('button', { name }).click();
    await expect(frame(page)).toHaveCSS('width', `${w}px`);
    const layoutSelect = page
      .locator('.field', { has: page.locator('.lbl', { hasText: /^Layout$/ }) })
      .locator('select');
    for (const l of [
      'Grid',
      'Sidebar left',
      'Sidebar right',
      'Top band',
      'Band + sidebar',
      'Three columns',
      'Two columns',
    ]) {
      await layoutSelect.selectOption({ label: l });
      await expect(page.locator('.page-grid')).toBeVisible();
      await expect
        .poll(() => frame(page).evaluate((el) => el.scrollWidth - el.clientWidth), { message: `${name}, ${l}` })
        .toBeLessThanOrEqual(0);
      await expect(page.getByRole('separator', { name: /^Resize / })).toHaveCount(0);
    }
  });
}

test('the region handles are still there at a desktop-class width', async ({ page }) => {
  await open(page);
  await layoutSelectFor(page, 'Sidebar left');
  await expect(page.getByRole('separator', { name: /^Resize / })).toHaveCount(1);
  await group(page).getByRole('button', { name: 'Phone' }).click();
  await expect(page.getByRole('separator', { name: /^Resize / })).toHaveCount(0);
});

function layoutSelectFor(page, label) {
  return page
    .locator('.field', { has: page.locator('.lbl', { hasText: /^Layout$/ }) })
    .locator('select')
    .selectOption({ label });
}

// The region's width tag (e.g. "340 px") is desktop chrome too: tablet and phone stack the regions.
test('the region width tag shows only in the desktop layout', async ({ page }) => {
  await open(page);
  const tag = page.locator('.region-size');
  await expect(tag).toHaveText('340 px');
  for (const name of ['Phone', 'Tablet']) {
    await group(page).getByRole('button', { name }).click();
    await expect(tag).toHaveCount(0);
  }
  await group(page).getByRole('button', { name: 'Desktop' }).click();
  await expect(tag).toHaveText('340 px');
});
