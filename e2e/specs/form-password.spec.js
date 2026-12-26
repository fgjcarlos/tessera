// The password field of a form: hidden as it is typed, sent to the flow only, and gone from the screen after sending.
// Fixture e2e/fixtures/form-password.flow.json: the flow answers "Accepted" when the PIN is the one below.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar } = require('../helpers');

const PIN = 'zq-7788 x';
const form = (page) => page.locator('[data-cell="e2e_pw_form"]');
const pin = (page) => form(page).getByLabel('Supervisor PIN');
const answer = (page) => page.locator('[data-cell="e2e_pw_text"]');

test('it is hidden, reaches the flow, and no browser gets it back', async ({ page, context }) => {
  const other = await context.newPage();
  const received = [];
  for (const p of [page, other]) {
    p.on('websocket', (ws) => ws.on('framereceived', (f) => received.push(String(f.payload))));
    await p.goto('/tessera/#/form-password');
    await expect(pin(p)).toHaveAttribute('type', 'password');
  }

  await form(page).getByRole('button', { name: 'Submit' }).click();
  await expect(form(page).getByText('Required')).toBeVisible();

  await pin(page).fill(PIN);
  await form(page).getByRole('button', { name: 'Show' }).click();
  await expect(pin(page)).toHaveAttribute('type', 'text');
  await expect(pin(page)).toHaveValue(PIN);
  await form(page).getByLabel('Setpoint').fill('55');
  await pin(page).press('Enter');

  await expect(answer(page)).toContainText('Accepted: 55');
  await expect(answer(other)).toContainText('Accepted: 55');
  // the other fields stay, as before; the password does not, and it is hidden again
  await expect(form(page).getByLabel('Setpoint')).toHaveValue('55');
  await expect(pin(page)).toHaveValue('');
  await expect(pin(page)).toHaveAttribute('type', 'password');
  await expect(pin(other)).toHaveValue('');

  await pin(page).fill('wrong');
  await form(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(pin(page)).toHaveValue('');

  await page.reload();
  await expect(pin(page)).toHaveValue('');
  expect(received.length).toBeGreaterThan(2);
  expect(received.filter((f) => f.includes(PIN))).toEqual([]);
});

// The editor dialog, not deployed: a page reload forgets it.
test('the editor dialog has no default for a password, and drops the one a text field had', async ({ page }) => {
  await openTesseraSidebar(page);
  await page.evaluate(() => RED.editor.edit(RED.nodes.node('e2e_pw_form')));
  const dialog = page.locator('#dialog-form');
  await expect(dialog.locator('.fld-type').nth(1)).toHaveValue('password');
  await expect(dialog.locator('.fld-value').nth(1)).toBeHidden();
  await dialog.locator('.fld-type').nth(0).selectOption('text');
  await expect(dialog.locator('.fld-value').nth(0)).toBeVisible();
  await dialog.locator('.fld-value').nth(0).fill('secret');
  await dialog.locator('.fld-type').nth(0).selectOption('password');
  await expect(dialog.locator('.fld-value').nth(0)).toBeHidden();
  await page.locator('#node-dialog-ok').click();
  await expect(page.locator('#node-dialog-ok')).toHaveCount(0);
  expect(await page.evaluate(() => RED.nodes.node('e2e_pw_form').fields)).toEqual([
    { key: 'setpoint', label: 'Setpoint', type: 'password', required: true },
    { key: 'pin', label: 'Supervisor PIN', type: 'password', required: true },
  ]);
});

// The builder's inspector, applied to the editor and not deployed.
test('the builder sets the type, without a default, and applies it to the node', async ({ page: editor, context }) => {
  const edit = editor.locator('.tessera-page[data-id="e2e_pw_page"]').getByRole('button', { name: 'Edit layout' });
  await expect(async () => {
    await openTesseraSidebar(editor);
    await expect(edit).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  const [builder] = await Promise.all([context.waitForEvent('page'), edit.click()]);
  await builder.setViewportSize({ width: 1600, height: 900 });
  await expect(builder.getByText('No changes')).toBeVisible();
  await builder.getByRole('button', { name: /^Move Unlock/ }).click();
  const inspector = builder.getByRole('complementary', { name: 'Properties' });
  await expect(inspector.getByLabel('Field type').nth(1)).toHaveValue('password');
  await expect(inspector.getByLabel('Default value')).toHaveCount(1); // the number's
  await inspector.getByLabel('Field type').first().selectOption('password');
  await expect(inspector.getByLabel('Default value')).toHaveCount(0);
  await expect(form(builder).getByLabel('Setpoint')).toHaveAttribute('type', 'password');

  await builder.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect
    .poll(() => editor.evaluate(() => RED.nodes.node('e2e_pw_form').fields.map((f) => [f.type, f.value ?? null])))
    .toEqual([
      ['password', null],
      ['password', null],
    ]);
  await builder.close();
});
