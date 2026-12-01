// Drift guard for the device preview (#104): the builder's Tablet and Phone previews carry their own
// copy of the page layout rules (builder/DeviceFrame.svelte, !important, scoped to the frame) because
// the dashboard itself follows the window with @media. This spec renders the same pages in the
// preview and in a real window of that width and compares the layout of every cell: order, column
// and row spans and position (relative to its board). The builder window is wide (desktop @media
// active) and narrow (phone @media active) so a rule leaking from the window into the frame shows up.
// Fixture e2e/fixtures/parity.flow.json: sidebar-right pages with placed widgets, compact types,
// phoneOrder, phoneHeight and a stack region; the second one fits the screen. Per-device hiding is
// compared by the set of widgets: the preview keeps hidden widgets as ghosts (they take their slot).
const { test, expect } = require('@playwright/test');

const devices = [
  { name: 'Tablet', frame: 'tablet', width: 768, real: 800 },
  { name: 'Phone', frame: 'phone', width: 390, real: 390 },
  // rotated: a landscape phone is 844 px wide and lays out like an 844 px window (the tablet layout)
  { name: 'Phone', landscape: true, frame: 'phone', width: 844, real: 844 },
];
const title = (d) => `${d.name}${d.landscape ? ' landscape' : ''}`;
const select = async (builder, d) => {
  const group = builder.getByRole('group', { name: 'Device preview' });
  await group.getByRole('button', { name: d.name }).click();
  if (d.landscape) await group.getByRole('button', { name: 'Rotate to landscape' }).click();
  await expect(builder.locator('[data-device-frame]')).toHaveCSS('width', `${d.width}px`);
};
const PAGES = ['parity', 'parity-fit'];

// Every cell: id, and its box relative to its board (x and width as a fraction of the board).
const REGIONS = ['main', 'band', 'col2', 'side', 'left', 'right'];
const snapshot = (page) =>
  page.locator('[data-cell]').evaluateAll(
    (cells, REGIONS) =>
      cells
        .map((c) => {
          const r = c.getBoundingClientRect();
          const b = c.closest('.board').getBoundingClientRect();
          return {
            id: c.dataset.cell,
            region: [...c.closest('.board').classList].find((n) => REGIONS.includes(n)),
            x: (r.x - b.x) / b.width,
            w: r.width / b.width,
            y: r.y - b.y,
            h: r.height,
            shown: r.width > 0,
          };
        })
        .filter((c) => c.shown),
    REGIONS,
  );

const sameLayout = (frame, real) => {
  const order = (l) => l.sort((a, b) => a.region.localeCompare(b.region) || a.y - b.y || a.x - b.x).map((c) => c.id);
  expect(order([...frame])).toEqual(order([...real]));
  const byId = Object.fromEntries(real.map((c) => [c.id, c]));
  for (const c of frame) {
    const o = byId[c.id];
    // fractions differ a little (the gap is in px, the real window has its page padding): 3 %
    expect(Math.abs(c.x - o.x), `${c.id} x`).toBeLessThan(0.03);
    expect(Math.abs(c.w - o.w), `${c.id} width`).toBeLessThan(0.03);
    expect(Math.abs(c.y - o.y), `${c.id} y`).toBeLessThan(2);
    expect(Math.abs(c.h - o.h), `${c.id} height`).toBeLessThan(2);
  }
};

async function load(page, url) {
  await page.goto(url);
  await expect(page.locator('[data-cell]').first()).toBeVisible();
  await expect(page.locator('.skel')).toHaveCount(0);
  await page.waitForTimeout(400); // the builder's FLIP animation and padding transition
}

for (const d of devices) {
  for (const path of PAGES) {
    test(`${title(d)} preview = a ${d.real} px window: ${path}`, async ({ browser }) => {
      const real = await browser.newPage({ viewport: { width: d.real, height: 900 } });
      await load(real, `/tessera/#/${path}`);
      const want = await snapshot(real);
      expect(want.length).toBe(7);
      await real.close();

      for (const win of [1600, 700]) {
        const builder = await browser.newPage({ viewport: { width: win, height: 1000 } });
        await load(builder, `/tessera/?edit=1#/${path}`);
        await select(builder, d);
        await expect(builder.locator('[data-device-frame]')).toHaveAttribute('data-device-frame', d.frame);
        await builder.waitForTimeout(400);
        sameLayout(await snapshot(builder), want);
        await builder.close();
      }
    });
  }
}

// The set of widgets: what the dashboard hides on a device is a ghost in the preview.
test('hidden widgets: the preview ghosts what a real window hides (device page)', async ({ browser }) => {
  for (const d of devices) {
    const real = await browser.newPage({ viewport: { width: d.real, height: 900 } });
    await load(real, '/tessera/#/device');
    const shown = (await snapshot(real)).map((c) => c.id).sort();
    await real.close();

    const builder = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    await load(builder, '/tessera/?edit=1#/device');
    await select(builder, d);
    await expect(builder.locator('[data-device-frame]')).toHaveAttribute('data-device-frame', d.frame);
    await builder.waitForTimeout(400);
    const all = await builder.locator('[data-cell]').evaluateAll((l) => l.map((c) => c.dataset.cell).sort());
    const ghosts = await builder
      .locator('[data-cell]:has([data-ghost])')
      .evaluateAll((l) => l.map((c) => c.dataset.cell).sort());
    expect(all.filter((id) => !ghosts.includes(id))).toEqual(shown);
    await builder.close();
  }
});
