// #141: the Camera tile has an on/off button. Fixture e2e/fixtures/camera.flow.json, page "Camera":
// A (button), B (button hidden with showPower: false) and C (also driven by the flow: msg.ui.live) all show
// the MJPEG feed served by the e2e Node-RED itself. Off must stop every request to the feed (the
// image is released), show "Camera off" and turn the badge to Offline; on connects again. Both
// themes, screenshots attached (no baselines).
const { test, expect } = require('@playwright/test');

const cell = (page, k) => page.locator(`[data-cell="e2e_cam_${k}"]`);
const FEED = '/e2e-camera/feed';

// Counts the requests to the camera feed made by this page.
function feedRequests(page) {
  const urls = [];
  page.on('request', (r) => r.url().includes(FEED) && urls.push(r.url()));
  return urls;
}

const intersects = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const inside = (a, b) =>
  a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.width <= b.x + b.width + 1 && a.y + a.height <= b.y + b.height + 1;

for (const theme of ['dark', 'light']) {
  test.describe(`camera on/off, ${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('tessera.theme', t), theme);
    });

    test('off stops the stream and shows the off state, on resumes', async ({ page }, testInfo) => {
      const urls = feedRequests(page);
      await page.setViewportSize({ width: 1280, height: 700 });
      await page.goto('/tessera/#/camera');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const a = cell(page, 'a');
      await expect(a).toContainText('Live');
      await expect(a.locator('img')).toHaveCount(1);

      const power = a.getByRole('button', { name: 'Turn camera off' });
      await expect(power).toHaveAttribute('aria-pressed', 'true');
      await power.click();

      await expect(a.getByRole('button', { name: 'Turn camera on' })).toHaveAttribute('aria-pressed', 'false');
      await expect(a).toContainText('Camera off');
      await expect(a).toContainText('Offline');
      await expect(a.locator('img')).toHaveCount(0);
      const stopped = urls.length;
      await page.waitForTimeout(1500);
      expect(urls.length, 'no request to the feed while off').toBe(stopped);
      // B (button hidden) is unaffected: it is still live
      await expect(cell(page, 'b')).toContainText('Live');
      await testInfo.attach(`${theme}-off`, { body: await page.screenshot(), contentType: 'image/png' });

      await a.getByRole('button', { name: 'Turn camera on' }).click();
      await expect(a).toContainText('Live');
      await expect(a.locator('img')).toHaveCount(1);
      expect(urls.length, 'turning on connects again').toBeGreaterThan(stopped);
      await expect(a).not.toContainText('Camera off');
      await testInfo.attach(`${theme}-on`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('the button sits in the tile frame, never on the picture', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto('/tessera/#/camera');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      for (const k of ['a', 'bare']) {
        const c = cell(page, k);
        await expect(c).toContainText('Live');
        // with and without a title; the badge is in the same row as the button
        const power = c.getByRole('button', { name: 'Turn camera off' });
        for (const state of ['on', 'off']) {
          const b = await power.boundingBox();
          const media = await c.locator('.media').boundingBox();
          const tile = await c.locator('.tile').boundingBox();
          expect(intersects(b, media), `${k} ${state}: button over the media`).toBe(false);
          expect(inside(b, tile), `${k} ${state}: button inside the tile`).toBe(true);
          const badge = await c.locator('.live').boundingBox();
          expect(
            Math.abs(b.y + b.height / 2 - (badge.y + badge.height / 2)),
            `${k}: same row as the badge`,
          ).toBeLessThan(6);
          if (state === 'on') await power.click();
          else break;
          await expect(c).toContainText('Camera off');
          // off keeps the button in place (the same box), now offering to turn on
          const again = await c.getByRole('button', { name: 'Turn camera on' }).boundingBox();
          expect(again).toEqual(b);
          await c.getByRole('button', { name: 'Turn camera on' }).click();
          await expect(c).toContainText('Live');
          break;
        }
      }
      await testInfo.attach(`${theme}-header-button`, { body: await page.screenshot(), contentType: 'image/png' });
    });

    test('keyboard: Enter and Space toggle it', async ({ page }) => {
      await page.goto('/tessera/#/camera');
      const a = cell(page, 'a');
      await expect(a).toContainText('Live');
      await a.getByRole('button', { name: 'Turn camera off' }).focus();
      await page.keyboard.press('Enter');
      await expect(a).toContainText('Camera off');
      await page.keyboard.press('Space');
      await expect(a).toContainText('Live');
    });
  });
}

test('showPower: false hides the button', async ({ page }) => {
  await page.goto('/tessera/#/camera');
  await expect(cell(page, 'b')).toContainText('Live');
  await expect(cell(page, 'b').getByRole('button')).toHaveCount(0);
  await expect(cell(page, 'a').getByRole('button')).toHaveCount(1);
});

test('the choice is per browser: a reload connects again', async ({ page }) => {
  await page.goto('/tessera/#/camera');
  await cell(page, 'a').getByRole('button', { name: 'Turn camera off' }).click();
  await expect(cell(page, 'a')).toContainText('Camera off');
  await page.reload();
  await expect(cell(page, 'a')).toContainText('Live');
});

test('msg.ui.live from the flow turns every browser off and on; the button still overrides', async ({
  page,
  request,
}) => {
  const urls = feedRequests(page);
  await page.goto('/tessera/#/camera');
  const c = cell(page, 'flow');
  await expect(c).toContainText('Live');
  try {
    expect((await request.post('/inject/e2e_cam_off')).ok()).toBe(true);
    await expect(c).toContainText('Camera off');
    await expect(c.locator('img')).toHaveCount(0);
    await expect(cell(page, 'a')).toContainText('Live'); // other cameras unaffected
    const stopped = urls.length;
    await page.waitForTimeout(1000);
    expect(urls.length).toBe(stopped);
    // a browser can still switch it on for itself
    await c.getByRole('button', { name: 'Turn camera on' }).click();
    await expect(c).toContainText('Live');
    // the flow changing the value again wins over the browser's choice
    expect((await request.post('/inject/e2e_cam_on')).ok()).toBe(true);
    await expect(c).toContainText('Live');
    expect((await request.post('/inject/e2e_cam_off')).ok()).toBe(true);
    await expect(c).toContainText('Camera off');
    // a browser opening later gets the flow's choice
    await page.reload();
    await expect(cell(page, 'flow')).toContainText('Camera off');
  } finally {
    await request.post('/inject/e2e_cam_on');
  }
});

test('Image and Embed frames are unchanged: header only with a title, media position as before', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/tessera/#/camera');
  const img = cell(page, 'img'); // titled
  await expect(img.locator('.media')).toBeVisible();
  await expect(img.locator('header')).toHaveCount(1);
  await expect(img.locator('header button')).toHaveCount(0);
  const [it, ih, im] = await Promise.all(['.tile', 'header', '.media'].map((q) => img.locator(q).boundingBox()));
  expect(Math.abs(im.x - (it.x + 8))).toBeLessThan(1.5); // 8 px margin around the media
  expect(Math.abs(im.y - (ih.y + ih.height))).toBeLessThan(1.5); // right under the header
  expect(Math.abs(im.x + im.width - (it.x + it.width - 8))).toBeLessThan(1.5);
  expect(Math.abs(im.y + im.height - (it.y + it.height - 8))).toBeLessThan(1.5);
  const emb = cell(page, 'emb'); // untitled: edge to edge
  await expect(emb.locator('.media')).toBeVisible();
  await expect(emb.locator('header')).toHaveCount(0);
  const [et, em] = await Promise.all(['.tile', '.media'].map((q) => emb.locator(q).boundingBox()));
  // edge to edge inside the tile's 1 px border
  for (const k of ['x', 'y', 'width', 'height']) expect(Math.abs(em[k] - et[k])).toBeLessThanOrEqual(2);
  // a camera without the button: its header is as before
  await expect(cell(page, 'b').locator('header')).toHaveCount(1);
  await expect(cell(page, 'b').locator('header button')).toHaveCount(0);
});
