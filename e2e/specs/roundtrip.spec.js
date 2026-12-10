// S4: widget round trip. Input: an inject node (admin API) → the widget shows it.
// Output: the widget's message reaches the flow, read back over HTTP (GET /e2e/last, e2e/fixtures/roundtrip.flow.json).
const { test, expect } = require('@playwright/test');

const cell = (page, id) => page.locator(`[data-cell="${id}"]`);
const lastMessages = (request) => async () => (await request.get('/e2e/last')).json();

test.beforeEach(async ({ request }) => {
  // switch off, slider 0, forget what the flow remembered
  expect((await request.post('/inject/e2e_rt_reset')).ok()).toBe(true);
  await expect.poll(lastMessages(request)).toEqual({});
});

test('inject → the text widget shows the payload', async ({ page, request }) => {
  await page.goto('/tessera/#/roundtrip');
  await expect(cell(page, 'e2e_rt_text')).toBeVisible();

  expect((await request.post('/inject/e2e_rt_inject')).ok()).toBe(true);

  await expect(cell(page, 'e2e_rt_text')).toContainText('hello from inject');
});

test('click → the button message reaches the flow', async ({ page, request }) => {
  await page.goto('/tessera/#/roundtrip');
  await cell(page, 'e2e_rt_button').getByRole('button', { name: 'Press me' }).click();

  await expect.poll(lastMessages(request)).toEqual({ button: 'pressed' });
});

test('switch → its message reaches the flow and the widget shows it', async ({ page, request }) => {
  await page.goto('/tessera/#/roundtrip');
  const sw = cell(page, 'e2e_rt_switch').getByRole('switch');

  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await expect.poll(lastMessages(request)).toEqual({ switch: true });

  await sw.click();
  await expect.poll(lastMessages(request)).toEqual({ switch: false });
});

test('slider → its value reaches the flow and the widget shows it', async ({ page, request }) => {
  await page.goto('/tessera/#/roundtrip');
  const slider = cell(page, 'e2e_rt_slider');

  await slider.getByRole('slider').fill('37');

  await expect(slider).toContainText('37');
  await expect.poll(lastMessages(request)).toEqual({ slider: 37 });
});

test('segmented → a click and the arrow keys send the typed option value (#91)', async ({ page, request }) => {
  await page.goto('/tessera/#/roundtrip');
  const group = cell(page, 'e2e_rt_segmented').getByRole('radiogroup', { name: 'Mode' });
  const manual = group.getByRole('radio', { name: 'Manual' });

  await manual.click();
  await expect(manual).toHaveAttribute('aria-checked', 'true');
  await expect.poll(lastMessages(request)).toEqual({ segmented: 'manual' });

  await page.keyboard.press('ArrowRight');
  await expect(group.getByRole('radio', { name: 'Off' })).toHaveAttribute('aria-checked', 'true');
  await expect.poll(lastMessages(request)).toEqual({ segmented: 0 });
});

test('color → a swatch sends #rrggbb; no custom picker when it is off (#91)', async ({ page, request }) => {
  await page.goto('/tessera/#/roundtrip');
  const color = cell(page, 'e2e_rt_color');
  await expect(color.getByRole('radio')).toHaveCount(2);
  await expect(color.locator('input[type=color]')).toHaveCount(0);

  // two clicks: the first may be the colour already selected by an earlier run (no event then)
  await color.getByRole('radio', { name: '#22c55e' }).click();
  await color.getByRole('radio', { name: '#ef4444' }).click();
  await expect(color.getByRole('radio', { name: '#ef4444' })).toHaveAttribute('aria-checked', 'true');
  await expect.poll(lastMessages(request)).toEqual({ color: '#ef4444' });
});
