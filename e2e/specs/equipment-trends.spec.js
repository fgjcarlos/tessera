// #481: the trends of a faceplate (equipment card, synoptic symbol) from the tag history. The flow has a tags node "EQT"
// and a history node that records EQT/T1/O2 and EQT/T1/Temp only: not the tank's Level, and nothing of the pump. The
// history keeps what the tests before wrote, so the tests count at least what they inject themselves.
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { useFlow } = require('../helpers');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

const node = (id, type, extra) => ({ id: `e2e_et_${id}`, type, z: 'e2e_et_tab', ...extra });
const widget = (id, type, extra) =>
  node(id, `tessera-${type}`, { page: 'e2e_et_page', topic: id, row: 0, wires: [[]], ...extra });
const inject = (id, payload, quality) =>
  node(id, 'inject', {
    props: [{ p: 'payload' }, ...(quality ? [{ p: 'quality', v: quality, vt: 'str' }] : [])],
    payload: JSON.stringify(payload),
    payloadType: 'json',
    wires: [['e2e_et_tags']],
  });
const values = (o2, temp, speed) => ({
  'T1/O2': o2,
  'T1/Temp': temp,
  'T1/Level': 62,
  'T1/Feed': true,
  'P1/Run': true,
  'P1/Fault': false,
  'P1/Speed': speed,
  'P1/Current': 4,
});
const symbol = (id, sym, x, bind) => ({ id, type: 'symbol', sym, x, y: 30, w: 80, h: 120, bind });

const fixture = [
  { id: 'e2e_et_tab', type: 'tab', label: 'e2e equipment trends' },
  { id: 'e2e_et_base', type: 'tessera-base', title: 'Trends', path: 'tessera' },
  {
    id: 'e2e_et_page',
    type: 'tessera-page',
    base: 'e2e_et_base',
    title: 'Trends',
    path: 'trends',
    layout: 'grid',
    replay: true,
  },
  node('tags', 'tessera-tags', { name: 'EQT', wires: [] }),
  node('history', 'tessera-history', {
    rows: ['EQT/T1/O2', 'EQT/T1/Temp'].map((tag) => ({ tag, mode: 'change', deadband: 0 })),
    retention: 30,
    maxSize: 500,
    store: 'built-in',
    wires: [],
  }),
  widget('tank', 'equipment', { label: 'T-1', kind: 'culture-tank', prefix: 'EQT/T1', col: 0, width: 3, height: 2 }),
  widget('pump', 'equipment', { label: 'P-1', kind: 'pump', prefix: 'EQT/P1', col: 3, width: 3, height: 2 }),
  widget('syn', 'synoptic', {
    label: 'Plant',
    col: 6,
    width: 6,
    height: 3,
    diagram: {
      v: 1,
      canvas: { w: 400, h: 200 },
      items: [
        symbol('tank', 'core/tank', 20, { value: { tag: 'EQT/T1/O2', span: [0, 12], fmt: { unit: 'mg/L' } } }),
        symbol('motor', 'core/pump', 220, { value: { tag: 'EQT/P1/Speed' } }),
      ],
    },
  }),
  inject('a', values(8.2, 14, 40)),
  inject('b', values(8.9, 14.6, 55)),
  inject('bad', { 'T1/O2': 8.9 }, 'bad'),
];
useFlow(test, { fixture });

test.use({ locale: 'en-US', timezoneId: 'UTC', viewport: { width: 1280, height: 900 } });

const send = async (request, id) => expect((await request.post(`/inject/e2e_et_${id}`)).ok()).toBe(true);
const rows = async (request) => {
  const res = await request.get(`/tessera/history?tag=EQT%2FT1%2FO2&from=${Date.now() - 3600e3}`);
  return res.ok() ? (await res.json()).tags['EQT/T1/O2'].length : 0;
};
// three changes, each in the history before the next one
test.beforeEach(async ({ request }) => {
  for (const id of ['a', 'b', 'a']) {
    const before = await rows(request);
    await send(request, id);
    // a value the tag already has is no change: the first of them may add nothing
    await expect.poll(() => rows(request)).toBeGreaterThanOrEqual(Math.max(1, before));
    await new Promise((r) => setTimeout(r, 120));
  }
});

/** Opens the page; returns the queries of the history requests the browser makes from then on. */
async function open(page) {
  const asked = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.pathname.endsWith('/history')) asked.push(url.searchParams);
  });
  await page.goto('/tessera/#/trends');
  await expect(tank(page).locator('.big')).toContainText('8.2');
  return asked;
}
const tank = (page) => page.locator('[data-cell="e2e_et_tank"] .eq');
const pump = (page) => page.locator('[data-cell="e2e_et_pump"] .eq');
const symbolOf = (page, name) => page.locator('[data-cell="e2e_et_syn"]').getByRole('button', { name });
const tankSymbol = (page) => symbolOf(page, /^tank tank/i);
const motorSymbol = (page) => symbolOf(page, /^pump motor/i);
const dialog = (page) => page.getByRole('dialog');
const close = (page) => dialog(page).getByRole('button', { name: 'Close faceplate' }).click();
const ranges = (page) => dialog(page).getByRole('group', { name: 'Time range' });
const range = (page, name) => ranges(page).getByRole('button', { name, exact: true });
const main = (page) => dialog(page).locator('.pv .tr');
const line = async (trend) =>
  (await trend.locator('path.ln').count()) ? trend.locator('path.ln').getAttribute('d') : '';
const count = (text, letter) => text.split(letter).length - 1;
const caption = (page) => dialog(page).locator('.pv .cap').first();
const failure = (page) => dialog(page).getByText('The history could not be loaded');
const signal = (page, name) => dialog(page).locator('.sg .s').filter({ hasText: name });
const span = (q) => Number(q.get('to')) - Number(q.get('from'));
// the first round of the tank's faceplate is two requests: the 404 names the Level, then the other two; the next, these two
const rounds = (asked) => asked.filter((q) => q.getAll('tag').length === 2).length;

test('nothing is asked until a faceplate opens; then the trend has what was recorded before the page', async ({
  page,
}) => {
  const asked = await open(page);
  await tank(page).hover(); // loads the faceplate's code, no data
  await page.waitForTimeout(500);
  expect(asked).toHaveLength(0);
  await tank(page).click();
  await expect(ranges(page)).toBeVisible();
  expect(asked.map((q) => q.getAll('tag'))).toEqual([
    ['EQT/T1/O2', 'EQT/T1/Temp', 'EQT/T1/Level'],
    ['EQT/T1/O2', 'EQT/T1/Temp'],
  ]);
  expect([span(asked[0]), asked[0].get('before')]).toEqual([300_000, '1']);
  await expect(range(page, '5 min')).toHaveAttribute('aria-pressed', 'true');
  await expect(caption(page)).toContainText('from the tag history');
  // a fresh page has one value of its own: the changes before it came from the history
  await expect.poll(async () => count(await line(main(page)), 'L')).toBeGreaterThanOrEqual(3);
  expect(count(await line(tank(page).locator('.tr')), 'L'), 'the card keeps its own').toBeLessThanOrEqual(1);
  await expect(dialog(page).getByRole('button', { name: 'Close faceplate' })).toBeFocused();
  await expect(dialog(page).getByText('Not recorded')).toHaveCount(0);
});

test('the ranges: a fixed window with its times, the signal nobody records, asked again every minute', async ({
  page,
}) => {
  await page.clock.install();
  const asked = await open(page);
  await tank(page).click();
  await range(page, '1h').focus();
  await page.keyboard.press('Enter');
  await expect(caption(page)).toHaveText('From the tag history');
  await expect(range(page, '1h')).toBeFocused();
  await expect(range(page, '1h')).toHaveAttribute('aria-pressed', 'true');
  await expect(range(page, '5 min')).toHaveAttribute('aria-pressed', 'false');
  expect(span(asked.at(-1))).toBe(3_600_000);
  await expect(dialog(page).locator('.ax span')).toHaveText([/^\d\d:\d\d$/, /^\d\d:\d\d$/]);
  // the history is a few minutes old: most of the hour is empty
  const width = (await main(page).boundingBox()).width;
  expect(Number((await line(main(page))).match(/^M([\d.]+),/)[1])).toBeGreaterThan(width / 2);
  await expect(signal(page, 'Level')).toContainText('Not recorded');
  await expect(signal(page, /temp/i)).not.toContainText('Not recorded');
  await expect(failure(page)).toHaveCount(0);

  await range(page, '24h').click();
  await expect(dialog(page).locator('.ax span').first()).toHaveText(/[A-Z][a-z]{2} \d+/);
  await range(page, '5 min').click();
  await expect(dialog(page).locator('.ax')).toHaveCount(0);
  await expect(dialog(page).getByText('Not recorded')).toHaveCount(0);

  const before = rounds(asked);
  const first = asked.length;
  await page.clock.fastForward(61_000);
  await expect.poll(() => rounds(asked)).toBe(before + 1);
  expect(asked.slice(first).filter((q) => q.getAll('tag').length === 3)).toEqual([]); // no 404 every minute
  await close(page);
  await page.clock.fastForward(180_000);
  await page.waitForTimeout(300);
  expect(rounds(asked)).toBe(before + 1);
});

test('the range is the one of the next faceplate, a synoptic too, until the page is reloaded', async ({ page }) => {
  const asked = await open(page);
  await tank(page).click();
  await range(page, '8h').click();
  await expect(caption(page)).toHaveText('From the tag history');
  await close(page);

  await tankSymbol(page).click();
  await expect(range(page, '8h')).toHaveAttribute('aria-pressed', 'true');
  await expect(caption(page)).toHaveText('From the tag history');
  expect(asked.at(-1).getAll('tag')).toEqual(['EQT/T1/O2']);
  expect(span(asked.at(-1))).toBe(28_800_000);
  await expect.poll(async () => count(await line(main(page)), 'L')).toBeGreaterThanOrEqual(3);
  await close(page);

  // nothing of the pump is recorded: today's faceplate, whatever the range
  await pump(page).click();
  await expect.poll(() => asked.at(-1).getAll('tag')).toEqual(['EQT/P1/Speed', 'EQT/P1/Current']);
  await expect(caption(page)).toContainText('kept in this browser');
  await expect(ranges(page)).toHaveCount(0);

  await page.reload();
  await tankSymbol(page).click();
  await expect(range(page, '5 min')).toHaveAttribute('aria-pressed', 'true');
  await expect(caption(page)).toContainText('from the tag history');
});

test('with nothing recorded: no ranges, today’s caption, one request only and no error', async ({ page }) => {
  await page.clock.install();
  const asked = await open(page);
  for (const [click, text] of [
    [() => pump(page).click(), 'kept in this browser'],
    [() => motorSymbol(page).click(), 'Since this page opened'],
  ]) {
    const before = asked.length;
    const answered = page.waitForResponse((r) => r.url().includes('/history?'));
    await click();
    expect((await answered).status()).toBe(404);
    await expect(caption(page)).toContainText(text);
    await page.clock.fastForward(180_000);
    await page.waitForTimeout(300);
    expect(asked).toHaveLength(before + 1);
    await expect(ranges(page)).toHaveCount(0);
    await expect(failure(page)).toHaveCount(0);
    await close(page);
  }
});

test('a request that fails keeps the live trend and says so; a 404 is not a failure', async ({ page }) => {
  const history = '**/history?**';
  await page.clock.install();
  await page.route(history, (r) => r.fulfill({ status: 500, json: { error: 'the history could not be read' } }));
  await open(page);
  await tank(page).click();
  await expect(failure(page)).toBeVisible();
  await expect(caption(page)).toContainText('kept in this browser');
  await expect(main(page).locator('svg')).toBeVisible();
  await expect(ranges(page)).toHaveCount(0);

  await page.unroute(history);
  await page.clock.fastForward(61_000); // asked again
  await expect(ranges(page)).toBeVisible();
  await expect(failure(page)).toHaveCount(0);

  await page.route(history, (r) => r.abort());
  await range(page, '1h').click();
  await expect(failure(page)).toBeVisible();
  await expect(ranges(page)).toBeVisible();
  await expect(caption(page)).toContainText('kept in this browser');
  await expect(dialog(page).locator('.ax')).toHaveCount(0);
  await expect(dialog(page).getByText('Not recorded')).toHaveCount(0);

  // a server with no such endpoint (the live demos of the docs)
  await page.route(history, (r) => r.fulfill({ status: 404, contentType: 'text/html', body: '<p>Not found</p>' }));
  await page.reload();
  const answered = page.waitForResponse((r) => r.url().includes('/history?'));
  await tank(page).click();
  await answered;
  await expect(caption(page)).toContainText('kept in this browser');
  await expect(failure(page)).toHaveCount(0);
  await expect(ranges(page)).toHaveCount(0);
});

test('a gap is a gap, in what was recorded and in what arrives while the faceplate is open', async ({
  page,
  request,
}) => {
  await send(request, 'bad');
  await page.waitForTimeout(200);
  await send(request, 'b');
  await page.waitForTimeout(200);
  await send(request, 'a');
  await open(page);
  await tank(page).click();
  await expect(ranges(page)).toBeVisible();
  await expect.poll(async () => count(await line(main(page)), 'M')).toBeGreaterThanOrEqual(2);
  expect(count(await line(tank(page).locator('.tr')), 'M'), 'the card is as before').toBeLessThanOrEqual(1);
  await expect(main(page).locator('circle')).toHaveCount(1);

  await send(request, 'bad');
  await expect(main(page).locator('circle')).toHaveCount(0); // no newest value while the gap lasts
});

test('during a replay there are no ranges and the faceplate asks nothing', async ({ page }) => {
  const now = Date.now();
  await page.route('**/tessera/shifts', (r) =>
    r.fulfill({
      json: {
        now,
        schedules: [{ id: 's', name: 'Shifts', shifts: [{ slot: 'Now', from: now - 600e3, to: now + 600e3 }] }],
      },
    }),
  );
  const asked = await open(page);
  await page.getByRole('button', { name: 'Replay' }).click();
  const bar = page.getByRole('region', { name: 'Replay' });
  await bar.getByRole('button', { name: /^Now/ }).click();
  await bar.getByRole('button', { name: 'Pause' }).click();
  const before = asked.length;
  await tank(page).click();
  await expect(caption(page)).toHaveText('Recorded values, up to the moment shown');
  await page.waitForTimeout(500);
  await expect(ranges(page)).toHaveCount(0);
  // the faceplate's own requests are the ones of 400 points
  expect(asked.slice(before).filter((q) => q.get('points') === '400')).toHaveLength(0);
});

for (const theme of ['dark', 'light'])
  test(`axe finds nothing in the faceplates, ${theme} theme`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('tessera.theme', t), theme);
    await page.addInitScript({ content: AXE });
    await open(page);
    for (const click of [() => tank(page).click(), () => tankSymbol(page).click()]) {
      await click();
      await range(page, '1h').click();
      await expect(caption(page)).toHaveText('From the tag history');
      const violations = await page.evaluate(async () => {
        document.getAnimations().forEach((a) => a.effect?.getTiming().iterations !== Infinity && a.finish());
        const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
        const r = await window.axe.run('[role=dialog]', {
          runOnly: tags,
          // the faceplate's own <header> counts as a second banner (older than the trends); region: the dialog is a part
          rules: { region: { enabled: false }, 'landmark-no-duplicate-banner': { enabled: false } },
          resultTypes: ['violations'],
        });
        return r.violations.flatMap((v) =>
          v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 140)} — ${(n.any[0] ?? n.all[0] ?? n.none[0])?.message}`),
        );
      });
      expect(violations).toEqual([]);
      await close(page);
    }
  });

test('on a phone 360 px wide the ranges are one row inside the dialog', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page);
  await tank(page).click();
  await expect(ranges(page)).toBeVisible();
  // read at once: the dialog may still be sliding in
  const { box, buttons } = await dialog(page).evaluate((d) => {
    const at = (el) => (({ x, y, width, height }) => ({ x, y, width, height }))(el.getBoundingClientRect());
    return { box: at(d), buttons: [...d.querySelectorAll('.rg button')].map(at) };
  });
  expect(buttons).toHaveLength(5);
  expect(new Set(buttons.map((b) => Math.round(b.y))).size).toBe(1);
  for (const b of buttons) {
    expect(b.x).toBeGreaterThanOrEqual(box.x);
    expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width);
    expect(b.height).toBeGreaterThanOrEqual(24);
  }
  expect(await dialog(page).evaluate((d) => d.scrollWidth - d.clientWidth)).toBe(0);
});
