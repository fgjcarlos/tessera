// #110 builder preview with sample data: the toolbar's Live / Sample toggle makes every widget on the edit
// canvas show its catalog sample (extensions: their catalog.sample), builder-local: nothing is sent to the
// flow, nothing is applied, a reload is Live again and the live dashboard never changes. Fixture:
// e2e/fixtures/sample-preview.flow.json (page "Sample": gauge, switch, chart, button; outputs are counted
// by the flow and read back at /e2e/sample); the knob is the example extension (sample value 40).
const { test, expect } = require('@playwright/test');

const cell = (page, id) => page.locator(`[data-cell="e2e_smp_${id}"]`);
const toggle = (page) => page.getByRole('group', { name: 'Preview data' });
const sampleBtn = (page) => toggle(page).getByRole('button', { name: 'Sample' });
const liveBtn = (page) => toggle(page).getByRole('button', { name: 'Live' });
const outputs = async (request) => (await (await request.get('/e2e/sample')).json()).count;
// #196: with both panels open at 1600 the bar's rung moves Live | Sample into the More menu. Nothing
// here uses the palette, and it takes 280 px, so it is closed to keep the toggle in the bar.
const closePalette = async (page) => {
  await page.getByRole('button', { name: 'Hide components' }).click();
  await expect(page.getByRole('group', { name: 'Preview data' })).toBeVisible(); // the bar re-measured
};

test.use({ viewport: { width: 1600, height: 1000 } });

for (const theme of ['dark', 'light']) {
  test(`sample preview, ${theme} theme`, async ({ page, context, request }, testInfo) => {
    await page.addInitScript((t) => localStorage.setItem('tessera.theme', t), theme);
    const frames = [];
    page.on('websocket', (ws) => ws.on('framesent', (f) => frames.push(String(f.payload))));
    const events = () => frames.filter((f) => f.includes('"event"')).length;

    // live values: gauge 10, chart 777
    expect((await request.post('/inject/e2e_smp_inject_gauge')).ok()).toBe(true);
    expect((await request.post('/inject/e2e_smp_inject_chart')).ok()).toBe(true);

    // another browser on the live dashboard
    const live = await context.newPage();
    await live.goto('/tessera/#/sample');
    await expect(cell(live, 'gauge')).toContainText('10.0');

    await page.goto('/tessera/?edit=1#/sample');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(page.locator('.skel')).toHaveCount(0);
    await closePalette(page);
    const gauge = cell(page, 'gauge');
    const sw = cell(page, 'switch').getByRole('switch');
    const trend = cell(page, 'chart');

    // Live is the default and shows the live state
    await expect(liveBtn(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(sampleBtn(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(gauge).toContainText('10.0');
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await expect(trend).toContainText('777');
    await expect(page.getByText('No changes')).toBeVisible();
    // control: in Live an interaction does reach the server (the instrument sees events)
    const before = await outputs(request);
    await cell(page, 'button').getByRole('button', { name: 'Go', exact: true }).dispatchEvent('click');
    await expect.poll(() => events()).toBe(1);
    await expect.poll(() => outputs(request)).toBe(before + 1);

    // Sample: every widget shows its sample (gauge 64, switch on, chart series without the live point)
    await sampleBtn(page).click();
    await expect(sampleBtn(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(gauge).toContainText('64.0');
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    await expect(trend).not.toContainText('777');
    await expect(trend.locator('.num').first()).toBeVisible();
    await testInfo.attach(`${theme}-sample`, { body: await page.screenshot(), contentType: 'image/png' });

    // no event reaches the flow while Sample is on (switch, button), and the preview is not applied
    await sw.dispatchEvent('click');
    await cell(page, 'button').getByRole('button', { name: 'Go', exact: true }).dispatchEvent('click');
    await page.waitForTimeout(500);
    expect(events()).toBe(1);
    expect(await outputs(request)).toBe(before + 1);
    await expect(page.getByText('No changes')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();

    // the live dashboard in another browser did not change; live data keeps arriving underneath
    await expect(cell(live, 'gauge')).toContainText('10.0');
    expect((await request.post('/inject/e2e_smp_inject_gauge')).ok()).toBe(true);

    // Tablet and Phone previews show samples too
    for (const name of ['Tablet (768 px)', 'Phone (390 px)', 'Desktop']) {
      await page.getByRole('group', { name: 'Device preview' }).getByRole('button', { name }).click();
      await expect(gauge).toContainText('64.0');
      await expect(sw).toHaveAttribute('aria-checked', 'true');
    }

    // back to Live: the live state at once, chart points included
    await liveBtn(page).click();
    await expect(gauge).toContainText('10.0');
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await expect(trend).toContainText('777');

    // a reload returns to Live even when left on Sample
    await sampleBtn(page).click();
    await expect(gauge).toContainText('64.0');
    await page.reload();
    await expect(page.locator('.skel')).toHaveCount(0);
    await closePalette(page);
    await expect(liveBtn(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(cell(page, 'gauge')).toContainText('10.0');
    await expect(cell(live, 'gauge')).toContainText('10.0');
    expect(await outputs(request)).toBe(before + 1);
  });
}

test('sample preview: an extension widget shows its catalog.sample', async ({ page, request }) => {
  expect((await request.post('/inject/e2e_knob_inject')).ok()).toBe(true); // live 42
  await page.goto('/tessera/?edit=1#/knob');
  const knob = page.locator('[data-cell="e2e_knob"]').getByRole('slider', { name: 'Setpoint' });
  await expect(knob).toHaveAttribute('aria-valuenow', '42');
  await closePalette(page);
  await sampleBtn(page).click();
  await expect(knob).toHaveAttribute('aria-valuenow', '40');
  await liveBtn(page).click();
  await expect(knob).toHaveAttribute('aria-valuenow', '42');
});
