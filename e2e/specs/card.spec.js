// #386: the look of one widget's card (e2e/fixtures/card.flow.json, page "Cards"): `card` and `cardColor`, from the
// node, from msg.ui and from the builder's inspector.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const { useFlow } = require('../helpers');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
useFlow(test);
const URL = '/tessera/#/cards';
const tile = (page, id) => page.locator(`[data-cell="e2e_card_${id}"] .tile`).first();
const look = (page, id) =>
  tile(page, id).evaluate((el) => {
    const s = getComputedStyle(el);
    return { bg: s.backgroundColor, border: s.borderTopWidth };
  });
const CLEAR = 'rgba(0, 0, 0, 0)';

test('each widget has its own card; msg.ui changes it live and for a browser opened later', async ({
  page,
  request,
  context,
}) => {
  await page.goto(URL);
  await expect(tile(page, 'live')).toBeVisible();
  const plain = await look(page, 'plain');
  expect(plain.border).toBe('1px');
  expect(await look(page, 'outlined')).toEqual(plain);
  expect(await look(page, 'flat')).toEqual({ bg: plain.bg, border: '0px' });
  expect(await look(page, 'none')).toEqual({ bg: CLEAR, border: '0px' });
  const colours = await Promise.all(
    ['c_surface', 'c_surface_2', 'c_accent_soft', 'c_ok', 'c_warn', 'c_alarm'].map((id) => look(page, id)),
  );
  expect(colours[0]).toEqual(plain);
  expect(new Set(colours.map((c) => c.bg)).size).toBe(6);

  expect((await request.post('/inject/e2e_card_ui')).ok()).toBe(true);
  await expect.poll(() => look(page, 'live')).toEqual({ bg: colours[5].bg, border: '0px' });
  const late = await context.newPage();
  await late.goto(URL);
  await expect(tile(late, 'live')).toBeVisible();
  await expect.poll(() => look(late, 'live')).toEqual({ bg: colours[5].bg, border: '0px' });
});

for (const theme of ['dark', 'light'])
  test(`axe finds nothing on the coloured cards, ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.addInitScript((t) => localStorage.setItem('tessera.theme', t), theme);
    await page.addInitScript({ content: AXE });
    await page.goto(URL);
    await expect(page.locator('.skel')).toHaveCount(0);
    await expect(page.getByText('B-0', { exact: true })).toBeVisible();
    const found = await page.evaluate(async () => {
      // an endless one (the blink of a critical alarm) is measured at its peak, not wherever it is
      for (const a of document.getAnimations()) {
        const { iterations, duration } = a.effect.getTiming();
        if (iterations !== Infinity) a.finish();
        else {
          a.pause();
          a.currentTime = duration / 2;
        }
      }
      const r = await window.axe.run(document, {
        resultTypes: ['violations'],
        rules: { 'label-content-name-mismatch': { enabled: false } }, // as in a11y.spec.js
      });
      return r.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)} ${n.any[0]?.message}`));
    });
    await page.screenshot({ path: info.outputPath('cards.png') });
    expect(found).toEqual([]);
  });

test('the inspector sets it on widgets of different types at once, and not on a button', async ({ page }) => {
  await page.goto('/tessera/?edit=1#/cards');
  const cell = (id) => page.locator(`[data-cell="e2e_card_${id}"]`);
  await cell('plain').click({ position: { x: 20, y: 60 } });
  await cell('c_ok').click({ position: { x: 20, y: 60 }, modifiers: ['Shift'] });
  const props = page.getByRole('complementary', { name: 'Properties' });
  await expect(props.getByText('2 widgets')).toBeVisible();
  await props.getByLabel('Card', { exact: true }).selectOption('none');
  await props.getByLabel('Card color').selectOption({ label: 'Default' });
  for (const id of ['plain', 'c_ok']) expect(await look(page, id)).toEqual({ bg: CLEAR, border: '0px' });
  await page.keyboard.press('Escape');
  await cell('button').click({ position: { x: 20, y: 60 } });
  await expect(props.getByLabel('Label')).toBeVisible();
  await expect(props.getByLabel('Card', { exact: true })).toHaveCount(0);
});
