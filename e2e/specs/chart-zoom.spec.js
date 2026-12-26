// #449: the zoom of a chart's time axis (mouse, fingers, keys) and its second value axis. The stretch on screen is read from
// the CSV the chart exports, which holds what is on the plot. Fixture e2e/fixtures/chart-zoom.flow.json: 300 s of two flat
// series, 40 °C on the left axis (0 to 100) and 6 bar on the right one (0 to 10), in a window of 200 s.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');

const cell = (page) => page.locator('[data-cell="e2e_cz_chart"]');
const plot = (page) => cell(page).locator('.u-over');
const live = (page) => cell(page).getByRole('button', { name: 'Back to live' });

// the first and last moment on screen, and how long it is (s)
async function shown(page) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    cell(page).getByRole('button', { name: 'Export as CSV' }).click(),
  ]);
  const rows = fs
    .readFileSync(await file.path(), 'utf8')
    .trim()
    .split('\r\n')
    .slice(1);
  const at = rows.map((r) => Date.parse(r.split(',')[0]) / 1000);
  return { from: at[0], to: at.at(-1), span: at.at(-1) - at[0] };
}

async function open(page, request) {
  expect((await request.post('/inject/e2e_cz_send')).ok()).toBe(true);
  await page.goto('/tessera/#/chart-zoom');
  await expect(cell(page)).toContainText('Pressure');
  await expect.poll(async () => (await shown(page)).span).toBeGreaterThan(190);
}

async function drag(page, from, to) {
  const b = await plot(page).boundingBox();
  const y = b.y + b.height / 2;
  await page.mouse.move(b.x + b.width * from, y);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * ((from + to) / 2), y, { steps: 4 });
  await page.mouse.move(b.x + b.width * to, y, { steps: 4 });
  await page.mouse.up();
}

test('dragging zooms in on that stretch; new values do not move it; the button is back to live', async ({
  page,
  request,
}) => {
  await open(page, request);
  const before = await shown(page);
  await expect(live(page)).toHaveCount(0);
  await drag(page, 0.25, 0.5);
  await expect(live(page)).toBeVisible();
  const z = await shown(page);
  expect(Math.abs(z.span - 50)).toBeLessThan(6);
  expect(Math.abs(z.from - (before.from + 50))).toBeLessThan(6);

  expect((await request.post('/inject/e2e_cz_one')).ok()).toBe(true);
  await expect(cell(page)).toContainText('41.0'); // the legend stays live
  expect(await shown(page)).toEqual(z);

  // with Shift it moves along the time, to values older than the window too
  await page.keyboard.down('Shift');
  await drag(page, 0.1, 0.9);
  await page.keyboard.up('Shift');
  const moved = await shown(page);
  expect(Math.abs(moved.span - z.span)).toBeLessThan(5);
  expect(moved.from).toBeLessThan(z.from - 30);

  await live(page).click();
  await expect(live(page)).toHaveCount(0);
  expect((await shown(page)).to).toBeGreaterThan(before.to);

  await drag(page, 0.4, 0.6);
  await expect(live(page)).toBeVisible();
  await plot(page).dblclick();
  await expect(live(page)).toHaveCount(0);

  // a click, or a drag of a few pixels, is not a zoom
  await plot(page).click();
  await drag(page, 0.5, 0.503);
  await expect(live(page)).toHaveCount(0);
});

test('the keys and Ctrl + wheel zoom; the wheel alone does not', async ({ page, request }) => {
  await open(page, request);
  const img = cell(page).getByRole('img');
  await img.focus();
  await page.keyboard.press('ArrowLeft'); // nothing to move yet
  await expect(live(page)).toHaveCount(0);
  await page.keyboard.press('+');
  await expect(live(page)).toBeVisible();
  const a = await shown(page);
  expect(Math.abs(a.span - 100)).toBeLessThan(6);
  await img.focus();
  await page.keyboard.press('ArrowLeft');
  expect(Math.abs(a.from - (await shown(page)).from - 20)).toBeLessThan(6);
  await img.focus();
  await page.keyboard.press('Escape');
  await expect(live(page)).toHaveCount(0);

  await plot(page).hover();
  await page.mouse.wheel(0, -100);
  await expect(live(page)).toHaveCount(0);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect(live(page)).toBeVisible();
  expect((await shown(page)).span).toBeLessThan(150);
});

test('two fingers zoom and one moves; without a zoom one finger does not change the range', async ({
  browser,
  request,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL, hasTouch: true, viewport: { width: 420, height: 800 } });
  const page = await context.newPage();
  await open(page, request);
  const cdp = await context.newCDPSession(page);
  const b = await plot(page).boundingBox();
  const y = b.y + b.height / 2;
  const fingers = async (type, ...at) => {
    await cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: at.map((x, id) => ({ x: b.x + b.width * x, y, id })),
    });
  };
  await fingers('touchStart', 0.3);
  await fingers('touchMove', 0.5);
  await fingers('touchMove', 0.7);
  await fingers('touchEnd');
  await expect(live(page)).toHaveCount(0);

  await fingers('touchStart', 0.4, 0.6);
  await fingers('touchMove', 0.3, 0.7);
  await fingers('touchMove', 0.2, 0.8);
  await fingers('touchEnd');
  await expect(live(page)).toBeVisible();
  const z = await shown(page);
  expect(z.span).toBeGreaterThan(50);
  expect(z.span).toBeLessThan(85);

  await fingers('touchStart', 0.3);
  await fingers('touchMove', 0.5);
  await fingers('touchMove', 0.7);
  await fingers('touchEnd');
  const moved = await shown(page);
  expect(Math.abs(moved.span - z.span)).toBeLessThan(5);
  expect(moved.from).toBeLessThan(z.from - 10);
  await context.close();
});

// Height of a colour's line in the plot, 0 (bottom) to 1 (top); null = not drawn
const heightOf = (page, token) =>
  cell(page).evaluate((el, token) => {
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
    c.fillRect(0, 0, 1, 1);
    const want = c.getImageData(0, 0, 1, 1).data;
    const cv = el.querySelector('canvas');
    const over = el.querySelector('.u-over').getBoundingClientRect();
    const box = cv.getBoundingClientRect();
    const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height).data;
    const rows = [];
    for (let y = 0; y < cv.height; y++) {
      let n = 0;
      for (let i = y * cv.width * 4; i < (y + 1) * cv.width * 4; i += 4)
        if (d[i + 3] > 150 && [0, 1, 2].every((k) => Math.abs(d[i + k] - want[k]) < 14)) n++;
      if (n > cv.width * 0.3) rows.push(y);
    }
    if (!rows.length) return null;
    const k = cv.height / box.height;
    return 1 - ((rows[0] + rows.at(-1)) / 2 - (over.top - box.top) * k) / (over.height * k);
  }, token);

test('the series named on the right use their own axis, unit and limits; msg.ui is not needed', async ({
  page,
  request,
}) => {
  await open(page, request);
  await expect.poll(() => heightOf(page, '--series-1')).toBeCloseTo(0.4, 1); // 40 of 0..100
  await expect.poll(() => heightOf(page, '--series-2')).toBeCloseTo(0.6, 1); // 6 of 0..10
  await expect.poll(() => heightOf(page, '--alarm')).toBeCloseTo(0.8, 1); // 8 of 0..10
  await expect(cell(page).getByTitle('Right axis')).toHaveCount(1);
  await expect(cell(page).getByRole('img')).toHaveAttribute(
    'aria-label',
    /Reactor: Temperature 4\d\.0 °C, Pressure 6\.0 bar\. Limits: Max 8/,
  );
});
