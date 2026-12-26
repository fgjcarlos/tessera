// #449: the fixed Y range and the limit lines of a chart, read from the pixels of its canvas; and msg.ui.visible /
// msg.ui.disabled, which the migration guides promise. Fixture e2e/fixtures/chart-limits.flow.json, page "Chart limits".
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar } = require('../helpers');

const cell = (page) => page.locator('[data-cell="e2e_cl_chart"]');
const LIMITS = [{ value: 80, label: 'High', color: 'danger' }];

const send = async (request, to, data) =>
  expect((await request.post(`/e2e-chart-limits/${to}`, { data })).ok()).toBe(true);

test.beforeEach(async ({ request }) => {
  await send(request, 'chart', { payload: [], ui: { min: 0, max: 100, limits: LIMITS } });
  await send(request, 'switch', { ui: { visible: true, disabled: false } });
});

// The height of a colour in the plot, 0 (bottom) to 1 (top): the middle of the rows where it fills a good part of the
// width (a line, not its text). null = not drawn.
const heightOf = (page, token) =>
  cell(page).evaluate((el, token) => {
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
    c.fillRect(0, 0, 1, 1);
    const want = c.getImageData(0, 0, 1, 1).data;
    const cv = el.querySelector('canvas');
    const over = el.querySelector('.u-over');
    if (!cv || !over) return null;
    const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height).data;
    const rows = [];
    for (let y = 0; y < cv.height; y++) {
      let n = 0;
      for (let x = 0; x < cv.width; x++) {
        const i = (y * cv.width + x) * 4;
        if (
          d[i + 3] > 150 &&
          Math.abs(d[i] - want[0]) + Math.abs(d[i + 1] - want[1]) + Math.abs(d[i + 2] - want[2]) < 90
        )
          n++;
      }
      if (n > cv.width * 0.3) rows.push(y);
    }
    if (!rows.length) return null;
    const k = cv.height / cv.getBoundingClientRect().height;
    const top = (over.getBoundingClientRect().top - cv.getBoundingClientRect().top) * k;
    const mid = (rows[0] + rows.at(-1)) / 2;
    return Math.round((1 - (mid - top) / (over.getBoundingClientRect().height * k)) * 100) / 100;
  }, token);

const flat = (request, y) => {
  const t0 = Date.now() - 200000;
  return Promise.all(
    [0, 1, 2, 3].map((i) => send(request, 'chart', { payload: y, topic: 'P', timestamp: t0 + i * 60000 })),
  );
};

test('a fixed range places a value where it belongs, and the limit is a line at its value', async ({
  page,
  request,
}) => {
  await flat(request, 40);
  await page.goto('/tessera/#/chart-limits');
  await expect.poll(() => heightOf(page, '--series-1')).toBeCloseTo(0.4, 1);
  await expect.poll(() => heightOf(page, '--alarm')).toBeCloseTo(0.8, 1);
  await expect(cell(page).getByRole('img')).toHaveAttribute('aria-label', /Pressure: P 40\.0 bar\. Limits: High 80/);
});

test('msg.ui moves the range and the limits; empty goes back to automatic, with room for the limit', async ({
  page,
  request,
}) => {
  await flat(request, 40);
  await page.goto('/tessera/#/chart-limits');
  await expect.poll(() => heightOf(page, '--series-1')).toBeCloseTo(0.4, 1);

  await send(request, 'chart', { ui: { max: 200, limits: [{ value: 150, label: 'Top', color: 'warning' }] } });
  await expect.poll(() => heightOf(page, '--series-1')).toBeCloseTo(0.2, 1);
  await expect.poll(() => heightOf(page, '--warn')).toBeCloseTo(0.75, 1);
  expect(await heightOf(page, '--alarm')).toBeNull();

  // a limit outside a fixed range is not drawn
  await send(request, 'chart', { ui: { max: 100 } });
  await expect.poll(() => heightOf(page, '--warn')).toBeNull();

  await send(request, 'chart', { ui: { min: null, max: null, limits: LIMITS } });
  await expect.poll(() => heightOf(page, '--alarm')).toBeGreaterThan(0.6);
  expect(await heightOf(page, '--series-1')).not.toBeNull();
});

test('msg.ui.visible hides any widget and msg.ui.disabled locks a switch, also for a browser opened later', async ({
  page,
  request,
  context,
}) => {
  await page.goto('/tessera/#/chart-limits');
  const pump = page.getByRole('switch', { name: /Pump/ });
  await expect(pump).toBeEnabled();
  await send(request, 'switch', { ui: { disabled: true } });
  await expect(pump).toBeDisabled();
  await send(request, 'switch', { ui: { visible: false } });
  await expect(pump).toHaveCount(0);
  await expect(cell(page)).toBeVisible();

  const later = await context.newPage();
  await later.goto('/tessera/#/chart-limits');
  await expect(cell(later)).toBeVisible();
  await expect(later.getByRole('switch', { name: /Pump/ })).toHaveCount(0);

  await send(request, 'switch', { ui: { visible: true, disabled: false } });
  await expect(pump).toBeEnabled();
});

// The editor dialog, not deployed: the node in the editor is what the dialog saves, and a page reload forgets it.
test('the editor dialog shows the range and the limits, and saves them without the empty rows', async ({ page }) => {
  await openTesseraSidebar(page);
  await page.evaluate(() => RED.editor.edit(RED.nodes.node('e2e_cl_chart')));
  const tray = page.locator('.red-ui-tray').last();
  await expect
    .poll(() => tray.evaluate((el) => getComputedStyle(el).right === '0px' && el.getAnimations().length === 0))
    .toBe(true);
  const form = page.locator('#dialog-form');
  await expect(form.locator('#node-input-max')).toHaveValue('100');
  await expect(form.locator('.li-value')).toHaveValue('80');
  await expect(form.locator('.li-color')).toHaveValue('danger');
  const add = form.getByRole('button', { name: 'limit' });
  await add.click();
  await form.locator('.li-value').nth(1).fill('12.5');
  await form.locator('.li-label').nth(1).fill(' Low ');
  await add.click(); // left empty
  await form.locator('#node-input-max').fill('120');
  await page.locator('#node-dialog-ok').click();
  await expect(page.locator('#node-dialog-ok')).toHaveCount(0);
  const node = await page.evaluate(() => {
    const n = RED.nodes.node('e2e_cl_chart');
    return { max: Number(n.max), limits: n.limits };
  });
  expect(node).toEqual({
    max: 120,
    limits: [
      { value: 80, label: 'High', color: 'danger' },
      { value: 12.5, label: 'Low', color: 'warning' },
    ],
  });
});

// The builder's inspector, applied to the editor and not deployed.
test('the builder edits the range and the limits, draws them at once and applies them to the node', async ({
  page: editor,
  context,
}) => {
  const edit = editor.locator('.tessera-page[data-id="e2e_cl_page"]').getByRole('button', { name: 'Edit layout' });
  await expect(async () => {
    await openTesseraSidebar(editor);
    await expect(edit).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  const [builder] = await Promise.all([context.waitForEvent('page'), edit.click()]);
  await builder.setViewportSize({ width: 1600, height: 900 });
  await expect(builder.getByText('No changes')).toBeVisible();
  await builder.getByRole('button', { name: /^Move Pressure/ }).click();
  const inspector = builder.getByRole('complementary', { name: 'Properties' });
  await expect(inspector.getByLabel('Max', { exact: true })).toHaveValue('100');
  await expect(inspector.getByLabel('Limit value')).toHaveValue('80');

  await inspector.getByRole('button', { name: 'Add limit' }).click();
  await expect(inspector.getByLabel('Limit value').nth(1)).toBeFocused();
  await builder.keyboard.type('30');
  await inspector.getByLabel('Limit label').nth(1).fill('Low');
  await expect(inspector.getByLabel('Limit color').nth(1)).toHaveValue('warning');
  await inspector.getByLabel('Limit color').first().selectOption('neutral');
  await expect.poll(() => heightOf(builder, '--warn')).toBeCloseTo(0.3, 1);

  await builder.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect
    .poll(() => editor.evaluate(() => RED.nodes.node('e2e_cl_chart').limits))
    .toEqual([
      { value: 80, label: 'High', color: 'neutral' },
      { value: 30, label: 'Low', color: 'warning' },
    ]);
  await builder.close();
});
