// #140: the echo of an event comes back to the sender. With the echo delayed (routeWebSocket holds every
// server → browser `state` frame), a widget that emits per step must not show an older value when the echo
// of step N lands after the local step N+1: the displayed value never goes backwards and ends on the last one,
// which is also what the flow got. Pages and flows: e2e/fixtures/roundtrip.flow.json, knob.flow.json, echo.flow.json.
const { test, expect } = require('@playwright/test');

const DELAY = 700; // ms the echo is held: longer than the whole burst of steps

async function delayEchoes(page, ms = DELAY) {
  await page.routeWebSocket(/\/tessera\/ws(\?.*)?$/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    // one constant delay keeps the frames in order
    server.onMessage((m) => (/"t":"state"/.test(m) ? setTimeout(() => ws.send(m), ms) : ws.send(m)));
  });
}

const neverBackwards = (seen) => seen.every((v, i) => i === 0 || v >= seen[i - 1]);

test('slider: ArrowRight held, echoes delayed → the value never goes backwards', async ({ page, request }) => {
  expect((await request.post('/inject/e2e_rt_reset')).ok()).toBe(true); // slider 0, forget what the flow remembered
  await delayEchoes(page);
  await page.goto('/tessera/#/roundtrip');
  const cell = page.locator('[data-cell="e2e_rt_slider"]');
  const slider = cell.getByRole('slider');
  await expect(slider).toHaveValue('0');
  await cell.locator('.num').evaluate((el) => {
    window.__seen = [];
    const rec = () => window.__seen.push(parseFloat(el.textContent));
    new MutationObserver(rec).observe(el, { subtree: true, childList: true, characterData: true });
  });

  await slider.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');

  await expect(cell).toContainText('5');
  await expect.poll(async () => (await request.get('/e2e/last')).json()).toEqual({ slider: 5 });
  await page.waitForTimeout(DELAY + 300); // every echo has landed
  const seen = await page.evaluate(() => window.__seen);
  expect(seen.at(-1)).toBe(5);
  expect(neverBackwards(seen), `displayed values: ${seen}`).toBe(true);
  await expect(slider).toHaveValue('5');
});

test('knob (extension): ArrowUp repeated, echoes delayed → the value never goes backwards', async ({
  page,
  request,
}) => {
  await delayEchoes(page);
  await page.goto('/tessera/#/knob');
  const knob = page.locator('[data-cell="e2e_knob"]').getByRole('slider', { name: 'Setpoint' });
  expect((await request.post('/inject/e2e_knob_inject')).ok()).toBe(true);
  await expect(knob).toHaveAttribute('aria-valuenow', '42', { timeout: 10_000 });
  await page.waitForTimeout(DELAY + 100); // the inject's own state frame is delayed too
  await knob.evaluate((el) => {
    window.__seen = [];
    new MutationObserver(() => window.__seen.push(Number(el.getAttribute('aria-valuenow')))).observe(el, {
      attributes: true,
      attributeFilter: ['aria-valuenow'],
    });
  });

  await knob.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp');

  await expect(knob).toHaveAttribute('aria-valuenow', '47');
  await expect.poll(async () => (await request.get('/e2e/knob')).json()).toEqual({ value: 47 });
  await page.waitForTimeout(DELAY + 300);
  const seen = await page.evaluate(() => window.__seen);
  expect(seen.at(-1)).toBe(47);
  expect(neverBackwards(seen), `displayed values: ${seen}`).toBe(true);
});

test('input: typing with echoes delayed → text and caret are kept, and no older value shows after leaving it', async ({
  page,
  request,
}) => {
  await delayEchoes(page, 1500); // the echoes of "12" and "123" are still on their way when the field is left
  await page.goto('/tessera/#/echo-order');
  const field = page.locator('[data-cell="e2e_echo_input"]').getByRole('textbox');
  await expect(field).toBeVisible();
  await field.focus();
  // each pause (> 500 ms, sendOn "change") sends what is typed so far: "1", "12", "123"
  for (const ch of '123') {
    await page.keyboard.type(ch);
    await page.waitForTimeout(650);
  }
  await page.keyboard.press('ArrowLeft'); // caret between 2 and 3
  await page.waitForTimeout(700); // the echo of "1" lands now
  await expect(field).toHaveValue('123');
  expect(await field.evaluate((el) => el.selectionStart)).toBe(2);
  await page.keyboard.type('9'); // "1293", typed at the caret
  await expect(field).toHaveValue('1293');
  expect(await field.evaluate((el) => el.selectionStart)).toBe(3);

  // leaving the field sends "1293"; echoes of the older values are still on their way
  await field.evaluate((el) => {
    window.__seen = [];
    setInterval(() => window.__seen.push(el.value), 10);
  });
  await page.keyboard.press('Tab');
  await expect.poll(async () => (await request.get('/e2e/echo-input')).json()).toEqual({ value: '1293' });
  await page.waitForTimeout(3000); // every echo has landed
  const seen = await page.evaluate(() => window.__seen);
  expect(seen.filter((v) => v !== '1293')).toEqual([]);
  await expect(field).toHaveValue('1293');
});
