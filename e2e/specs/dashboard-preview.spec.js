// #150: the author's device preview on the live dashboard. `?preview` (optionally `&device=<id>`) shows
// the same device controls as the builder and the page inside the device frame, fully interactive; the
// Node-RED sidebar opens it from the Open dashboard menu. Operators never see it: without `?preview`
// there are no controls and the preview chunk is not requested. The layout is compared with a real
// window of the same width (the builder has its own spec: preview-parity).
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, snapshot, sameLayout } = require('../helpers');

const controls = (page) => page.getByRole('group', { name: 'Device preview' });
const frame = (page) => page.locator('[data-device-frame]');
const lastMessages = (request) => async () => (await request.get('/e2e/last')).json();
const ready = async (page) => {
  await expect(page.locator('[data-cell]').first()).toBeVisible();
  await expect(page.locator('.skel')).toHaveCount(0);
};
test.use({ viewport: { width: 1600, height: 1000 } });

test('without ?preview: no controls, no frame and the preview chunk is never requested', async ({ page }) => {
  const requested = [];
  page.on('request', (r) => requested.push(r.url()));
  await page.goto('/tessera/#/roundtrip');
  await ready(page);
  await expect(controls(page)).toHaveCount(0);
  await expect(frame(page)).toHaveCount(0);
  expect(requested.filter((u) => /\/assets\/preview-/.test(u))).toEqual([]);
});

test('?preview: the device controls, Desktop is the normal view; Phone and Tablet frame the page', async ({ page }) => {
  const requested = [];
  page.on('request', (r) => requested.push(r.url()));
  await page.addInitScript(() => localStorage.removeItem('tessera.preview'));
  await page.goto('/tessera/?preview#/preview');
  await ready(page);
  expect(requested.filter((u) => /\/assets\/preview-/.test(u)).length).toBeGreaterThan(0);
  await expect(controls(page)).toBeVisible();
  await expect(controls(page).getByRole('button', { name: 'Desktop' })).toHaveAttribute('aria-pressed', 'true');
  await expect(frame(page)).toHaveCount(0);

  await controls(page).getByRole('button', { name: 'Phone' }).click();
  await expect(frame(page)).toHaveCSS('width', '390px');
  await controls(page).getByRole('button', { name: 'Rotate to landscape' }).click();
  await expect(frame(page)).toHaveCSS('width', '844px');
  await controls(page).getByRole('combobox', { name: 'Device' }).selectOption('ipad-air');
  await expect(frame(page)).toHaveCSS('width', '820px');
  await controls(page).getByRole('button', { name: 'Desktop' }).click();
  await expect(frame(page)).toHaveCount(0);
  // no editing UI
  await expect(page.getByRole('toolbar', { name: 'Layout editor' })).toHaveCount(0);
});

test('?preview&device=tablet opens the tablet; ?device=phone the phone', async ({ page }) => {
  await page.goto('/tessera/?preview&device=tablet#/preview');
  await ready(page);
  await expect(frame(page)).toHaveAttribute('data-device-frame', 'tablet');
  await expect(frame(page)).toHaveCSS('width', '768px');
  await expect(controls(page).getByRole('button', { name: 'Tablet' })).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/tessera/?preview&device=phone#/preview');
  await expect(frame(page)).toHaveAttribute('data-device-frame', 'phone');
  await expect(frame(page)).toHaveCSS('width', '390px');
});

// the same pages in the frame and in a real window of that width (see preview-parity.spec.js)
for (const [name, device, width] of [
  ['Phone', 'phone', 390],
  ['Tablet', 'tablet', 800],
]) {
  for (const path of ['parity', 'parity-fit', 'device']) {
    test(`${name} preview = a ${width} px window: ${path}`, async ({ browser }) => {
      const real = await browser.newPage({ viewport: { width, height: 900 } });
      await real.goto(`/tessera/#/${path}`);
      await ready(real);
      const want = await snapshot(real);
      await real.close();
      for (const win of [1600, 700]) {
        const p = await browser.newPage({ viewport: { width: win, height: 1000 } });
        await p.goto(`/tessera/?preview&device=${device}#/${path}`);
        await ready(p);
        await expect(frame(p)).toHaveAttribute('data-device-frame', device);
        await p.waitForTimeout(300);
        sameLayout(await snapshot(p), want);
        await p.close();
      }
    });
  }
}

test('widgets stay interactive inside the phone frame: the switch event reaches the flow', async ({
  page,
  request,
}) => {
  expect((await request.post('/inject/e2e_rt_reset')).ok()).toBe(true);
  await expect.poll(lastMessages(request)).toEqual({});
  await page.goto('/tessera/?preview&device=phone#/roundtrip');
  await ready(page);
  const sw = frame(page).getByRole('switch');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await expect.poll(lastMessages(request)).toEqual({ switch: true });
  await frame(page).getByRole('slider').fill('37');
  await expect.poll(lastMessages(request)).toEqual({ switch: true, slider: 37 });
});

test('the Tessera sidebar: Open dashboard keeps opening the dashboard; its menu opens Desktop, Tablet, Phone', async ({
  page: editor,
  context,
}) => {
  await openTesseraSidebar(editor);
  const row = editor.locator('.tessera-page[data-id="e2e_pv_page"]');
  await expect(row).toBeVisible();
  const open = async (click) => {
    const [popup] = await Promise.all([context.waitForEvent('page'), click()]);
    const url = popup.url();
    await popup.close();
    return url;
  };

  expect(await open(() => row.locator('button[title="Open dashboard"]').click())).toMatch(/\/tessera\/#\/preview$/);
  for (const [label, id] of [
    ['Desktop', 'desktop'],
    ['Tablet', 'tablet'],
    ['Phone', 'phone'],
  ]) {
    const url = await open(async () => {
      await row.locator('button[title="Open dashboard as…"]').click();
      await editor.locator('.red-ui-menu').getByText(label, { exact: true }).click();
    });
    expect(url).toMatch(new RegExp(`/tessera/\\?preview&device=${id}#/preview$`));
  }
});
