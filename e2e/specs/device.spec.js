// #105 per-device layout (e2e/fixtures/device.flow.json, page "Device"): Alpha, Bravo (hideOn phone),
// Charlie (phoneOrder 0), Delta (hideOn tablet, phoneHeight 3), Echo. Desktop is unchanged, a tablet
// hides Delta, a phone hides Bravo, puts Charlie first and gives Delta three rows.
const { test, expect } = require('@playwright/test');

const URL = '/tessera/#/device';
const IDS = ['a', 'b', 'c', 'd', 'e'];
const cell = (page, id) => page.locator(`[data-cell="e2e_dev_${id}"]`);

// The widgets that are shown, top to bottom.
async function shown(page) {
  await expect(page.locator('[data-cell]').first()).toBeAttached();
  await expect(page.locator('.skel')).toHaveCount(0);
  const boxes = [];
  for (const id of IDS) {
    const box = await cell(page, id).boundingBox();
    if (box) boxes.push({ id, ...box });
  }
  return boxes.sort((x, y) => x.y - y.y).map((b) => b.id);
}

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test('every widget, in reading order', async ({ page }) => {
    await page.goto(URL);
    await expect(cell(page, 'e')).toBeVisible();
    expect(await shown(page)).toEqual(['a', 'b', 'c', 'd', 'e']);
    const h = (await cell(page, 'd').boundingBox()).height;
    expect(h).toBeLessThan(120); // phoneHeight does not apply
  });
});

test.describe('tablet 800 px', () => {
  test.use({ viewport: { width: 800, height: 900 } });
  test('hideOn tablet hides Delta, order unchanged', async ({ page }) => {
    await page.goto(URL);
    await expect(cell(page, 'e')).toBeVisible();
    await expect(cell(page, 'd')).toBeHidden();
    await expect(cell(page, 'b')).toBeVisible();
    expect(await shown(page)).toEqual(['a', 'b', 'c', 'e']);
  });
});

test.describe('phone 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('hideOn phone, phoneOrder and phoneHeight', async ({ page }) => {
    await page.goto(URL);
    await expect(cell(page, 'e')).toBeVisible();
    await expect(cell(page, 'b')).toBeHidden();
    await expect(cell(page, 'd')).toBeVisible();
    expect(await shown(page)).toEqual(['c', 'a', 'd', 'e']);
    const h = (await cell(page, 'd').boundingBox()).height;
    expect(h).toBeGreaterThan(300); // 3 rows (3 × 104 + 2 gaps), the node has height 1
  });
});
