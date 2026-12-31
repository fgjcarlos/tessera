// #478: roles on each command. A browser whose user has not the role shows the control locked and says which role it
// needs, on the tile, in the faceplates and on a synoptic; one with the role uses it. What the server refuses is in
// test/command-roles.test.js. The user comes from a cookie (e2e/global-setup.js).
const { test, expect } = require('@playwright/test');
const { useFlow } = require('../helpers');

const at = (row, col = 0, width = 3) => ({ row, col, width, height: 1 });
const W = (id, type, extra) => ({
  id: `e2e_cr_${id}`,
  type: `tessera-${type}`,
  z: 'e2e_cr_tab',
  page: 'e2e_cr_page',
  label: id,
  roles: 'supervisor',
  wires: [['e2e_cr_out']],
  ...extra,
});
const OPTIONS = ['a', 'b'].map((v) => ({ label: v, value: v, type: 'str' }));
const cmd = { action: 'set', tag: 'CR/x', value: 7 };
const fixture = [
  { id: 'e2e_cr_tab', type: 'tab', label: 'e2e command roles' },
  { id: 'e2e_cr_base', type: 'tessera-base', title: 'Roles', path: 'tessera' },
  { id: 'e2e_cr_page', type: 'tessera-page', base: 'e2e_cr_base', name: 'Roles', path: 'cr', order: 0, layout: 'grid' },
  W('button', 'button', { ...at(0), payload: 'go', payloadType: 'str' }),
  W('switch', 'switch', at(0, 3)),
  W('slider', 'slider', { ...at(0, 6), min: 0, max: 100, step: 1 }),
  W('segmented', 'segmented', { ...at(0, 9), options: OPTIONS }),
  W('dropdown', 'dropdown', { ...at(1), options: OPTIONS }),
  W('input', 'input', at(1, 3)),
  W('datetime', 'datetime', { ...at(1, 6), mode: 'date' }),
  W('color', 'color', { ...at(1, 9), swatches: '#ef4444, #22c55e' }),
  W('form', 'form', { ...at(2, 0, 4), height: 2, fields: [{ key: 'a', label: 'A', type: 'text' }] }),
  W('pump', 'equipment', { ...at(2, 4, 4), height: 2, kind: 'pump', prefix: 'CR/P1' }),
  W('syn', 'synoptic', {
    ...at(2, 8, 4),
    height: 2,
    diagram: {
      v: 1,
      canvas: { w: 300, h: 160 },
      items: [
        // the id is a name every object has; a symbol without tags sends its command with a click
        { id: 'constructor', type: 'symbol', sym: 'core/tank', x: 100, y: 10, w: 40, h: 50, cmd },
        {
          id: 't2',
          type: 'symbol',
          sym: 'core/tank',
          x: 100,
          y: 90,
          w: 40,
          h: 50,
          cmd: { ...cmd, roles: ['supervisor'] },
        },
        { id: 'free', type: 'command', x: 20, y: 20, label: 'Free', cmd },
        { id: 'boss', type: 'command', x: 20, y: 80, label: 'Boss', cmd: { ...cmd, roles: ['supervisor'] } },
        {
          id: 'p1',
          type: 'symbol',
          sym: 'core/pump',
          x: 160,
          y: 30,
          w: 90,
          h: 90,
          bind: { running: { tag: 'CR/run' } },
          cmd: { ...cmd, roles: ['supervisor'] },
        },
      ],
    },
  }),
  W('nobody', 'switch', { ...at(4), roles: ', ,' }),
  W('out', 'text', { ...at(4, 3), roles: undefined, wires: [] }),
];
useFlow(test, { fixture });

const CONTROLS = ['button', 'switch', 'slider', 'segmented', 'dropdown', 'input', 'datetime', 'color', 'form'];
const cell = (page, id) => page.locator(`[data-cell="e2e_cr_${id}"]`);
const field = (page, id) => cell(page, id).locator('button, input').first();
const NEEDS = 'You need the role supervisor';
const as = (context, user) =>
  context.addCookies([
    { name: 'e2e_user', value: encodeURIComponent(JSON.stringify(user)), url: process.env.E2E_BASE_URL },
  ]);

test('without the role every control is locked and says which one it needs', async ({ page, context }) => {
  await as(context, { name: 'ana', roles: ['operator'] });
  await page.goto('/tessera/#/cr');
  for (const id of CONTROLS) {
    await expect(field(page, id), id).toBeDisabled();
    await expect(cell(page, id).locator('.lock'), id).toContainText('supervisor');
    await expect(cell(page, id).getByText(`${id}: ${NEEDS}`), id).toBeAttached();
  }
  await expect(cell(page, 'nobody').getByText('nobody: Locked for everyone')).toBeAttached();
  await expect(cell(page, 'out').locator('.lock')).toHaveCount(0);

  // the card opens, only its commands are locked
  await expect(cell(page, 'pump').locator('.lock')).toHaveCount(0);
  await cell(page, 'pump').getByRole('button').click();
  const plate = page.getByRole('dialog');
  await expect(plate).toContainText(NEEDS);
  await expect(plate.getByRole('button', { name: /Start|Stop/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // a synoptic: item by item
  const syn = cell(page, 'syn');
  const boss = syn.getByRole('button', { name: `Boss. ${NEEDS}` });
  await expect(boss).toHaveAttribute('aria-disabled', 'true');
  await boss.focus();
  await page.keyboard.press('Enter');
  const why = syn.getByRole('alertdialog');
  await expect(why).toContainText(`Boss: ${NEEDS}`);
  await why.getByRole('button', { name: 'Close' }).click();
  await expect(why).toHaveCount(0);
  await expect(boss.locator('svg')).toHaveCount(1); // the lock
  const t2 = syn.getByRole('button', { name: `tank t2. ${NEEDS}` });
  await expect(t2.locator('svg')).toHaveCount(2); // the symbol and the lock
  await expect(syn.getByRole('button', { name: 'tank constructor', exact: true }).locator('svg')).toHaveCount(1);
  await syn.getByRole('button', { name: 'pump p1' }).click();
  await expect(page.getByRole('dialog')).toContainText(NEEDS);
  await page.keyboard.press('Escape');
  await expect(cell(page, 'out')).not.toContainText('7');
  await syn.getByRole('button', { name: 'Free' }).click();
  await expect(cell(page, 'out')).toContainText('7');
});

test('with the role nothing is locked, for that browser only', async ({ page, context, browser }) => {
  await as(context, { name: 'eva', roles: ['supervisor'] });
  const other = await browser.newContext({ baseURL: process.env.E2E_BASE_URL }); // anonymous
  const anon = await other.newPage();
  await Promise.all([page.goto('/tessera/#/cr'), anon.goto('/tessera/#/cr')]);
  for (const id of CONTROLS) await expect(field(page, id), id).toBeEnabled();
  await expect(page.locator('.lock')).toHaveCount(1); // the one for nobody
  await expect(field(anon, 'switch')).toBeDisabled();
  // it moves for both; it is still locked for the other
  await field(page, 'switch').click();
  await expect(field(anon, 'switch')).toHaveAttribute('aria-checked', 'true');
  await expect(field(anon, 'switch')).toBeDisabled();
  await field(page, 'button').click();
  await expect(cell(page, 'out')).toContainText('go');
  await cell(page, 'syn').getByRole('button', { name: 'Boss' }).click();
  await expect(cell(page, 'out')).toContainText('7');
  await other.close();
});
