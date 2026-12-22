// Accessibility of the builder (#97): axe on the canvas, the inspector of every widget type, the panels, menus and
// dialogs of the toolbar, and the synoptic editor, in both themes.
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { useFlow, openTesseraSidebar } = require('../helpers');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const EXAMPLES = path.join(__dirname, '..', '..', 'examples');
const read = (dir) =>
  fs
    .readdirSync(path.join(EXAMPLES, dir))
    .filter((f) => f.endsWith('.json') && !/^Tag history/.test(f)) // those need a database or a file
    .flatMap((f) => JSON.parse(fs.readFileSync(path.join(EXAMPLES, dir, f), 'utf8')));
const nodes = ['02 Widgets', '03 Layout and design', '04 HMI'].flatMap(read);
const fixture = [...new Map(nodes.map((n) => [n.id, n])).values()];
const pages = Object.fromEntries(fixture.filter((n) => n.type === 'tessera-page').map((n) => [n.id, n]));
// one widget of each type
const samples = Object.values(
  Object.fromEntries(fixture.filter((n) => pages[n.page] && n.type.startsWith('tessera-')).map((n) => [n.type, n])),
).sort((a, b) => (a.page < b.page ? -1 : 1));
const url = (page) => `#/${page.path.replace(/^\//, '')}`;
useFlow(test, { fixture });
test.use({ viewport: { width: 1600, height: 1000 } });

// Not problems, looked at one by one
const RULES = {
  'nested-interactive': { enabled: false }, // a widget's overlay (Move) holds its size handle: out of the tab order; Layers and the fields do the same
  'label-content-name-mismatch': { enabled: false }, // see a11y.spec.js
};
async function audit(page, where, found, scope) {
  // not an init script: in a window opened by the editor it would keep the blank document that comes first
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ content: AXE });
  const list = await page.evaluate(
    async ([rules, scope]) => {
      document.getAnimations().forEach((a) => a.effect?.getTiming().iterations !== Infinity && a.finish());
      const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
      const r = await window.axe.run(
        scope ?? { exclude: ['.more-menu'] }, // a menu that floats over the page: no landmark holds it
        { runOnly: tags, rules, resultTypes: ['violations'] },
      );
      return r.violations.flatMap((v) =>
        v.nodes.map(
          (n) =>
            `${v.id}: ${n.html.replace(/\s+/g, ' ').slice(0, 160)} — ${(n.any[0] ?? n.all[0] ?? n.none[0])?.message}`,
        ),
      );
    },
    [RULES, scope],
  );
  found.push(...list.map((v) => `[${where}] ${v}`));
}

// Selects without the mouse's hit test: a section's overlay is under its members, a symbol under its handles.
const press = (locator) =>
  locator.evaluate((el) => {
    const { x, y } = el.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, button: 0, clientX: x + 4, clientY: y + 4, pointerId: 1 };
    el.dispatchEvent(new PointerEvent('pointerdown', at));
    el.dispatchEvent(new PointerEvent('pointerup', at));
  });

for (const theme of ['dark', 'light']) {
  test(`inspector of every widget type, ${theme}`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.addInitScript((t) => localStorage.setItem('tessera.theme', t), theme);
    const found = [];
    let at;
    for (const n of samples) {
      if (at !== n.page) {
        await page.goto('about:blank');
        await page.goto(`/tessera/?edit=1${url(pages[n.page])}`);
        await expect(page.locator('[data-cell]').first()).toBeVisible();
        await expect(page.locator('.skel')).toHaveCount(0);
        await audit(page, `canvas ${pages[n.page].name || n.page}`, found);
      }
      at = n.page;
      await press(page.locator(`[data-cell="${n.id}"] > .edit-overlay`));
      await expect(page.getByRole('complementary', { name: 'Properties' })).toBeVisible();
      await audit(page, `inspector ${n.type}`, found, '[aria-label="Properties"]');
    }
    expect([...new Set(found)]).toEqual([]);
  });

  test(`panels, dialogs and the synoptic editor, ${theme}`, async ({ page: editor, context }) => {
    test.setTimeout(120_000);
    await context.addInitScript((t) => localStorage.setItem('tessera.theme', t), theme);
    const syn = samples.find((n) => n.type === 'tessera-synoptic');
    await openTesseraSidebar(editor);
    const [page] = await Promise.all([
      context.waitForEvent('page'),
      editor.locator(`.tessera-page[data-id="${syn.page}"]`).getByRole('button', { name: 'Edit layout' }).click(),
    ]);
    await expect(page.getByText('No changes')).toBeVisible();
    const found = [];
    const bar = page.getByRole('toolbar', { name: 'Layout editor' });
    const palette = page.getByRole('complementary', { name: 'Components' });
    for (const tab of ['Layers', 'Tags']) {
      await palette
        .getByRole('tab', { name: tab })
        .or(palette.getByRole('button', { name: tab, exact: true }))
        .first()
        .click();
      await audit(page, tab, found);
    }
    for (const name of ['Pages', 'Dashboard settings', 'Version history', 'More']) {
      await bar.getByRole('button', { name, exact: true }).click();
      await page.waitForTimeout(500);
      await audit(page, name, found);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
    }
    for (const item of ['Schedules…', 'Keyboard shortcuts']) {
      await bar.getByRole('button', { name: 'More', exact: true }).click();
      await page.getByRole('menu', { name: 'More actions' }).getByRole('menuitem', { name: item }).click();
      await page.waitForTimeout(600);
      await audit(page, item, found);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
    }
    await press(page.locator(`[data-cell="${syn.id}"] > .edit-overlay`));
    await page.getByRole('button', { name: 'Edit synoptic' }).click();
    const ed = page.getByRole('dialog', { name: 'Synoptic editor' });
    await expect(ed.locator('.ed-sym').first()).toBeVisible();
    await audit(page, 'synoptic editor', found);
    await press(ed.locator('[data-item]').first());
    await audit(page, 'synoptic editor, item selected', found);
    await ed.getByRole('button', { name: 'Pipe tool' }).click();
    await expect(ed.getByRole('region', { name: 'New pipe' })).toBeVisible();
    await audit(page, 'synoptic editor, pipe tool', found);
    await page.screenshot({ path: test.info().outputPath('pipe-tool.png') });
    expect([...new Set(found)]).toEqual([]);
  });
}

test('a page can be built with the keyboard alone: add, size, move, set a region, delete', async ({ page }) => {
  const target = Object.values(pages).find((p) => p.layout === 'sidebar-right');
  await page.goto(`/tessera/?edit=1${url(target)}`);
  await expect(page.locator('[data-cell]').first()).toBeVisible();
  const cells = page.locator('[data-cell]');
  const before = await cells.count();

  // Enter on a component adds it and selects it
  await page.getByRole('button', { name: 'Add Gauge' }).focus();
  await page.keyboard.press('Enter');
  await expect(cells).toHaveCount(before + 1);
  const props = page.getByRole('complementary', { name: 'Properties' });
  const field = (name) => props.getByRole('spinbutton', { name, exact: true });
  await expect(field('Width')).toBeVisible();

  await field('Width').focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await expect(field('Width')).toHaveValue('5');
  const row = Number(await field('Row').inputValue());
  await field('Row').focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(String(row + 2));
  await page.keyboard.press('Enter');
  await expect(field('Row')).toHaveValue(String(row + 2));

  // the region handles: arrows change them, they don't move the selected widget, and each key can be undone
  const width = page.getByRole('separator', { name: /^Resize / });
  const was = Number(await width.getAttribute('aria-valuenow'));
  await width.focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => Number(await width.getAttribute('aria-valuenow'))).toBeGreaterThan(was);
  const height = page.getByRole('separator', { name: 'Minimum height of Main' });
  await height.focus();
  await page.keyboard.press('ArrowDown');
  await expect(height).toHaveAttribute('aria-valuenow', '1');
  await expect(height).toHaveAttribute('aria-valuetext', 'min 1 row');
  await expect(field('Row')).toHaveValue(String(row + 2));
  await page.keyboard.press('ControlOrMeta+z');
  await expect(height).toHaveAttribute('aria-valuenow', '0');

  await page.keyboard.press('Delete');
  const confirm = page.getByRole('dialog');
  if (await confirm.count()) await page.keyboard.press('Enter');
  await expect(cells).toHaveCount(before);
});

test('templates and tags are added with Enter too; a mouse click adds nothing', async ({ page }) => {
  const target = Object.values(pages).find((p) => p.layout === 'sidebar-right');
  await page.goto(`/tessera/?edit=1${url(target)}`);
  const cells = page.locator('[data-cell]');
  await expect(cells.first()).toBeVisible();
  const before = await cells.count();
  await page.getByRole('button', { name: 'Add Gauge' }).click();
  await page.waitForTimeout(300);
  await expect(cells).toHaveCount(before);
  const template = page.getByRole('button', { name: /^Add template / }).first();
  await template.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => cells.count()).toBeGreaterThan(before);
});
