// #93 (T2): branding from the builder's dashboard settings (Dashboard settings ▸ Appearance, Advanced). Drafts preview on the canvas, Apply writes them
// to tessera-base as an undoable editor edit, Apply & deploy restyles the dashboard. Runs on the shared demo flow
// (tessera-base `base`, page `overview`); useFlow puts it back.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, deployFlows, flows, useFlow } = require('../helpers');
const brand = require('../../nodes/lib/brand');

test.use({ viewport: { width: 1600, height: 1000 } });
const { original } = useFlow(test, { each: true });
// the demo flow with `cfg` merged into its tessera-base (as if typed in the node's dialog)
const withBase = (request, cfg) =>
  deployFlows(
    request,
    original().map((n) => (n.type === 'tessera-base' ? { ...n, ...cfg } : n)),
  );

const HEX = '#e11d48'; // saturated: the ramp lightens it on dark and darkens it on light
const token = (page, name) =>
  page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
const base = async (request) => (await flows(request)).find((n) => n.type === 'tessera-base');

async function openBuilder(editor, context, theme = 'dark') {
  const edit = editor.locator('.tessera-page[data-id="p1"]').getByRole('button', { name: 'Edit layout' });
  // Right after a redeploy over HTTP the editor (Node-RED 4 especially) may load the flows before
  // it has the new ones, and the sidebar has no page row: load the editor again until it does.
  await expect(async () => {
    await openTesseraSidebar(editor);
    await expect(edit).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  await editor.evaluate((t) => localStorage.setItem('tessera.theme', t), theme); // same origin: the builder reads it
  const [builder] = await Promise.all([context.waitForEvent('page'), edit.click()]);
  await expect(builder.getByText('No changes')).toBeVisible();
  await expect(builder.locator('[data-cell]').first()).toBeVisible();
  await builder.getByTitle('Dashboard settings').click();
  const settings = builder.getByRole('dialog', { name: 'Dashboard settings' });
  await showTab(settings, 'Appearance');
  await expect(settings.getByRole('heading', { name: /^Branding/ })).toBeVisible();
  return { builder, settings };
}
// the dialog shows one tab at a time (#166): accent, title and logos are in Appearance, the custom CSS in Advanced
const showTab = (settings, name) => settings.getByRole('tab', { name }).click();
const fields = (settings) => ({
  hex: settings.getByLabel('Accent colour', { exact: true }),
  picker: settings.getByLabel('Pick an accent colour'),
  title: settings.getByLabel('Title', { exact: true }),
  shortName: settings.getByLabel('Short name', { exact: true }),
  logo: settings.getByLabel('Logo', { exact: true }),
  logoDark: settings.getByLabel('Logo for dark theme', { exact: true }),
  css: settings.getByRole('textbox', { name: /Custom CSS/ }),
});
// a text field takes its value on change (blur)
const enter = async (field, value) => {
  await field.fill(value);
  await field.press('Tab');
};
const undo = (builder) => builder.getByTitle('Undo (Ctrl+Z)');

test('accent: presets and any hex are drafts that preview on the canvas, undo and revert give "No changes"', async ({
  page: editor,
  context,
}) => {
  const { builder, settings } = await openBuilder(editor, context);
  const f = fields(settings);
  const html = builder.locator('html');
  await expect(html).toHaveAttribute('data-accent', 'teal');
  await expect(f.hex).toHaveValue('teal');

  await settings.getByRole('button', { name: 'Blue accent' }).click();
  await expect(html).toHaveAttribute('data-accent', 'blue');
  await expect(settings.getByRole('button', { name: 'Blue accent' })).toHaveAttribute('aria-pressed', 'true');
  await expect(builder.getByText('1 changed')).toBeVisible();
  await undo(builder).click();
  await expect(html).toHaveAttribute('data-accent', 'teal');
  await expect(builder.getByText('No changes')).toBeVisible();

  // any colour: typed (#abc is expanded) …
  await enter(f.hex, '#E1D');
  await expect(f.hex).toHaveValue('#ee11dd');
  await expect(html).toHaveAttribute('data-accent', '#ee11dd');
  // … or picked; the canvas wears the same ramp the runtime serves for it (dark theme here)
  await f.picker.fill(HEX);
  await expect(html).toHaveAttribute('data-accent', HEX);
  await expect(f.hex).toHaveValue(HEX);
  const ramp = brand.accentRamp(HEX).dark;
  await expect.poll(() => token(builder, '--accent')).toBe(ramp.accent);
  expect(await token(builder, '--accent-fg')).toBe(ramp.fg);
  expect(await token(builder, '--accent-soft')).toBe(ramp.soft);
  await expect(builder.getByText('1 changed')).toBeVisible();

  // what the runtime would drop is refused, says why, and keeps the draft
  await enter(f.hex, 'red');
  await expect(settings.getByRole('alert')).toContainText('#1a73e8');
  await expect(f.hex).toHaveAttribute('aria-invalid', 'true');
  await expect(settings.getByRole('alert')).toContainText('Not applied'); // the typed text stays to be fixed, flagged as not applied
  await expect(f.hex).toHaveValue('red');
  await expect(builder.getByText('1 changed')).toBeVisible();
  await expect(html).toHaveAttribute('data-accent', HEX);
  await settings.getByRole('button', { name: 'Violet accent' }).click();
  await expect(settings.getByRole('alert')).toHaveCount(0);
  await expect(html).toHaveAttribute('data-accent', 'violet');
  await expect.poll(() => builder.locator('#brand-preview').count()).toBe(0); // a preset needs no preview sheet

  // undo twice: the hex, then nothing (the pick and the preset were separate steps)
  await undo(builder).click();
  await expect(html).toHaveAttribute('data-accent', HEX);
  await builder.getByTitle('Redo (Ctrl+Shift+Z)').click();
  await expect(html).toHaveAttribute('data-accent', 'violet');
  await builder.getByTitle('Revert unapplied changes').click();
  await expect(html).toHaveAttribute('data-accent', 'teal');
  await expect(builder.getByText('No changes')).toBeVisible();
  await expect(f.hex).toHaveValue('teal');
  await expect(builder.getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
});

test('title, short name and logos: previewed, validated, and "No changes" once reverted by hand', async ({
  page: editor,
  context,
}) => {
  const { builder, settings } = await openBuilder(editor, context);
  const f = fields(settings);

  await enter(f.title, 'Plant One');
  await expect(builder).toHaveTitle(/Edit · .*Plant One/);
  await expect(builder.getByText('1 changed')).toBeVisible();

  await enter(f.logo, 'javascript:alert(1)');
  await expect(settings.getByRole('alert')).toContainText('http(s)');
  await expect(builder.locator('aside img')).toHaveCount(0);
  await enter(f.logo, 'icons/house.svg');
  await expect(settings.getByRole('alert')).toHaveCount(0);
  const logo = builder.locator('aside img').first();
  await expect(logo).toHaveAttribute('src', 'icons/house.svg');
  await expect(logo).toHaveAttribute('alt', 'Plant One');
  await expect.poll(() => logo.evaluate((i) => i.naturalWidth)).toBeGreaterThan(0);
  await enter(f.logoDark, 'icons/moon.svg'); // the builder is in the dark theme
  await expect(logo).toHaveAttribute('src', 'icons/moon.svg');
  await enter(f.shortName, 'x'.repeat(31));
  await expect(settings.getByRole('alert')).toContainText('30');
  await enter(f.shortName, 'P1');
  await showTab(settings, 'Advanced');
  await enter(f.css, '.tile { border-radius: 3px; }');
  await expect(builder.getByText('1 changed')).toBeVisible(); // one app node, however many fields

  // put every field back by hand: what the node has again, so nothing to apply
  await enter(f.css, '');
  await showTab(settings, 'Appearance');
  for (const [field, value] of [
    [f.title, 'Tessera demo'],
    [f.logo, ''],
    [f.logoDark, ''],
    [f.shortName, ''],
  ])
    await enter(field, value);
  await expect(builder.getByText('No changes')).toBeVisible();
  await expect(builder.locator('aside img')).toHaveCount(0);
  await expect(builder).toHaveTitle(/Edit · .*Tessera demo/);
});

test('Apply writes the branding to tessera-base as one undoable editor edit (a hex accent is kept)', async ({
  page: editor,
  context,
  request,
}) => {
  const { builder, settings } = await openBuilder(editor, context);
  const f = fields(settings);
  const before = await base(request);
  await f.picker.fill(HEX);
  await enter(f.title, '  Plant One ');
  await enter(f.logo, 'icons/house.svg');
  await enter(f.logoDark, 'https://example.com/dark.svg');
  await enter(f.shortName, 'P1');
  await showTab(settings, 'Advanced');
  await enter(f.css, '.tile { border-radius: 3px; }');
  await builder.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(builder.getByText('Applied to Node-RED')).toBeVisible();
  await expect(builder.getByText('No changes')).toBeVisible();

  const node = () => editor.evaluate(() => RED.nodes.node('base'));
  expect(await node()).toMatchObject({
    accent: HEX,
    title: 'Plant One',
    logo: 'icons/house.svg',
    logoDark: 'https://example.com/dark.svg',
    shortName: 'P1',
    css: '.tile { border-radius: 3px; }',
  });
  expect(await editor.evaluate(() => RED.nodes.dirty())).toBe(true);
  expect((await base(request)).accent).toBe(before.accent); // not deployed yet

  // the editor's own undo puts it all back (one history step), and the builder can start over from it
  await editor.evaluate(() => RED.history.pop());
  expect(await node()).toMatchObject({ accent: before.accent, title: before.title });
  const back = await node();
  expect([back.logo, back.logoDark, back.shortName, back.css].map((v) => v || '')).toEqual(['', '', '', '']);
});

test('Apply & deploy restyles the dashboard: ramp, logo, title; the builder keeps what it applied', async ({
  page: editor,
  context,
  request,
}) => {
  const { builder, settings } = await openBuilder(editor, context);
  const f = fields(settings);
  await f.picker.fill(HEX);
  await enter(f.title, 'Plant One');
  await enter(f.logo, 'icons/house.svg');
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();
  await expect.poll(async () => (await base(request)).accent, { timeout: 15_000 }).toBe(HEX);
  expect(await base(request)).toMatchObject({ title: 'Plant One', logo: 'icons/house.svg' });

  for (const theme of ['dark', 'light']) {
    const page = await context.browser().newPage();
    await page.addInitScript((t) => localStorage.setItem('tessera.theme', t), theme);
    await page.goto('/tessera/#/overview');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect.poll(() => token(page, '--accent')).toBe(brand.accentRamp(HEX)[theme].accent);
    expect(await token(page, '--accent-soft')).toBe(brand.accentRamp(HEX)[theme].soft);
    await expect(page.locator('aside img').first()).toHaveAttribute('src', 'icons/house.svg');
    await expect(page).toHaveTitle(/Plant One$/);
    await page.close();
  }

  // the builder still shows it, and is clean
  await expect(builder.locator('html')).toHaveAttribute('data-accent', HEX);
  await expect(builder.getByText('No changes')).toBeVisible();
  await expect(fields(settings).hex).toHaveValue(HEX);
});

test('the fields are readable (AA) in the dark and the light theme, with the draft accent', async ({
  page: editor,
  context,
}) => {
  const ratio = (a, b) => {
    const lum = (c) => {
      const [r, g, b] = c
        .match(/[\d.]+/g)
        .slice(0, 3)
        .map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  for (const theme of ['dark', 'light']) {
    const { builder, settings } = await openBuilder(editor, context, theme);
    await expect(builder.locator('html')).toHaveAttribute('data-theme', theme);
    const f = fields(settings);
    await f.picker.fill(HEX);
    await enter(f.logo, 'nope:bad'); // the error text shows too
    await expect(settings.getByRole('alert')).toBeVisible();
    if (process.env.E2E_SHOTS)
      await settings.screenshot({ path: `${process.env.E2E_SHOTS}/branding-panel-${theme}.png` });
    for (const field of [f.title, f.hex, f.css]) {
      if (field === f.css) await showTab(settings, 'Advanced'); // hidden panels are not in the accessibility tree
      const [fg, bg] = await field.evaluate((e) => [getComputedStyle(e).color, getComputedStyle(e).backgroundColor]);
      expect(ratio(fg, bg), `${theme} field text`).toBeGreaterThanOrEqual(4.5);
    }
    await builder.close();
  }
});

test('a hand-typed accent in the dialog (#abc, padded) previews as the runtime serves it', async ({
  page: editor,
  context,
  request,
}) => {
  for (const typed of ['#abc', ' #ABC ']) {
    await withBase(request, { accent: typed });
    const { builder, settings } = await openBuilder(editor, context);
    const f = fields(settings);
    await expect(f.hex).toHaveValue('#aabbcc');
    await expect(f.picker).toHaveValue('#aabbcc');
    await expect(builder.locator('html')).toHaveAttribute('data-accent', '#aabbcc');
    await expect(builder.getByText('No changes')).toBeVisible();
    const ramp = brand.accentRamp('#aabbcc').dark; // what the dashboard itself wears (the server cleans the accent)
    await expect.poll(() => token(builder, '--accent')).toBe(ramp.accent);
    expect(await token(builder, '--accent-fg')).toBe(ramp.fg);
    await builder.close();
  }
});

test('a logo draft is previewed, and Revert shows the node’s logo again (or none)', async ({
  page: editor,
  context,
  request,
}) => {
  // none: preview one, revert, none
  let { builder, settings } = await openBuilder(editor, context);
  let f = fields(settings);
  await enter(f.logo, 'icons/house.svg');
  await expect(builder.locator('aside img').first()).toHaveAttribute('src', 'icons/house.svg');
  await builder.getByTitle('Revert unapplied changes').click();
  await expect(builder.getByText('No changes')).toBeVisible();
  await expect(builder.locator('aside img')).toHaveCount(0);
  await expect(f.logo).toHaveValue('');
  await builder.close();

  // the node has one: preview another, revert, the node's
  await withBase(request, { logo: 'icons/house.svg' });
  ({ builder, settings } = await openBuilder(editor, context));
  f = fields(settings);
  const img = builder.locator('aside img').first();
  await expect(img).toHaveAttribute('src', 'icons/house.svg');
  await enter(f.logo, 'icons/moon.svg');
  await expect(img).toHaveAttribute('src', 'icons/moon.svg');
  await builder.getByTitle('Revert unapplied changes').click();
  await expect(img).toHaveAttribute('src', 'icons/house.svg');
  await expect(builder.getByText('No changes')).toBeVisible();
  await enter(f.logo, 'icons/moon.svg');
  await undo(builder).click();
  await expect(img).toHaveAttribute('src', 'icons/house.svg');
});
