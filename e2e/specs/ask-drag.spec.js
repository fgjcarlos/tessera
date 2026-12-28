// #457: the switch and the slider ask before they send (`confirm`), and the slider can send while dragging (`sendOn`).
// Page and flow: e2e/fixtures/ask-drag.flow.json. GET /e2e/ask-sent gives what the flow received, once.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

const sent = async (request) => (await request.get('/e2e/ask-sent')).json();
const cell = (page, id) => page.locator(`[data-cell="e2e_ask_${id}"]`);
const inject = async (request, id) => expect((await request.post(`/inject/e2e_ask_${id}`)).ok()).toBe(true);

test.beforeEach(async ({ page, request }) => {
  await inject(request, 'unlock');
  await inject(request, 'reset');
  await sent(request);
  await page.goto('/tessera/#/ask-drag');
  await expect(cell(page, 'switch').getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  await expect(cell(page, 'slider').getByRole('slider')).toHaveValue('0');
});

// presses at `from` and moves to `to` (0–1 of the track) in `steps`, without releasing
async function drag(page, slider, from, to, steps = 10, pause = 0) {
  const b = await slider.boundingBox();
  const x = (f) => b.x + 10 + (b.width - 20) * f;
  await page.mouse.move(x(from), b.y + b.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x(from + ((to - from) * i) / steps), b.y + b.height / 2);
    if (pause) await page.waitForTimeout(pause);
  }
}
const inside = async (outer, inner) => {
  const [o, i] = [await outer.boundingBox(), await inner.boundingBox()];
  return i.y >= o.y + 3 && i.y + i.height <= o.y + o.height - 3 && i.x >= o.x && i.x + i.width <= o.x + o.width;
};

test('switch: the question says what it changes to; Cancel sends nothing, Confirm sends', async ({ page, request }) => {
  const c = cell(page, 'switch');
  await c.getByRole('switch').click();
  await expect(c).toContainText('Switch pump P-101? On');
  await expect(c.getByRole('button', { name: 'Cancel' })).toBeFocused();
  for (const name of ['Cancel', 'Confirm'])
    expect(await inside(c, c.getByRole('button', { name })), `${name} fits in the tile`).toBe(true);
  await c.getByRole('button', { name: 'Cancel' }).click();
  await expect(c.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  await expect(c.getByRole('switch')).toBeFocused();

  await c.getByRole('switch').click();
  await c.getByRole('button', { name: 'Confirm' }).click();
  await expect(c.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => sent(request)).toEqual([['switch', true]]); // the cancelled one never went
});

test.describe('in Spanish, half a phone wide', () => {
  test.use({ locale: 'es-ES', viewport: { width: 360, height: 740 } });
  test('the words of the buttons are not cut', async ({ page }) => {
    const c = cell(page, 'switch');
    await c.getByRole('switch').click();
    for (const name of ['Cancelar', 'Confirmar']) {
      const b = c.getByRole('button', { name });
      await expect(b).toBeVisible();
      expect(await b.evaluate((el) => el.scrollWidth <= el.clientWidth), `${name} fits in its button`).toBe(true);
      expect(await inside(c, b), `${name} fits in the tile`).toBe(true);
    }
  });
  test('the name of a switch with an icon is read whole', async ({ page }) => {
    const label = cell(page, 'named').locator('[data-inline="label"]');
    await expect(label).toHaveText('Main pump P-101');
    const at = await label.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const [text, box] = [range.getBoundingClientRect(), el.getBoundingClientRect()];
      const line = parseFloat(getComputedStyle(el).lineHeight);
      return {
        lines: Math.round(text.height / line),
        over: text.right - box.right,
        cut: el.scrollHeight - el.clientHeight,
      };
    });
    expect(at.lines).toBeLessThanOrEqual(3);
    expect(at.over).toBeLessThanOrEqual(0.5); // no word is wider than its room
    expect(at.cut).toBeLessThanOrEqual(1);
    expect(await inside(cell(page, 'named'), label), 'the name fits in the tile').toBe(true);
  });
});

test('switch: by keyboard, Escape cancels; a double click does not answer; a lock closes the question', async ({
  page,
  request,
}) => {
  const c = cell(page, 'switch');
  await c.getByRole('switch').focus();
  await page.keyboard.press('Enter');
  await expect(c.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(c.getByRole('switch')).toBeFocused();

  // where Confirm is going to be
  await c.getByRole('switch').click();
  const spot = await c.getByRole('button', { name: 'Confirm' }).boundingBox();
  await page.keyboard.press('Escape');
  await page.mouse.dblclick(spot.x + spot.width / 2, spot.y + spot.height / 2);
  await expect(c.getByRole('button', { name: 'Confirm' })).toBeVisible();

  await inject(request, 'lock');
  await expect(c.getByRole('switch')).toBeDisabled();
  expect(await sent(request)).toEqual([]);
});

for (const theme of ['dark', 'light'])
  test(`the questions pass axe in the ${theme} theme`, async ({ page }) => {
    await page.evaluate((v) => (document.documentElement.dataset.theme = v), theme);
    await cell(page, 'switch').getByRole('switch').click();
    await cell(page, 'slider').getByRole('slider').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('button', { name: 'Confirm' })).toHaveCount(2);
    await page.waitForTimeout(300); // colour transitions
    await page.evaluate(AXE);
    const found = await page.evaluate(async () => {
      const cells = [...document.querySelectorAll('[data-cell^="e2e_ask_"]')];
      const r = await window.axe.run(cells, { resultTypes: ['violations'] });
      return r.violations.map((v) => [v.id, v.nodes.map((n) => n.html)]);
    });
    expect(found).toEqual([]);
  });

test('switch and slider: a question nobody answers is cancelled', async ({ page, request }) => {
  await page.clock.install();
  await cell(page, 'switch').getByRole('switch').click();
  await drag(page, cell(page, 'slider').getByRole('slider'), 0, 0.5);
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Confirm' })).toHaveCount(2);
  await page.clock.runFor(11_000);
  await expect(page.getByRole('button', { name: 'Confirm' })).toHaveCount(0);
  await expect(cell(page, 'slider').getByRole('slider')).toHaveValue('0');
  expect(await sent(request)).toEqual([]);
});

test('slider that asks: nothing goes while dragging, Cancel puts it back, Confirm sends the value', async ({
  page,
  request,
}) => {
  const c = cell(page, 'slider');
  const slider = c.getByRole('slider');
  await drag(page, slider, 0, 0.5, 10, 50);
  await page.mouse.up();
  await expect(c.getByRole('alert')).toHaveText('Change the setpoint of the tank?');
  const chosen = await slider.inputValue();
  expect(Number(chosen)).toBeGreaterThan(45);
  await expect(c.locator('.num')).toContainText(chosen);
  for (const part of [c.getByRole('alert'), c.locator('.num'), slider, c.getByRole('button', { name: 'Confirm' })])
    expect(await inside(c, part), 'every part fits in one row').toBe(true);
  await c.getByRole('button', { name: 'Cancel' }).click();
  await expect(slider).toHaveValue('0');
  expect(await sent(request)).toEqual([]);

  await drag(page, slider, 0, 0.7);
  await page.mouse.up();
  await drag(page, slider, 0.7, 0.6); // it can be adjusted while it asks
  await page.mouse.up();
  const adjusted = await slider.inputValue();
  expect(Number(adjusted)).toBeLessThan(65);
  await c.getByRole('button', { name: 'Confirm' }).click();
  await expect.poll(() => sent(request)).toEqual([['slider', Number(adjusted)]]);
  await expect(slider).toHaveValue(adjusted);
  await expect(c.getByRole('button')).toHaveCount(0);
});

test('slider that asks, by keyboard: the arrows go on, back to the start closes the question, Tab reaches Confirm', async ({
  page,
  request,
}) => {
  const c = cell(page, 'slider');
  const slider = c.getByRole('slider');
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(c.getByRole('button', { name: 'Confirm' })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(c.getByRole('button')).toHaveCount(0);
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(slider).toHaveValue('0');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(c.getByRole('button', { name: 'Confirm' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(slider).toBeFocused();
  await expect.poll(() => sent(request)).toEqual([['slider', 4]]);
});

test('sendOn drag: sends while dragging, at most 5 per second, and always the last value; without it, once', async ({
  page,
  request,
}) => {
  const slider = cell(page, 'drag').getByRole('slider');
  const from = Date.now();
  await drag(page, slider, 0, 0.8, 40, 25);
  const during = await sent(request);
  await page.mouse.up();
  const end = Number(await slider.inputValue()); // about 80: a pixel may be a step
  expect(end).toBeGreaterThan(75);
  await page.waitForTimeout(400); // the last one may wait for its turn
  const all = [...during, ...(await sent(request))];
  const took = Date.now() - from;
  expect(during.length).toBeGreaterThan(2);
  expect(all.length).toBeLessThanOrEqual(Math.ceil(took / 200) + 1);
  expect(all.at(-1)).toEqual(['drag', end]);
  const values = all.map(([, v]) => v);
  expect(new Set(values).size, 'no value twice in a row').toBe(values.length);

  // held down, a key is a release per step: the same limit
  const start = Date.now();
  await slider.focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowLeft');
  await expect(slider).toHaveValue(String(end - 20));
  await page.waitForTimeout(400);
  const keys = await sent(request);
  expect(keys.length).toBeLessThanOrEqual(Math.ceil((Date.now() - start) / 200) + 1);
  expect(keys.at(-1)).toEqual(['drag', end - 20]);

  await drag(page, cell(page, 'plain').getByRole('slider'), 0, 0.4, 10, 40);
  expect(await sent(request)).toEqual([]);
  await page.mouse.up();
  const once = Number(await cell(page, 'plain').getByRole('slider').inputValue());
  await page.waitForTimeout(300);
  expect(await sent(request)).toEqual([['plain', once]]);
});

test('sendOn drag: a value released just before leaving the page is sent', async ({ page, request }) => {
  const slider = cell(page, 'drag').getByRole('slider');
  await slider.focus();
  await page.evaluate(() => {
    const el = document.querySelector('[data-cell="e2e_ask_drag"] input');
    for (const v of [10, 20]) {
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
    location.hash = '#/roundtrip';
  });
  await expect(page.locator('[data-cell="e2e_rt_slider"]')).toBeVisible();
  await expect.poll(async () => (await sent(request)).at(-1)).toEqual(['drag', 20]);
});
