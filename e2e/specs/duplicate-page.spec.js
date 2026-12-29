// #92 duplicate page: from the editor sidebar and from the builder's Pages panel. Both name the
// copy `<path>-copy`, `-copy-2`…; the builder one copies deployed and builder-only widgets without
// wires into the new page's group, places the copy after the original, and undo/redo cover it.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, flows, useFlow, watchErrors } = require('../helpers');

const PAGE_ID = 'e2e_dup_page'; // e2e/fixtures/duplicate.flow.json: "Dup", a button (wired) and a gauge
test.use({ viewport: { width: 1600, height: 900 } });

const center = async (locator) => {
  const b = await locator.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

useFlow(test);

async function openSidebar(editor) {
  await openTesseraSidebar(editor);
  const row = editor.locator(`.tessera-page[data-id="${PAGE_ID}"]`);
  await expect(row).toContainText('/dup · 2 widgets');
  return row;
}

test('sidebar: Duplicate names the copy <path>-copy', async ({ page: editor }) => {
  const row = await openSidebar(editor);
  await row.locator('button[title="Page actions"]').click();
  await editor.getByText('Duplicate', { exact: true }).click();
  await expect(editor.locator('.tessera-page', { hasText: '/dup-copy · 2 widgets' })).toBeVisible();
  const paths = await editor.evaluate(() => {
    const out = [];
    RED.nodes.eachConfig((n) => {
      if (n.type === 'tessera-page') out.push(n.path);
    });
    return out;
  });
  expect(paths).toContain('dup-copy');
});

test('sidebar: the copy of a page keeps its roles', async ({ page: editor }) => {
  const row = await openSidebar(editor);
  await editor.evaluate((id) => (RED.nodes.node(id).roles = 'operator, admin'), PAGE_ID);
  await row.locator('button[title="Page actions"]').click();
  await editor.getByText('Duplicate', { exact: true }).click();
  await expect(editor.locator('.tessera-page', { hasText: '/dup-copy · 2 widgets' })).toBeVisible();
  const roles = await editor.evaluate(() => {
    let copy;
    RED.nodes.eachConfig((n) => {
      if (n.type === 'tessera-page' && n.path === 'dup-copy') copy = n;
    });
    return copy.roles;
  });
  expect(roles).toBe('operator, admin');
});

test('builder: duplicate a page with its widgets, undo/redo, Apply & deploy', async ({
  page: editor,
  context,
  request,
}) => {
  const problems = [];
  const watch = watchErrors(problems);
  watch(editor, 'editor');
  const row = await openSidebar(editor);
  const [builder] = await Promise.all([
    context.waitForEvent('page'),
    row.getByRole('button', { name: 'Edit layout' }).click(),
  ]);
  watch(builder, 'builder');
  await expect(builder).toHaveURL(/\?edit=1#\/dup$/);
  await expect(builder.getByText('No changes')).toBeVisible();
  const cells = builder.locator('[data-cell]');
  await expect(cells).toHaveCount(2);

  // --- a builder-only widget on the page (not applied yet): the copy must carry it too
  const palette = builder.getByRole('complementary', { name: 'Components' });
  const board = builder.locator('[data-region="main"]');
  const target = await board.boundingBox();
  const from = await center(palette.getByRole('button', { name: 'Add Gauge' }));
  await builder.mouse.move(from.x, from.y);
  await builder.mouse.down();
  await builder.mouse.move(target.x + target.width / 2, target.y + target.height - 40, { steps: 8 });
  await builder.mouse.up();
  await expect(cells).toHaveCount(3);

  // --- Pages panel → Duplicate: opens the copy, with the 3 widgets, right after the original
  await builder.getByRole('button', { name: 'Pages', exact: true }).click();
  const titles = () => builder.getByRole('textbox', { name: 'Page title' }).evaluateAll((l) => l.map((i) => i.value));

  // every row action sits fully inside the page list (the Delete button was clipped at its right edge)
  const list = builder.getByRole('dialog', { name: 'Pages' }).locator('ul');
  const inside = await list.evaluate((p) => {
    const box = p.getBoundingClientRect();
    return [...p.querySelectorAll('li button')].map((b) => {
      const r = b.getBoundingClientRect();
      return { name: b.getAttribute('aria-label'), ok: r.left >= box.left && r.right <= box.right };
    });
  });
  expect(inside.filter((b) => !b.ok)).toEqual([]);
  expect(inside.map((b) => b.name)).toContain('Delete Dup');
  await builder.getByRole('button', { name: 'Duplicate Dup', exact: true }).click();
  await expect(builder).toHaveURL(/#\/dup-copy$/);
  await expect(cells).toHaveCount(3);
  const after = await titles();
  expect(after[after.indexOf('Dup') + 1]).toBe('Dup (copy)');

  // --- one undo step removes the page and its widgets; redo brings them back
  await builder.keyboard.press('Control+z');
  await expect.poll(titles).not.toContain('Dup (copy)');
  await builder.keyboard.press('Control+Shift+z');
  await expect.poll(titles).toContain('Dup (copy)');
  await builder.evaluate(() => (location.hash = '#/dup-copy')); // the copy's own page
  await expect(cells).toHaveCount(3);

  // --- a second copy of the original: dup-copy-2, right after the original
  await builder.evaluate(() => (location.hash = '#/dup'));
  await builder.getByRole('button', { name: 'Duplicate Dup', exact: true }).click();
  await expect(builder).toHaveURL(/#\/dup-copy-2$/);

  // --- Apply & deploy
  await builder.getByRole('button', { name: 'Apply & deploy' }).click();
  await expect(builder.getByText('Applied and deploying…')).toBeVisible();
  const pages = async () =>
    (await flows(request)).filter((n) => n.type === 'tessera-page').sort((a, b) => a.order - b.order);
  await expect.poll(async () => (await pages()).some((p) => p.path === 'dup-copy-2'), { timeout: 15_000 }).toBe(true);

  const all = await flows(request);
  const ps = await pages();
  const paths = ps.map((p) => p.path);
  const i = paths.indexOf('dup');
  expect(paths.slice(i, i + 3)).toEqual(['dup', 'dup-copy-2', 'dup-copy']); // the newest copy sits right after
  expect(new Set(ps.map((p) => p.order)).size).toBe(ps.length); // renumbered: no ties
  const copy = ps.find((p) => p.path === 'dup-copy');
  expect(copy.title).toBe('Dup (copy)');
  expect(copy.uiIcon).toBe('files');

  const widgetsOf = (p) => all.filter((n) => n.page === p.id);
  expect(widgetsOf(ps[i])).toHaveLength(3); // the original keeps its widgets (+ the applied gauge)
  const groupIds = [];
  for (const path of ['dup-copy', 'dup-copy-2']) {
    const ws = widgetsOf(ps.find((p) => p.path === path));
    expect(ws.map((w) => w.type).sort()).toEqual(['tessera-button', 'tessera-gauge', 'tessera-gauge']);
    ws.forEach((w) => expect(w.wires.flat()).toEqual([])); // no wires
    const btn = ws.find((w) => w.type === 'tessera-button');
    expect([btn.payload, btn.label]).toEqual(['dup-payload', 'Dup button']); // a full copy of the node
    expect(ws.find((w) => w.unit === 'kW')).toBeTruthy();
    // all in one group, the new page's, in the Tessera UI flow
    expect(new Set(ws.map((w) => w.g)).size).toBe(1);
    const group = all.find((n) => n.type === 'group' && n.id === ws[0].g);
    expect(group?.name).toBe('Dup (copy)');
    groupIds.push(group.id);
  }
  expect(new Set(groupIds).size).toBe(2);
  const tab = all.find((n) => n.type === 'tab' && n.label === 'Tessera UI');
  expect(widgetsOf(copy).every((w) => w.z === tab.id)).toBe(true);
  // the original's button keeps its wire
  expect(all.find((n) => n.id === 'e2e_dup_button').wires).toEqual([['e2e_dup_debug']]);

  expect(problems).toEqual([]);
});
