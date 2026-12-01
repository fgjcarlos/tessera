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
const { snapshot, sameLayout } = require('../helpers');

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
