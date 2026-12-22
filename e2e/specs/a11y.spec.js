// Accessibility (#97): axe on every page of the widget and HMI examples, which show every node type, in both themes;
// then what axe can't see: the focus of the slider and the alarms a screen reader hears.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { useFlow } = require('../helpers');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const EXAMPLES = path.join(__dirname, '..', '..', 'examples');
const read = (dir) =>
  fs
    .readdirSync(path.join(EXAMPLES, dir))
    .filter((f) => f.endsWith('.json') && !/^Tag history/.test(f)) // those need a database or a file
    .flatMap((f) => JSON.parse(fs.readFileSync(path.join(EXAMPLES, dir, f), 'utf8')));
const fixture = [...new Map([...read('02 Widgets'), ...read('04 HMI')].map((n) => [n.id, n])).values()].filter(
  (n) => n.id !== 'ex_wdat_tick12', // an alarm that comes and goes every 12 s: the last test raises its own
);
const pages = fixture.filter((n) => n.type === 'tessera-page');
useFlow(test, { fixture });

// Not problems, looked at one by one: see docs/src/content/docs/concepts/accessibility.md
const RULES = {
  'label-content-name-mismatch': { enabled: false }, // a card or a symbol is a button named by what it is and its state, not by every number on it
};

for (const theme of ['dark', 'light'])
  test(`axe finds nothing in the ${theme} theme`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.addInitScript((t) => localStorage.setItem('tessera.theme', t), theme);
    await page.addInitScript({ content: AXE });
    const found = [];
    for (const { id, name } of pages) {
      await page.goto('about:blank');
      await page.goto(`/tessera/#/${fixture.find((n) => n.id === id).path?.replace(/^\//, '') || id}`);
      await expect(page.locator('[data-cell]').first()).toBeVisible();
      await expect(page.locator('.skeleton')).toHaveCount(0);
      const violations = await page.evaluate(async (rules) => {
        // the browser's animations at their end: a fading colour is not the colour
        document.getAnimations().forEach((a) => a.effect?.getTiming().iterations !== Infinity && a.finish());
        const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
        const r = await window.axe.run(document, { runOnly: tags, rules, resultTypes: ['violations'] });
        return r.violations.flatMap((v) =>
          v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 140)} — ${(n.any[0] ?? n.all[0] ?? n.none[0])?.message}`),
        );
      }, RULES);
      found.push(...violations.map((v) => `${name}: ${v}`));
    }
    expect(found).toEqual([]);
  });

test('the slider shows its focus and says its unit', async ({ page }) => {
  const slider = fixture.find((n) => n.type === 'tessera-slider' && n.unit);
  await page.goto(`/tessera/#/${pages.find((p) => p.id === slider.page).path.replace(/^\//, '')}`);
  const cell = page.locator(`[data-cell="${slider.id}"]`);
  const input = cell.getByRole('slider');
  await expect(input).toHaveAttribute('aria-valuetext', new RegExp(`${slider.unit}$`));
  const thumb = cell.locator('.group > div').nth(1);
  await expect(thumb).not.toHaveCSS('outline-style', 'solid');
  await input.focus();
  await page.keyboard.press('ArrowRight');
  await expect(thumb).toHaveCSS('outline-style', 'solid');
});

test('an alarm that comes in is announced, the ones already there are not', async ({ page, request }) => {
  const inject = async (id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
  await page.goto(`/tessera/#/${pages.find((p) => p.id === 'ex_wdat_page').path.replace(/^\//, '')}`);
  const cell = page.locator('[data-cell="ex_wdat_alarms"]');
  const live = cell.locator('[aria-live="assertive"]');
  await expect(cell.getByText('Pump P-101 overload trip')).toBeVisible();
  await expect(live).toHaveText('');
  await inject('ex_wdat_reset');
  await expect(cell.getByText('Pump P-101 overload trip')).toHaveCount(0);
  await inject('ex_wdat_raise');
  await expect(live).toContainText('Critical alarm: Pump P-101 overload trip');
});
