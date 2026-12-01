// Shared by the specs that drive the Node-RED editor.
const WebSocket = require('ws');
const { expect } = require('@playwright/test');

// Opens the editor and shows the Tessera sidebar tab. A fresh userDir asks about update
// notifications (a modal): it is answered whenever it shows up. Node-RED 4 collapses the sidebar
// tabs into a menu and 5 uses an icon bar, so the tab is opened through the editor API.
async function openTesseraSidebar(editor) {
  await editor.addLocatorHandler(editor.getByRole('button', { name: 'No, do not enable notifications' }), (b) =>
    b.click(),
  );
  await editor.goto('/');
  // The editor resets the sidebar while it loads (and show() throws before the tab exists):
  // wait for the loading overlay to go away, then show the tab.
  await editor.waitForFunction(
    () => window.RED?.sidebar && !document.querySelector('#red-ui-loading-progress')?.offsetParent,
  );
  // Then retry show() until the tab is registered (it throws before) and its content is visible.
  await editor
    .waitForFunction(() => {
      try {
        RED.sidebar.show('tessera');
      } catch {
        return false;
      }
      return !!document.querySelector('.tessera-sidebar')?.offsetParent;
    })
    .catch((e) => {
      throw new Error(`The Tessera sidebar tab never showed in the Node-RED editor: ${e.message}`);
    });
}

// Waits until the element stopped moving (two equal bounding boxes in a row) and returns the box.
// The builder animates layout shifts (padding-left transition when the palette opens, FLIP on
// cells), so a box taken right after the element appears is stale by the time the mouse uses it.
async function settledBox(locator, { expect }) {
  let prev;
  await expect
    .poll(async () => {
      const cur = JSON.stringify(await locator.boundingBox());
      const same = cur === prev;
      prev = cur;
      return same;
    })
    .toBe(true);
  return JSON.parse(prev);
}

// Full deploy of `flows` that resolves once the dashboard has the result. POST /flows answers
// before the new nodes exist (Node-RED returns the revision "asynchronously to the actual start")
// and the hub then re-sends `init` to every browser 250 ms after the last widget changed. A spec
// that goes on right away gets that late `init`, built from the server state, over whatever it
// did meanwhile (a stale value over a fresh local change). So: listen on the dashboard socket and
// wait for the first `init` after the deploy that lists exactly the widgets of `flows`.
async function deployFlows(request, flows) {
  const widgets = (list) =>
    list
      .map((w) => w.id ?? w)
      .sort()
      .join();
  const want = widgets(flows.filter((n) => typeof n.page === 'string'));
  const sock = new WebSocket(`${process.env.E2E_BASE_URL.replace(/^http/, 'ws')}/tessera/ws`);
  let deployed = false;
  const settled = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the dashboard did not get the deployed flows in 30 s')), 30_000);
    sock.on('error', reject);
    sock.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (deployed && m.t === 'init' && widgets(m.widgets) === want) (clearTimeout(timer), resolve());
    });
  });
  settled.catch(() => {}); // reported by the await below, not as an unhandled rejection
  try {
    await new Promise((resolve, reject) => (sock.once('open', resolve), sock.once('error', reject)));
    const res = await request.post('/flows', { data: flows, headers: { 'Node-RED-Deployment-Type': 'full' } });
    if (!res.ok()) throw new Error(`POST /flows failed: ${res.status()}`);
    deployed = true;
    await settled;
  } finally {
    sock.close();
  }
}

const flows = async (request) => (await request.get('/flows')).json();

// For a spec that deploys or edits the flow of the shared Node-RED instance: remembers the flow as
// found and puts it back after the spec's tests (and before each one with `each`). With `fixture`
// (a flow array), deploys it first. Call it at the top level of the spec. Returns `original()`.
function useFlow(test, { fixture, each = false } = {}) {
  let original;
  const restore = (request) => deployFlows(request, original);
  test.beforeAll(async ({ request }) => {
    original = await flows(request);
    if (fixture) await deployFlows(request, fixture);
  });
  if (each) test.beforeEach(({ request }) => restore(request));
  test.afterAll(({ request }) => restore(request));
  return { original: () => original };
}

// Collects console errors and uncaught page errors of `page` into `problems` (for a final empty-check).
const watchErrors = (problems) => (page, where) => {
  page.on('console', (m) => m.type() === 'error' && problems.push(`${where} console: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`${where} pageerror: ${e.message}`));
};

// The layout of a page (every cell's box inside its board) and the comparison used by the specs that
// check a preview frame against a real window of the same width.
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

module.exports = { openTesseraSidebar, settledBox, deployFlows, flows, useFlow, watchErrors, snapshot, sameLayout };
