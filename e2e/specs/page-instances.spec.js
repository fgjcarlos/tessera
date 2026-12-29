// #461: one page for many identical machines, on a real Node-RED: the addresses, tags with `~/`, msg.instance in and out,
// a deploy of only the page, the page dialog, and the builder, which shows the page once and keeps `~/` in the nodes.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, deployFlows, flows, useFlow, watchErrors, settledBox } = require('../helpers');

const TANKS = [
  { id: 'tank-1', name: 'Tank 1', prefix: 'PI/T101' },
  { id: 'tank-2', name: 'Tank 2', prefix: 'PI/T102' },
];
const widget = (id, type, order, extra) => ({
  id: `e2e_pi_${id}`,
  type: `tessera-${type}`,
  z: 'e2e_pi_tab',
  name: '',
  page: 'e2e_pi_page',
  region: 'main',
  order,
  width: 3,
  height: 1,
  x: 600,
  y: 60 + 40 * order,
  wires: [],
  ...extra,
});
const fixture = [
  { id: 'e2e_pi_tab', type: 'tab', label: 'e2e page instances' },
  { id: 'e2e_pi_base', type: 'tessera-base', title: 'Plant', path: 'tessera' },
  { id: 'e2e_pi_home', type: 'tessera-page', base: 'e2e_pi_base', title: 'Home', path: 'home', order: 0 },
  {
    id: 'e2e_pi_page',
    type: 'tessera-page',
    base: 'e2e_pi_base',
    title: 'Tanks',
    path: 'tank',
    order: 1,
    layout: 'grid',
    instances: TANKS,
  },
  {
    id: 'e2e_pi_in',
    type: 'http in',
    z: 'e2e_pi_tab',
    url: '/e2e/pi/:to',
    method: 'post',
    x: 100,
    y: 40,
    wires: [['e2e_pi_fn']],
  },
  {
    id: 'e2e_pi_fn',
    type: 'function',
    z: 'e2e_pi_tab',
    name: 'the body goes to the tags, the text or the screens',
    func: "const i = ['tags', 'text', 'screens'].indexOf(msg.req.params.to);\nconst out = [null, null, null, { req: msg.req, res: msg.res, payload: 'ok' }];\nout[i] = { ...msg.req.body };\nreturn out;",
    outputs: 4,
    x: 300,
    y: 40,
    wires: [['e2e_pi_tags'], ['e2e_pi_text'], ['e2e_pi_screens'], ['e2e_pi_res']],
  },
  { id: 'e2e_pi_res', type: 'http response', z: 'e2e_pi_tab', x: 500, y: 20, wires: [] },
  { id: 'e2e_pi_tags', type: 'tessera-tags', z: 'e2e_pi_tab', name: 'PI', x: 500, y: 40, wires: [] },
  { id: 'e2e_pi_screens', type: 'tessera-screens', z: 'e2e_pi_tab', name: '', x: 500, y: 60, wires: [[]] },
  widget('ox', 'stat', 1, { label: 'Oxygen', tag: '~/Oxygen' }),
  widget('text', 'text', 2, { label: 'Order' }),
  widget('go', 'button', 3, {
    label: 'Feed',
    topic: '~/Feed',
    payload: 'go',
    payloadType: 'str',
    wires: [['e2e_pi_ans']],
  }),
  {
    id: 'e2e_pi_ans',
    type: 'function',
    z: 'e2e_pi_tab',
    name: 'answers with the same message',
    func: 'delete msg._client;\nmsg.payload = `${msg.topic} ${msg.instance}`;\nreturn msg;',
    outputs: 1,
    x: 800,
    y: 180,
    wires: [['e2e_pi_text']],
  },
];
const send = async (request, to, data) => expect((await request.post(`/e2e/pi/${to}`, { data })).ok()).toBe(true);
const cell = (page, id, instance) => page.locator(`[data-cell="e2e_pi_${id}${instance ? `~${instance}` : ''}"]`);

useFlow(test);
test.beforeEach(({ request }) => deployFlows(request, fixture));

test('each machine has its page and its address, its tags and its answers', async ({ page, context, request }) => {
  const problems = [];
  watchErrors(problems)(page, 'tank 1');
  await send(request, 'tags', { payload: { 'T101/Oxygen': 7.1, 'T102/Oxygen': 8.2 } });
  await page.goto('/tessera/#/tank/tank-1');
  await expect(cell(page, 'ox', 'tank-1')).toContainText('7.1');
  const nav = page.getByRole('navigation').first();
  await expect(nav.getByText('Tank 1')).toBeVisible();
  const other = await context.newPage();
  await other.goto('/tessera/?screen=wall#/tank/tank-2');
  await expect(cell(other, 'ox', 'tank-2')).toContainText('8.2');

  // by wire: without msg.instance both, with it one
  await send(request, 'text', { payload: 'for all' });
  await expect(cell(page, 'text', 'tank-1')).toContainText('for all');
  await expect(cell(other, 'text', 'tank-2')).toContainText('for all');
  await send(request, 'text', { payload: 'for two', instance: 'tank-2' });
  await expect(cell(other, 'text', 'tank-2')).toContainText('for two');
  await expect(cell(page, 'text', 'tank-1')).toContainText('for all');

  // an output, and its answer, in the page of the machine only
  await cell(page, 'go', 'tank-1').getByRole('button').click();
  await expect(cell(page, 'text', 'tank-1')).toContainText('PI/T101/Feed tank-1');
  await expect(cell(other, 'text', 'tank-2')).toContainText('for two');

  // the menu goes from one to the other
  await nav.getByText('Tank 2').click();
  await expect(page).toHaveURL(/#\/tank\/tank-2$/);
  await expect(cell(page, 'ox', 'tank-2')).toContainText('8.2');

  // the flow opens the page of a machine on a screen
  await send(request, 'screens', { payload: { page: 'tank/tank-1' }, screen: 'wall' });
  await expect(cell(other, 'ox', 'tank-1')).toContainText('7.1');

  // a tablet left on the address the page had before it had instances
  await page.goto('/tessera/#/home');
  await page.goto('/tessera/#/tank');
  await expect(cell(page, 'ox', 'tank-1')).toContainText('7.1');
  await page.reload();
  await expect(cell(page, 'ox', 'tank-1')).toContainText('7.1');
  expect(problems).toEqual([]);
});

test('a deploy of only the page makes every instance again, and the ones that stay keep their state', async ({
  page,
  request,
}) => {
  await send(request, 'text', { payload: 'kept', instance: 'tank-2' });
  await page.goto('/tessera/#/tank/tank-2');
  await expect(cell(page, 'text', 'tank-2')).toContainText('kept');
  await send(request, 'tags', { payload: { 'T103/Oxygen': 9.3, 'T201/Oxygen': 5.5 } });
  const now = (await flows(request)).map((n) =>
    n.id === 'e2e_pi_page'
      ? {
          ...n,
          instances: [
            { id: 'tank-2', name: 'Quarantine', prefix: 'PI/T201' },
            { id: 'tank-3', name: 'Tank 3', prefix: 'PI/T103' },
          ],
        }
      : n,
  );
  const res = await request.post('/flows', { data: now, headers: { 'Node-RED-Deployment-Type': 'nodes' } });
  expect(res.ok()).toBe(true);
  // the browser follows without a reload: the new name and prefix, the state it had
  await expect(cell(page, 'ox', 'tank-2')).toContainText('5.5');
  await expect(cell(page, 'text', 'tank-2')).toContainText('kept');
  const nav = page.getByRole('navigation').first();
  await expect(nav.getByText('Quarantine')).toBeVisible();
  await expect(nav.getByText('Tank 1')).toHaveCount(0);
  await nav.getByText('Tank 3').click();
  await expect(cell(page, 'ox', 'tank-3')).toContainText('9.3');
});

test('the page dialog: a row takes its address from the name, two equal ones are said, and a new name keeps it', async ({
  page,
}) => {
  await openTesseraSidebar(page);
  await expect(page.locator('.tessera-page[data-id="e2e_pi_page"]')).toContainText('/tank · 3 widgets · 2 instances');
  const open = async () => {
    await expect(page.locator('.red-ui-tray')).toHaveCount(0);
    await page.evaluate(() => RED.editor.editConfig('', 'tessera-page', 'e2e_pi_page'));
    await expect(page.locator('#node-config-input-instances-list .inst-name').first()).toBeVisible();
  };
  const saved = () => page.evaluate(() => RED.nodes.node('e2e_pi_page').instances);
  await open();
  const row = (i) => page.locator('#node-config-input-instances-list > li').nth(i);
  await expect(row(0).locator('.inst-id')).toHaveValue('tank-1');
  await expect(page.locator('#node-page-instances-address')).toContainText('#/tank/tank-1');
  await row(0).locator('.inst-name').fill('Old tank');
  await page
    .locator('.red-ui-editableList:has(#node-config-input-instances-list)')
    .getByText('instance', { exact: true })
    .click();
  const problem = page.locator('#node-page-instances-problem');
  await row(2).locator('.inst-name').fill('Tank 2');
  await expect(problem).toContainText('Two instances have the address tank-2');
  await row(2).locator('.inst-name').fill('Tank nº 3');
  await expect(row(2).locator('.inst-id')).toHaveAttribute('placeholder', 'tank-n-3');
  await expect(problem).toBeHidden();
  await row(2).locator('.inst-prefix').fill('PI/T103');
  await page.locator('#node-config-dialog-ok').click();
  expect(await saved()).toEqual([
    { id: 'tank-1', name: 'Old tank', prefix: 'PI/T101' },
    TANKS[1],
    { id: 'tank-n-3', name: 'Tank nº 3', prefix: 'PI/T103' },
  ]);
});

test('the sidebar copies a page with its instances', async ({ page }) => {
  await openTesseraSidebar(page);
  await page.locator('.tessera-page[data-id="e2e_pi_page"] button[title="Page actions"]').click();
  await page.getByText('Duplicate', { exact: true }).click();
  await expect(page.locator('.tessera-page', { hasText: '/tank-copy · 3 widgets · 2 instances' })).toBeVisible();
});

test('the builder shows the page once with the values of the first instance, and `~/` stays in the nodes', async ({
  page: editor,
  context,
  request,
}) => {
  test.setTimeout(60_000);
  const problems = [];
  await send(request, 'tags', { payload: { 'T101/Oxygen': 7.1, 'T102/Oxygen': 8.2 } });
  await openTesseraSidebar(editor);
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator('.tessera-page[data-id="e2e_pi_page"]').getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  watchErrors(problems)(builder, 'builder');
  await expect(builder.getByText('No changes')).toBeVisible();
  await expect(builder.locator('[data-cell]')).toHaveCount(3);
  await expect(cell(builder, 'ox')).toContainText('7.1');
  await send(request, 'tags', { payload: { 'T101/Oxygen': 6.4, 'T102/Oxygen': 1.1 } });
  await expect(cell(builder, 'ox')).toContainText('6.4');

  await cell(builder, 'ox').click();
  const inspector = builder.getByRole('complementary', { name: 'Properties' });
  await expect(inspector.getByLabel('Tag', { exact: true })).toHaveValue('~/Oxygen');
  await inspector.getByLabel('Label', { exact: true }).fill('O2');
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect
    .poll(async () => (await flows(request)).find((n) => n.id === 'e2e_pi_ox').label, { timeout: 15_000 })
    .toBe('O2');
  const now = await flows(request);
  expect(now.find((n) => n.id === 'e2e_pi_ox').tag).toBe('~/Oxygen');
  expect(now.find((n) => n.id === 'e2e_pi_page').instances).toEqual(TANKS);
  await expect(builder.locator('[data-cell]')).toHaveCount(3);

  // both machines have the change
  const viewer = await context.newPage();
  await viewer.goto('/tessera/#/tank/tank-2');
  await expect(cell(viewer, 'ox', 'tank-2')).toContainText('O2');
  await expect(cell(viewer, 'ox', 'tank-2')).toContainText('1.1');
  expect(problems).toEqual([]);
});

test('the builder chooses whose values it shows, and lists the tags of that machine first, as `~/`', async ({
  page: editor,
  context,
  request,
}) => {
  test.setTimeout(90_000);
  const problems = [];
  const chart = widget('chart', 'chart', 4, { label: 'Trend', tags: ['~/Oxygen', 'PI/Air'], width: 6, height: 3 });
  await deployFlows(request, [...fixture, chart]);
  await send(request, 'tags', {
    payload: { 'T101/Oxygen': 7.1, 'T102/Oxygen': 8.2, 'T102/Zinc': 3, 'T101/Level': 50, Air: 21 },
  });
  await openTesseraSidebar(editor);
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator('.tessera-page[data-id="e2e_pi_page"]').getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  watchErrors(problems)(builder, 'builder');
  await builder.setViewportSize({ width: 2100, height: 900 });
  await expect(cell(builder, 'ox')).toContainText('7.1');
  const shown = builder.getByRole('combobox', { name: 'Instance shown' });
  await shown.selectOption({ label: 'Tank 2' });
  await expect(cell(builder, 'ox')).toContainText('8.2');
  await expect(cell(builder, 'chart')).toContainText('PI/T102/Oxygen');
  await send(request, 'tags', { payload: { 'T101/Oxygen': 5.5, 'T102/Oxygen': 9.4 } });
  await expect(cell(builder, 'ox')).toContainText('9.4');
  await expect(builder.getByText('No changes')).toBeVisible();
  await expect(builder.locator('a[target="tessera-live"]')).toHaveAttribute('href', /#\/tank\/tank-2$/);

  // the field says the whole name, its list starts with the tags of the machine shown
  const inspector = builder.getByRole('complementary', { name: 'Properties' });
  const tag = inspector.getByLabel('Tag', { exact: true });
  await cell(builder, 'ox').click();
  await expect(inspector.getByText('Tank 2: PI/T102/Oxygen')).toBeVisible();
  await tag.click();
  const options = builder.locator('[role=listbox] [role=option]');
  await expect(options.nth(0)).toContainText('~/Oxygen');
  await expect(options.nth(1)).toContainText('~/Zinc');
  // by its name: the list has 100 tags at most, and the specs before this one leave theirs
  await tag.fill('PI/Air');
  await expect(options.filter({ hasText: 'PI/Air' })).toHaveCount(1);
  await tag.fill('~/zi');
  await expect(options).toHaveText([/~\/Zinc/]);
  await options.first().click();
  await expect(tag).toHaveValue('~/Zinc');

  // the whole name of one machine: the field says so and offers `~/`
  await tag.fill('PI/T101/Level');
  await expect(inspector.getByText('Every instance shows this tag of Tank 1.')).toBeVisible();
  await inspector.getByRole('button', { name: 'Use ~/Level' }).click();
  await expect(tag).toHaveValue('~/Level');
  await expect(inspector.getByText('Tank 2: PI/T102/Level')).toBeVisible();

  // a copy that is not applied yet keeps `~/` in what it takes from the original
  // (the field had the focus: a click on a widget takes it, so the shortcut is for the widget)
  await cell(builder, 'chart').click();
  await builder.keyboard.press('Control+d');
  await expect(builder.locator('[data-cell]')).toHaveCount(5);
  const second = inspector.getByLabel('Tags 2', { exact: true });
  await expect(inspector.getByLabel('Tags 1', { exact: true })).toHaveValue('~/Oxygen');
  await second.fill('~/Zinc');
  await builder.keyboard.press('Escape');

  // a tag dragged from the palette
  await builder.getByRole('tab', { name: 'Tags' }).click();
  await builder.getByRole('button', { name: 'Add tag ~/Zinc' }).focus();
  await builder.keyboard.press('Enter');
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect
    .poll(async () => (await flows(request)).filter((n) => n.page === 'e2e_pi_page').length, { timeout: 15_000 })
    .toBe(6);
  const now = (await flows(request)).filter((n) => n.page === 'e2e_pi_page');
  expect(now.find((n) => n.id === 'e2e_pi_ox').tag).toBe('~/Level');
  expect(now.filter((n) => n.type === 'tessera-chart').map((n) => n.tags)).toEqual([
    ['~/Oxygen', 'PI/Air'],
    ['~/Oxygen', '~/Zinc'],
  ]);
  expect(now.filter((n) => n.type === 'tessera-stat').map((n) => n.tag)).toEqual(['~/Level', '~/Zinc']);

  // after the deploy it is still the second one, and after a reload the first
  await send(request, 'tags', { payload: { 'T101/Level': 11, 'T102/Level': 22 } });
  await expect(shown).toHaveValue('tank-2');
  await expect(cell(builder, 'ox')).toContainText('22');
  await builder.reload();
  await expect(cell(builder, 'ox')).toContainText('11');
  expect(problems).toEqual([]);
});

test('the synoptic editor shows the values of the machine picked and binds its tags with `~/`', async ({
  page: editor,
  context,
  request,
}) => {
  test.setTimeout(90_000);
  const problems = [];
  const diagram = {
    v: 1,
    canvas: { w: 400, h: 240 },
    items: [
      { id: 'lvl', type: 'value', x: 40, y: 40, w: 90, h: 30, bind: { value: { tag: '~/Level' } } },
      { id: 'own', type: 'value', x: 40, y: 120, w: 90, h: 30, bind: { value: { tag: 'PI/T101/Oxygen' } } },
    ],
  };
  await deployFlows(request, [
    ...fixture,
    widget('syn', 'synoptic', 4, { label: 'P&I', diagram, width: 6, height: 4 }),
  ]);
  await send(request, 'tags', {
    payload: { 'T101/Level': 51, 'T102/Level': 62, 'T101/Oxygen': 7.1, 'T102/Oxygen': 8.2, 'T102/Flow': 33 },
  });
  await openTesseraSidebar(editor);
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator('.tessera-page[data-id="e2e_pi_page"]').getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  watchErrors(problems)(builder, 'builder');
  await builder.setViewportSize({ width: 1600, height: 900 });
  await expect(cell(builder, 'syn')).toContainText('51');
  await builder.getByRole('combobox', { name: 'Instance shown' }).selectOption({ label: 'Tank 2' });
  await expect(cell(builder, 'syn')).toContainText('62');
  await cell(builder, 'syn')
    .getByRole('button', { name: /^Move / })
    .click();
  await builder.getByRole('button', { name: 'Edit synoptic' }).click();
  const ed = builder.getByRole('dialog', { name: 'Synoptic editor' });
  await expect(ed.locator('[data-item="lvl"]')).toContainText('62');
  await expect(ed.locator('[data-item="own"]')).toContainText('7.1');
  const level = ed.locator('[data-tag="~/Level"]');
  await expect(level).toContainText('62');
  await expect(level.getByLabel('1 item')).toBeVisible();
  // the item bound to one machine by its whole name says so
  const box = await settledBox(ed.locator('[data-item="own"]'), { expect });
  await builder.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(ed.getByText('Every instance shows this tag of Tank 1.')).toBeVisible();
  await ed.getByRole('button', { name: 'Use ~/Oxygen' }).click();
  await expect(ed.getByText('Tank 2: PI/T102/Oxygen')).toBeVisible();
  await expect(ed.locator('[data-item="own"]')).toContainText('8.2');
  await ed.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(ed).toHaveCount(0);
  await expect(cell(builder, 'syn')).toContainText('62');
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  const saved = async () => (await flows(request)).find((n) => n.id === 'e2e_pi_syn').diagram.items;
  await expect.poll(async () => (await saved())[1].bind.value.tag, { timeout: 15_000 }).toBe('~/Oxygen');
  expect((await saved())[0].bind.value.tag).toBe('~/Level');
  expect(problems).toEqual([]);
});

test('the Node-RED dialog lists the tags of the first machine first, as `~/`', async ({ page, request }) => {
  await send(request, 'tags', { payload: { 'T101/Oxygen': 7.1, 'T102/Oxygen': 8.2, Air: 21 } });
  await page.goto('/');
  await page.waitForFunction(() => window.RED?.nodes?.node?.('e2e_pi_ox'));
  await page.evaluate(() => RED.editor.edit(RED.nodes.node('e2e_pi_ox')));
  const tag = page.locator('#node-input-tag');
  await expect(tag).toHaveValue('~/Oxygen');
  const options = page.locator('.red-ui-autoComplete-container [role=option]');
  // the list closes when the dialog scrolls, and the click scrolls it to the field: open it again if that came late
  await expect(async () => {
    await tag.click();
    await expect(options.first()).toContainText('~/', { timeout: 1000 });
  }).toPass();
  await tag.fill('PI/T102'); // by its name: the list has 100 tags at most
  await expect(options.filter({ hasText: 'PI/T102/Oxygen' })).toHaveCount(1);
  await tag.fill('~/oxy');
  await expect(options).toHaveCount(1);
  await expect(options).toContainText('~/Oxygen');
});

// one alarm rules node for the plant; the list and the sound of the page are of its machine
const alarms = [
  {
    id: 'e2e_pi_rules',
    type: 'tessera-alarm-rules',
    z: 'e2e_pi_tab',
    name: 'PI alarms',
    rules: ['T101', 'T102'].map((t) => ({
      tag: `PI/${t}/Oxygen`,
      when: '<',
      limit: '5',
      priority: 1,
      text: `${t} low oxygen`,
    })),
    x: 600,
    y: 400,
    wires: [[]],
  },
  widget('list', 'alarms', 4, { label: 'Alarms', source: 'e2e_pi_rules', prefix: '~/', width: 6, height: 3 }),
  widget('all', 'alarms', 5, { label: 'Plant', source: 'e2e_pi_rules', page: 'e2e_pi_home', width: 6, height: 3 }),
];

test('the alarm list of each machine has only its alarms, and Ack all does not touch the others', async ({
  page,
  context,
  request,
}) => {
  const problems = [];
  watchErrors(problems)(page, 'tank 1');
  // tags left without a source by an earlier deploy would raise a "no data" alarm when the rules start
  await send(request, 'tags', { payload: { 'T101/Oxygen': 9, 'T102/Oxygen': 9 } });
  await deployFlows(request, [
    ...fixture.map((n) =>
      n.id === 'e2e_pi_page' ? { ...n, instances: [...TANKS, { id: 'tank-3', name: 'Tank 3', prefix: 'PI/T103' }] } : n,
    ),
    ...alarms,
  ]);
  await send(request, 'tags', { payload: { 'T101/Oxygen': 1, 'T102/Oxygen': 2 } });
  await page.goto('/tessera/#/tank/tank-1');
  const one = cell(page, 'list', 'tank-1');
  await expect(one.getByText('T101 low oxygen', { exact: true })).toBeVisible();
  await expect(one.getByText('T102 low oxygen', { exact: true })).toHaveCount(0);
  const plant = await context.newPage();
  await plant.goto('/tessera/#/home');
  const all = cell(plant, 'all');
  await expect(all.getByText('T102 low oxygen', { exact: true })).toBeVisible();
  await expect(all.getByRole('button', { name: 'Ack all' })).toBeVisible();

  await one.getByRole('button', { name: 'Acknowledge T101 low oxygen' }).click();
  await expect(all.getByText('Acked')).toHaveCount(1);
  await expect(all.getByRole('button', { name: 'Acknowledge T102 low oxygen' })).toBeVisible();

  // cleared: it goes to the history of its machine only
  await send(request, 'tags', { payload: { 'T101/Oxygen': 9 } });
  await expect(one.getByText('All clear')).toBeVisible();
  await one.getByRole('button', { name: 'History' }).click();
  await expect(one.getByText('T101 low oxygen', { exact: true })).toBeVisible();

  // a machine with no rules does not say that all is clear
  await page.goto('/tessera/#/tank/tank-3');
  const three = cell(page, 'list', 'tank-3');
  await expect(three.getByText('No alarm rule has a tag under PI/T103')).toBeVisible();
  await expect(three.getByText('All clear')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('an alarm list added in the builder is of the machine of the page; the Node-RED dialog has the field', async ({
  page: editor,
  context,
  request,
}) => {
  test.setTimeout(60_000);
  const problems = [];
  await deployFlows(request, [...fixture, ...alarms]);
  await send(request, 'tags', { payload: { 'T101/Oxygen': 1, 'T102/Oxygen': 2 } });
  await openTesseraSidebar(editor);
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator('.tessera-page[data-id="e2e_pi_page"]').getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  watchErrors(problems)(builder, 'builder');
  await expect(cell(builder, 'list').getByText('T101 low oxygen', { exact: true })).toBeVisible();
  await builder.getByRole('combobox', { name: 'Instance shown' }).selectOption({ label: 'Tank 2' });
  await expect(cell(builder, 'list').getByText('T102 low oxygen', { exact: true })).toBeVisible();
  const inspector = builder.getByRole('complementary', { name: 'Properties' });
  const field = inspector.getByLabel('Only the alarms of (tag prefix)');
  const before = (await flows(request)).filter((n) => n.type === 'tessera-alarms').map((n) => n.id);

  const item = builder
    .getByRole('complementary', { name: 'Components' })
    .getByRole('button', { name: 'Add Alarm list' });
  await item.focus();
  await builder.keyboard.press('Enter');
  await expect(field).toHaveValue('~/');
  await expect(inspector.getByText('Tank 2: PI/T102')).toBeVisible();
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  const added = async () =>
    (await flows(request)).filter((n) => n.type === 'tessera-alarms' && !before.includes(n.id)).map((n) => n.prefix);
  await expect.poll(added, { timeout: 15_000 }).toEqual(['~/']);
  expect((await flows(request)).find((n) => n.id === 'e2e_pi_list').prefix).toBe('~/');

  await editor.evaluate(() => RED.editor.edit(RED.nodes.node('e2e_pi_list')));
  const prefix = editor.locator('#node-input-prefix');
  await expect(prefix).toHaveValue('~/');
  await editor.locator('#node-input-source').selectOption('');
  await expect(prefix).toBeHidden(); // a list fed by the flow does not use it
  await editor.locator('#node-input-source').selectOption('e2e_pi_rules');
  await expect(prefix).toBeVisible();
  expect(problems).toEqual([]);
});
