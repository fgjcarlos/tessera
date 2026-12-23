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

// The builder has its own dictionaries, merged with the dashboard's. The Node-RED editor stays in English.
for (const [lang, locale, query] of [
  ['es', 'es-ES', 'grafica'],
  ['pt', 'pt-BR', 'grafico'],
])
  test.describe(`the builder in ${lang}`, () => {
    test.use({ locale });

    test('shows its panels, dialogs and errors translated, and the palette finds a widget in both languages', async ({
      page: editor,
      context,
    }) => {
      const own = (await import(`../../ui/src/i18n/${lang}.js`)).default;
      const dict = { ...own, ...(await import(`../../ui/src/i18n/builder/${lang}.js`)).default };
      const T = (key) => dict[key] ?? expect(dict, key).toHaveProperty([key]);
      await editor.addInitScript(() => localStorage.setItem('editor-language', 'en-US'));
      await openTesseraSidebar(editor);
      const [builder] = await Promise.all([
        context.waitForEvent('page'),
        editor.locator('.tessera-page[data-id="p1"]').getByRole('button', { name: 'Edit layout' }).click(),
      ]);
      const bar = builder.getByRole('toolbar', { name: T('Layout editor') });
      await expect(bar.getByRole('button', { name: T('Apply & deploy') })).toBeVisible();
      await expect(builder.locator('html')).toHaveAttribute('lang', lang);

      const search = builder.getByPlaceholder(T('Search components…'));
      const chart = builder.getByRole('button', { name: T('Add {name}').replace('{name}', T('Chart')), exact: true });
      for (const q of [query, 'chart']) {
        await search.fill(q);
        await expect(chart, q).toBeVisible();
      }
      await search.fill('');

      await builder.locator('[data-cell]').first().click();
      await expect(builder.getByText(T('Lock position and size'))).toBeVisible();
      await builder.keyboard.press('Escape');

      await bar.getByRole('button', { name: T('More'), exact: true }).click();
      await builder.getByRole('menuitem', { name: T('Schedules…') }).click();
      const dialog = builder.getByRole('dialog', { name: T('Schedules') });
      await dialog.getByRole('button', { name: T('New'), exact: true }).click();
      await dialog.getByLabel(T('Time zone')).fill('Nowhere');
      await expect(dialog.getByRole('alert')).toContainText(
        { es: '«Nowhere» no es una zona horaria', pt: 'Nowhere' }[lang],
      );
      await expect(dialog.getByRole('alert')).not.toContainText('is not a time zone');
    });

    test('shows the synoptic editor translated: symbols by both names, a refused edit and what a tag can be bound to', async ({
      page: editor,
      context,
    }) => {
      const own = (await import(`../../ui/src/i18n/${lang}.js`)).default;
      const dict = { ...own, ...(await import(`../../ui/src/i18n/builder/${lang}.js`)).default };
      const T = (key, v) =>
        (dict[key] ?? expect(dict, key).toHaveProperty([key])).replace(/\{(\w+)\}/g, (_, k) => v[k]);
      await editor.addInitScript(() => localStorage.setItem('editor-language', 'en-US'));
      await openTesseraSidebar(editor);
      const [builder] = await Promise.all([
        context.waitForEvent('page'),
        editor.locator('.tessera-page[data-id="e2e_sye_page"]').getByRole('button', { name: 'Edit layout' }).click(),
      ]);
      await builder.locator('[data-cell="e2e_sye_syn"]').click({ position: { x: 12, y: 12 } });
      await builder.getByRole('button', { name: T('Edit synoptic') }).click();
      const ed = builder.getByRole('dialog', { name: T('Synoptic editor') });

      const search = ed.getByLabel(T('Search symbols'));
      for (const q of ['valvula', 'valve']) {
        await search.fill(q);
        await expect(ed.getByRole('button', { name: T('Manual valve') }), q).toBeVisible();
      }

      await ed.locator('[data-sec="layers"] summary').click();
      await ed.locator('[data-layer="tank"]').click();
      // the list has the first 100 tags, and other specs add theirs to this Node-RED
      await ed.getByLabel(T('Search tags')).fill('SYE/');
      await ed.locator('[data-tag="SYE/Rate"]').press('Enter'); // a number with no unit fits several properties: it asks
      const menu = ed.getByRole('menu', { name: T('Bind {name} to', { name: 'SYE/Rate' }) });
      await menu.getByRole('menuitem', { name: /^level/ }).click();
      await ed.getByLabel(T('Span minimum of {name}', { name: 'level' })).fill('500');
      await builder.keyboard.press('Tab');
      await expect(ed.getByRole('alert')).toHaveText(
        T('{at}.span needs min below max', { at: 'item tank bind.level' }),
      );
    });
  });

/** Accepts the open dialog of a node: its settings as they stay. */
async function save(page, id) {
  await page.locator('#node-dialog-ok').click();
  await expect(page.locator('#dialog-form')).toHaveCount(0);
  return page.evaluate((x) => {
    const n = RED.nodes.node(x);
    return JSON.parse(JSON.stringify(Object.keys(n._def.defaults).map((k) => [k, n[k]?.id ?? n[k]])));
  }, id);
}

for (const [locale, lang] of [
  ['es-ES', 'es'],
  ['pt-BR', 'pt'],
])
  test(`the Node-RED editor in ${locale}: the sidebar and the dialogs are translated, and save what they do in English`, async ({
    page,
    browser,
    baseURL,
  }) => {
    test.setTimeout(90_000); // it loads the Node-RED editor twice
    const dict = require(`../../nodes/locales/${lang}/tessera.json`);
    await page.addInitScript((l) => localStorage.setItem('editor-language', l), locale);
    await page.addLocatorHandler(page.getByRole('button', { name: 'No, no habilitar notificaciones' }), (b) =>
      b.click(),
    );
    await openTesseraSidebar(page);
    const sidebar = page.locator('.tessera-sidebar');
    await expect(sidebar.getByRole('button', { name: dict['Edit layout'] }).first()).toBeVisible();
    await expect(sidebar.getByRole('button', { name: dict['Panel doctor…'] })).toBeVisible();

    // the help of the nodes, one file per set: what the editor got is that file's
    const fs = require('node:fs');
    const dir = require('node:path').join(__dirname, '../../nodes');
    for (const set of fs.readdirSync(dir).filter((x) => x.endsWith('.html'))) {
      const own = fs.readFileSync(`${dir}/locales/${lang}/${set}`, 'utf8');
      for (const [, type, intro] of own.matchAll(/data-help-name="([\w-]+)">\s*(<p>[^]*?<\/p>)/g))
        expect(await page.evaluate((x) => RED.nodes.getNodeHelp(x), type), type).toContain(intro);
    }

    const saved = {};
    const english = Object.keys(dict).filter((k) => dict[k] !== k);
    // the dialogs that build most: lists with options and a table of signals, plus the rows every widget shares
    for (const type of ['table', 'alarm-rules', 'equipment']) {
      const id = await page.evaluate((x) => {
        let found;
        RED.nodes.eachNode((n) => (found ??= n.type === `tessera-${x}` ? n : undefined));
        RED.editor.edit(found);
        return found.id;
      }, type);
      const form = page.locator('#dialog-form');
      await expect(form.locator('label', { hasText: dict.Name }).first()).toBeVisible();
      const left = await form.evaluate((el, keys) => {
        const known = new Set(keys);
        const flat = (x) => (x ?? '').replace(/\s+/g, ' ').trim();
        // not the pages and nodes of the flow to choose from: the author named them
        const all = [...el.querySelectorAll('*')].filter((e) => !e.closest('#node-input-page, #node-input-source'));
        return all.flatMap((e) =>
          [
            ...[...e.childNodes].filter((n) => n.nodeType === 3).map((n) => flat(n.data)),
            ...['title', 'placeholder', 'aria-label'].map((a) => flat(e.getAttribute(a))),
            e.matches('.form-tips') ? flat(e.innerHTML) : '',
          ].filter((x) => known.has(x)),
        );
      }, english);
      expect(left, type).toEqual([]);
      saved[id] = await save(page, id);
    }
    // the same nodes, saved from the dialogs in English: a translated option must not end up in a node
    const context = await browser.newContext({ baseURL });
    const plain = await context.newPage();
    await plain.addInitScript(() => localStorage.setItem('editor-language', 'en-US'));
    await openTesseraSidebar(plain);
    for (const id of Object.keys(saved)) {
      await plain.evaluate((x) => RED.editor.edit(RED.nodes.node(x)), id);
      await expect(plain.locator('#dialog-form label', { hasText: 'Name' }).first()).toBeVisible();
      expect(saved[id]).toEqual(await save(plain, id));
    }
    await context.close();
  });
