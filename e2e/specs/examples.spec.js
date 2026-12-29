// The examples battery (examples/<NN Group>/<Name>.json) works in a fresh Node-RED: Node-RED lists
// every example under Import → Examples, and the dashboard of all of them deployed together
// (the side-by-side promise) renders every page without console errors and without a skeleton left.
// The shared flows are replaced by the examples for this spec (the runtime has one dashboard) and
// restored afterwards; the files at the root of examples/ are not part of the battery.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { useFlow, watchErrors } = require('../helpers');

const ROOT = path.join(__dirname, '..', '..', 'examples');
const LIB = '/library/examples/flows/@fgjcarlos/node-red-tessera';
const groups = fs
  .readdirSync(ROOT, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();
const examples = groups.flatMap((g) =>
  fs
    .readdirSync(path.join(ROOT, g))
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({
      group: g,
      name: f.replace(/\.json$/, ''),
      nodes: JSON.parse(fs.readFileSync(path.join(ROOT, g, f), 'utf8')),
    })),
);

test('there are examples to smoke-test', () => {
  expect(examples.length).toBeGreaterThanOrEqual(2);
});

useFlow(test, { fixture: examples.flatMap((e) => e.nodes) });

// Node-RED's own Examples menu: the groups, then the files, as the editor requests them
test('Import → Examples lists every group and example of the package', async ({ request }) => {
  const list = async (rel) => (await request.get(`${LIB}${rel}`)).json();
  // a listing is the folders (names) and then the files ({ fn })
  expect((await list('')).filter((x) => typeof x === 'string')).toEqual(groups);
  for (const g of groups) {
    const names = examples.filter((e) => e.group === g).map((e) => e.name);
    expect((await list(`/${encodeURIComponent(g)}`)).map((x) => x.fn)).toEqual(names);
  }
  for (const e of examples) {
    const res = await request.get(`${LIB}/${encodeURIComponent(e.group)}/${encodeURIComponent(e.name)}`);
    expect(res.ok(), `${e.group}/${e.name}`).toBe(true);
    expect(JSON.parse(await res.text()).map((n) => n.id)).toEqual(e.nodes.map((n) => n.id));
  }
});

for (const e of examples) {
  for (const p of e.nodes.filter((n) => n.type === 'tessera-page' && !n.startHidden)) {
    test(`${e.group} / ${e.name}: page "${p.path}" renders`, async ({ page }) => {
      const problems = [];
      watchErrors(problems)(page, p.path);
      page.on('requestfailed', (r) => problems.push(`request failed: ${r.url()}`));
      await page.goto(`/tessera/#/${p.path}`);
      // every widget of the page is mounted and none is still a loading skeleton
      await expect(page.locator('[data-cell]')).toHaveCount(e.nodes.filter((n) => n.page === p.id).length);
      await expect(page.locator('.skel')).toHaveCount(0);
      await expect(page.locator('.tile').first()).toBeVisible();
      expect(problems).toEqual([]);
    });
  }
}

// #463: a page that starts hidden is in the navigation only while its switch is on
test('Open screens: the switch shows and hides the page Cleaning', async ({ page }) => {
  await page.goto('/tessera/#/l-screens');
  const link = page.getByRole('link', { name: 'Cleaning', exact: true });
  const onOff = page.locator('[data-cell="ex_screens_sw"]').getByRole('switch');
  await expect(onOff).toBeVisible();
  await expect(link).toHaveCount(0);
  await onOff.click();
  await link.click();
  await expect(page.locator('[data-cell="ex_screens_steps"]')).toBeVisible();
  await page.goto('/tessera/#/l-screens');
  await onOff.click();
  await expect(link).toHaveCount(0);
});

// #464: the alarms of the simulator are counted, and an Ack in the list gives the time to acknowledge
test('Alarm figures: the alarms are counted and an Ack gives its time', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/tessera/#/h-alarm-figures');
  const cell = (id) => page.locator(`[data-cell="ex_hfig_${id}"]`);
  await expect(cell('raised')).toContainText(/[1-9]/, { timeout: 30_000 });
  await expect(cell('open')).toContainText('longest');
  await expect(cell('bar')).toContainText('Pump P101 tripped');
  await expect(cell('longest')).not.toContainText(/\d/);
  await cell('list')
    .getByRole('button', { name: /^Acknowledge / })
    .first()
    .click();
  await expect(cell('longest')).toContainText(/\d/, { timeout: 15_000 });
});

// Message contract: `_client` keeps a reply to the browser that clicked; without it everyone gets it
test('Message contract: a reply with _client reaches one browser, one without reaches all', async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  for (const p of [a, b]) await p.goto('/tessera/#/message-contract');
  const cell = (p, id) => p.locator(`[data-cell="ex_msg_${id}"]`);
  await expect(cell(a, 't_me')).toBeVisible();
  await expect(cell(b, 't_me')).toBeVisible();
  await cell(a, 'b_me').getByRole('button').click();
  await expect(cell(a, 't_me')).toContainText('Only you got this');
  await cell(a, 'b_all').getByRole('button').click();
  for (const p of [a, b]) await expect(cell(p, 't_all')).toContainText('Everyone got this');
  await expect(cell(b, 't_me')).not.toContainText('Only you');
  await expect(cell(a, 't_out')).toContainText('"_client":{"id":"c');
  // msg.ui renames the stat, the value stays
  await expect(cell(b, 'stat')).toContainText('50');
  await cell(a, 'b_ui').getByRole('button').click();
  await expect(cell(b, 'stat')).toContainText('Tank level');
  await expect(cell(b, 'stat')).toContainText('50');
  await a.context().close();
  await b.context().close();
});

// Getting started: the simulator feeds the stat; the slider sends a setpoint and the button resets it
test('Getting started: the stat shows the simulated temperature, the button moves the slider back', async ({
  page,
}) => {
  await page.goto('/tessera/#/start');
  await expect(page.locator('[data-cell="ex_start_stat"]')).toContainText(/2\d\.\d/);
  const slider = page.locator('[data-cell="ex_start_slider"]');
  await expect(slider).toContainText('24.0');
  await slider.getByRole('slider').press('ArrowRight');
  await expect(slider).toContainText('24.5');
  await page.locator('[data-cell="ex_start_button"]').getByRole('button').click();
  await expect(slider).toContainText('24.0');
});

// The templates answer the operator, not only draw (#311)
test('Templates: the order form adds an order once, and its button starts it', async ({ page }) => {
  await page.goto('/tessera/#/t-orders');
  const form = page.locator('[data-cell="ex_tordr_form"]');
  const table = page.locator('[data-cell="ex_tordr_table"]');
  await expect(table).toContainText('OF-1042');
  const order = form.getByRole('textbox', { name: /^Order/ });
  const send = async () => {
    await order.fill('OF-7000');
    await form.getByLabel('Product').selectOption({ label: 'Vinegar 0.5 L' });
    await form.getByLabel('Quantity').fill('50');
    await form.getByLabel('Due date').fill('2027-01-15');
    await form.getByRole('button', { name: 'Add order' }).click();
  };
  await send();
  await expect(page.getByText('Order OF-7000 added')).toBeVisible();
  await expect(order).toHaveValue(''); // ready for the next one
  await send();
  await expect(page.getByText('Order OF-7000 already exists')).toBeVisible();
  const row = table.getByRole('row', { name: /OF-7000/ });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: 'Start' }).click();
  await expect(row).toContainText('running');
});

test('Templates: a command on the tank changes the plant and goes to manual', async ({ page }) => {
  await page.goto('/tessera/#/t-tank');
  const mode = page.locator('[data-cell="ex_ttank_mode"]');
  await expect(mode.getByRole('radio', { name: 'Auto' })).toBeChecked();
  await page.locator('[data-cell="ex_ttank_syn"]').getByRole('button', { name: /p101/i }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Stop…' }).click();
  await sheet.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(mode.getByRole('radio', { name: 'Manual' })).toBeChecked();
});
