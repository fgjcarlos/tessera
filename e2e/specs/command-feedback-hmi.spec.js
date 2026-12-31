// #479: the Start and Stop of an equipment card and the commands of a synoptic say that they are on their way, and that
// the equipment did not answer. The PLC is a function node that keeps the orders and obeys them only when the Answer
// button is pressed. What the server does with each value is in the runtime tests.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { useFlow } = require('../helpers');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

const at = (row, col, width, height = 1) => ({ row, col, width, height });
const W = (id, type, extra) => ({
  id: `e2e_cfh_${id}`,
  type: `tessera-${type}`,
  z: 'e2e_cfh_tab',
  page: 'e2e_cfh_page',
  label: id,
  topic: id,
  ...extra,
});
const fn = (id, func, wires) => ({
  id: `e2e_cfh_${id}`,
  type: 'function',
  z: 'e2e_cfh_tab',
  func,
  outputs: 1,
  wires: [wires],
});
const waiter = { waitFor: '8', outputs: 2, wires: [['e2e_cfh_plc'], ['e2e_cfh_log']] };
const button = (id, payload) => ({ ...id, payload, payloadType: 'str', wires: [['e2e_cfh_plc']] });
const set = (tag) => ({ action: 'set', tag, value: true, stateTag: `${tag}Fb` });

const fixture = [
  { id: 'e2e_cfh_tab', type: 'tab', label: 'e2e command feedback hmi' },
  { id: 'e2e_cfh_base', type: 'tessera-base', title: 'Feedback', path: 'tessera' },
  { id: 'e2e_cfh_page', type: 'tessera-page', base: 'e2e_cfh_base', title: 'Cfh', path: 'cfh', layout: 'grid' },
  { id: 'e2e_cfh_tags', type: 'tessera-tags', z: 'e2e_cfh_tab', name: 'CFH', wires: [] },
  W('pump', 'equipment', { ...at(0, 0, 4, 2), ...waiter, label: 'Pump 1', kind: 'pump', prefix: 'CFH/P1' }),
  W('syn', 'synoptic', {
    ...at(0, 4, 8, 4),
    ...waiter,
    label: 'Plant',
    zoom: true,
    diagram: {
      v: 1,
      canvas: { w: 400, h: 300 },
      items: [
        // a name every object has
        { id: 'constructor', type: 'command', x: 20, y: 30, label: 'Open valve', cmd: set('CFH/valve') },
        {
          id: 'motor',
          type: 'symbol',
          sym: 'core/pump',
          x: 180,
          y: 20,
          w: 70,
          h: 70,
          bind: { running: { tag: 'CFH/motor' } },
          cmd: { action: 'toggle', tag: 'CFH/motor' },
        },
        {
          id: 'pid',
          type: 'image',
          src: 'media/e2e-pid.svg',
          x: 0,
          y: 100,
          w: 400,
          h: 200,
          parts: { 'valve-disc': { cmd: set('CFH/disc') } },
        },
      ],
    },
  }),
  W('answer', 'button', button(at(2, 0, 2), 'answer')),
  W('reset', 'button', button(at(2, 2, 2), 'reset')),
  W('notices', 'text', { ...at(4, 0, 12), wires: [] }),
  fn(
    'plc',
    `const held = context.get('held') || {};
const tags = ['P1/Run', 'motor', 'valveFb', 'discFb'];
const all = (value) => tags.map((topic) => ({ topic, payload: value }));
if (msg.topic === 'answer') {
  context.set('held', {});
  return [Object.entries(held).map(([topic, payload]) => ({ topic, payload }))];
}
if (msg.topic === 'reset') {
  context.set('held', {});
  // obeyed first, so that nothing is left not answered; then all off
  return [[...all(true), ...all(false)]];
}
const item = msg.payload.item;
const key = item === 'CFH/P1' ? 'P1/Run' : new Map([['constructor', 'valveFb'], ['motor', 'motor'], ['pid', 'discFb']]).get(item);
held[key] = msg.payload.value;
context.set('held', held);
return null;`,
    ['e2e_cfh_tags'],
  ),
  fn(
    'log',
    `const lines = context.get('lines') || [];
const p = msg.payload;
lines.push(\`\${p.item}\${p.part ? '/' + p.part : ''} \${p.action} \${p.state} \${p.sent}/\${p.value}\`);
context.set('lines', lines);
return { payload: lines.slice(-3).join('; ') }; // more would make the text widget scroll`,
    ['e2e_cfh_notices'],
  ),
];
// in the media library before the deploy: the server drops the parts of a file it does not have
test.beforeAll(async ({ request }) => {
  const data = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'e2e-pid.svg'));
  expect((await request.post('/tessera/media/e2e-pid.svg', { data })).status()).toBe(201);
});
test.afterAll(async ({ request }) => {
  await request.post('/tessera/media/e2e-pid.svg/delete');
});
useFlow(test, { fixture });

const WAITING = 'Waiting for the equipment';
const WAITING_START = `${WAITING}: Start`;
const NO_START = 'The equipment did not answer to Start';
const NO_ON = 'The equipment did not answer to On';

const cell = (page, id) => page.locator(`[data-cell="e2e_cfh_${id}"]`);
const press = (page, id) => cell(page, id).getByRole('button').click();
const card = (page) => cell(page, 'pump').locator('.eq');
const chip = (page) => cell(page, 'pump').locator('.order');
const syn = (page) => cell(page, 'syn');
const mark = (page, ref) => syn(page).locator(`.om[data-order="${ref}"]`);
const said = (page) => syn(page).locator('[role=status] p');
const dialog = (page) => page.getByRole('dialog');
const close = (page) => dialog(page).getByRole('button', { name: 'Close faceplate' }).click();

const REFS = ['constructor', 'motor', 'pid/valve-disc'];
const NAMES = { constructor: 'Open valve', motor: 'pump motor', 'pid/valve-disc': 'valve-disc' };
const item = (page, ref, note) =>
  syn(page).getByRole('button', { name: note ? `${NAMES[ref]}. ${note}` : NAMES[ref], exact: true });

async function open(page) {
  await page.goto('/tessera/#/cfh');
  await expect(syn(page).locator('[data-sp="valve-disc"]')).toBeVisible();
}

async function fresh(page) {
  await page.goto('/tessera/#/cfh');
  await press(page, 'reset');
  await expect(chip(page)).toHaveCount(0);
  await expect(syn(page).locator('.om')).toHaveCount(0);
  await expect(item(page, 'pid/valve-disc')).toBeVisible();
}

async function start(page) {
  await card(page).click();
  await dialog(page).getByRole('button', { name: 'Start…' }).click();
  await dialog(page).getByRole('button', { name: 'Start', exact: true }).click();
}

async function sendAll(page) {
  await item(page, 'constructor').click();
  await item(page, 'motor').click();
  await dialog(page).getByRole('button', { name: 'Start…' }).click();
  await dialog(page).getByRole('button', { name: 'Start', exact: true }).click();
  await close(page);
  await item(page, 'pid/valve-disc').click();
}

// the mark sits on the upper left corner of what it is about, whatever the zoom
async function onItsCorner(page, ref, target) {
  await expect
    .poll(async () => {
      // the geometry box, without the stroke
      const [m, o] = await Promise.all([
        mark(page, ref).boundingBox(),
        target.evaluate((e) => e.getBoundingClientRect()),
      ]);
      return m && o && Math.round(Math.hypot(m.x + m.width / 2 - o.x, m.y + m.height / 2 - o.y));
    }, ref)
    .toBeLessThan(3);
  expect((await mark(page, ref).boundingBox()).width, ref).toBe(22);
}

async function another(browser) {
  const context = await browser.newContext({ baseURL: process.env.E2E_BASE_URL });
  return { context, page: await context.newPage() };
}

test('the card waits, then says that the equipment did not answer, then confirms', async ({ page, browser }) => {
  await fresh(page);
  await start(page);

  // in the faceplate, where both orders stay usable
  await expect(dialog(page).getByRole('status').filter({ hasText: WAITING_START })).toHaveCount(1);
  await expect(dialog(page).getByRole('button', { name: 'Start…' })).toBeEnabled();
  await expect(dialog(page).getByRole('button', { name: 'Stop…' })).toBeEnabled();
  await close(page);

  // on the tile, also for a page opened while it waits
  const late = await another(browser);
  await open(late.page);
  for (const p of [page, late.page]) {
    await expect(chip(p)).toHaveText(WAITING_START);
    await expect(cell(p, 'pump').locator('.frame.waiting')).toBeAttached();
    await expect(cell(p, 'pump').getByRole('status')).toHaveText(`Pump 1 ${WAITING_START}`);
    await expect(card(p)).toHaveAttribute('aria-label', new RegExp(`${WAITING_START}\\.`));
    await expect(card(p)).toBeEnabled();
  }

  await expect(chip(page)).toHaveText(NO_START, { timeout: 15_000 });
  await expect(cell(page, 'pump').locator('.frame.waiting')).toHaveCount(0);
  await expect(cell(page, 'pump').getByRole('status')).toHaveText(`Pump 1 ${NO_START}`);
  await expect(card(page)).toHaveAttribute('aria-label', new RegExp(`${NO_START}\\.`));
  await expect(cell(page, 'notices')).toContainText('CFH/P1 start unconfirmed true/false');
  await card(page).click();
  await expect(dialog(page)).toContainText(NO_START);
  await expect(dialog(page).getByRole('button', { name: 'Stop…' })).toBeEnabled();
  await close(page);

  await start(page);
  await expect(dialog(page)).toContainText(WAITING_START);
  await close(page);
  await press(page, 'answer');
  for (const p of [page, late.page]) {
    await expect(chip(p)).toHaveCount(0);
    await expect(cell(p, 'pump').locator('.frame')).toHaveCount(0);
    await expect(card(p)).not.toHaveAttribute('aria-label', /equipment/);
  }
  await card(page).click();
  await expect(dialog(page)).not.toContainText(/Waiting for the equipment|did not answer/);
  // the card says it runs, and nothing waits: as before
  await expect(dialog(page).getByRole('button', { name: 'Start…' })).toBeDisabled();
  await late.context.close();
});

test('a synoptic marks each command that waits and each one not answered', async ({ page, browser }) => {
  await fresh(page);
  await sendAll(page);

  const late = await another(browser);
  await open(late.page);
  for (const p of [page, late.page]) {
    for (const ref of REFS) {
      await expect(mark(p, ref), ref).toHaveClass(/waiting/);
      await expect(item(p, ref, WAITING), ref).toBeVisible();
      await expect(item(p, ref, WAITING), ref).not.toHaveAttribute('aria-disabled');
    }
    await expect(said(p)).toHaveText(REFS.map((ref) => `${NAMES[ref]}: ${WAITING}`));
  }

  await onItsCorner(page, 'motor', item(page, 'motor', WAITING));
  await onItsCorner(page, 'pid/valve-disc', item(page, 'pid/valve-disc', WAITING));
  const before = await mark(page, 'motor').boundingBox();
  await syn(page).getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(async () => (await mark(page, 'motor').boundingBox()).y).not.toBe(before.y);
  await onItsCorner(page, 'motor', item(page, 'motor', WAITING));
  await syn(page).getByRole('button', { name: 'Fit to tile' }).click();

  await item(page, 'motor', WAITING).click();
  await expect(dialog(page).getByRole('status').filter({ hasText: WAITING })).toHaveCount(1);
  await close(page);

  for (const ref of REFS) await expect(item(page, ref, NO_ON), ref).toBeVisible({ timeout: 15_000 });
  for (const ref of REFS) await expect(mark(page, ref), ref).not.toHaveClass(/waiting/);
  await expect(said(page)).toHaveText(REFS.map((ref) => `${NAMES[ref]}: ${NO_ON}`));
  for (const line of ['constructor set', 'motor toggle', 'pid/valve-disc set'])
    await expect(cell(page, 'notices')).toContainText(`${line} unconfirmed true/false`);
  await item(page, 'motor', NO_ON).click();
  await expect(dialog(page)).toContainText(NO_ON);
  await close(page);

  // two of them again, and the PLC obeys: also the one it was late for
  await item(page, 'constructor', NO_ON).click();
  await item(page, 'pid/valve-disc', NO_ON).click();
  await expect(mark(page, 'constructor')).toHaveClass(/waiting/);
  await expect(mark(page, 'pid/valve-disc')).toHaveClass(/waiting/);
  await expect(mark(page, 'motor')).not.toHaveClass(/waiting/);
  await press(page, 'answer');
  for (const p of [page, late.page]) {
    await expect(mark(p, 'constructor')).toHaveCount(0);
    await expect(mark(p, 'pid/valve-disc')).toHaveCount(0);
    await expect(item(p, 'constructor')).toBeVisible();
    await expect(item(p, 'pid/valve-disc')).toBeVisible();
    await expect(mark(p, 'motor')).toHaveCount(0);
  }
  await late.context.close();
});

async function axe(page, state) {
  const found = await page.evaluate(async () => {
    // the browser's animations at their end: a fading colour is not the colour
    document.getAnimations().forEach((a) => a.effect?.getTiming().iterations !== Infinity && a.finish());
    const r = await window.axe.run(document, {
      resultTypes: ['violations'],
      rules: {
        'label-content-name-mismatch': { enabled: false }, // as in a11y.spec.js
        // the <header> of a faceplate, as it was before, counts as a second banner of the page
        'landmark-no-duplicate-banner': { enabled: false },
        'landmark-unique': { enabled: false },
      },
    });
    return r.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)} ${n.any[0]?.message}`));
  });
  expect(found, state).toEqual([]);
}

for (const theme of ['dark', 'light'])
  test(`axe finds nothing while waiting, unanswered and confirmed, ${theme} theme`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('tessera.theme', t), theme);
    await page.addInitScript({ content: AXE });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await fresh(page);
    const both = async (state) => {
      await axe(page, state);
      await card(page).click();
      await axe(page, `${state}, card faceplate`);
      await close(page);
      await syn(page)
        .getByRole('button', { name: /^pump motor/ })
        .click();
      await axe(page, `${state}, symbol faceplate`);
      await close(page);
    };

    await sendAll(page);
    await start(page);
    await close(page);
    await expect(mark(page, 'motor').locator('.om-icon')).toHaveCSS('animation-name', 'none');
    await expect(mark(page, 'motor')).toHaveClass(/waiting/);
    await both('waiting');
    await expect(mark(page, 'motor')).not.toHaveClass(/waiting/, { timeout: 15_000 });
    await expect(chip(page)).toContainText('did not answer', { timeout: 15_000 });
    await both('unconfirmed');
    await item(page, 'constructor', NO_ON).click();
    await item(page, 'pid/valve-disc', NO_ON).click();
    await item(page, 'motor', NO_ON).click();
    await dialog(page).getByRole('button', { name: 'Start…' }).click();
    await dialog(page).getByRole('button', { name: 'Start', exact: true }).click();
    await close(page);
    await start(page);
    await close(page);
    await press(page, 'answer');
    await expect(chip(page)).toHaveCount(0);
    await expect(syn(page).locator('.om')).toHaveCount(0);
    await both('confirmed');
  });
