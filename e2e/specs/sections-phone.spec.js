// #106 sections on phones and tablets (D8), fixture e2e/fixtures/sections-phone.flow.json. Page "Sections phone":
// Before / the section Pumps (tint) framing Pump 1, Pump 2 and Pump 3 (phoneOrder 0) / Beside, which lies between
// them in reading order but outside the frame / After. Page "Sections hide": a section hidden on phones over Pump 4,
// and a section without title. Page "Sections side": a sidebar layout, for the inspector.
// On a phone, and on a tablet with columns of its own, a section is a header followed by its members; a tablet that
// follows the desktop grid keeps the frame. The builder's previews must lay out like real windows of that width.
const { test, expect } = require('@playwright/test');
const { deployFlows, flows, useFlow, snapshot, sameLayout } = require('../helpers');

const id = (n) => `e2e_sp_${n}`;
const cell = (page, n) => page.locator(`[data-cell="${id(n)}"]`);
const { original } = useFlow(test);

// the cells in the order they show, top to bottom then left to right, with their boxes
async function order(page) {
  const cells = await snapshot(page);
  return cells.sort((a, b) => a.y - b.y || a.x - b.x);
}
const names = (cells) => cells.map((c) => c.id.replace('e2e_sp_', ''));

async function load(page, url, count) {
  await page.goto(url);
  await expect(page.locator('[data-cell]')).toHaveCount(count);
  await expect(page.locator('.skel')).toHaveCount(0);
  await page.waitForTimeout(400); // the builder's FLIP animation and padding transition
}

// The base node with `tabletCols`, and the dashboard serving it (deployFlows alone can return on an old init).
async function setTablet(request, tabletCols) {
  await deployFlows(
    request,
    original().map((n) => (n.type === 'tessera-base' ? { ...n, tabletCols } : n)),
  );
  await expect
    .poll(async () => (await flows(request)).find((n) => n.type === 'tessera-base').tabletCols)
    .toBe(tabletCols);
}
const frameShown = (page, n) => cell(page, n).locator('.sec').isVisible();
const headShown = (page, n) => cell(page, n).locator('.sec-head').isVisible();

for (const theme of ['dark', 'light']) {
  test(`phone, ${theme}: a header, then its members in phoneOrder, contiguous; no frame`, async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 1000 } });
    await page.addInitScript((t) => window === window.top && localStorage.setItem('tessera.theme', t), theme);
    await load(page, '/tessera/#/sections-phone', 7);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const cells = await order(page);
    // Pump 3 has phoneOrder 0: first of its block; Beside is not framed, so it comes after the block
    expect(names(cells)).toEqual(['p0', 'z', 'm3', 'm1', 'm2', 'x', 'q']);
    const by = Object.fromEntries(cells.map((c) => [c.id.replace('e2e_sp_', ''), c]));
    expect(by.z.w).toBeCloseTo(1, 2); // full width
    expect(by.z.h).toBeGreaterThan(24); // a header, not a row (104 px)
    expect(by.z.h).toBeLessThan(70);
    for (const m of ['m1', 'm2', 'm3', 'x', 'q', 'p0']) {
      expect(by[m].w).toBeCloseTo(1, 2);
      expect(by[m].h).toBeCloseTo(104, 0); // a widget keeps its row
    }
    // contiguous: only the usual 12 px gap between header and members
    expect(by.m3.y - (by.z.y + by.z.h)).toBeCloseTo(12, 0);
    expect(by.m1.y - (by.m3.y + by.m3.h)).toBeCloseTo(12, 0);
    expect(await frameShown(page, 'z')).toBe(false);
    expect(await headShown(page, 'z')).toBe(true);
    await expect(cell(page, 'z').locator('.sec-head')).toHaveText('Pumps');
    // the header takes its colour from the theme tokens
    const color = await cell(page, 'z')
      .locator('.sec-head')
      .evaluate((el) => getComputedStyle(el).color);
    const muted = await page.evaluate(() => {
      const probe = document.createElement('i');
      probe.style.color = 'var(--muted)';
      document.body.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    });
    expect(color).toBe(muted);
    await page.close();
  });
}

test('phone: members keep their heights next to a section (2 rows 220 px, 3 rows or phoneHeight 3 336 px)', async ({
  browser,
}) => {
  const heights = async (path, pre) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 1400 } });
    await load(page, `/tessera/#/${path}`, path === 'sections-rows' ? 4 : 3);
    const cells = await order(page);
    await page.close();
    return Object.fromEntries(cells.filter((c) => c.id.startsWith(`e2e_sp_${pre}_`)).map((c) => [c.id.slice(-1), c.h]));
  };
  const plain = await heights('sections-plain', 'n');
  expect(plain).toEqual({ a: 220, b: 336, c: 336 }); // the 12 × 104 grid, 12 px gaps
  expect(await heights('sections-rows', 'r')).toEqual({ ...plain, z: expect.any(Number) });
});

test('phone: a section hidden on phones hides only its header, a section without title takes no room', async ({
  browser,
}) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 1000 } });
  await load(page, '/tessera/#/sections-hide', 4);
  expect(names(await order(page))).toEqual(['m4', 'h_after']);
  await page.close();
  // on the desktop both frames are there
  const wide = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await load(wide, '/tessera/#/sections-hide', 4);
  expect(await frameShown(wide, 'hz')).toBe(true);
  expect(await frameShown(wide, 'bare')).toBe(true);
  await wide.close();
});

test('a tablet that follows the desktop grid keeps the frame and the desktop cells', async ({ browser, request }) => {
  await setTablet(request, 0);
  const page = await browser.newPage({ viewport: { width: 800, height: 1000 } });
  await load(page, '/tessera/#/sections-phone', 7);
  expect(await frameShown(page, 'z')).toBe(true);
  expect(await headShown(page, 'z')).toBe(false);
  const [z, m2, x] = await Promise.all(['z', 'm2', 'x'].map((n) => cell(page, n).boundingBox()));
  expect(m2.x).toBeGreaterThan(z.x); // still on the grid: Pump 2 inside the frame, Beside right of it
  expect(x.x).toBeGreaterThan(z.x + z.width * 0.9);
  expect(z.width).toBeGreaterThan(300); // 6 of 12 columns, not the full width
  await page.close();
});

test('a tablet with columns of its own: header and block in reading order (no phoneOrder)', async ({
  browser,
  request,
}) => {
  await setTablet(request, 8);
  for (const theme of ['dark', 'light']) {
    const page = await browser.newPage({ viewport: { width: 800, height: 1000 } });
    await page.addInitScript((t) => window === window.top && localStorage.setItem('tessera.theme', t), theme);
    await load(page, '/tessera/#/sections-phone', 7);
    const cells = await order(page);
    // reading order inside the block (Pump 3's phoneOrder is for phones only), Beside after it
    expect(names(cells).slice(0, 5)).toEqual(['p0', 'z', 'm1', 'm2', 'm3']);
    expect(names(cells).slice(5).sort()).toEqual(['q', 'x']);
    const z = cells.find((c) => c.id === id('z'));
    expect(z.w).toBeCloseTo(1, 2);
    expect(z.h).toBeLessThan(70);
    expect(await frameShown(page, 'z')).toBe(false);
    expect(await headShown(page, 'z')).toBe(true);
    await page.close();
  }
  await setTablet(request, 0);
});

// ---------------------------------------------------------------- the builder's previews = real windows

const devices = [
  { name: 'Phone', frame: 'phone', width: 390, real: 390, tablet: 0 },
  { name: 'Tablet', frame: 'tablet', width: 768, real: 800, tablet: 0 }, // follows the desktop grid: the frame
  { name: 'Tablet', frame: 'tablet', width: 768, real: 800, tablet: 8 }, // its own columns: header and block
];
const title = (d) => `${d.name} preview${d.tablet ? ` (tablet columns ${d.tablet})` : ''}`;

for (const d of devices) {
  test(`${title(d)} = a ${d.real} px window: the section page`, async ({ browser, request }) => {
    await setTablet(request, d.tablet);
    const real = await browser.newPage({ viewport: { width: d.real, height: 1000 } });
    await load(real, '/tessera/#/sections-phone', 7);
    const want = await snapshot(real);
    expect(want).toHaveLength(7);
    await real.close();
    for (const win of [1600, 700]) {
      const builder = await browser.newPage({ viewport: { width: win, height: 1100 } });
      await load(builder, '/tessera/?edit=1#/sections-phone', 7);
      const group = builder.getByRole('group', { name: 'Device preview' });
      await group.getByRole('button', { name: d.name }).click();
      await expect(builder.locator('[data-device-frame]')).toHaveAttribute('data-device-frame', d.frame);
      await expect(builder.locator('[data-device-frame]')).toHaveCSS('width', `${d.width}px`);
      await builder.waitForTimeout(400);
      sameLayout(await snapshot(builder), want);
      await builder.close();
    }
    await setTablet(request, 0);
  });
}

// ---------------------------------------------------------------- builder: the Phone preview gestures

async function phonePreview(browser) {
  const builder = await browser.newPage({ viewport: { width: 1600, height: 1100 } });
  await load(builder, '/tessera/?edit=1#/sections-phone', 7);
  await expect(builder.getByText('No changes')).toBeVisible();
  await builder.getByRole('group', { name: 'Device preview' }).getByRole('button', { name: 'Phone' }).click();
  await expect(builder.locator('[data-device-frame="phone"]')).toBeVisible();
  await builder.waitForTimeout(400);
  return builder;
}
const desktopGeo = (page) =>
  page.locator('[data-cell]').evaluateAll((cells) =>
    Object.fromEntries(
      cells.map((c) => {
        const n = (k) => Number(c.style.getPropertyValue(k));
        return [c.dataset.cell, [n('--cs'), n('--rs'), n('--w'), n('--h')]];
      }),
    ),
  );
// drops on the lower half of `to` (the upper one with `top`)
async function drag(page, from, to, top = false) {
  const a = await cell(page, from).boundingBox();
  const b = await cell(page, to).boundingBox();
  await page.mouse.move(a.x + 20, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 20, top ? b.y + 6 : b.y + b.height - 6, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(400);
}

test("Phone preview: dragging a section moves its block (and only the section's phoneOrder changes)", async ({
  browser,
}) => {
  const builder = await phonePreview(browser);
  const before = await desktopGeo(builder);
  expect(names(await order(builder))).toEqual(['p0', 'z', 'm3', 'm1', 'm2', 'x', 'q']);
  await drag(builder, 'z', 'q'); // below After
  expect(names(await order(builder))).toEqual(['p0', 'x', 'q', 'z', 'm3', 'm1', 'm2']);
  expect(await desktopGeo(builder)).toEqual(before); // phone order only: no cell, size or width changed
  await builder.keyboard.press('Control+z');
  await builder.waitForTimeout(300);
  expect(names(await order(builder))).toEqual(['p0', 'z', 'm3', 'm1', 'm2', 'x', 'q']);
  await builder.close();
});

test('Phone preview: dragging a member reorders it inside its block, a widget never lands between members', async ({
  browser,
}) => {
  const builder = await phonePreview(browser);
  await drag(builder, 'm2', 'm3', true); // Pump 2 to the top of the block
  expect(names(await order(builder))).toEqual(['p0', 'z', 'm2', 'm3', 'm1', 'x', 'q']);
  await builder.keyboard.press('Control+z');
  await builder.waitForTimeout(300);
  await drag(builder, 'q', 'm1'); // After onto Pump 1: before or after the block, not inside it
  const now = names(await order(builder));
  const block = now.indexOf('z');
  expect(now.slice(block, block + 4)).toEqual(['z', 'm3', 'm1', 'm2']);
  await builder.close();
});

test('Phone and Tablet previews: a section header has no resize handle, the desktop frame has one', async ({
  browser,
}) => {
  const builder = await browser.newPage({ viewport: { width: 1600, height: 1100 } });
  await load(builder, '/tessera/?edit=1#/sections-phone', 7);
  const handle = (n) => cell(builder, n).locator('.resize');
  await expect(handle('z')).toHaveCount(1);
  const group = builder.getByRole('group', { name: 'Device preview' });
  await group.getByRole('button', { name: 'Phone' }).click();
  await expect(handle('z')).toHaveCount(0);
  await expect(handle('m1')).toHaveCount(1); // widgets keep their phone rows handle
  await expect(cell(builder, 'z').locator('.chip-size')).toHaveText('header');
  await builder.close();
});

// ---------------------------------------------------------------- inspector

test('inspector: the Region of a section offers no stack region, a widget does', async ({ browser }) => {
  const builder = await browser.newPage({ viewport: { width: 1600, height: 1100 } });
  await load(builder, '/tessera/?edit=1#/sections-side', 3);
  await expect(builder.getByText('No changes')).toBeVisible();
  const region = builder.locator('.field', { hasText: 'Region' }).locator('select');
  await builder.getByRole('button', { name: 'Move Side zone' }).click({ position: { x: 40, y: 150 } });
  await expect(builder.getByText('Sections go in grid regions')).toBeVisible();
  await expect(region.locator('option[value="side"]')).toBeDisabled();
  await expect(region.locator('option[value="main"]')).toBeEnabled();
  await builder.getByRole('button', { name: 'Move Outside' }).click();
  await expect(builder.getByText('Sections go in grid regions')).toHaveCount(0);
  await expect(region.locator('option[value="side"]')).toBeEnabled();
  await builder.close();
});
