// T2 persistence and bridge contract. T3 owns the builder's Save/manage UI.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, flows, useFlow } = require('../helpers');

// the bridge version of the code under test, so a bump does not break this spec
const BRIDGE = Number(
  require('node:fs')
    .readFileSync(require('node:path').join(__dirname, '../../ui/src/lib/layout.svelte.js'), 'utf8')
    .match(/export const BRIDGE = (\d+);/)[1],
);

useFlow(test, { each: true });

test('library persists with validation, undo and deploy', async ({ page: editor, context, request }) => {
  await openTesseraSidebar(editor);
  const baseId = await editor.evaluate(() => {
    let id;
    RED.nodes.eachConfig((node) => {
      if (!id && node.type === 'tessera-base') id = node.id;
    });
    return id;
  });
  expect(baseId).toBeTruthy();
  const library = [
    {
      id: 'template-1',
      name: 'Pump',
      template: {
        schema: 'tessera-user-template',
        version: 1,
        kind: 'page',
        layout: 'grid',
        grid: { cols: 12, rowHeight: 104 },
        items: [
          {
            id: 'i0',
            type: 'text',
            width: 3,
            height: 1,
            order: 0,
            region: 'main',
            col: null,
            row: null,
            hideOn: [],
            phoneOrder: null,
            phoneHeight: null,
            props: { label: 'Pump' },
          },
        ],
      },
    },
  ];
  const json = JSON.stringify(library);
  const otherId = 'e2e_user_templates_other';
  const otherLibrary = JSON.stringify([{ ...library[0], id: 'other-template', name: 'Other' }]);
  await editor.evaluate(
    ([id, value]) => {
      RED.nodes.node(id).userTemplates = value;
      RED.nodes.dirty(true);
    },
    [baseId, json],
  );

  const pageRow = editor.locator('.tessera-page[data-id="p1"]');
  await expect(pageRow).toBeVisible();
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    pageRow.getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  await expect(builder).toHaveURL(/\?edit=1#\/overview$/);
  const previous = json;
  const next = JSON.stringify([{ ...library[0], name: 'Updated pump' }]);
  const widget = await editor.evaluate(() => {
    let found;
    RED.nodes.eachNode((node) => {
      if (!found && node.type === 'tessera-text') found = { id: node.id, width: node.width };
    });
    return found;
  });
  expect(widget).toBeTruthy();
  const exchange = (message) =>
    builder.evaluate(
      (payload) =>
        new Promise((resolve) => {
          const receive = (event) => {
            if (event.data?.source !== 'tessera' || !['state', 'applied'].includes(event.data.type)) return;
            clearTimeout(timer);
            window.removeEventListener('message', receive);
            resolve(event.data);
          };
          const timer = setTimeout(() => {
            window.removeEventListener('message', receive);
            resolve(null);
          }, 3000);
          window.addEventListener('message', receive);
          window.opener.postMessage({ source: 'tessera', ...payload }, location.origin);
        }),
      message,
    );
  expect(await exchange({ type: 'hello' })).toEqual({ source: 'tessera', type: 'state', bridge: BRIDGE });
  const baseTitle = await editor.evaluate((id) => RED.nodes.node(id).title, baseId);
  expect(
    await exchange({
      type: 'apply',
      apps: { [baseId]: { title: 'LEGACY_MUTATION_MARKER' } },
      changes: { [widget.id]: { width: widget.width + 1 } },
    }),
  ).toMatchObject({ type: 'applied', count: 0 });
  expect(await editor.evaluate((id) => RED.nodes.node(id).title, baseId)).toBe(baseTitle);
  expect(await editor.evaluate((id) => RED.nodes.node(id).width, widget.id)).toBe(widget.width);
  const currentHello = await exchange({ type: 'hello', appId: baseId });
  expect(currentHello).toMatchObject({ type: 'state', bridge: BRIDGE });
  expect(currentHello.apps[baseId].userTemplates).toEqual(library);
  const sendApps = (apps, deploy = false, appId = baseId, changes = {}) =>
    exchange({ type: 'apply', appId, apps, changes, deploy });
  const send = (value, deploy = false, title = undefined, otherTemplates = undefined, changes = {}) =>
    sendApps(
      {
        [baseId]: { userTemplates: JSON.parse(value), ...(title ? { title } : {}) },
        ...(otherTemplates ? { [otherId]: { userTemplates: otherTemplates } } : {}),
      },
      deploy,
      baseId,
      changes,
    );

  const originalTitle = await editor.evaluate((id) => RED.nodes.node(id).title, baseId);
  const dirtyBefore = await editor.evaluate(() => RED.nodes.dirty());
  await editor.evaluate(() => {
    window.__tesseraHistoryPushes = 0;
    const push = RED.history.push.bind(RED.history);
    RED.history.push = (...args) => {
      window.__tesseraHistoryPushes++;
      return push(...args);
    };
  });
  const invalidDocuments = [
    { ...library[0].template, items: [42] },
    { ...library[0].template, items: [null] },
    {
      ...library[0].template,
      items: [{ ...library[0].template.items[0], props: { script: 'INERT_SCRIPT_MARKER' } }],
    },
    {
      ...library[0].template,
      items: [{ ...library[0].template.items[0], props: { template: 'INERT_TEMPLATE_MARKER' } }],
    },
  ];
  for (const invalidTemplate of invalidDocuments) {
    const invalid = JSON.stringify([{ ...library[0], template: invalidTemplate }]);
    expect(
      (await send(invalid, false, 'INVALID_TITLE_MARKER', undefined, { [widget.id]: { width: widget.width + 1 } }))
        .count,
    ).toBe(0);
    expect(await editor.evaluate((id) => RED.nodes.node(id).title, baseId)).toBe(originalTitle);
    expect(await editor.evaluate((id) => RED.nodes.node(id).userTemplates, baseId)).toBe(previous);
    expect(await editor.evaluate((id) => RED.nodes.node(id).width, widget.id)).toBe(widget.width);
    expect(await editor.evaluate(() => RED.nodes.dirty())).toBe(dirtyBefore);
    expect(await editor.evaluate(() => window.__tesseraHistoryPushes)).toBe(0);
  }

  expect((await send(next, false, 'Updated title')).count).toBe(1);
  expect(await editor.evaluate((id) => RED.nodes.node(id).userTemplates, baseId)).toBe(next);
  expect(await editor.evaluate((id) => RED.nodes.node(id).title, baseId)).toBe('Updated title');
  expect(await editor.evaluate(() => window.__tesseraHistoryPushes)).toBe(1);
  await editor.evaluate(() => RED.history.pop());
  expect(await editor.evaluate((id) => RED.nodes.node(id).userTemplates, baseId)).toBe(previous);
  expect(await editor.evaluate((id) => RED.nodes.node(id).title, baseId)).toBe(originalTitle);

  expect((await send(next, true, 'Updated title')).count).toBe(1);
  // Node-RED restarts flows after a deploy and may reset the connection: undefined makes the poll retry.
  const deployedLibrary = async () =>
    (await flows(request).catch(() => [])).find((node) => node.id === baseId)?.userTemplates;
  await expect.poll(deployedLibrary, { timeout: 15_000 }).toBe(next);
  await expect(editor.locator('.red-ui-deploy-button-spinner')).toBeHidden();
  await expect.poll(() => editor.evaluate(() => RED.nodes.dirty())).toBe(false);

  await editor.evaluate(
    ([id, userTemplates]) => {
      RED.nodes.import([{ id, type: 'tessera-base', title: 'Other app', path: 'tessera-other', userTemplates }], {
        generateIds: false,
        applyNodeDefaults: true,
        markChanged: false,
      });
    },
    [otherId, otherLibrary],
  );
  expect(await editor.evaluate((id) => RED.nodes.node(id)?.userTemplates, otherId)).toBe(otherLibrary);
  const selectedAgain = JSON.stringify([{ ...library[0], name: 'Selected only' }]);
  expect((await sendApps({ [otherId]: { userTemplates: JSON.parse(otherLibrary) } }, false, otherId)).count).toBe(0);
  expect((await send(selectedAgain, false, undefined, JSON.parse(otherLibrary))).count).toBe(1);
  expect(await editor.evaluate((id) => RED.nodes.node(id).userTemplates, baseId)).toBe(selectedAgain);
  expect(await editor.evaluate((id) => RED.nodes.node(id).userTemplates, otherId)).toBe(otherLibrary);
});

test('unavailable saved widgets do not break linking or get instantiated or rewritten', async ({
  page: editor,
  context,
}) => {
  await openTesseraSidebar(editor);
  const baseId = await editor.evaluate(() => {
    let id;
    RED.nodes.eachConfig((node) => {
      if (!id && node.type === 'tessera-base') id = node.id;
    });
    return id;
  });
  const unknown = {
    id: 'template-unavailable',
    name: 'Unavailable widget',
    template: {
      schema: 'tessera-user-template',
      version: 1,
      kind: 'page',
      layout: 'grid',
      grid: { cols: 12, rowHeight: 104 },
      items: [
        {
          id: 'i0',
          type: 'tessera-missing-widget',
          width: 3,
          height: 1,
          order: 0,
          region: 'main',
          col: null,
          row: null,
          hideOn: [],
          phoneOrder: null,
          phoneHeight: null,
          props: {},
        },
      ],
    },
  };
  const available = {
    id: 'template-available',
    name: 'Available text',
    template: {
      schema: 'tessera-user-template',
      version: 1,
      kind: 'page',
      layout: 'grid',
      grid: { cols: 12, rowHeight: 104 },
      items: [
        {
          id: 'i0',
          type: 'text',
          width: 3,
          height: 1,
          order: 0,
          region: 'main',
          col: null,
          row: null,
          hideOn: [],
          phoneOrder: null,
          phoneHeight: null,
          props: { label: 'Available text' },
        },
      ],
    },
  };
  const original = JSON.stringify([unknown, available]);
  await editor.evaluate(
    ([id, value]) => {
      const node = RED.nodes.node(id);
      node.userTemplates = value;
      RED.nodes.dirty(true);
    },
    [baseId, original],
  );
  const row = editor.locator('.tessera-page[data-id="p1"]');
  await expect(row).toBeVisible();
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    row.getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  await expect(builder).toHaveURL(/\?edit=1#\/overview$/);
  await expect(builder.getByRole('toolbar', { name: 'Layout editor' })).toBeVisible();
  await expect(builder.locator('[data-cell]').first()).toBeVisible();

  const originalCells = await builder.locator('[data-cell]').count();
  const paletteUnavailable = builder.getByRole('button', { name: 'Insert saved template Unavailable widget' });
  await expect(paletteUnavailable).toBeDisabled();
  await expect(builder.getByText(/Widget types? unavailable in this editor/).first()).toBeVisible();
  await builder
    .getByRole('toolbar', { name: 'Layout editor' })
    .getByRole('button', { name: 'Pages', exact: true })
    .click();
  await expect(builder.getByRole('button', { name: 'Add page from saved template Unavailable widget' })).toBeDisabled();
  await expect(builder.getByRole('button', { name: 'Insert saved template Unavailable widget' }).last()).toBeDisabled();
  await expect(builder.locator('[data-cell]')).toHaveCount(originalCells);

  await builder.getByRole('button', { name: 'Insert saved template Available text' }).last().click();
  await expect(builder.locator('[data-cell]')).toHaveCount(originalCells + 1);
  // #196: the insert selects the new widget, which at 1280 moves Settings into the More menu.
  await builder.getByRole('toolbar', { name: 'Layout editor' }).getByRole('button', { name: 'More' }).click();
  await builder
    .getByRole('menu', { name: 'More actions' })
    .getByRole('menuitem', { name: 'Dashboard settings…' })
    .click();
  const settings = builder.getByRole('dialog', { name: 'Dashboard settings' });
  await settings.getByRole('tab', { name: 'Appearance' }).click();
  await settings.getByLabel('Title', { exact: true }).fill('T4 availability smoke');
  await settings.getByLabel('Title', { exact: true }).press('Tab');
  await builder.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(builder.getByText(/Applied to Node-RED/)).toBeVisible();
  expect(await editor.evaluate((id) => RED.nodes.node(id).title, baseId)).toBe('T4 availability smoke');
  let stored = JSON.parse(await editor.evaluate((id) => RED.nodes.node(id).userTemplates, baseId));
  expect(stored[0]).toEqual(unknown);
  expect(stored[1]).toEqual(available);
  expect(
    await editor.evaluate(() => {
      let found = false;
      RED.nodes.eachNode((node) => {
        if (node.type === 'tessera-missing-widget') found = true;
      });
      return found;
    }),
  ).toBe(false);

  await builder
    .getByRole('toolbar', { name: 'Layout editor' })
    .getByRole('button', { name: 'Pages', exact: true })
    .click();
  await builder.getByLabel('Rename Available text').fill('Renamed valid entry');
  await builder.getByLabel('Rename Available text').press('Tab');
  await builder.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(builder.getByText(/Applied to Node-RED/)).toBeVisible();
  stored = JSON.parse(await editor.evaluate((id) => RED.nodes.node(id).userTemplates, baseId));
  expect(stored[0]).toEqual(unknown);
  expect(stored[1].name).toBe('Renamed valid entry');
});

test('saved template actions follow the editor enabled-types updates', async ({ page: editor, context }) => {
  await openTesseraSidebar(editor);
  const baseId = await editor.evaluate(() => {
    let id;
    RED.nodes.eachConfig((node) => {
      if (!id && node.type === 'tessera-base') id = node.id;
    });
    return id;
  });
  const marker = {
    id: 'template-enabled-type-probe',
    name: 'Enabled type probe',
    template: {
      schema: 'tessera-user-template',
      version: 1,
      kind: 'page',
      layout: 'grid',
      grid: { cols: 12, rowHeight: 104 },
      items: [
        {
          id: 'i0',
          type: 'text',
          width: 3,
          height: 1,
          order: 0,
          region: 'main',
          col: null,
          row: null,
          hideOn: [],
          phoneOrder: null,
          phoneHeight: null,
          props: { label: 'Enabled type probe' },
        },
      ],
    },
  };
  await editor.evaluate(
    ([id, value]) => {
      RED.nodes.node(id).userTemplates = JSON.stringify([value]);
      RED.nodes.dirty(true);
    },
    [baseId, marker],
  );
  const row = editor.locator('.tessera-page[data-id="p1"]');
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    row.getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  const paletteInsert = builder.getByRole('button', { name: 'Insert saved template Enabled type probe' }).first();
  await expect(paletteInsert).toBeEnabled();
  await builder
    .getByRole('toolbar', { name: 'Layout editor' })
    .getByRole('button', { name: 'Pages', exact: true })
    .click();
  const addPage = builder.getByRole('button', { name: 'Add page from saved template Enabled type probe' });
  const pageInsert = builder.getByRole('button', { name: 'Insert saved template Enabled type probe' }).last();
  await expect(addPage).toBeEnabled();
  await expect(pageInsert).toBeEnabled();
  const originalCells = await builder.locator('[data-cell]').count();
  const originalPages = await builder.locator('.tessera-page').count();

  const sendTypes = (types) =>
    builder.evaluate((enabled) => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { source: 'tessera', type: 'types', types: enabled },
          origin: location.origin,
          source: window.opener,
        }),
      );
    }, types);
  await sendTypes([]);
  await expect(paletteInsert).toBeDisabled();
  await expect(addPage).toBeDisabled();
  await expect(pageInsert).toBeDisabled();

  // Exercise both public actions past their disabled UI state: each routine must still refuse use.
  await addPage.evaluate((button) => {
    button.disabled = false;
    button.click();
  });
  await expect(builder.getByRole('region', { name: 'User templates' }).getByRole('alert')).toContainText(
    /unavailable/i,
  );
  await pageInsert.evaluate((button) => {
    button.disabled = false;
    button.click();
  });
  await expect(builder.getByRole('region', { name: 'User templates' }).getByRole('alert')).toContainText(
    /unavailable/i,
  );
  await expect(builder.locator('[data-cell]')).toHaveCount(originalCells);
  await expect(builder.locator('.tessera-page')).toHaveCount(originalPages);

  await sendTypes(['text']);
  await expect(paletteInsert).toBeEnabled();
  await expect(addPage).toBeEnabled();
  await expect(pageInsert).toBeEnabled();
  await pageInsert.click();
  await expect(builder.locator('[data-cell]')).toHaveCount(originalCells + 1);
  expect(JSON.parse(await editor.evaluate((id) => RED.nodes.node(id).userTemplates, baseId))).toEqual([marker]);
});

// S9: a rejected Apply is not an applied one; hello and the pin guard need a known dashboard.
const baseIdOf = (editor) =>
  editor.evaluate(() => {
    let id;
    RED.nodes.eachConfig((node) => {
      if (!id && node.type === 'tessera-base') id = node.id;
    });
    return id;
  });

const openBuilder = async (editor, context) => {
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator('.tessera-page[data-id="p1"]').getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  await expect(builder.getByRole('toolbar', { name: 'Layout editor' })).toBeVisible();
  return builder;
};

const retitle = async (builder, title) => {
  await builder.getByTitle('Dashboard settings').click();
  const settings = builder.getByRole('dialog', { name: 'Dashboard settings' });
  await settings.getByRole('tab', { name: 'Appearance' }).click();
  await settings.getByLabel('Title', { exact: true }).fill(title);
  await settings.getByLabel('Title', { exact: true }).press('Tab');
};

test('a rejected apply keeps pending changes and undo, and shows the reason', async ({ page: editor, context }) => {
  await openTesseraSidebar(editor);
  const baseId = await baseIdOf(editor);
  const widget = await editor.evaluate(() => {
    let found;
    RED.nodes.eachNode((node) => {
      if (!found && node.type === 'tessera-text') found = { id: node.id, width: node.width };
    });
    return found;
  });
  const originalTitle = await editor.evaluate((id) => RED.nodes.node(id).title, baseId);
  const dirtyBefore = await editor.evaluate(() => RED.nodes.dirty());
  const builder = await openBuilder(editor, context);
  await retitle(builder, 'REJECTED_TITLE_MARKER');
  const undo = builder.getByTitle('Undo (Ctrl+Z)');
  const apply = builder.getByRole('button', { name: 'Apply', exact: true });
  await expect(undo).toBeEnabled();
  await expect(apply).toBeEnabled();
  // keep the real edit (title) and add a widget change, but make the library one the editor refuses
  // (the builder itself never sends one)
  await builder.evaluate((w) => {
    const opener = window.opener;
    const post = opener.postMessage.bind(opener);
    window.__refuse = true;
    opener.postMessage = (msg, origin) =>
      post(
        msg.type === 'apply' && window.__refuse
          ? {
              ...msg,
              apps: { [msg.appId]: { ...msg.apps?.[msg.appId], userTemplates: [{ bad: true }] } },
              changes: { ...msg.changes, [w.id]: { width: w.width + 1 } },
            }
          : msg,
        origin,
      );
  }, widget);
  await apply.click();
  await expect(builder.getByText(/Node-RED rejected the changes: .*library.*Your changes are kept/)).toBeVisible();
  expect(await editor.evaluate((id) => RED.nodes.node(id).title, baseId)).toBe(originalTitle);
  expect(await editor.evaluate((id) => RED.nodes.node(id).width, widget.id)).toBe(widget.width);
  expect(await editor.evaluate(() => RED.nodes.dirty())).toBe(dirtyBefore);
  await expect(undo).toBeEnabled();
  await expect(apply).toBeEnabled();
  await builder.evaluate(() => (window.__refuse = false));
  // the same edit goes through once the request is valid: nothing was lost
  await apply.click();
  await expect(builder.getByText(/Applied to Node-RED/)).toBeVisible();
  expect(await editor.evaluate((id) => RED.nodes.node(id).title, baseId)).toBe('REJECTED_TITLE_MARKER');
});

test('a no-op apply keeps the edits but reports the deploy it triggered', async ({ page: editor, context }) => {
  await openTesseraSidebar(editor);
  const builder = await openBuilder(editor, context);
  await retitle(builder, 'NOOP_TITLE_MARKER');
  // the editor gets nothing to apply, yet it is dirty, so Apply & deploy deploys it
  await builder.evaluate(() => {
    const opener = window.opener;
    const post = opener.postMessage.bind(opener);
    opener.postMessage = (msg, origin) =>
      post(msg.type === 'apply' ? { ...msg, apps: {}, changes: {}, create: [], createPages: [] } : msg, origin);
  });
  await editor.evaluate(() => RED.nodes.dirty(true));
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText(/nothing to apply.*deploying.*Your changes are kept/i)).toBeVisible();
  await expect.poll(() => editor.evaluate(() => RED.nodes.dirty())).toBe(false);
  await expect(builder.getByRole('button', { name: 'Apply', exact: true })).toBeEnabled();
  await expect(builder.getByTitle('Undo (Ctrl+Z)')).toBeEnabled();
});

test('an apply without an app id is refused with a reason, before the window is pinned', async ({
  page: editor,
  context,
}) => {
  await openTesseraSidebar(editor);
  const baseId = await baseIdOf(editor);
  const originalTitle = await editor.evaluate((id) => RED.nodes.node(id).title, baseId);
  // hold the dashboard's `init` back: until it arrives the builder has no app id and sends no hello
  await context.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => setTimeout(() => ws.send(m), 1500));
    ws.onClose(() => server.close());
  });
  await editor.evaluate(() => {
    window.__hellos = [];
    window.addEventListener('message', (e) => {
      if (e.data?.source === 'tessera' && e.data.type === 'hello') window.__hellos.push(e.data.appId ?? null);
    });
  });
  const builder = await openBuilder(editor, context);
  const reply = await builder.evaluate(
    (payload) =>
      new Promise((resolve) => {
        const receive = (event) => {
          if (event.data?.source !== 'tessera' || event.data.type !== 'applied') return;
          clearTimeout(timer);
          window.removeEventListener('message', receive);
          resolve(event.data);
        };
        const timer = setTimeout(() => resolve(null), 1200);
        window.addEventListener('message', receive);
        window.opener.postMessage({ source: 'tessera', ...payload }, location.origin);
      }),
    { type: 'apply', apps: { [baseId]: { title: 'NO_APP_ID_MARKER' } }, changes: {} },
  );
  expect(await editor.evaluate(() => window.__hellos)).toEqual([]); // really unpinned
  expect(reply).toMatchObject({ type: 'applied', count: 0 });
  expect(typeof reply.rejected).toBe('string');
  expect(await editor.evaluate((id) => RED.nodes.node(id).title, baseId)).toBe(originalTitle);
});

test('hello is sent only once the dashboard app id is known', async ({ page: editor, context }) => {
  await openTesseraSidebar(editor);
  const baseId = await baseIdOf(editor);
  // hold the dashboard's `init` (it carries app.id) back for a while
  await context.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => setTimeout(() => ws.send(m), 1500));
    ws.onClose(() => server.close());
  });
  await editor.evaluate(() => {
    window.__hellos = [];
    window.addEventListener('message', (e) => {
      if (e.data?.source === 'tessera' && e.data.type === 'hello') window.__hellos.push(e.data.appId ?? null);
    });
  });
  const builder = await openBuilder(editor, context);
  await editor.waitForTimeout(700);
  expect(await editor.evaluate(() => window.__hellos)).toEqual([]);
  await expect.poll(() => editor.evaluate(() => window.__hellos), { timeout: 10_000 }).toEqual([baseId]);
  // linked for real: the pin holds, so an apply goes through
  await retitle(builder, 'HELLO_TITLE_MARKER');
  await builder.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(builder.getByText(/Applied to Node-RED/)).toBeVisible();
  expect(await editor.evaluate((id) => RED.nodes.node(id).title, baseId)).toBe('HELLO_TITLE_MARKER');
});

test('a new app id re-sent to an unpinned editor refreshes baselines and keeps pending edits', async ({
  page: editor,
  context,
}) => {
  await openTesseraSidebar(editor);
  const baseId = await baseIdOf(editor);
  let page;
  let init;
  await context.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
    page = ws;
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => {
      init ??= JSON.parse(m);
      ws.send(m);
    });
    ws.onClose(() => server.close());
  });
  const builder = await openBuilder(editor, context);
  await retitle(builder, 'RELINK_TITLE_MARKER');
  const undo = builder.getByTitle('Undo (Ctrl+Z)');
  await expect(undo).toBeEnabled();
  // the editor tab is reloaded (it forgets the pin) and the dashboard now reports another base
  await editor.reload();
  await editor.waitForFunction((id) => window.RED?.nodes?.node(id), baseId);
  const otherId = 'e2e_relink_other_base';
  await editor.evaluate((id) => {
    RED.nodes.import([{ id, type: 'tessera-base', title: 'Other app', path: 'tessera-other' }], {
      generateIds: false,
      applyNodeDefaults: true,
      markChanged: false,
    });
  }, otherId);
  await editor.evaluate(() => {
    window.__hellos = [];
    window.addEventListener('message', (e) => {
      if (e.data?.source === 'tessera' && e.data.type === 'hello') window.__hellos.push(e.data.appId ?? null);
    });
  });
  page.send(JSON.stringify({ ...init, app: { ...init.app, id: otherId } }));
  // the builder re-sent hello for the new app id; the editor answers it and the reply must leave the edit alone
  await expect.poll(() => editor.evaluate(() => window.__hellos)).toEqual([otherId]);
  await editor.waitForTimeout(500);
  await expect(undo).toBeEnabled();
  await expect(builder.getByRole('button', { name: 'Apply', exact: true })).toBeEnabled();
  // the new dashboard's draft (made before this hello) has no library yet: editing it and applying must still work
  const title = builder.getByRole('dialog', { name: 'Dashboard settings' }).getByLabel('Title', { exact: true }); // still open
  await title.fill('RELINK_OTHER_TITLE');
  await title.press('Tab');
  await builder.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(builder.getByText(/Applied to Node-RED/)).toBeVisible();
  expect(await editor.evaluate((id) => RED.nodes.node(id).title, otherId)).toBe('RELINK_OTHER_TITLE');
});

// S10-S12: one bad or unreadable library never locks the builder or loses data.
const doc = (items) => ({
  schema: 'tessera-user-template',
  version: 1,
  kind: 'page',
  layout: 'grid',
  grid: { cols: 12, rowHeight: 104 },
  items,
});
const item = (over) => ({
  id: 'i0',
  type: 'text',
  width: 3,
  height: 1,
  order: 0,
  region: 'main',
  col: null,
  row: null,
  hideOn: [],
  phoneOrder: null,
  phoneHeight: null,
  props: {},
  ...over,
});
const setLibrary = (editor, baseId, value) =>
  editor.evaluate(
    ([id, v]) => {
      RED.nodes.node(id).userTemplates = v;
      RED.nodes.dirty(true);
    },
    [baseId, value],
  );
const storedLibrary = (editor, baseId) => editor.evaluate((id) => RED.nodes.node(id).userTemplates, baseId);
const openPages = (builder) =>
  builder.getByRole('toolbar', { name: 'Layout editor' }).getByRole('button', { name: 'Pages', exact: true }).click();

test('an unreadable stored library is kept after other edits, refused for writes, and the builder says so', async ({
  page: editor,
  context,
}) => {
  await openTesseraSidebar(editor);
  const baseId = await baseIdOf(editor);
  const future = JSON.stringify([
    { id: 'future', name: 'From the future', template: { ...doc([item()]), version: 2 } },
  ]);
  await setLibrary(editor, baseId, future);
  const builder = await openBuilder(editor, context);
  await expect(builder.getByText(/saved templates of this dashboard could not be read/)).toBeVisible();

  // an unrelated edit applies, and the stored library is not replaced by the builder's empty view
  await retitle(builder, 'UNREADABLE_TITLE');
  await builder.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(builder.getByText(/Applied to Node-RED/)).toBeVisible();
  expect(await editor.evaluate((id) => RED.nodes.node(id).title, baseId)).toBe('UNREADABLE_TITLE');
  expect(await storedLibrary(editor, baseId)).toBe(future);

  // a library write from the builder is refused with a notice and leaves nothing to apply
  await openPages(builder);
  await builder.getByLabel('Import template JSON').fill(JSON.stringify(doc([item({ props: { label: 'x' } })])));
  await builder.getByRole('button', { name: 'Import template' }).click();
  await expect(builder.getByText(/saved templates of this dashboard could not be read/).first()).toBeVisible();
  await expect(builder.getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
  // nothing was saved, so the import form keeps its input and says so next to it
  await expect(builder.getByLabel('Import template JSON')).not.toHaveValue('');
  await expect(builder.getByRole('region', { name: 'User templates' }).getByRole('alert')).toContainText(
    'could not be read',
  );

  // the editor itself refuses an apply that would replace it
  const reply = await builder.evaluate(
    ([appId]) =>
      new Promise((resolve) => {
        const receive = (event) => {
          if (event.data?.source !== 'tessera' || event.data.type !== 'applied') return;
          window.removeEventListener('message', receive);
          resolve(event.data);
        };
        window.addEventListener('message', receive);
        window.opener.postMessage(
          {
            source: 'tessera',
            type: 'apply',
            appId,
            apps: { [appId]: { userTemplates: [], title: 'NOPE' } },
            changes: {},
          },
          location.origin,
        );
      }),
    [baseId],
  );
  expect(reply).toMatchObject({ type: 'applied', count: 0 });
  expect(reply.rejected).toMatch(/unreadable/);
  expect(await storedLibrary(editor, baseId)).toBe(future);
  expect(await editor.evaluate((id) => RED.nodes.node(id).title, baseId)).toBe('UNREADABLE_TITLE');
});

test('a bad entry keeps the builder linked and can be exported, renamed and deleted', async ({
  page: editor,
  context,
}) => {
  await openTesseraSidebar(editor);
  const baseId = await baseIdOf(editor);
  const stale = {
    id: 'stale',
    name: 'Stale props',
    template: doc([item({ props: { label: 'Pump', removedLater: 1 } })]),
  };
  const media = {
    id: 'media',
    name: 'Missing widget',
    template: doc([
      item({ type: 'tessera-missing-widget' }),
      item({ id: 'i1', type: 'image', props: { src: 'http://cam.local/secret.jpg' } }),
    ]),
  };
  await setLibrary(editor, baseId, JSON.stringify([stale, media]));
  const builder = await openBuilder(editor, context);
  await expect(builder.getByRole('button', { name: 'Insert saved template Stale props' })).toBeDisabled();
  await openPages(builder);
  const json = builder.getByLabel('Exported template JSON');

  // export works for both (no uncaught error), and the media endpoint is not in it
  await builder.getByRole('button', { name: 'Export JSON for Stale props' }).click();
  await expect(json).toHaveValue(/removedLater/);
  await builder.getByRole('button', { name: 'Export JSON for Missing widget' }).click();
  await expect(json).toHaveValue(/tessera-missing-widget/);
  await expect(json).not.toHaveValue(/cam\.local/);

  // rename + delete, then Apply: stored library has the rename, the deletion and the sanitized media entry
  await builder.getByLabel('Rename Missing widget').fill('Renamed media');
  await builder.getByLabel('Rename Missing widget').press('Tab');
  await builder.getByRole('button', { name: 'Delete template Stale props' }).click();
  await builder.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(builder.getByText(/Applied to Node-RED/)).toBeVisible();
  const stored = JSON.parse(await storedLibrary(editor, baseId));
  expect(stored.map((e) => e.name)).toEqual(['Renamed media']);
  expect(JSON.stringify(stored)).not.toContain('cam.local');
  expect(stored[0].template.items[0].type).toBe('tessera-missing-widget');
});

test('saving the base dialog does not overwrite a library applied after it was opened', async ({ page: editor }) => {
  await openTesseraSidebar(editor);
  const baseId = await baseIdOf(editor);
  const entry = (name) => [{ id: 'dlg', name, template: doc([item()]) }];
  await setLibrary(editor, baseId, JSON.stringify(entry('Before')));
  await editor.evaluate((id) => RED.editor.editConfig('', 'tessera-base', id), baseId);
  await expect(editor.locator('#node-config-dialog-ok')).toBeVisible();
  expect(await editor.locator('#node-config-input-userTemplates').count()).toBe(0); // not a dialog field
  const applied = JSON.stringify(entry('Applied by the builder'));
  await setLibrary(editor, baseId, applied); // what a builder Apply does while the dialog is open
  await editor.locator('#node-config-dialog-ok').click();
  await expect(editor.locator('#node-config-dialog-ok')).toBeHidden();
  expect(await storedLibrary(editor, baseId)).toBe(applied);
});

test('an entry of an extension that registers after the builder opened becomes available by itself', async ({
  page: editor,
  context,
}) => {
  await openTesseraSidebar(editor);
  const baseId = await baseIdOf(editor);
  const entry = {
    id: 'late-ext',
    name: 'Late knob',
    template: doc([item({ type: 'fgjcarlos-knob', props: { label: 'Knob' } })]),
  };
  await setLibrary(editor, baseId, JSON.stringify([entry]));
  // the dashboard's first `init` arrives without its extensions; the real one is sent once the builder is open
  let page;
  let init;
  await context.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
    page = ws;
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => {
      const msg = JSON.parse(m);
      if (msg.t !== 'init' || init) return ws.send(m);
      init = msg;
      ws.send(JSON.stringify({ ...msg, ext: {} }));
    });
    ws.onClose(() => server.close());
  });
  const builder = await openBuilder(editor, context);
  const insertInPalette = builder.getByRole('button', { name: 'Insert saved template Late knob' });
  await expect(insertInPalette).toBeDisabled();
  await openPages(builder);
  const note = builder.getByRole('dialog', { name: 'Pages' }).getByRole('note');
  await expect(note).toBeVisible();
  expect(Object.keys(init.ext)).toContain('fgjcarlos-knob');
  page.send(JSON.stringify(init)); // the extension registers; nothing else changes
  await expect(note).toBeHidden();
  await expect(insertInPalette.first()).toBeEnabled();
  await expect(builder.getByRole('button', { name: 'Insert saved template Late knob' }).last()).toBeEnabled();
});
