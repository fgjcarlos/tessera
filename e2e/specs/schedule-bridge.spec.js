// #296 S6: the editor side of the schedules bridge, driven from a builder window without its UI. `state` lists the
// schedule nodes, one `schedules` message edits and creates in ONE history entry, a malformed batch changes nothing.
// Flow: e2e/fixtures/schedule-bridge.flow.json (loaded with the others by global-setup).
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, useFlow } = require('../helpers');

useFlow(test, { each: true });

const A = 'e2e_sb_a';
const B = 'e2e_sb_b';
const SLOT = { name: 'Late', days: ['mon', 'tue'], start: '14:00', end: '22:00' };

async function openBuilder(editor, context) {
  await openTesseraSidebar(editor);
  const baseId = await editor.evaluate(() => {
    let id;
    RED.nodes.eachConfig((n) => {
      if (!id && n.type === 'tessera-base') id = n.id;
    });
    return id;
  });
  expect(baseId).toBeTruthy();
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    editor.locator('.tessera-page[data-id="p1"]').getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  await expect(builder).toHaveURL(/\?edit=1#\/overview$/);
  await expect(builder.locator('[data-cell]').first()).toBeVisible(); // its own hello is answered by now
  // posts `message` to the editor and returns the next `count` messages it answers with (null on a 3 s silence)
  // `unlinked`: sent from a frame named like the builder window that never said hello with an appId
  const exchange = (message, count = 1, unlinked = false) =>
    builder.evaluate(
      ([payload, count, unlinked]) =>
        new Promise((resolve) => {
          const got = [];
          let me = window;
          if (unlinked) {
            const frame = document.createElement('iframe');
            frame.name = 'tessera-layout';
            document.body.append(frame);
            me = frame.contentWindow;
          }
          const receive = (event) => {
            if (event.data?.source !== 'tessera' || !/^(state|schedules-applied|deployed)$/.test(event.data.type))
              return;
            got.push(event.data);
            if (got.length < count) return;
            clearTimeout(timer);
            me.removeEventListener('message', receive);
            resolve(got);
          };
          const timer = setTimeout(() => {
            me.removeEventListener('message', receive);
            resolve(null);
          }, 3000);
          me.addEventListener('message', receive);
          // the frame's own function, so the editor sees the frame (not the builder) as the sender
          me.Function('m', 'o', 'top.opener.postMessage({ source: "tessera", ...m }, o)')(payload, location.origin);
        }),
      [message, count, unlinked],
    );
  return { baseId, builder, exchange };
}

const nodeOf = (editor, id) =>
  editor.evaluate((nid) => {
    const n = RED.nodes.node(nid);
    return (
      n && { name: n.name, tag: n.tag, tz: n.tz, slots: n.slots, exceptions: n.exceptions, z: n.z, wires: n.wires }
    );
  }, id);

test('state lists every schedule node, sorted by name', async ({ page: editor, context }) => {
  const { baseId, exchange } = await openBuilder(editor, context);
  const [state] = await exchange({ type: 'hello', appId: baseId });
  expect(state.type).toBe('state');
  expect(Array.isArray(state.schedules)).toBe(true);
  const mine = state.schedules.filter((s) => s.id.startsWith('e2e_sb_'));
  expect(mine).toEqual([
    {
      id: A,
      z: 'e2e_sb_tab',
      name: 'e2e sb Alpha',
      tag: 'sb.alpha',
      tz: 'Europe/Madrid',
      slots: [{ name: 'Morning', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '06:00', end: '14:00' }],
      exceptions: [{ from: '2026-12-25', to: '', start: '', end: '', name: '' }],
    },
    {
      id: B,
      z: 'e2e_sb_tab',
      name: 'e2e sb Beta',
      tag: '',
      tz: '',
      slots: [{ name: 'Night', days: ['sat', 'sun'], start: '22:00', end: '06:00' }],
      exceptions: [],
    },
  ]);
  const names = state.schedules.map((s) => s.name);
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
});

test('an edit and a create are one history entry: one undo reverts both', async ({ page: editor, context }) => {
  const { baseId, exchange } = await openBuilder(editor, context);
  await exchange({ type: 'hello', appId: baseId });
  const before = await nodeOf(editor, A);
  const dirtyBefore = await editor.evaluate(() => RED.nodes.dirty());
  const nodesBefore = await editor.evaluate(() => {
    let n = 0;
    RED.nodes.eachNode(() => n++);
    return n;
  });
  await editor.evaluate(() => {
    window.__pushes = [];
    const push = RED.history.push.bind(RED.history);
    RED.history.push = (ev) => (window.__pushes.push(ev.t), push(ev));
  });
  const [applied, state] = await exchange(
    {
      type: 'schedules',
      deploy: false,
      items: [
        { id: A, name: ' Renamed ', tag: 'sb.renamed', tz: 'UTC', slots: [SLOT], exceptions: [] },
        {
          id: 'new:1',
          name: 'Created',
          tag: 'sb.new',
          tz: '',
          slots: [SLOT],
          exceptions: [{ from: '2026-01-01', to: '', start: '', end: '', name: '' }],
        },
      ],
    },
    2,
  );
  expect(applied).toMatchObject({ type: 'schedules-applied', count: 2, deploying: false });
  expect(applied.rejected).toBeUndefined();
  const realId = applied.created['new:1'];
  expect(realId).toBeTruthy();
  expect(realId).not.toBe('new:1');
  // the edit is stored as the node dialog stores it (trimmed), the node is marked changed, the new one has no wires
  expect(await nodeOf(editor, A)).toMatchObject({
    name: 'Renamed',
    tag: 'sb.renamed',
    tz: 'UTC',
    slots: [SLOT],
    exceptions: [],
  });
  expect(await nodeOf(editor, realId)).toMatchObject({
    name: 'Created',
    tag: 'sb.new',
    z: await editor.evaluate(() => RED.workspaces.active()),
  });
  expect(await editor.evaluate((id) => RED.nodes.getAllFlowNodes(RED.nodes.node(id)).length, realId)).toBe(1); // no wires
  expect(await editor.evaluate(() => RED.nodes.node('e2e_sb_a').changed)).toBe(true);
  expect(await editor.evaluate((id) => RED.nodes.node(id).changed, realId)).toBe(true);
  // one entry, and the fresh state lists the new node and the new values
  expect(await editor.evaluate(() => window.__pushes)).toEqual(['multi']);
  expect(state.type).toBe('state');
  expect(state.schedules.find((s) => s.id === realId)).toMatchObject({ name: 'Created', tag: 'sb.new' });
  expect(state.schedules.find((s) => s.id === A)).toMatchObject({ name: 'Renamed', slots: [SLOT] });

  await editor.evaluate(() => RED.history.pop());
  expect(await nodeOf(editor, A)).toEqual(before);
  expect(await nodeOf(editor, realId)).toBeFalsy();
  expect(await editor.evaluate(() => RED.nodes.dirty())).toBe(dirtyBefore);
  expect(
    await editor.evaluate(() => {
      let n = 0;
      RED.nodes.eachNode(() => n++);
      return n;
    }),
  ).toBe(nodesBefore);
});

test('a malformed batch, or a window not linked to the dashboard, changes nothing', async ({
  page: editor,
  context,
}) => {
  const { baseId, exchange } = await openBuilder(editor, context);
  // not linked: no hello with an appId yet
  const [unlinked] = await exchange(
    { type: 'schedules', items: [{ id: A, name: 'X', slots: [], exceptions: [] }] },
    1,
    true,
  );
  expect(unlinked).toMatchObject({ type: 'schedules-applied', count: 0, deploying: false, created: {} });
  expect(unlinked.rejected).toMatch(/not linked/);

  await exchange({ type: 'hello', appId: baseId });
  const before = [await nodeOf(editor, A), await nodeOf(editor, B)];
  const dirtyBefore = await editor.evaluate(() => RED.nodes.dirty());
  await editor.evaluate(() => {
    window.__pushes = 0;
    const push = RED.history.push.bind(RED.history);
    RED.history.push = (ev) => (window.__pushes++, push(ev));
  });
  const good = { id: A, name: 'GOOD_MARKER', slots: [], exceptions: [] };
  const bad = [
    [good, 42],
    [good, null],
    [good, { id: B, name: 'x', slots: 'nope', exceptions: [] }],
    [good, { id: B, name: 'x', slots: [], exceptions: {} }],
    [good, { id: 'new:1', name: 'x', slots: [null], exceptions: [] }],
    [good, { id: 'e2e_sb_missing', name: 'x', slots: [], exceptions: [] }],
    [
      good,
      { id: 'new:2', name: 'x', slots: [], exceptions: [] },
      { id: 'new:2', name: 'y', slots: [], exceptions: [] },
    ],
    'not an array',
  ];
  for (const items of bad) {
    const [reply, ...more] = (await exchange({ type: 'schedules', items }, 1)) ?? [];
    expect(reply, JSON.stringify(items)).toMatchObject({
      type: 'schedules-applied',
      count: 0,
      created: {},
      deploying: false,
    });
    expect(typeof reply.rejected).toBe('string');
    expect(more).toEqual([]);
    expect([await nodeOf(editor, A), await nodeOf(editor, B)]).toEqual(before);
    expect(await editor.evaluate(() => RED.nodes.dirty())).toBe(dirtyBefore);
    expect(await editor.evaluate(() => window.__pushes)).toBe(0);
    expect(
      await editor.evaluate(() => {
        let created = 0;
        RED.nodes.eachNode((n) => n.type === 'tessera-schedule' && n.id.startsWith('e2e_sb_') === false && created++);
        return created;
      }),
    ).toBe(0);
  }
});
