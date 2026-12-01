// #137 the inspector's desktop geometry fields and the align bar follow the layout the preview shows
// (`shown()`, rotation included). On e2e/fixtures/menu.flow.json, page "Menu" (gauges A at col 0 row 0 3x1 and
// B at col 6 row 1 3x1): in the Phone and Tablet previews Width / Height / Column / Row are read-only with an
// "Edit on Desktop" hint and the align bar is disabled, so nothing writes the desktop cells; the Phone order /
// rows fields keep working; Desktop is unchanged. The builder runs without the Node-RED editor ("preview only"),
// so the shared instance is left alone.
const { test, expect } = require('@playwright/test');

test.use({ viewport: { width: 1600, height: 900 } });

const cell = (page, id) => page.locator(`[data-cell="e2e_menu_${id}"]`);
const geo = (page, id) =>
  cell(page, id).evaluate((el) => {
    const n = (k) => Number(el.style.getPropertyValue(k));
    return [n('--cs') - 1, n('--rs') - 1, n('--w'), n('--h')];
  });
const FIELDS = ['Width', 'Height', 'Column', 'Row'];
const inspector = (page) => page.getByRole('complementary', { name: 'Properties' });
const bar = (page) => page.getByRole('group', { name: 'Align and distribute' });

async function open(page) {
  await page.goto('/tessera/?edit=1#/menu');
  await expect(page.locator('[data-cell]')).toHaveCount(5);
  await expect(page.locator('.skel')).toHaveCount(0);
  await expect(page.getByText('No changes')).toBeVisible();
}
// one widget selected: the inspector's fields (Column and Row only show for a single widget)
const fieldsOk = async (page, on) => {
  await cell(page, 'b').click();
  for (const name of FIELDS) {
    const f = inspector(page).getByRole('spinbutton', { name, exact: true });
    if (on) await expect(f).toBeEnabled();
    else await expect(f).toBeDisabled();
  }
  const hint = inspector(page).getByText('Edit on Desktop');
  if (on) await expect(hint).toHaveCount(0);
  else await expect(hint).toBeVisible();
};
// two selected: the align bar
const barOk = async (page, on) => {
  await cell(page, 'a').click();
  await cell(page, 'b').click({ modifiers: ['Shift'] });
  const buttons = bar(page).getByRole('button');
  await expect(buttons).toHaveCount(11);
  for (const b of await buttons.all()) {
    if (on && (await b.getAttribute('title')).startsWith('Distribute')) continue; // needs 3 widgets
    if (on) await expect(b).toBeEnabled();
    else await expect(b).toBeDisabled();
  }
};
const editable = async (page, on) => {
  await fieldsOk(page, on);
  await barOk(page, on);
};

test('Phone and Tablet previews: desktop geometry fields and the align bar are read-only; Desktop is unchanged', async ({
  page,
}) => {
  await open(page);
  await editable(page, true);
  const count = await page.locator('.count').innerText(); // whatever selecting already drafted

  for (const [device, rotated] of [
    ['Phone (390 px)', 'Rotate to landscape'], // landscape phone = the tablet layout
    ['Tablet (768 px)', null],
  ]) {
    await page.getByRole('button', { name: device }).click();
    await editable(page, false);
    expect(await geo(page, 'a')).toEqual([0, 0, 3, 1]);
    expect(await geo(page, 'b')).toEqual([6, 1, 3, 1]);
    await expect(page.locator('.count')).toHaveText(count); // nothing was drafted
    if (rotated) {
      await page.getByRole('button', { name: rotated }).click();
      await editable(page, false);
    }
  }

  // the phone fields stay editable and don't touch the desktop cells
  await page.getByRole('button', { name: 'Phone (390 px)' }).click();
  await cell(page, 'b').click();
  const order = inspector(page).getByRole('spinbutton', { name: 'Phone order' });
  await expect(order).toBeEnabled();
  await order.fill('0');
  await order.press('Tab');
  await cell(page, 'a').click();
  await cell(page, 'b').click();
  await expect(order).toHaveValue('0'); // kept in the draft
  expect(await geo(page, 'b')).toEqual([6, 1, 3, 1]);

  // a landscape tablet shows the desktop layout: editable again
  await page.getByRole('button', { name: 'Tablet (768 px)' }).click();
  await page.getByRole('button', { name: 'Rotate to landscape' }).click();
  await editable(page, true);

  // Desktop: the fields write the cells
  await page.getByRole('button', { name: 'Desktop' }).click();
  await cell(page, 'b').click();
  await inspector(page).getByRole('spinbutton', { name: 'Width', exact: true }).fill('4');
  await inspector(page).getByRole('spinbutton', { name: 'Width', exact: true }).press('Tab');
  await expect.poll(() => geo(page, 'b')).toEqual([6, 1, 4, 1]);
});
