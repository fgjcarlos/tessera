// #165 (T3): the Style group of the builder's Dashboard settings ▸ Appearance: font, density, corner radius and card (#385) are drafts
// that preview on the canvas (not on the builder's own panels), count as changes, undo, and Apply writes them to
// tessera-base as one undoable editor edit. Runs on the shared demo flow (tessera-base `base`, page `overview`);
// useFlow puts it back.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { deployFlows, openTesseraSidebar, useFlow, revert } = require('../helpers');

test.use({ viewport: { width: 1600, height: 1000 } });
const flow = useFlow(test, { each: true });

const WOFF2 = path.join(
  __dirname,
  '../../node_modules/@fontsource-variable/inter/files/inter-greek-ext-wght-normal.woff2',
);

async function openBuilder(editor, context, theme = 'dark') {
  const edit = editor.locator('.tessera-page[data-id="p1"]').getByRole('button', { name: 'Edit layout' });
  await expect(async () => {
    await openTesseraSidebar(editor);
    await expect(edit).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  await editor.evaluate((t) => localStorage.setItem('tessera.theme', t), theme);
  const [builder] = await Promise.all([context.waitForEvent('page'), edit.click()]);
  await expect(builder.getByText('No changes')).toBeVisible();
  await expect(builder.locator('[data-cell]').first()).toBeVisible();
  await builder.getByTitle('Dashboard settings').click();
  const settings = builder.getByRole('dialog', { name: 'Dashboard settings' });
  await settings.getByRole('tab', { name: 'Appearance' }).click();
  await expect(settings.getByRole('heading', { name: /^Style/ })).toBeVisible();
  return { builder, settings };
}
const group = (settings, name) => settings.getByRole('radiogroup', { name, exact: true });
const choose = (settings, name, option) =>
  group(settings, name).getByRole('radio', { name: option, exact: true }).click();
const enter = async (field, value) => {
  await field.fill(value);
  await field.press('Tab');
};
// what the canvas wears: a tile's radius, the page's font, a tile's padding; and what the dialog (builder chrome) wears
const look = (builder) =>
  builder.evaluate(() => {
    const cs = (e) => getComputedStyle(e);
    const tile = document.querySelector('[data-cell="s_t"] .tile');
    return {
      radius: cs(tile).borderRadius,
      pad: cs(tile).paddingLeft,
      font: cs(document.querySelector('main')).fontFamily,
      chromeFont: cs(document.querySelector('[role=dialog]')).fontFamily,
      chromeRadius: cs(document.querySelector('[role=dialog]')).borderRadius,
      gap: cs(document.querySelector('[data-region="main"]')).columnGap,
      card: { bg: cs(tile).backgroundColor, border: cs(tile).borderTopStyle, shadow: cs(tile).boxShadow },
      dialogBg: cs(document.querySelector('[role=dialog]')).backgroundColor,
    };
  });
const undo = (builder) => builder.getByTitle('Undo (Ctrl+Z)');

test('Serif + Compact + None: the canvas previews them (not the builder panels), they count, undo and Apply work', async ({
  page: editor,
  context,
}) => {
  const { builder, settings } = await openBuilder(editor, context);
  const before = await look(builder);
  expect(before.radius).toBe('14px');
  expect(before.font).toMatch(/^"?Inter Variable/);
  // the chart's axes draw with the dashboard font: record what the canvas is given
  await builder.evaluate(() => {
    window.__fonts = [];
    const d = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'font');
    Object.defineProperty(CanvasRenderingContext2D.prototype, 'font', {
      ...d,
      set(v) {
        window.__fonts.push(v);
        d.set.call(this, v);
      },
    });
  });

  await expect(group(settings, 'Font').getByRole('radio', { name: 'System' })).toHaveAttribute('aria-checked', 'true');
  await choose(settings, 'Font', 'Serif');
  await choose(settings, 'Density', 'Compact');
  await choose(settings, 'Corner radius', 'None');
  await choose(settings, 'Card', 'None');
  await choose(settings, 'Gap', 'None');

  await expect.poll(async () => (await look(builder)).radius).toBe('0px');
  const after = await look(builder);
  // Card None: the tile is transparent, with no border and no shadow; the builder's own dialog is untouched
  expect(before.card.border).toBe('solid');
  expect(after.card).toEqual({ bg: 'rgba(0, 0, 0, 0)', border: 'none', shadow: 'rgba(0, 0, 0, 0) 0px 0px 0px 0px' });
  expect(after.dialogBg).toBe(before.dialogBg);
  expect(before.gap).toBe('16px');
  expect(after.gap).toBe('0px'); // Gap None (#385): the canvas board has no gap
  expect(after.font).toMatch(/^Charter/);
  expect(parseFloat(after.pad)).toBeLessThan(parseFloat(before.pad));
  // the builder's own panels are untouched
  expect(after.chromeFont).toBe(before.chromeFont);
  expect(after.chromeRadius).toBe(before.chromeRadius);
  if (process.env.E2E_SHOTS) await builder.screenshot({ path: `${process.env.E2E_SHOTS}/style-canvas.png` });
  // the chart axes were redrawn with the font
  await expect.poll(() => builder.evaluate(() => window.__fonts.some((f) => /^11px Charter/.test(f)))).toBe(true);
  // the sample and its caption follow the draft
  await expect(settings.locator('[data-style-caption]')).toHaveText('Serif · Compact · No corners · No cards · No gap');
  await expect(settings.locator('[data-style-sample] .s-tile').first()).toHaveCSS('border-radius', '0px');
  await expect(settings.locator('[data-style-sample] .s-tile').first()).toHaveCSS('border-top-style', 'none');
  await expect(settings.locator('[data-style-sample] .s-tile').first()).toHaveCSS(
    'background-color',
    'rgba(0, 0, 0, 0)',
  );
  // changes: a dot per control, the tab's badge, the toolbar
  for (const f of ['font', 'density', 'radius', 'card', 'gap'])
    await expect(settings.locator(`[data-changed="${f}"]`)).toHaveCount(1);
  await expect(settings.getByRole('tab', { name: /Appearance/ }).locator('.badge')).toHaveText('5');
  await expect(builder.getByText('1 changed')).toBeVisible();
  await expect(group(settings, 'Density')).toHaveAccessibleDescription(
    /Tighter paddings.*Changed since the last apply/,
  );

  // undo, one control at a time
  await undo(builder).click();
  await expect.poll(async () => (await look(builder)).gap).toBe('16px');
  await undo(builder).click();
  await expect.poll(async () => (await look(builder)).card.border).toBe('solid');
  await undo(builder).click();
  await expect.poll(async () => (await look(builder)).radius).toBe('14px');
  await undo(builder).click();
  await undo(builder).click();
  await expect(builder.getByText('No changes')).toBeVisible();
  expect(await look(builder)).toEqual(before);
  await expect(settings.locator('[data-changed]')).toHaveCount(0);
  await expect(builder.locator('#style-preview')).toHaveCount(0);

  // Apply: the node holds the values, as one undoable editor edit
  await choose(settings, 'Font', 'Serif');
  await choose(settings, 'Density', 'Compact');
  await choose(settings, 'Corner radius', 'None');
  await choose(settings, 'Card', 'Flat');
  await choose(settings, 'Gap', 'Tight');
  await builder.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(builder.getByText('Applied to Node-RED')).toBeVisible();
  await expect(builder.getByText('No changes')).toBeVisible();
  const node = () => editor.evaluate(() => RED.nodes.node('base'));
  expect(await node()).toMatchObject({ font: 'serif', density: 'compact', radius: 'none', card: 'flat', gap: 'tight' });
  expect(await editor.evaluate(() => RED.nodes.dirty())).toBe(true);
  await expect(group(settings, 'Font').getByRole('radio', { name: 'Serif' })).toHaveAttribute('aria-checked', 'true');
  await editor.evaluate(() => RED.history.pop());
  const back = await node();
  expect([back.font, back.density, back.radius, back.card, back.gap].map((v) => v || '')).toEqual(['', '', '', '', '']);
});

test('the chips show each font in its own stack; Normal radius and density are the way back', async ({
  page: editor,
  context,
}) => {
  const { builder, settings } = await openBuilder(editor, context);
  const stack = (name) =>
    group(settings, 'Font')
      .getByRole('radio', { name, exact: true })
      .evaluate((e) => getComputedStyle(e).fontFamily);
  expect(await stack('Serif')).toMatch(/^Charter/);
  expect(await stack('Monospace')).toMatch(/^ui-monospace/);
  expect(await stack('Humanist')).toMatch(/^Seravek/);
  expect(await stack('Geometric')).toMatch(/^Avenir/);
  expect(await stack('System')).toMatch(/^"?Inter Variable/);
  await expect(settings.getByText('Tighter paddings, gaps and heights. Normal is today’s look.')).toBeVisible();
  await expect(settings.getByText('Dashboard only, not this editor. Normal is today’s look.')).toBeVisible();

  await choose(settings, 'Corner radius', 'Large');
  await expect.poll(async () => (await look(builder)).radius).toBe('21.7px');
  await choose(settings, 'Corner radius', 'Normal');
  await expect.poll(async () => (await look(builder)).radius).toBe('14px');
  await expect(builder.getByText('No changes')).toBeVisible(); // back to the baseline: nothing to apply
  await expect(builder.locator('#style-preview')).toHaveCount(0); // the default and unchanged adds no sheet

  // Card: Flat keeps the surface, Outlined is the way back
  await expect(group(settings, 'Card').getByRole('radio', { name: 'Outlined' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await choose(settings, 'Card', 'Flat');
  await expect.poll(async () => (await look(builder)).card.border).toBe('none');
  expect((await look(builder)).card.bg).not.toBe('rgba(0, 0, 0, 0)');
  await choose(settings, 'Card', 'Outlined');
  await expect.poll(async () => (await look(builder)).card.border).toBe('solid');
  await expect(builder.getByText('No changes')).toBeVisible();
  await expect(builder.locator('#style-preview')).toHaveCount(0);
});

test('a selected widget keeps its outline on a card with no border or fill (#385)', async ({
  page: editor,
  context,
}) => {
  const { builder, settings } = await openBuilder(editor, context);
  await choose(settings, 'Card', 'None');
  await expect.poll(async () => (await look(builder)).card.border).toBe('none');
  await builder.locator('[data-cell="s_t"]').click();
  const outline = builder.locator('[data-cell="s_t"] .edit-overlay.selected');
  await expect(outline).toHaveCSS('outline-style', 'solid');
  await expect(outline).toHaveCSS('outline-width', '2px');
});

test('a custom font: invalid files are "Not applied" and never previewed; a valid one loads from Node-RED and applies', async ({
  page: editor,
  context,
}) => {
  const { builder, settings } = await openBuilder(editor, context);
  await builder.route('**/fonts/plant.woff2', (route) =>
    route.fulfill({ body: fs.readFileSync(WOFF2), contentType: 'font/woff2' }),
  );
  await expect(settings.getByLabel('Font file', { exact: true })).toHaveCount(0); // only for Custom
  await choose(settings, 'Font', 'Custom (woff2)');
  const family = settings.getByLabel('Family name', { exact: true });
  const file = settings.getByLabel('Font file', { exact: true });
  await expect(settings.getByRole('status')).toContainText('Both are needed');
  await expect(builder.locator('#style-preview')).toHaveCount(0); // incomplete: the dashboard keeps its font
  expect((await look(builder)).font).toMatch(/^"?Inter Variable/);

  await enter(family, 'Plant Sans');
  for (const bad of [
    'https://evil.example/plant.woff2',
    '//evil.example/plant.woff2',
    '/fonts/plant.ttf',
    '/a b.woff2',
  ]) {
    await enter(file, bad);
    await expect(settings.getByRole('alert')).toHaveText(
      'Not applied. Use a path that starts with /, such as /fonts/plant.woff2 served by Node-RED',
    );
    await expect(file).toHaveAttribute('aria-invalid', 'true');
    await expect(file).toHaveValue(bad); // the typed text stays, flagged
    await expect(builder.locator('#style-preview')).toHaveCount(0); // never previewed
  }
  expect(
    await builder.evaluate(() =>
      [...document.styleSheets].some((s) => [...s.cssRules].some((r) => /evil/.test(r.cssText))),
    ),
  ).toBe(false);
  await enter(family, 'Bad"Name');
  await expect(settings.locator('#style-err-fontFamily')).toContainText('Not applied. Use 1 to 60 letters');
  await expect(family).toHaveAttribute('aria-invalid', 'true');

  await enter(family, 'Plant Sans');
  await enter(file, '/fonts/plant.woff2');
  await expect(settings.getByRole('alert')).toHaveCount(0);
  await expect
    .poll(() => builder.locator('#style-preview').evaluate((e) => e.textContent))
    .toContain('@font-face{font-family:"Plant Sans";src:url("/fonts/plant.woff2") format("woff2")');
  await expect.poll(async () => (await look(builder)).font).toMatch(/^"Plant Sans"/);
  await expect
    .poll(() =>
      builder.evaluate(() => [...document.fonts].some((f) => f.family.includes('Plant Sans') && f.status === 'loaded')),
    )
    .toBe(true);
  await expect(settings.locator('[data-style-caption]')).toHaveText(
    'Custom (Plant Sans) · Normal · Normal corners · Outlined cards · Normal gap',
  );
  for (const f of ['font', 'fontFamily', 'fontUrl'])
    await expect(settings.locator(`[data-changed="${f}"]`)).toHaveCount(1);
  await expect(settings.getByRole('tab', { name: /Appearance/ }).locator('.badge')).toHaveText('3');

  await builder.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(builder.getByText('Applied to Node-RED')).toBeVisible();
  expect(await editor.evaluate(() => RED.nodes.node('base'))).toMatchObject({
    font: 'custom',
    fontFamily: 'Plant Sans',
    fontUrl: '/fonts/plant.woff2',
  });

  // another choice hides the fields and drops their messages; the typed values stay in the draft
  await choose(settings, 'Font', 'Monospace');
  await expect(file).toHaveCount(0);
  await revert(builder);
  await expect(builder.getByText('No changes')).toBeVisible();
  await expect(file).toHaveValue('/fonts/plant.woff2');
});

for (const theme of ['dark', 'light']) {
  test(`${theme}: the Style group and its sample read well (AA text, sample pinned)`, async ({
    page: editor,
    context,
  }) => {
    const { builder, settings } = await openBuilder(editor, context, theme);
    await expect(builder.locator('html')).toHaveAttribute('data-theme', theme);
    await choose(settings, 'Font', 'Custom (woff2)');
    await enter(settings.getByLabel('Font file', { exact: true }), 'https://x.io/p.woff2'); // the error shows too
    await choose(settings, 'Corner radius', 'Large');
    await choose(settings, 'Density', 'Compact');
    if (process.env.E2E_SHOTS) await settings.screenshot({ path: `${process.env.E2E_SHOTS}/style-panel-${theme}.png` });
    // the sample stays visible while the panel scrolls
    const panel = settings.getByRole('tabpanel', { name: 'Appearance' });
    await panel.evaluate((p) => (p.scrollTop = 0));
    await expect(settings.locator('[data-style-sample]')).toBeInViewport();
    const ratio = (a, b) => {
      const lum = (c) => {
        const [r, g, bl] = c
          .match(/[\d.]+/g)
          .slice(0, 3)
          .map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
      };
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    for (const el of [
      settings.getByLabel('Font file', { exact: true }),
      group(settings, 'Density').getByRole('radio', { name: 'Compact' }),
      settings.locator('[data-style-caption]'),
    ]) {
      const [fg, bg] = await el.evaluate((e) => {
        let b = e;
        while (b && getComputedStyle(b).backgroundColor.match(/, 0\)$|^rgba\(0, 0, 0, 0\)$/)) b = b.parentElement;
        return [getComputedStyle(e).color, getComputedStyle(b ?? document.body).backgroundColor];
      });
      expect(ratio(fg, bg), `${theme} text`).toBeGreaterThanOrEqual(4.5);
    }
  });
}

test('a deployed font changes the dashboard only: the builder panels keep the default stack', async ({
  page: editor,
  context,
  request,
}) => {
  await deployFlows(
    request,
    flow.original().map((n) => (n.id === 'base' ? { ...n, font: 'serif' } : n)),
  );
  const { builder, settings } = await openBuilder(editor, context);
  const fonts = await builder.evaluate(() => {
    const f = (s) => getComputedStyle(document.querySelector(s)).fontFamily;
    return {
      token: getComputedStyle(document.documentElement).getPropertyValue('--font-sans').trim(),
      canvas: f('main'),
      palette: f('aside[aria-label="Components"]'),
      inspector: f('aside[aria-label="Properties"]'),
      toolbar: f('[role=toolbar]'),
      dialog: f('[role=dialog]'),
    };
  });
  expect(fonts.token).toMatch(/^Charter/); // brand.css reached the document
  expect(fonts.canvas).toMatch(/^Charter/);
  for (const k of ['palette', 'inspector', 'toolbar', 'dialog']) expect(fonts[k], k).toMatch(/^"?Inter Variable/);
  await expect(group(settings, 'Font').getByRole('radio', { name: 'Serif' })).toHaveAttribute('aria-checked', 'true');
});
