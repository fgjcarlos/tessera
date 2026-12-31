// #479: a control with `waitFor` says that its order is on its way, confirms it when the value comes back, and after the
// time goes back to the real value, says that the equipment did not answer and tells the flow on its second output.
// The PLC is a function node that keeps the orders and answers them only when the Answer button is pressed. What the
// server does with each value is in the runtime tests.
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { useFlow } = require('../helpers');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

const CONTROLS = ['switch', 'slider', 'segmented', 'dropdown', 'input'];
const at = (row, col, width = 4) => ({ row, col, width, height: 1 });
const W = (id, type, extra) => ({
  id: `e2e_cf_${id}`,
  type: `tessera-${type}`,
  z: 'e2e_cf_tab',
  page: 'e2e_cf_page',
  label: id,
  topic: id,
  ...extra,
});
const control = (id, extra) =>
  W(id, id, { waitFor: '8', outputs: 2, wires: [['e2e_cf_plc'], ['e2e_cf_log']], ...extra });
const fn = (id, func, extra) => ({ id: `e2e_cf_${id}`, type: 'function', z: 'e2e_cf_tab', func, ...extra });
const OPTIONS = ['alpha', 'beta'].map((v) => ({ label: v.toUpperCase(), value: v, type: 'str' }));
const fixture = [
  { id: 'e2e_cf_tab', type: 'tab', label: 'e2e command feedback' },
  { id: 'e2e_cf_base', type: 'tessera-base', title: 'Feedback', path: 'tessera' },
  { id: 'e2e_cf_page', type: 'tessera-page', base: 'e2e_cf_base', name: 'Cf', path: 'cf', order: 0, layout: 'grid' },
  control('switch', at(0, 0)),
  control('slider', { ...at(0, 4), min: 0, max: 100, step: 1, unit: '%' }),
  control('segmented', { ...at(0, 8), options: OPTIONS }),
  control('dropdown', { ...at(1, 0), options: OPTIONS }),
  control('input', { ...at(1, 4), mode: 'number', unit: 'kg' }),
  W('answer', 'button', { ...at(1, 8), payload: 'answer', payloadType: 'str', wires: [['e2e_cf_plc']] }),
  W('notices', 'text', { ...at(2, 0, 12), wires: [] }),
  fn(
    'plc',
    `const held = context.get('held') || {};
if (msg.topic === 'answer') {
  context.set('held', {});
  return ${JSON.stringify(CONTROLS)}.map((id) => (id in held ? { payload: held[id] } : null));
}
held[msg.topic] = msg.payload;
context.set('held', held);
return null;`,
    { outputs: CONTROLS.length, wires: CONTROLS.map((id) => [`e2e_cf_${id}`]) },
  ),
  fn(
    'log',
    `const lines = context.get('lines') || [];
const p = msg.payload;
lines.push(\`\${msg.topic} \${p.state} \${p.sent}/\${p.value}\`);
context.set('lines', lines);
return { payload: lines.join('; ') };`,
    { outputs: 1, wires: [['e2e_cf_notices']] },
  ),
];
useFlow(test, { fixture });

const WAITING = 'Waiting for the equipment';
const cell = (page, id) => page.locator(`[data-cell="e2e_cf_${id}"]`);
const chip = (page, id) => cell(page, id).locator('.order');
const answer = (page) => cell(page, 'answer').getByRole('button').click();

const send = {
  switch: (page) => cell(page, 'switch').getByRole('switch').click(),
  slider: (page, v) => cell(page, 'slider').getByRole('slider').fill(String(v)),
  segmented: (page, v) => cell(page, 'segmented').getByRole('radio', { name: v }).click(),
  dropdown: async (page, v) => {
    await cell(page, 'dropdown').getByRole('button').click();
    await page.getByRole('option', { name: v }).click();
  },
  input: async (page, v) => {
    const field = cell(page, 'input').getByRole('textbox');
    await field.fill(String(v));
    await field.press('Enter');
  },
};

async function shows(page, { on, slider, option, input }) {
  await expect(cell(page, 'switch').getByRole('switch')).toHaveAttribute('aria-checked', String(on));
  await expect(cell(page, 'slider').getByRole('slider')).toHaveValue(slider);
  for (const name of ['ALPHA', 'BETA'])
    await expect(cell(page, 'segmented').getByRole('radio', { name })).toHaveAttribute(
      'aria-checked',
      String(name === option),
    );
  await expect(cell(page, 'dropdown').getByRole('button')).toContainText(option ?? 'Select…');
  await expect(cell(page, 'input').getByRole('textbox')).toHaveValue(input);
}

async function waits(page, ids = CONTROLS) {
  for (const id of ids) {
    await expect(chip(page, id), id).toHaveText(WAITING);
    await expect(cell(page, id).locator('.frame.waiting'), id).toBeAttached();
    await expect(cell(page, id).getByRole('status'), id).toHaveText(`${id} ${WAITING}`);
  }
}

const open = async (browser) => {
  const context = await browser.newContext({ baseURL: process.env.E2E_BASE_URL });
  const page = await context.newPage();
  await page.goto('/tessera/#/cf');
  return { context, page };
};

test('without an answer the real value comes back, and the flow is told', async ({ page, browser }) => {
  await page.goto('/tessera/#/cf');
  const other = await open(browser);
  const real = { on: false, slider: '0', option: null, input: '' };
  await shows(page, real);

  // a new order replaces the one that waits
  await send.slider(page, 30);
  await send.segmented(page, 'ALPHA');
  await send.dropdown(page, 'ALPHA');
  await send.input(page, 12);
  await waits(page, ['slider', 'segmented', 'dropdown', 'input']);
  await send.switch(page);
  await send.slider(page, 70);
  await send.segmented(page, 'BETA');
  await send.dropdown(page, 'BETA');
  await send.input(page, 40);
  const sent = { on: true, slider: '70', option: 'BETA', input: '40' };
  for (const p of [page, other.page]) {
    await waits(p);
    await shows(p, sent);
  }

  const values = { switch: 'On', slider: '70 %', segmented: 'BETA', dropdown: 'BETA', input: '40 kg' };
  for (const p of [page, other.page]) {
    for (const [id, value] of Object.entries(values)) {
      const text = `The equipment did not answer to ${value}`;
      await expect(chip(p, id), id).toHaveText(text, { timeout: 15_000 });
      await expect(chip(p, id), id).toHaveAttribute('title', text);
      await expect(cell(p, id).getByRole('status'), id).toHaveText(`${id} ${text}`);
      await expect(cell(p, id).locator('.frame.waiting'), id).toHaveCount(0);
    }
    await shows(p, real);
  }

  // the field still has the focus: leaving it does not send the order again
  await cell(page, 'input').getByRole('textbox').blur();
  await expect(chip(page, 'input')).toContainText('did not answer');

  const notices = cell(page, 'notices');
  for (const line of ['switch unconfirmed true/false', 'slider unconfirmed 70/0', 'input unconfirmed 40/null'])
    await expect(notices).toContainText(line);
  for (const id of ['segmented', 'dropdown']) await expect(notices).toContainText(`${id} unconfirmed beta/null`);
  for (const replaced of ['slider unconfirmed 30', 'unconfirmed alpha', 'input unconfirmed 12'])
    await expect(notices).not.toContainText(replaced);
  await other.context.close();
});

test('an answer confirms, also for a page opened while it waited', async ({ page, browser }) => {
  await page.goto('/tessera/#/cf');
  const other = await open(browser);
  // back to the real value before the answer: the first order may still be obeyed, so it waits; at the end it is as asked
  await send.switch(page);
  await waits(page, ['switch']);
  await send.switch(page);
  await expect(cell(page, 'switch').getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  await waits(page, ['switch']);
  await expect(chip(page, 'switch')).toHaveCount(0, { timeout: 15_000 });

  await send.switch(page);
  await send.slider(page, 55);
  await send.segmented(page, 'ALPHA');
  await send.dropdown(page, 'ALPHA');
  await send.input(page, 25);
  const sent = { on: true, slider: '55', option: 'ALPHA', input: '25' };
  const late = await open(browser);
  for (const p of [page, other.page, late.page]) {
    await waits(p);
    await shows(p, sent);
  }

  await answer(page);
  for (const p of [page, other.page, late.page]) {
    await expect(p.locator('.order, .frame')).toHaveCount(0);
    await shows(p, sent);
  }
  await other.context.close();
  await late.context.close();
});

async function axe(page, state) {
  const found = await page.evaluate(async () => {
    // the browser's animations at their end: a fading colour is not the colour
    document.getAnimations().forEach((a) => a.effect?.getTiming().iterations !== Infinity && a.finish());
    const r = await window.axe.run(document, {
      resultTypes: ['violations'],
      rules: { 'label-content-name-mismatch': { enabled: false } } /* as in a11y.spec.js */,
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
    await page.goto('/tessera/#/cf');
    const toggle = cell(page, 'switch').getByRole('switch');
    await expect(toggle).toBeEnabled();

    // an order the switch does not have yet, whatever an earlier test left
    await send.switch(page);
    await waits(page, ['switch']);
    await expect(chip(page, 'switch').locator('.icon')).toHaveCSS('animation-name', 'none');
    await axe(page, 'waiting');
    await expect(chip(page, 'switch')).toContainText('did not answer', { timeout: 15_000 });
    await axe(page, 'unconfirmed');
    await send.switch(page);
    await waits(page, ['switch']);
    await answer(page);
    await expect(chip(page, 'switch')).toHaveCount(0);
    await axe(page, 'confirmed');
  });

test('when the mark cannot be loaded the order does not look done', async ({ page }) => {
  await page.route(/OrderMark-[^/]*\.js/, (r) => r.abort());
  await page.goto('/tessera/#/cf');
  await send.slider(page, 77);
  await expect(cell(page, 'slider').locator('.nodata')).toBeVisible();
  await answer(page);
  await expect(cell(page, 'slider').locator('.nodata')).toHaveCount(0);
});
