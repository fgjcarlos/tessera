// #98: the interface in the browser's language (es, pt), or in the one the dashboard fixes; an English browser downloads
// no translation. On the shared demo flow, whose dashboard (`base`) has no language set; useFlow puts it back.
const { test, expect } = require('@playwright/test');
const { deployFlows, openTesseraSidebar, useFlow } = require('../helpers');
const demo = require('../../examples/tessera-demo.json');

const chunk = /\/assets\/(es|pt)-[\w-]+\.js$/;
const chunks = (page) => {
  const got = [];
  page.on('request', (r) => chunk.test(r.url()) && got.push(chunk.exec(r.url())[1]));
  return got;
};

test.describe('a browser in Spanish', () => {
  test.use({ locale: 'es-ES' });

  test('the demo shows no English text of the interface', async ({ page, request }) => {
    const { default: es } = await import('../../ui/src/i18n/es.js');
    const got = chunks(page);
    const author = JSON.stringify(await (await request.get('/flows')).json()); // the other fixtures share the dashboard
    for (const p of demo.filter((n) => n.type === 'tessera-page')) {
      await page.goto(`/tessera/#/${p.path}`);
      await expect(page.locator('[data-cell]').first()).toBeVisible();
      await expect(page.locator('.skel')).toHaveCount(0);
      await expect(page.getByRole('banner').or(page.locator('.side-nav')).getByText('En vivo').first()).toBeVisible();
      const shown = await page.evaluate(() => {
        const out = new Set();
        const w = document.createTreeWalker(document.getElementById('app'), NodeFilter.SHOW_TEXT);
        while (w.nextNode()) out.add(w.currentNode.data.trim());
        for (const e of document.querySelectorAll('#app *'))
          for (const a of ['aria-label', 'title', 'placeholder']) out.add((e.getAttribute(a) ?? '').trim());
        return [...out];
      });
      // the flow's own texts stay as their author wrote them
      const english = shown.filter((s) => es[s] && es[s] !== s && !author.includes(`"${s}"`));
      expect(english, p.path).toEqual([]);
    }
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    expect(got).toEqual(['es']);
  });
});

test('a browser in English downloads no translation', async ({ page }) => {
  const got = chunks(page);
  await page.goto('/tessera/');
  await expect(page.locator('[data-cell]').first()).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.waitForLoadState('networkidle');
  expect(got).toEqual([]);
});

test.describe('the language of the dashboard', () => {
  const { original } = useFlow(test, { each: true });

  test("wins over the browser's, numbers included", async ({ page, request }) => {
    const at = { z: 'e2e_i18n_tab', page: 'e2e_i18n_page', wires: [[]] };
    await deployFlows(request, [
      ...original().map((n) => (n.id === 'base' ? { ...n, lang: 'pt' } : n)),
      { id: 'e2e_i18n_tab', type: 'tab', label: 'e2e i18n' },
      { id: 'e2e_i18n_page', type: 'tessera-page', base: 'base', title: 'Linha 1', path: 'e2e-i18n', order: 99 },
      { id: 'e2e_i18n_alarms', type: 'tessera-alarms', ...at, label: 'Alarmes', width: 6, height: 3, maxHistory: 50 },
      { id: 'e2e_i18n_table', type: 'tessera-table', ...at, label: 'Lotes', width: 6, height: 3 },
      { id: 'e2e_i18n_slider', type: 'tessera-slider', ...at, label: 'Vaz', min: 21.5, max: 30, step: 0.5, width: 4 },
      {
        id: 'e2e_i18n_form',
        type: 'tessera-form',
        ...at,
        label: 'Receita',
        fields: [{ key: 'n', label: 'Lote', type: 'number', min: 5 }],
        submitLabel: 'Submit',
        cancelLabel: 'Cancel',
        width: 4,
        height: 3,
      },
    ]);
    await page.goto('/tessera/#/e2e-i18n');
    await expect(page.locator('html')).toHaveAttribute('lang', 'pt');
    await expect(page.getByText('Nenhum alarme ativo')).toBeVisible();
    await expect(page.getByText('Ainda não há linhas')).toBeVisible();
    await expect(page.locator('[data-cell="e2e_i18n_slider"]')).toContainText('21,5');
    // the default labels of the form's buttons, and an error with a value in it
    const form = page.locator('[data-cell="e2e_i18n_form"]');
    await form.getByRole('textbox').fill('2');
    await expect(form.getByRole('button', { name: 'Cancelar' })).toBeVisible();
    await form.getByRole('button', { name: 'Enviar' }).click();
    await expect(form.getByText('Mínimo 5')).toBeVisible();
  });

  test('is a setting in the builder: applied and deployed, an open page changes on its own', async ({
    page: editor,
    context,
  }) => {
    await openTesseraSidebar(editor);
    const viewer = await context.newPage();
    await viewer.goto('/tessera/');
    await expect(viewer.locator('html')).toHaveAttribute('lang', 'en');
    const [builder] = await Promise.all([
      context.waitForEvent('page'),
      editor.locator('.tessera-page[data-id="p1"]').getByRole('button', { name: 'Edit layout' }).click(),
    ]);
    await expect(builder.getByText('No changes')).toBeVisible();
    await builder.getByTitle('Dashboard settings').click();
    const dialog = builder.getByRole('dialog', { name: 'Dashboard settings' });
    await dialog.getByRole('tab', { name: 'Appearance' }).click();
    await dialog.getByLabel('Language', { exact: true }).selectOption('es');
    await expect(dialog.locator('[data-changed="lang"]')).toHaveCount(1);
    await builder.keyboard.press('Escape');
    await builder.getByRole('button', { name: 'Apply & deploy' }).click();
    await expect(viewer.locator('html')).toHaveAttribute('lang', 'es');
    await expect(viewer.getByText('En vivo').first()).toBeVisible();
  });
});
