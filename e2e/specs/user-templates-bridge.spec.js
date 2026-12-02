// T2 persistence and bridge contract. T3 owns the builder's Save/manage UI.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, flows, useFlow } = require('../helpers');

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
  const openBase = () => editor.evaluate((id) => RED.editor.editConfig('', 'tessera-base', id), baseId);
  await openBase();
  const field = editor.locator('#node-config-input-userTemplates');
  await expect(field).toHaveValue('[]');
  await field.evaluate((element, value) => {
    element.value = value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, json);
  await editor.locator('#node-config-dialog-ok').click();
  expect(await editor.evaluate((id) => RED.nodes.node(id).userTemplates, baseId)).toBe(json);
  await expect(editor.locator('#node-config-dialog-ok')).toBeHidden();
  await openBase();
  await expect(editor.locator('#node-config-dialog-ok')).toBeVisible();
  await expect(field).toHaveValue(json);
  await editor.locator('#node-config-dialog-cancel').click();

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
  expect(await exchange({ type: 'hello' })).toEqual({ source: 'tessera', type: 'state', bridge: 26 });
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
  expect(currentHello).toMatchObject({ type: 'state', bridge: 26 });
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
  const deployedLibrary = async () => (await flows(request)).find((node) => node.id === baseId)?.userTemplates;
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
