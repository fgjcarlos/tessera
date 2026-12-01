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
