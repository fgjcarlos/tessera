// #166: the builder's "Dashboard settings" dialog: WAI-ARIA tabs (Layout / Navigation / Appearance / Advanced), a count
// per tab and a dot per changed field (both from the draft against the baseline, like the toolbar's "N changes"),
// scope labels, and the Inspector's link to it. Runs on the shared demo flow (tessera-base `base`: sidebar, dark,
// teal; page `overview`, `sidebar-right`); useFlow puts it back.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, useFlow, revert } = require('../helpers');

test.use({ viewport: { width: 1600, height: 1000 } });
useFlow(test, { each: true });

async function openBuilder(editor, context, theme = 'dark') {
  await openTesseraSidebar(editor);
  await editor.evaluate((t) => localStorage.setItem('tessera.theme', t), theme);
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator('.tessera-page[data-id="p1"]').getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  await expect(builder.getByText('No changes')).toBeVisible();
  await expect(builder.locator('[data-cell]').first()).toBeVisible();
  return builder;
}
const dialog = (builder) => builder.getByRole('dialog', { name: 'Dashboard settings' });
const tab = (builder, name) => dialog(builder).getByRole('tab', { name });
const dot = (builder, field) => dialog(builder).locator(`[data-changed="${field}"]`);
async function openSettings(builder) {
  await builder.getByTitle('Dashboard settings').click();
  await expect(dialog(builder)).toBeVisible();
}

test('the toolbar button is "Dashboard settings"; the dialog has four tabs, Layout first', async ({
  page: editor,
  context,
}) => {
  const builder = await openBuilder(editor, context);
  await expect(builder.getByTitle('Page layout')).toHaveCount(0); // the old name
  await openSettings(builder);
  await expect(dialog(builder).getByRole('heading', { name: 'Dashboard settings', level: 2 })).toBeVisible();
  await expect(dialog(builder).getByRole('tab')).toHaveText(['Layout', 'Navigation', 'Appearance', 'Advanced']);
  await expect(tab(builder, 'Layout')).toHaveAttribute('aria-selected', 'true');
  // the panel is the tab's: labelled by it, the others hidden
  const panel = dialog(builder).getByRole('tabpanel', { name: 'Layout' });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('group', { name: 'Grid preset' })).toBeVisible();
  await expect(dialog(builder).getByRole('tabpanel')).toHaveCount(1); // hidden panels are not exposed
});

test('keyboard: one Tab stop, ←/→ wrap, Home/End, then Tab enters the panel; Esc closes and gives the focus back', async ({
  page: editor,
  context,
}) => {
  const builder = await openBuilder(editor, context);
  await openSettings(builder);
  // roving tabindex: only the selected tab is in the Tab order
  await expect(dialog(builder).locator('[role=tab][tabindex="0"]')).toHaveCount(1);
  await expect(dialog(builder).locator('[role=tab][tabindex="-1"]')).toHaveCount(3);
  await expect(tab(builder, 'Layout')).toBeFocused();

  await builder.keyboard.press('ArrowRight');
  await expect(tab(builder, 'Navigation')).toBeFocused();
  await expect(tab(builder, 'Navigation')).toHaveAttribute('aria-selected', 'true');
  await expect(dialog(builder).getByRole('tabpanel', { name: 'Navigation' })).toBeVisible();
  await builder.keyboard.press('End');
  await expect(tab(builder, 'Advanced')).toBeFocused();
  await builder.keyboard.press('ArrowRight'); // wraps
  await expect(tab(builder, 'Layout')).toBeFocused();
  await builder.keyboard.press('ArrowLeft'); // wraps back
  await expect(tab(builder, 'Advanced')).toBeFocused();
  await builder.keyboard.press('Home');
  await expect(tab(builder, 'Layout')).toBeFocused();
  await expect(dialog(builder).locator('[role=tab][tabindex="0"]')).toHaveCount(1);

  // the arrows moved between tabs only: nothing was drafted (they are the toolbar's nudge keys too)
  await expect(builder.getByText('No changes')).toBeVisible();

  // Tab leaves the list for the panel (not through the other three tabs)
  await builder.keyboard.press('Tab');
  await expect(dialog(builder).getByRole('tabpanel', { name: 'Layout' }).locator(':focus')).toHaveCount(1);

  await builder.keyboard.press('Escape');
  await expect(dialog(builder)).toHaveCount(0);
  await expect(builder.getByTitle('Dashboard settings')).toBeFocused();
});

test('the focused tab shows a ring in the dark and the light theme', async ({ page: editor, context }) => {
  for (const theme of ['dark', 'light']) {
    const builder = await openBuilder(editor, context, theme);
    await expect(builder.locator('html')).toHaveAttribute('data-theme', theme);
    await openSettings(builder);
    await builder.keyboard.press('ArrowRight'); // focus moved by the keyboard: :focus-visible
    if (process.env.E2E_SHOTS) {
      await tab(builder, 'Layout').click();
      await dialog(builder)
        .getByRole('checkbox', { name: /Fit to screen/ })
        .check();
      await dialog(builder).screenshot({ path: `${process.env.E2E_SHOTS}/settings-layout-${theme}.png` });
      await tab(builder, 'Appearance').click();
      await dialog(builder).screenshot({ path: `${process.env.E2E_SHOTS}/settings-appearance-${theme}.png` });
      await tab(builder, 'Advanced').click();
      await dialog(builder).screenshot({ path: `${process.env.E2E_SHOTS}/settings-advanced-${theme}.png` });
      await tab(builder, 'Navigation').click();
      await builder.keyboard.press('ArrowRight');
      await builder.keyboard.press('ArrowLeft');
      await dialog(builder).screenshot({ path: `${process.env.E2E_SHOTS}/settings-navigation-${theme}.png` });
      await tab(builder, 'Layout').click();
      await builder.keyboard.press('ArrowRight');
    }
    const ring = await tab(builder, 'Navigation').evaluate((e) => {
      const cs = getComputedStyle(e);
      return [
        cs.outlineStyle,
        cs.outlineWidth,
        cs.outlineColor,
        getComputedStyle(document.documentElement).getPropertyValue('--accent'),
      ];
    });
    expect(ring.slice(0, 2), theme).toEqual(['solid', '2px']);
    expect(ring[2], theme).not.toBe('rgba(0, 0, 0, 0)');
    await builder.close();
  }
});

test('the dialog keeps its height when the tab changes', async ({ page: editor, context }) => {
  const builder = await openBuilder(editor, context);
  await openSettings(builder);
  const height = async () => Math.round((await dialog(builder).boundingBox()).height);
  const first = await height();
  for (const name of ['Navigation', 'Appearance', 'Advanced', 'Layout']) {
    await tab(builder, name).click();
    expect(await height(), name).toBe(first);
  }
});

test('a draft shows a count on its tab and a dot on its field; undo and Revert take them away again', async ({
  page: editor,
  context,
}) => {
  const builder = await openBuilder(editor, context);
  await openSettings(builder);
  const badge = (name) => tab(builder, name).locator('.badge');
  for (const name of ['Layout', 'Navigation', 'Appearance', 'Advanced']) await expect(badge(name)).toHaveCount(0);
  await expect(dialog(builder).locator('[data-changed]')).toHaveCount(0);

  // Navigation: the style (an app setting) …
  await tab(builder, 'Navigation').click();
  await dialog(builder)
    .getByRole('group', { name: 'Navigation style' })
    .getByRole('button', { name: /Top bar/ })
    .click();
  await expect(badge('Navigation')).toHaveText('1');
  await expect(badge('Navigation')).toHaveAttribute('aria-label', '1 change');
  await expect(dot(builder, 'nav')).toBeVisible();
  await expect(dot(builder, 'kioskDefault')).toHaveCount(0);
  // … and Kiosk by default: two fields, two changes
  await dialog(builder)
    .getByRole('checkbox', { name: /Kiosk by default/ })
    .check();
  await expect(badge('Navigation')).toHaveText('2');
  await expect(badge('Navigation')).toHaveAttribute('aria-label', '2 changes');
  await expect(dot(builder, 'kioskDefault')).toBeVisible();

  // Layout: this page's "Fit to screen" and the tablet columns; the other tabs stay clean
  await tab(builder, 'Layout').click();
  await dialog(builder)
    .getByRole('checkbox', { name: /Fit to screen/ })
    .check();
  await dialog(builder).getByLabel('Tablet columns').selectOption('8');
  await expect(badge('Layout')).toHaveText('2');
  await expect(dot(builder, 'fit')).toBeVisible();
  await expect(dot(builder, 'tabletCols')).toBeVisible();
  await expect(dot(builder, 'phoneCols')).toHaveCount(0);

  // the grid preset moves two numbers (columns and row height) but is one field
  await dialog(builder).getByRole('button', { name: /Fine/ }).click();
  await expect(badge('Layout')).toHaveText('3');
  await expect(dot(builder, 'grid')).toBeVisible();

  // Appearance: theme, accent, a branding field; Advanced: the CSS
  await tab(builder, 'Appearance').click();
  await dialog(builder).getByRole('radio', { name: 'Light' }).click();
  await dialog(builder).getByRole('button', { name: 'Accent: Blue' }).click();
  await dialog(builder).getByLabel('Title', { exact: true }).fill('Plant One');
  await dialog(builder).getByLabel('Title', { exact: true }).press('Tab');
  await expect(badge('Appearance')).toHaveText('3');
  for (const f of ['theme', 'accent', 'title']) await expect(dot(builder, f)).toBeVisible();
  await tab(builder, 'Advanced').click();
  await dialog(builder)
    .getByRole('textbox', { name: /Custom CSS/ })
    .fill('.tile { border-radius: 3px; }');
  await dialog(builder)
    .getByRole('textbox', { name: /Custom CSS/ })
    .press('Tab');
  await expect(badge('Advanced')).toHaveText('1');
  await expect(dot(builder, 'css')).toBeVisible();

  // one undo step per change: the dots and counts follow the draft, never a store of their own
  for (let i = 0; i < 4; i++) await builder.getByTitle('Undo (Ctrl+Z)').click(); // css, title, accent, theme
  await expect(badge('Advanced')).toHaveCount(0);
  await expect(badge('Appearance')).toHaveCount(0);
  await expect(dialog(builder).locator('[data-changed]')).toHaveCount(5); // nav, kioskDefault, fit, tabletCols, grid
  await builder.getByTitle('Undo (Ctrl+Z)').click(); // the grid preset
  await expect(badge('Layout')).toHaveText('2');
  await expect(dot(builder, 'grid')).toHaveCount(0);
  await builder.getByTitle('Redo (Ctrl+Shift+Z)').click();
  await expect(badge('Layout')).toHaveText('3');

  await revert(builder);
  await expect(builder.getByText('No changes')).toBeVisible();
  for (const name of ['Layout', 'Navigation', 'Appearance', 'Advanced']) await expect(badge(name)).toHaveCount(0);
  await expect(dialog(builder).locator('[data-changed]')).toHaveCount(0);
});

test('changing a value back by hand clears its dot (the baseline decides, not the edit)', async ({
  page: editor,
  context,
}) => {
  const builder = await openBuilder(editor, context);
  await openSettings(builder);
  await tab(builder, 'Navigation').click();
  const nav = dialog(builder).getByRole('group', { name: 'Navigation style' });
  await nav.getByRole('button', { name: /Top bar/ }).click();
  await expect(dot(builder, 'nav')).toBeVisible();
  await nav.getByRole('button', { name: /^\s*Sidebar$/ }).click(); // the demo's own style
  await expect(dot(builder, 'nav')).toHaveCount(0);
  await expect(tab(builder, 'Navigation').locator('.badge')).toHaveCount(0);
  await expect(builder.getByText('No changes')).toBeVisible();
});

test('scope labels say what a group changes: this page, all pages, or the dashboard', async ({
  page: editor,
  context,
}) => {
  const builder = await openBuilder(editor, context);
  await openSettings(builder);
  const scopes = {
    Layout: [
      ['Page layout', 'This page'],
      ['Grid', 'All pages'],
    ],
    Navigation: [
      ['Navigation style', 'All pages'],
      ['Behaviour', 'All pages'],
    ],
    Appearance: [
      ['Colour', 'Dashboard'],
      ['Branding', 'Dashboard'],
    ],
    Advanced: [['Custom CSS', 'Dashboard']],
  };
  for (const [name, groups] of Object.entries(scopes)) {
    await tab(builder, name).click();
    for (const [title, scope] of groups)
      await expect(dialog(builder).getByRole('heading', { name: new RegExp(`^${title}`), level: 3 })).toContainText(
        scope,
      );
  }

  // and they are true: a page setting stays with its page, an app setting follows the dashboard to every page
  await tab(builder, 'Layout').click();
  await dialog(builder)
    .getByRole('checkbox', { name: /Full width/ })
    .check();
  await dialog(builder).getByLabel('Phone columns').selectOption('6');
  await expect(dot(builder, 'fullWidth')).toBeVisible();
  await expect(dot(builder, 'phoneCols')).toBeVisible();
  await builder.getByLabel('Page', { exact: true }).selectOption('control');
  await expect(builder.locator('[data-cell]').first()).toBeVisible();
  await expect(dialog(builder)).toBeVisible();
  await expect(dot(builder, 'fullWidth')).toHaveCount(0); // the other page: not changed there
  await expect(dot(builder, 'phoneCols')).toBeVisible(); // the dashboard: changed on every page
  await expect(dialog(builder).getByLabel('Phone columns')).toHaveValue('6');
});

test('the Inspector has a "Dashboard settings…" link instead of the App section', async ({ page: editor, context }) => {
  const builder = await openBuilder(editor, context);
  const inspector = builder.getByRole('complementary', { name: 'Properties' });
  await expect(inspector.getByRole('heading', { name: 'Page', level: 2 })).toBeVisible();
  await expect(inspector.getByRole('heading', { name: 'App' })).toHaveCount(0);
  // what the App section had (theme, accent, navigation, grid, kiosk) is no longer here …
  for (const label of ['Theme', 'Accent'])
    await expect(inspector.getByRole('radiogroup', { name: label })).toHaveCount(0);
  await expect(inspector.getByText(/Kiosk by default/)).toHaveCount(0);

  // … it is in the dialog, which the link opens (on the tab it was last on)
  await expect(dialog(builder)).toHaveCount(0);
  await inspector.getByRole('button', { name: 'Dashboard settings…' }).click();
  await expect(dialog(builder)).toBeVisible();
  await expect(tab(builder, 'Layout')).toHaveAttribute('aria-selected', 'true');
  await tab(builder, 'Appearance').click();
  await expect(dialog(builder).getByRole('radiogroup', { name: 'Theme' })).toBeVisible();
  await expect(dialog(builder).getByRole('button', { name: 'Accent: Violet' })).toBeVisible();
  await builder.getByRole('button', { name: 'Close settings (Esc)' }).click();
  await expect(dialog(builder)).toHaveCount(0);

  await inspector.getByRole('button', { name: 'Dashboard settings…' }).click();
  await expect(tab(builder, 'Appearance')).toHaveAttribute('aria-selected', 'true');
  await expect(tab(builder, 'Appearance')).toBeFocused();
  // the toolbar button and the link are the same dialog: the button closes it
  await builder.getByTitle('Dashboard settings').click();
  await expect(dialog(builder)).toHaveCount(0);
});

test('Theme (it was only in the Inspector) is a draft in Appearance: a dot, undo; the viewer’s own choice still wins on the canvas', async ({
  page: editor,
  context,
}) => {
  const builder = await openBuilder(editor, context);
  await openSettings(builder);
  await tab(builder, 'Appearance').click();
  const theme = dialog(builder).getByRole('radiogroup', { name: 'Theme' });
  await expect(theme.getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true');
  await theme.getByRole('radio', { name: 'Light' }).click();
  await expect(theme.getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'true');
  await expect(dot(builder, 'theme')).toBeVisible();
  await expect(builder.getByText('1 changed')).toBeVisible();
  await expect(builder.locator('html')).toHaveAttribute('data-theme', 'dark'); // tessera.theme in localStorage wins
  await builder.getByTitle('Undo (Ctrl+Z)').click();
  await expect(theme.getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true');
  await expect(builder.getByText('No changes')).toBeVisible();
});

test('Apply writes the settings of every tab to the nodes as one editor edit; the node dialog stays the source', async ({
  page: editor,
  context,
}) => {
  const builder = await openBuilder(editor, context);
  await openSettings(builder);
  const d = dialog(builder);
  await tab(builder, 'Navigation').click();
  await d
    .getByRole('group', { name: 'Navigation style' })
    .getByRole('button', { name: /Top bar/ })
    .click();
  await d.getByRole('checkbox', { name: /Kiosk by default/ }).check();
  await tab(builder, 'Appearance').click();
  await d.getByRole('radio', { name: 'Light' }).click();
  await d.getByRole('button', { name: 'Accent: Violet' }).click();
  await tab(builder, 'Layout').click();
  await d.getByRole('checkbox', { name: /Fit to screen/ }).check();
  await d.getByRole('checkbox', { name: /Shift replay/ }).check();
  await d.getByLabel('Phone columns').selectOption('6');
  await tab(builder, 'Advanced').click();
  await d.getByRole('textbox', { name: /Custom CSS/ }).fill('.tile { border-radius: 3px; }');
  await d.getByRole('textbox', { name: /Custom CSS/ }).press('Tab');

  await builder.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(builder.getByText('Applied to Node-RED')).toBeVisible();
  await expect(builder.getByText('No changes')).toBeVisible();
  // applied: nothing to show as changed any more, on any tab
  await expect(d.locator('[data-changed]')).toHaveCount(0);
  await expect(d.locator('.badge')).toHaveCount(0);

  const base = await editor.evaluate(() => {
    const n = RED.nodes.node('base');
    return {
      nav: n.nav,
      kioskDefault: n.kioskDefault,
      theme: n.theme,
      accent: n.accent,
      css: n.css,
      phoneCols: n.phoneCols,
    };
  });
  expect(base).toEqual({
    nav: 'topbar',
    kioskDefault: true,
    theme: 'light',
    accent: 'violet',
    css: '.tile { border-radius: 3px; }',
    phoneCols: 6,
  });
  expect(await editor.evaluate(() => RED.nodes.node('p1').fit)).toBe(true);
  expect(await editor.evaluate(() => RED.nodes.node('p1').replay)).toBe(true); // #306
  expect(await editor.evaluate(() => RED.nodes.dirty())).toBe(true);
});

test('a changed field says so to assistive tech (accessible description), and stops when it is back to the applied value', async ({
  page: editor,
  context,
}) => {
  const builder = await openBuilder(editor, context);
  await openSettings(builder);
  const d = dialog(builder);
  const changed = /changed/i;
  const undo = () => builder.getByTitle('Undo (Ctrl+Z)').click();

  // Navigation: a tile group and a checkbox
  await tab(builder, 'Navigation').click();
  const nav = d.getByRole('group', { name: 'Navigation style' });
  const kiosk = d.getByRole('checkbox', { name: /Kiosk by default/ });
  await expect(nav).not.toHaveAccessibleDescription(changed);
  await expect(kiosk).not.toHaveAccessibleDescription(changed);
  await nav.getByRole('button', { name: /Top bar/ }).click();
  await kiosk.check();
  await expect(nav).toHaveAccessibleDescription(changed);
  await expect(kiosk).toHaveAccessibleDescription(changed);
  await expect(kiosk).toHaveAccessibleName(/^Kiosk by default/); // the name is not touched by the cue
  await undo(); // the checkbox
  await expect(kiosk).not.toHaveAccessibleDescription(changed);
  await expect(nav).toHaveAccessibleDescription(changed);
  await undo(); // the style
  await expect(nav).not.toHaveAccessibleDescription(changed);

  // Layout: a select inside a label, the grid and a page checkbox
  await tab(builder, 'Layout').click();
  const tablet = d.getByLabel('Tablet columns');
  const grid = d.getByRole('group', { name: 'Grid preset' });
  const fit = d.getByRole('checkbox', { name: /Fit to screen/ });
  await tablet.selectOption('8');
  await grid.getByRole('button', { name: /Fine/ }).click();
  await fit.check();
  for (const field of [tablet, grid, fit]) await expect(field).toHaveAccessibleDescription(changed);

  // Appearance: the theme, the accent and a text field that already has a help text
  await tab(builder, 'Appearance').click();
  const theme = d.getByRole('radiogroup', { name: 'Theme' });
  const accent = d.getByRole('group', { name: 'Accent', exact: true });
  const title = d.getByLabel('Title', { exact: true });
  await expect(title).toHaveAccessibleDescription(/alt text/); // the help text, as before
  await expect(title).not.toHaveAccessibleDescription(changed);
  await theme.getByRole('radio', { name: 'Light' }).click();
  await d.getByRole('button', { name: 'Accent: Blue' }).click();
  await title.fill('Plant One');
  await title.press('Tab');
  for (const field of [theme, accent, title]) await expect(field).toHaveAccessibleDescription(changed);
  await expect(title).toHaveAccessibleDescription(/alt text/); // … and still has it
  await expect(title).toHaveAccessibleName('Title'); // the name is not touched by the cue

  // Advanced
  await tab(builder, 'Advanced').click();
  const css = d.getByRole('textbox', { name: /Custom CSS/ });
  await css.fill('.tile { border-radius: 3px; }');
  await css.press('Tab');
  await expect(css).toHaveAccessibleDescription(changed);

  // Revert: none of them says it any more
  await revert(builder);
  await expect(builder.getByText('No changes')).toBeVisible();
  await expect(css).not.toHaveAccessibleDescription(changed);
  await tab(builder, 'Appearance').click();
  for (const field of [theme, accent, title]) await expect(field).not.toHaveAccessibleDescription(changed);
  await expect(title).toHaveAccessibleDescription(/alt text/);
  await tab(builder, 'Layout').click();
  for (const field of [tablet, grid, fit]) await expect(field).not.toHaveAccessibleDescription(changed);
});
