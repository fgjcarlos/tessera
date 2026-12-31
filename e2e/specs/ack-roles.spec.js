// #480: roles to acknowledge alarms. Without the role Ack and Ack all are locked and the list says which one is needed;
// with it they work, and the other browser sees the alarms acknowledged. What the server refuses is in
// test/alarm-shelving.test.js. The user comes from a cookie (e2e/global-setup.js).
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { useFlow } = require('../helpers');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

const alarms = ['one', 'two'].map((id) => ({ id, text: `Alarm ${id}`, severity: 'major' }));
const fixture = [
  { id: 'e2e_ar_tab', type: 'tab', label: 'e2e ack roles' },
  { id: 'e2e_ar_base', type: 'tessera-base', title: 'Ack', path: 'tessera' },
  { id: 'e2e_ar_page', type: 'tessera-page', base: 'e2e_ar_base', name: 'Ack', path: 'ar', order: 0, layout: 'grid' },
  {
    id: 'e2e_ar_in',
    type: 'inject',
    z: 'e2e_ar_tab',
    once: true,
    onceDelay: 0.1,
    props: [{ p: 'payload' }],
    payload: JSON.stringify(alarms),
    payloadType: 'json',
    wires: [['e2e_ar_list']],
  },
  {
    id: 'e2e_ar_list',
    type: 'tessera-alarms',
    z: 'e2e_ar_tab',
    page: 'e2e_ar_page',
    label: 'Alarms',
    width: 12,
    height: 4,
    ackRoles: 'supervisor',
    wires: [[]],
  },
];
useFlow(test, { fixture });

const as = (context, user) =>
  context.addCookies([
    { name: 'e2e_user', value: encodeURIComponent(JSON.stringify(user)), url: process.env.E2E_BASE_URL },
  ]);

test('Ack and Ack all are locked without the role, and work with it', async ({ page, context, browser }) => {
  await as(context, { name: 'ana', roles: ['operator'] });
  const other = await browser.newContext({ baseURL: process.env.E2E_BASE_URL });
  await as(other, { name: 'eva', roles: ['supervisor'] });
  const boss = await other.newPage();
  await Promise.all([page.goto('/tessera/#/ar'), boss.goto('/tessera/#/ar')]);

  const list = page.locator('[data-cell="e2e_ar_list"]');
  await expect(list.getByRole('button', { name: 'Acknowledge Alarm one' })).toBeDisabled();
  await expect(list.getByRole('button', { name: 'Ack all' })).toBeDisabled();
  await expect(list.locator('.lock')).toContainText('supervisor');
  await expect(list.getByText('Ack: You need the role supervisor')).toBeAttached();
  await expect(list.getByRole('button', { name: 'History' })).toBeEnabled(); // the rest of the list works
  await page.addScriptTag({ content: AXE });
  const found = await list.evaluate(async (el) =>
    (
      await window.axe.run(el, {
        resultTypes: ['violations'],
        rules: { 'label-content-name-mismatch': { enabled: false } } /* as in a11y.spec.js */,
      })
    ).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)} ${n.any[0]?.message}`)),
  );
  expect(found).toEqual([]);

  const free = boss.locator('[data-cell="e2e_ar_list"]');
  await expect(free.locator('.lock')).toHaveCount(0);
  await free.getByRole('button', { name: 'Ack all' }).click();
  await expect(list.getByText('Acked')).toHaveCount(2);
  await expect(list.getByText('by eva')).toHaveCount(2);
  await expect(list.locator('.lock')).toHaveCount(0); // nothing left to acknowledge
  await other.close();
});
