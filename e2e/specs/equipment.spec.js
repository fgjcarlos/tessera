// HMI spike (#118): the equipment card follows the tags <prefix>/<Signal> (a missing one is "—"), a limit violation turns it
// abnormal, bad quality is no data, the faceplate opens on a click and closes with Esc (focus back on the card), a tank's
// faceplate is read-only and a pump's Start sends a command to the flow after a confirmation. The colour style (T2):
// `classic` is the default (state colours, blue water, one ink per quantity), `isa101` (the node T-2) is grey, and an
// alarm or no data never looks like a normal coloured card.
// Page and flow: e2e/fixtures/equipment.flow.json. The spec changes no flow; the tags it writes (the node EQE) have no
// Level, so the searches of tags-builder.spec.js ("lev") do not find them.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar } = require('../helpers');

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const outputs = async (request) => (await request.get('/e2e/equipment-out')).json();

test.beforeEach(async ({ page, request }) => {
  await inject(request, 'e2e_eq_reset');
  await inject(request, 'e2e_eq_ok');
  await page.goto('/tessera/#/equipment');
});

const tank = (page) => page.locator('[data-cell="e2e_eq_tank"] .eq');
const pump = (page) => page.locator('[data-cell="e2e_eq_pump"] .eq');
const grey = (page) => page.locator('[data-cell="e2e_eq_grey"] .eq');
const dialog = (page) => page.getByRole('dialog');

test('the card shows the values of its tags, "—" for the one that does not exist, and a normal state in grey', async ({
  page,
}) => {
  const c = tank(page);
  await expect(c.locator('.big')).toContainText('9.1');
  await expect(c.locator('.big')).toContainText('mg/L');
  await expect(c.locator('.row')).toContainText('14.2');
  await expect(c.locator('.row')).toContainText('On'); // Feed
  await expect(c.locator('.row span').filter({ hasText: 'Level' }).locator('b')).toHaveText('—'); // no such tag
  await expect(c.locator('.state')).toHaveText('Normal');
  await expect(c).not.toHaveClass(/alarm/);
  await expect(c.locator('.pri')).toHaveCount(0);
  await expect(c).toHaveAccessibleName(/T-1, culture tank\. Normal\. Dissolved O₂ 9\.1 mg\/L/);
  await expect(pump(page).locator('.state')).toHaveText('Stopped');
});

// dark theme (the demo's), tokens.css: --ok, --muted, --series-5 (water, level), --series-1 (O₂), --warn, --alarm and
// --hmi-normal (isa101)
const RUN = 'rgb(52, 211, 153)';
const STOP = 'rgb(138, 146, 157)'; // --muted: a stopped pump, and the state text of a normal card
const WATER = 'rgb(56, 189, 248)';
const O2 = 'rgb(45, 212, 191)';
const GREY = 'rgb(142, 152, 164)';
const AMBER = 'rgb(251, 191, 36)';
const RED = 'rgb(248, 113, 113)';
const P2 = AMBER; // priority 2 and 3 are --warn in classic

test('classic is the default: the state in colour (running green, stopped grey), blue water and the ink of each quantity', async ({
  page,
  request,
}) => {
  const c = tank(page);
  await expect(c).toHaveAttribute('data-eq', 'classic'); // the node has no `theme`
  await expect(c.locator('.gl svg .line').first()).toHaveCSS('stroke', RUN); // the state colour is in the glyph
  await expect(c.locator('.lvl')).toHaveCSS('fill', WATER);
  await expect(c.locator('.eb .mk')).toHaveCSS('background-color', O2);
  await expect(c.locator('.eb .tick:not(.x)').first()).toHaveCSS('background-color', AMBER); // limit ticks always visible
  await expect(c.locator('.eb .tick.x').first()).toHaveCSS('background-color', RED);
  await expect(c.locator('.big span')).toHaveCSS('color', STOP); // text stays --muted: the ink is for marks only
  await expect(pump(page).locator('.gl svg .line').first()).toHaveCSS('stroke', STOP);
  await inject(request, 'e2e_eq_run');
  await expect(pump(page).locator('.state')).toHaveText('Running');
  await expect(pump(page).locator('.gl svg .line').first()).toHaveCSS('stroke', RUN);
  await expect(pump(page).locator('svg.run')).toHaveCount(1);
});

test('theme isa101 is grey: no state colour, the water and the marker are not coloured', async ({ page }) => {
  const c = grey(page);
  await expect(c).not.toHaveAttribute('data-eq', /.*/);
  await expect(c.locator('.state')).toHaveText('Normal');
  await expect(c.locator('.state')).toHaveCSS('color', 'rgb(138, 146, 157)'); // --muted, as before the colour style
  await expect(c.locator('.lvl')).toHaveCSS('fill', GREY); // --hmi-normal
  await expect(c.locator('.eb .mk')).not.toHaveCSS('background-color', O2);
  await expect(c.locator('.big span')).toHaveCSS('color', 'rgb(138, 146, 157)');
});

test('an alarm stays the loudest thing in classic: its own colour, badge and full stripe, and no data is grey', async ({
  page,
  request,
}) => {
  const c = tank(page);
  const normalShadow = await c.evaluate((el) => getComputedStyle(el).boxShadow);
  await inject(request, 'e2e_eq_low');
  await expect(c).toHaveClass(/alarm/);
  await expect(c).toHaveAttribute('data-eq', 'classic');
  await expect(c.locator('.state')).toHaveCSS('color', P2);
  await expect(c.locator('.pri')).toHaveText('P2');
  await expect(c.locator('.pri')).toHaveCSS('color', 'rgb(43, 29, 2)'); // --warn-fg on --warn
  await expect(c).toHaveCSS('background-color', 'rgb(18, 21, 25)'); // the plain card surface: colour is in the border only
  await expect(grey(page)).not.toHaveCSS('background-color', 'rgb(18, 21, 25)'); // isa101 still tints its alarm
  await expect(c.locator('.lvl')).toHaveCSS('fill', WATER); // the water stays; the alarm is not in the water
  expect(await c.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe(normalShadow); // the stripe and the ring
  expect(await c.evaluate((el) => getComputedStyle(el).boxShadow)).toMatch(/0px 0px 0px 1px inset/); // the ring
  await inject(request, 'e2e_eq_bad');
  await expect(c).not.toHaveAttribute('data-eq', /.*/); // no data is grey, not green
  await expect(c.locator('.state')).toHaveCSS('color', 'rgb(138, 146, 157)');
  await expect(c).toHaveCSS('border-style', 'dashed');
  await expect(c.locator('.lvl')).not.toHaveCSS('fill', WATER);
});

test('a limit violation turns the card abnormal (priority and words), and bad quality is no data, not an alarm', async ({
  page,
  request,
}) => {
  const c = tank(page);
  await inject(request, 'e2e_eq_low'); // 5.8 mg/L, below the low low limit (6)
  await expect(c).toHaveClass(/alarm/);
  await expect(c.locator('.pri')).toHaveText('P2');
  await expect(c.locator('.state')).toHaveText('O₂ low low');
  await expect(c.locator('.big')).toContainText('5.8');
  await expect(c.locator('.big')).toHaveCSS('color', P2); // --warn through --hmi-alarm-2 (classic, dark theme, the demo's)
  await expect(c.locator('.rail i.on')).toHaveCount(3);
  await inject(request, 'e2e_eq_ok'); // back to normal
  await expect(c).not.toHaveClass(/alarm/);
  await expect(c.locator('.state')).toHaveText('Normal');

  await inject(request, 'e2e_eq_bad');
  await expect(c).toHaveClass(/nodata/);
  await expect(c.locator('.state')).toHaveText('No data');
  await expect(c.locator('.big')).toContainText('—');
  await expect(c.locator('.pri')).toHaveCount(0);
});

test('the faceplate opens on a click, traps the focus, closes with Esc and gives the focus back; a tank is read-only', async ({
  page,
}) => {
  const c = tank(page);
  await c.click();
  const d = dialog(page);
  await expect(d).toBeVisible();
  await expect(d).toHaveAccessibleName('T-1');
  await expect(d).toContainText('Dissolved O₂');
  await expect(d).toContainText('9.1');
  await expect(d).toContainText('L 6.5'); // the limits
  await expect(d).toContainText('Read-only');
  await expect(d.getByRole('button', { name: 'Close faceplate' })).toBeFocused();
  for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
  expect(await d.evaluate((el) => el.contains(document.activeElement))).toBe(true); // the focus stays inside
  await page.keyboard.press('Shift+Tab');
  expect(await d.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(d).toHaveCount(0);
  await expect(c).toBeFocused();

  await c.press('Enter'); // the keyboard opens it too
  await expect(d).toBeVisible();
  await d.getByRole('button', { name: 'Close faceplate' }).click();
  await expect(d).toHaveCount(0);
});

test('a pump faceplate asks to confirm Start, Esc cancels the question first, and the confirmed Start goes to the flow', async ({
  page,
  request,
}) => {
  await pump(page).click();
  const d = dialog(page);
  await expect(d).toBeVisible();
  await expect(d.getByRole('button', { name: 'Stop…' })).toBeDisabled(); // it is not running
  await d.getByRole('button', { name: 'Start…' }).click();
  await expect(d.getByRole('group', { name: 'Confirm start' })).toContainText('Start P-1?');
  await expect(d.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await page.keyboard.press('Escape'); // cancels the question, the faceplate stays
  await expect(d).toBeVisible();
  await expect(d.getByRole('group', { name: 'Confirm start' })).toHaveCount(0);
  expect(await outputs(request)).toEqual([]);

  await d.getByRole('button', { name: 'Start…' }).click();
  await d.getByRole('button', { name: 'Start', exact: true }).click();
  await expect.poll(() => outputs(request)).toHaveLength(1);
  const [out] = await outputs(request);
  expect(out.payload).toEqual({ item: 'EQE/P1', action: 'start', value: true });
  expect(out.topic).toBe('eqp');
  expect(out.client).toBeTruthy();
});

// S1: each signal has its own tag, the prefix fills the empty ones. T-3 has the prefix EQE/T1 and its own tag for Temp
// (EQE/plc_t3_temp = 12.6, the prefix's EQE/T1/Temp is 14.2).
test("a signal with its own tag shows that tag's value; the others follow the prefix", async ({ page }) => {
  const c = page.locator('[data-cell="e2e_eq_mapped"] .eq');
  await expect(c.locator('.big')).toContainText('9.1'); // O2: EQE/T1/O2, from the prefix
  await expect(c.locator('.row')).toContainText('12.6'); // Temp: its own tag
  await expect(c.locator('.row')).not.toContainText('14.2');
  await expect(tank(page).locator('.row')).toContainText('14.2'); // T-1 has no own tags: unchanged
});

test('the dialog has a tag field per signal: the prefix is the placeholder, "not bound" without it, the kind changes the rows', async ({
  page,
}) => {
  await openTesseraSidebar(page);
  await page.evaluate(() => RED.editor.edit(RED.nodes.node('e2e_eq_mapped')));
  const f = (sig) => page.locator(`#dialog-form #node-input-sigtag-${sig}`);
  await expect(f('Temp')).toHaveValue('EQE/plc_t3_temp');
  await expect(f('O2')).toHaveValue('');
  await expect(f('O2')).toHaveAttribute('placeholder', 'EQE/T1/O2'); // the empty ones follow the prefix
  await expect(page.locator('#dialog-form #node-input-sighint-O2')).toHaveText('');
  await page.locator('#dialog-form #node-input-prefix').fill('');
  await expect(f('O2')).toHaveAttribute('placeholder', 'not bound');
  await expect(page.locator('#dialog-form #node-input-sighint-O2')).toHaveText('not bound');
  await expect(page.locator('#dialog-form #node-input-sighint-Temp')).toHaveText(''); // it has its own tag
  await page.locator('#dialog-form #node-input-kind').selectOption('pump');
  await expect(f('Run')).toBeVisible();
  await expect(f('O2')).toHaveCount(0);
  await f('Run').fill(' PLC/p1_run ');
  await page.locator('#dialog-form #node-input-kind').selectOption('culture-tank');
  await expect(f('Temp')).toHaveValue('EQE/plc_t3_temp'); // what was typed is kept while the dialog is open
  await page.locator('#node-dialog-ok').click();
  await expect(page.locator('#node-dialog-ok')).toHaveCount(0);
  expect(await page.evaluate(() => RED.nodes.node('e2e_eq_mapped').tags)).toEqual({ Temp: 'EQE/plc_t3_temp' });
});

// S2: a template card (blower, library symbol `fan`) and a card with the node's own signals (W-1). B-1 has the prefix
// EQE/B1; W-1 has no prefix and a tag per signal. Neither flow node is changed by the spec.
const blower = (page) => page.locator('[data-cell="e2e_eq_blower"] .eq');
const custom = (page) => page.locator('[data-cell="e2e_eq_custom"] .eq');

test('a blower template card shows its values, a spinning library symbol and the command of its Run signal', async ({
  page,
  request,
}) => {
  const c = blower(page);
  await expect(c.locator('.big')).toContainText('380'); // Pressure, the main reading
  await expect(c.locator('.big')).toContainText('mbar');
  await expect(c.locator('.state')).toHaveText('Running');
  await expect(c.locator('.row')).toContainText('55'); // Speed
  await expect(c.locator('.row')).toContainText('18'); // Current
  await expect(c).toHaveAccessibleName(/B-1, blower\. Running\. Pressure 380 mbar/);
  await expect(c.locator('.gl svg [data-part="rotor"]')).toHaveCount(1); // the fan of the library, fetched on demand
  await expect(c.locator('.gl svg.run')).toHaveCount(1);
  await c.click();
  const d = dialog(page);
  await expect(d.getByRole('button', { name: 'Start…' })).toBeDisabled(); // it is running
  await d.getByRole('button', { name: 'Stop…' }).click();
  await d.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect.poll(() => outputs(request)).toHaveLength(1);
  const [out] = await outputs(request);
  expect(out.payload).toEqual({ item: 'EQE/B1', action: 'stop', value: false });
  expect(out.topic).toBe('eqb');
});

test('a card with its own signals shows them, each on its own tag; the faceplate names them as per-signal tags', async ({
  page,
}) => {
  const c = custom(page);
  await expect(c.locator('.big')).toContainText('31.5');
  await expect(c.locator('.big')).toContainText('ppt');
  await expect(c.locator('.row')).toContainText('Aerator');
  await expect(c.locator('.row')).toContainText('On');
  await expect(c.locator('.state')).toHaveText('Normal');
  await c.click();
  await expect(dialog(page)).toContainText('per-signal tags'); // no prefix, but tags: not "no tag prefix"
  await expect(dialog(page)).toContainText('Read-only');
});

test('the dialog: the template fills the symbol and the signals table, and asks before it replaces an edit', async ({
  page,
}) => {
  await openTesseraSidebar(page);
  await page.evaluate(() => RED.editor.edit(RED.nodes.node('e2e_eq_blower')));
  const form = page.locator('#dialog-form');
  await expect(form.locator('#node-input-kind')).toHaveValue('blower');
  await expect(form.locator('#node-input-symbol-pick')).toHaveValue('fan');
  await expect(form.locator('#node-input-signal-rows tr')).toHaveCount(6); // the header and Run, Fault, Speed, Pressure, Current
  await expect(form.locator('#node-input-sigtag-Pressure')).toHaveAttribute('placeholder', 'EQE/B1/Pressure');
  await form.locator('#node-input-kind').selectOption('silo'); // nothing edited: no question
  await expect(form.locator('#node-input-symbol-pick')).toHaveValue('silo');
  await expect(form.locator('#node-input-signal-rows tr')).toHaveCount(4);
  await expect(form.locator('#node-input-sigtag-Weight')).toHaveAttribute('placeholder', 'EQE/B1/Weight');
  await form.locator('#node-input-signal-add').click();
  await expect(form.locator('#node-input-signal-rows tr')).toHaveCount(5);
  const asked = [];
  page.once('dialog', (d) => (asked.push(d.message()), d.dismiss()));
  await form.locator('#node-input-kind').selectOption('feeder'); // edited: it asks, and "no" keeps everything
  expect(asked).toHaveLength(1);
  await expect(form.locator('#node-input-kind')).toHaveValue('silo');
  await expect(form.locator('#node-input-signal-rows tr')).toHaveCount(5);
  page.once('dialog', (d) => d.accept());
  await form.locator('#node-input-kind').selectOption('feeder');
  await expect(form.locator('#node-input-symbol-pick')).toHaveValue('conveyor');
  await expect(form.locator('#node-input-signal-rows tr')).toHaveCount(5); // header + Run, Fault, Rate, Total
});

test('the dialog saves the signals of a card as its own, with their tags, and nothing for an untouched template', async ({
  page,
}) => {
  await openTesseraSidebar(page);
  await page.evaluate(() => RED.editor.edit(RED.nodes.node('e2e_eq_custom')));
  const form = page.locator('#dialog-form');
  await expect(form.locator('#node-input-signal-rows tr')).toHaveCount(3);
  await expect(form.locator('#node-input-sigtag-Salinity')).toHaveValue('EQE/plc_sal');
  await form.locator('#node-input-signal-add').click();
  const row = form.locator('#node-input-signal-rows tr').last();
  await row.locator('input').nth(0).fill('Temp');
  await row.locator('input').nth(1).fill('Temperature');
  await row.locator('input').nth(2).fill('°C');
  await form.locator('#node-input-sigtag-Temp').fill('EQE/plc_temp');
  await page.locator('#node-dialog-ok').click();
  await expect(page.locator('#node-dialog-ok')).toHaveCount(0);
  const node = await page.evaluate(() => {
    const n = RED.nodes.node('e2e_eq_custom');
    return { signals: n.signals, tags: n.tags, symbol: n.symbol };
  });
  expect(node.signals.map((s) => [s.key, s.type, s.label, s.unit])).toEqual([
    ['Salinity', 'number', 'Salinity', 'ppt'],
    ['Aerator', 'bool', 'Aerator', undefined],
    ['Temp', 'number', 'Temperature', '°C'],
  ]);
  expect(node.signals[0]).toMatchObject({ min: 0, max: 40, hi: 35, hihi: 38, dec: 1 });
  expect(node.signals[1].texts).toEqual(['Off', 'On']);
  expect(node.tags).toEqual({ Salinity: 'EQE/plc_sal', Aerator: 'EQE/plc_aer', Temp: 'EQE/plc_temp' });
  expect(node.symbol).toBe('');

  await page.evaluate(() => RED.editor.edit(RED.nodes.node('e2e_eq_blower')));
  await page.locator('#node-dialog-ok').click(); // opened and saved untouched
  await expect(page.locator('#node-dialog-ok')).toHaveCount(0);
  expect(
    await page.evaluate(() => {
      const n = RED.nodes.node('e2e_eq_blower');
      return [n.kind, n.symbol, n.signals, n.limits];
    }),
  ).toEqual(['blower', '', undefined, {}]);
});

// S3: the general templates. G-1 is a generic tank (EQE/G1: Level 62, Temp 41.5, Pressure 3.2) and K-1 a compressor
// (EQE/K1: running, 7.2 bar, 78 °C, 42 A); the culture tank T-1 keeps its O2.
const gtank = (page) => page.locator('[data-cell="e2e_eq_gtank"] .eq');
const comp = (page) => page.locator('[data-cell="e2e_eq_comp"] .eq');

test('a generic tank card shows Level as the main reading, then Temp and Pressure, and no water-treatment signals', async ({
  page,
}) => {
  const c = gtank(page);
  await expect(c.locator('.big')).toContainText('62');
  await expect(c.locator('.big')).toContainText('%');
  await expect(c.locator('.row')).toContainText('41.5');
  await expect(c.locator('.row')).toContainText('°C');
  await expect(c.locator('.row')).toContainText('3.2');
  await expect(c.locator('.row')).toContainText('bar');
  await expect(c.locator('.row')).not.toContainText('O₂');
  await expect(c.locator('.state')).toHaveText('Normal');
  await expect(c).toHaveAccessibleName(/G-1, tank\. Normal\. Level 62/);
  await c.click();
  await expect(dialog(page)).toContainText('Pressure');
  await expect(dialog(page)).toContainText('Read-only');
});

test('a compressor card shows the discharge pressure, turns the library rotor and Stop goes to the flow', async ({
  page,
  request,
}) => {
  const c = comp(page);
  await expect(c.locator('.big')).toContainText('7.2');
  await expect(c.locator('.big')).toContainText('bar');
  await expect(c.locator('.row')).toContainText('78');
  await expect(c.locator('.row')).toContainText('42');
  await expect(c.locator('.state')).toHaveText('Running');
  await expect(c).toHaveAccessibleName(/K-1, compressor\. Running\. Discharge pressure 7\.2 bar/);
  await expect(c.locator('.gl svg [data-part="rotor"]')).toHaveCount(1);
  await expect(c.locator('.gl svg.run')).toHaveCount(1);
  await c.click();
  const d = dialog(page);
  await d.getByRole('button', { name: 'Stop…' }).click();
  await d.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect.poll(() => outputs(request)).toHaveLength(1);
  const [out] = await outputs(request);
  expect(out.payload).toEqual({ item: 'EQE/K1', action: 'stop', value: false });
  expect(out.topic).toBe('eqk');
});

test('the dialog lists the templates in two groups, General first and Aquaculture after, and opens a generic tank on `tank`', async ({
  page,
}) => {
  await openTesseraSidebar(page);
  await page.evaluate(() => RED.editor.edit(RED.nodes.node('e2e_eq_gtank')));
  const form = page.locator('#dialog-form');
  await expect(form.locator('#node-input-kind')).toHaveValue('tank');
  const groups = await form
    .locator('#node-input-kind optgroup')
    .evaluateAll((gs) => gs.map((g) => [g.label, [...g.querySelectorAll('option')].map((o) => o.value)]));
  expect(groups).toEqual([
    [
      'General',
      [
        'tank',
        'pump',
        'motor',
        'valve',
        'compressor',
        'heat-exchanger',
        'conveyor',
        'agitator',
        'silo',
        'blower',
        'custom',
      ],
    ],
    ['Aquaculture', ['culture-tank', 'feeder']],
  ]);
  await expect(form.locator('#node-input-signal-rows tr')).toHaveCount(4); // the header and Level, Temp, Pressure
  await expect(form.locator('#node-input-sigtag-Pressure')).toHaveAttribute('placeholder', 'EQE/G1/Pressure');
  await expect(form.locator('#node-input-theme option[value="classic"]')).toHaveText('Tessera (colour)');
});
