// #306: the replay of a shift on a synoptic and an equipment card. Fixture: e2e/fixtures/replay.flow.json (a page with the
// option on, a history node that records RP/Level, RP/Run and RP/P1/*, and widgets a replay does not play). The recorded
// shift is written to the files of the built-in store, two days ago from 06:00 to 08:00 UTC, so its values are known; the
// live ones (Level 90, Run off) come from inject nodes. No flow changes: there is nothing to restore.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const { tagId } = require('../../nodes/lib/history-store');

test.use({ locale: 'en-US', timezoneId: 'UTC', viewport: { width: 1280, height: 900 } });

const MIN = 60e3;
const FROM = Math.floor(Date.now() / 864e5 - 2) * 864e5 + 6 * 60 * MIN;
const SHIFT = { slot: 'Morning', from: FROM, to: FROM + 120 * MIN };

// Level is the minute (0–119), with a bad stretch at 30 and a stale one at 40; the pump runs from 10 to 60
const LEVEL = Array.from({ length: 120 }, (_, m) => [
  FROM + m * MIN,
  m,
  m >= 30 && m < 35 ? 'bad' : m >= 40 && m < 45 ? 'stale' : 'good',
]);
const HISTORY = {
  'RP/Level': LEVEL,
  'RP/Run': [
    [FROM - 60 * MIN, false, 'good'], // before the shift: what it starts with
    [FROM + 10 * MIN, true, 'good'],
    [FROM + 60 * MIN, false, 'good'],
  ],
  'RP/P1/Speed': LEVEL.map(([t, m]) => [t, m / 2, 'good']),
  'RP/P1/Run': [[FROM + 10 * MIN, true, 'good']],
};

test.beforeAll(() => {
  for (const [tag, rows] of Object.entries(HISTORY)) {
    const dir = path.join(process.env.E2E_USER_DIR, 'tessera-history', tagId(tag));
    fs.mkdirSync(dir, { recursive: true });
    const day = `${new Date(FROM).toISOString().slice(0, 10)}.jsonl`;
    fs.writeFileSync(path.join(dir, day), rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
  }
});

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const outputs = async (request) => (await request.get('/e2e/replay-out')).json();
const cell = (page, id = 'syn') => page.locator(`[data-cell="e2e_rp_${id}"]`);
const tank = (page) => cell(page).getByRole('button', { name: 'tank tank' });
const level = (page) => tank(page).locator('[data-part="value"]');
const bar = (page) => page.getByRole('region', { name: 'Replay' });
const time = (page) => page.locator('[data-replay="time"]');
const minute = (m) => new Date(FROM + m * MIN).toISOString().slice(11, 19);

/** Opens the page with `sent`, every message the browser sends over the socket. */
async function open(page, request, route = 'replay') {
  await inject(request, 'e2e_rp_reset');
  await inject(request, 'e2e_rp_live');
  await page.route('**/tessera/shifts', (r) =>
    r.fulfill({ json: { now: Date.now(), schedules: [{ id: 's', name: 'Shifts', shifts: [SHIFT] }] } }),
  );
  const sent = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => sent.push(JSON.parse(f.payload))));
  await page.goto(`/tessera/#/${route}`);
  await expect(level(page)).toHaveText('90%');
  return sent;
}
/** Starts the shift, stops the clock and goes to `m` minutes in. */
async function replay(page, m) {
  await page.getByRole('button', { name: 'Replay' }).click();
  await bar(page)
    .getByRole('button', { name: /^Morning/ })
    .click();
  await bar(page).getByRole('button', { name: 'Pause' }).click();
  await to(page, m);
}
async function to(page, m) {
  const thumb = bar(page).getByRole('slider', { name: 'Time shown' });
  await thumb.fill(String(FROM + m * MIN));
  await expect(time(page)).toHaveText(minute(m));
}

test('each moment shows the recorded value and quality; a tag with no history shows no data, not the live value', async ({
  page,
  request,
}) => {
  await open(page, request);
  await expect(cell(page)).toContainText('77'); // live
  await replay(page, 20);
  await expect(level(page)).toHaveText('20%');
  await expect(cell(page).locator('.is-running')).toHaveCount(2);
  await expect(cell(page)).not.toContainText('77');
  await expect(cell(page).locator('.sy-item.is-bad:not(:has([data-part]))')).toHaveText('—');
  await expect(cell(page, 'eq')).toContainText('10%');
  await expect(bar(page)).toContainText('Tags with no history: 1');
  await expect(page.locator('[data-replay="frame"]')).toBeVisible();
  await expect(page.getByText('Live', { exact: true })).toHaveCount(0); // the status says it too

  await to(page, 32);
  await expect(tank(page)).toHaveClass(/is-bad/);
  await to(page, 42);
  await expect(tank(page)).toHaveClass(/is-stale/);
  await expect(level(page)).toHaveText('42%');
  await to(page, 5); // the pump was off since before the shift
  await expect(cell(page).locator('.is-running')).toHaveCount(0);
  await expect(cell(page).locator('.is-off')).toHaveCount(2);
  await to(page, 75); // another block of the history
  await expect(level(page)).toHaveText('75%');

  // what it does not play is covered and says so, without its live value
  for (const id of ['stat', 'btn', 'wired']) {
    await expect(cell(page, id)).toContainText('Not replayed');
    await expect(cell(page, id).locator('> :not([data-replay])').first()).toBeHidden();
  }
  await expect(page.getByRole('button', { name: 'Press' })).toHaveCount(0);
});

test('a chart bound to tags follows: the recorded points up to the moment shown, in the window it has on screen', async ({
  page,
  request,
}) => {
  await open(page, request);
  const plot = cell(page, 'chart').getByRole('img');
  await expect(plot).toHaveAttribute('aria-label', 'Level trend: RP/Level 90.0 %');
  await expect(cell(page, 'chart').getByRole('group', { name: 'Time range' })).toBeVisible();
  await replay(page, 20);
  await expect(plot).toHaveAttribute('aria-label', 'Level trend: RP/Level 20.0 %');
  await expect(cell(page, 'chart').getByRole('group', { name: 'Time range' })).toHaveCount(0);
  const exported = async () => {
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      cell(page, 'chart').getByRole('button', { name: 'Export as CSV' }).click(),
    ]);
    const rows = fs
      .readFileSync(await file.path(), 'utf8')
      .split('\r\n')
      .slice(1)
      .filter(Boolean);
    return rows.map((r) => r.split(',').at(-1));
  };
  const minutes = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i));
  await expect.poll(async () => [...new Set(await exported())]).toEqual(minutes(0, 20)); // nothing after the moment
  await to(page, 115); // its window is an hour
  await expect.poll(async () => [...new Set(await exported())]).toEqual(minutes(55, 115));
  await to(page, 32); // bad, and the chart shows gaps
  await expect(plot).toHaveAttribute('aria-label', 'Level trend: RP/Level no data');
  await expect(cell(page, 'chart').getByText('No data')).toBeVisible();
  await bar(page).getByRole('button', { name: 'Back to live' }).click();
  await expect(plot).toHaveAttribute('aria-label', 'Level trend: RP/Level 90.0 %', { timeout: 1000 });
});

test('it plays at 1×, 4× and 16× and pauses', async ({ page, request }) => {
  await open(page, request);
  await replay(page, 20);
  await bar(page).getByRole('button', { name: '16×' }).click();
  await expect(time(page)).toHaveText(minute(20)); // paused
  await bar(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect(level(page)).toHaveText('21%', { timeout: 10_000 }); // a minute in under 4 s
  await bar(page).getByRole('button', { name: 'Pause' }).click();
  const still = await time(page).textContent();
  await page.waitForTimeout(600);
  await expect(time(page)).toHaveText(still);
  await bar(page).getByRole('button', { name: 'Forward one minute' }).click();
  await expect(level(page)).toHaveText('22%');
});

test('live values are not drawn during a replay, and going back to live shows the current ones at once', async ({
  page,
  request,
}) => {
  await open(page, request);
  await replay(page, 20);
  await inject(request, 'e2e_rp_live2'); // Level 91
  await page.waitForTimeout(500);
  await expect(level(page)).toHaveText('20%');
  await page.route('**/tessera/history?**', (r) => r.abort()); // nothing is asked for: the store kept it
  await bar(page).getByRole('button', { name: 'Back to live' }).click();
  await expect(level(page)).toHaveText('91%', { timeout: 1000 });
  await expect(cell(page, 'stat')).toContainText('91');
  await expect(cell(page, 'stat')).not.toContainText('Not replayed');
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Replay' })).toBeFocused();
});

test.describe('in Spanish', () => {
  test.use({ locale: 'es-ES' });
  test('the button of the replay leaves room for the state of the connection in the sidebar', async ({ page }) => {
    await page.goto('/tessera/#/replay');
    const side = page.locator('aside');
    const middle = async (loc) => {
      const { y, height } = await loc.boundingBox();
      return y + height / 2;
    };
    const text = side.getByText('En vivo', { exact: true });
    await expect(text).toBeVisible();
    expect((await text.boundingBox()).height).toBeLessThan(20); // one line
    const button = side.getByRole('button', { name: 'Repetición' });
    expect(Math.abs((await middle(text)) - (await middle(button)))).toBeLessThan(2); // in the same row
  });
});

test('a replay sends nothing: no message to the runtime, no output in the flow, nothing in another browser', async ({
  page,
  request,
  context,
}) => {
  const other = await context.newPage();
  await open(other, request);
  const sent = await open(page, request);
  const events = () => sent.filter((m) => m.t !== 'diag'); // the panel doctor's own beat
  await expect.poll(() => sent.length).toBeGreaterThanOrEqual(0);
  const before = events().length;
  const asked = [];
  page.on('request', (r) => r.method() !== 'GET' && asked.push(`${r.method()} ${r.url()}`));

  await replay(page, 20);
  // every way of sending a command: a click on a symbol, a command button, the faceplates
  const pump = cell(page).locator('.sy-item:has([data-part="rotor"])');
  await expect(pump).not.toHaveAttribute('role', 'button');
  await pump.click({ force: true });
  await cell(page).getByText('Send 42').click({ force: true });
  await expect(cell(page).locator('.sy-dis')).toHaveCount(1);
  await cell(page).getByRole('button', { name: /valve/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Replaying: commands are off.');
  await expect(dialog.getByRole('button', { name: /Start|Stop/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await cell(page, 'eq').getByRole('button').first().click();
  await expect(dialog).toContainText('Replaying: commands are off.');
  await page.keyboard.press('Escape');
  await cell(page, 'btn').click({ force: true });
  await bar(page).getByRole('button', { name: '16×' }).click();
  await bar(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect(level(page)).toHaveText('21%', { timeout: 10_000 });

  expect(events().slice(before)).toEqual([]);
  expect(asked).toEqual([]);
  expect(await outputs(request)).toEqual([]);
  await expect(level(other)).toHaveText('90%');
  await expect(cell(other, 'stat')).toContainText('90');

  // back to live the same button works again
  await bar(page).getByRole('button', { name: 'Back to live' }).click();
  await page.getByRole('button', { name: 'Press' }).click();
  await expect.poll(() => outputs(request)).toEqual([{ payload: 1, topic: 'btn' }]);
});

test('a real alarm still shows during a replay, and its answer reaches the flow', async ({ page, request }) => {
  await open(page, request);
  await replay(page, 20);
  await inject(request, 'e2e_rp_alarm');
  const alarm = page.getByRole('alertdialog', { name: 'Real alarm' });
  await expect(alarm).toBeVisible();
  await alarm.getByRole('button', { name: 'Yes' }).click();
  await expect.poll(async () => (await outputs(request)).length).toBe(1);
  await expect(level(page)).toHaveText('20%');
});

test('the trend of a faceplate is the recorded one; leaving the page ends the replay', async ({ page, request }) => {
  await open(page, request);
  await replay(page, 20);
  await cell(page).getByRole('button', { name: /valve/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Recorded values, up to the moment shown');
  await expect(dialog.locator('.tr path').last()).toHaveAttribute('d', /L.*L.*L.*L/); // five recorded minutes
  await page.keyboard.press('Escape');
  await page.goto('/tessera/#/synoptic');
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Replay' })).toHaveCount(0); // the option is per page
  await page.goto('/tessera/#/replay');
  await expect(level(page)).toHaveText('90%');
});

test('a reconnection or a deploy during a replay leaves it where it was, with the new tags of the widgets', async ({
  page,
  request,
}) => {
  let init, send;
  await page.routeWebSocket(/\/tessera\/ws/, (ws) => {
    const server = ws.connectToServer();
    send = (m) => ws.send(JSON.stringify(m));
    server.onMessage((m) => {
      if (JSON.parse(m).t === 'init') init = JSON.parse(m);
      ws.send(m);
    });
  });
  await open(page, request);
  await replay(page, 20);
  send(init); // what a reconnection brings
  await page.waitForTimeout(500);
  await expect(level(page)).toHaveText('20%');
  await expect(cell(page, 'eq')).toContainText('10%');
  init.widgets.find((w) => w.id === 'e2e_rp_eq').props.prefix = 'RP/P9';
  send(init);
  await expect(cell(page, 'eq')).toContainText('No data');
  await expect(level(page)).toHaveText('20%');
  await expect(time(page)).toHaveText(minute(20));
  await expect(bar(page).getByRole('button', { name: 'Play', exact: true })).toBeVisible(); // still paused
});

test('a history that fails says so and can be tried again', async ({ page, request }) => {
  await open(page, request);
  let down = true;
  await page.route('**/tessera/history?**', (r) => (down ? r.fulfill({ status: 500, json: {} }) : r.continue()));
  await page.getByRole('button', { name: 'Replay' }).click();
  await bar(page)
    .getByRole('button', { name: /^Morning/ })
    .click();
  await expect(bar(page)).toContainText('The history could not be loaded');
  await expect(level(page)).toHaveText('90%'); // nothing recorded to show yet: the page is live, and nothing says otherwise
  await expect(time(page)).toHaveCount(0);
  await expect(page.locator('[data-replay="frame"]')).toHaveCount(0);
  down = false;
  await bar(page).getByRole('button', { name: 'Retry' }).click();
  await expect(level(page)).toHaveText('0%');
});

for (const theme of ['dark', 'light'])
  test(`no accessibility violations (${theme})`, async ({ page, request }) => {
    await page.addInitScript((v) => localStorage.setItem('tessera.theme', v), theme);
    await open(page, request);
    await page.getByRole('button', { name: 'Replay' }).click();
    await page.addScriptTag({ content: AXE });
    const check = async () =>
      expect(
        await page.evaluate(async () => {
          const r = await window.axe.run('.bar', { resultTypes: ['violations'] });
          return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`);
        }),
      ).toEqual([]);
    await expect(bar(page).getByRole('button', { name: /^Morning/ })).toBeVisible();
    await check();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/pick-${theme}.png` });
    await bar(page)
      .getByRole('button', { name: /^Morning/ })
      .click();
    await bar(page).getByRole('button', { name: 'Pause' }).click();
    await to(page, 50);
    await check();
    if (process.env.SHOTS) {
      await page.screenshot({ path: `${process.env.SHOTS}/on-${theme}.png` });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: `${process.env.SHOTS}/phone-${theme}.png` });
    }
  });
