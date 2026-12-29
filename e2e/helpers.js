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
  // The editor shows its first sidebar tab when its load ends, in the step that reveals the header toolbar (hidden
  // until then on Node-RED 4 and 5; the loading overlay is no sign, it is also hidden before the load starts).
  await editor.waitForFunction(
    () => window.RED?.sidebar && !!document.querySelector('.red-ui-header-toolbar')?.offsetParent,
  );
  // Then show() it until the tab is registered (it throws before) and its content stays visible for 2 s: Node-RED
  // (seen on 4) switches the sidebar back to Info once more after its load, and a row checked by text is still in
  // the hidden tab, so a later click waits on a button that never shows (#319).
  await editor
    .waitForFunction(
      () => {
        if (!document.querySelector('.tessera-sidebar')?.offsetParent) {
          window.__tesseraShownAt = 0;
          try {
            RED.sidebar.show('tessera');
          } catch {}
          return false;
        }
        window.__tesseraShownAt ||= Date.now();
        return Date.now() - window.__tesseraShownAt >= 2000;
      },
      null,
      { polling: 100 },
    )
    .catch((e) => {
      throw new Error(`The Tessera sidebar tab never showed in the Node-RED editor: ${e.message}`);
    });
}

// Waits until the element stopped moving and returns its box. The builder animates layout shifts
// (padding-left transition when the palette opens, FLIP on cells), so a box taken right after the
// element appears is stale by the time the mouse uses it. Still means: the same box in two painted
// frames in a row, with nothing animating the element or what contains it. Two equal reads from here
// are not enough (#248): on a busy machine no frame is painted between them.
async function settledBox(locator, { expect }) {
  await expect
    .poll(() =>
      locator.evaluate(async (el) => {
        const box = () => JSON.stringify(el.getBoundingClientRect());
        const animated = (e) =>
          e.getAnimations().some((a) => a.playState === 'running' && a.effect.getTiming().iterations !== Infinity);
        for (let prev, same = 0; same < 2;) {
          await new Promise((r) => requestAnimationFrame(r));
          if (!el.isConnected) return false; // replaced meanwhile: find it again
          let moving = false;
          for (let e = el; e && !moving; e = e.parentElement) moving = animated(e);
          const cur = box();
          same = !moving && cur === prev ? same + 1 : 0;
          prev = cur;
        }
        return true;
      }),
    )
    .toBe(true);
  return locator.boundingBox();
}

// Full deploy of `flows` that resolves once the dashboard has the result. POST /flows answers
// before the new nodes exist (Node-RED returns the revision "asynchronously to the actual start")
// and the hub then re-sends `init` to every browser 250 ms after the last widget changed. A spec
// that goes on right away gets that late `init`, built from the server state, over whatever it
// did meanwhile (a stale value over a fresh local change). So: listen on the dashboard socket and
// wait for the first `init` after the deploy that lists exactly the widgets of `flows`.
// #392: Node-RED takes a node without x/y for a config node, and a config node with a property
// equal to its own id (e.g. label) aborts the whole flow start ("Circular config node dependency").
// The editor always sets x/y, so widgets written without them get one here.
async function deployFlows(request, nodes) {
  const flows = nodes.map((n) => (typeof n.page === 'string' && !('x' in n) ? { ...n, x: 0, y: 0 } : n));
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

// For a request that can be sent twice (a read, an inject of a fixed value): one whose connection was cut is sent again.
const again = async (ask) => {
  for (let tries = 1; ; tries++) {
    try {
      return await ask();
    } catch (e) {
      if (tries >= 3 || !/ECONNRESET/.test(e.message)) throw e;
    }
  }
};

// Node-RED closes the connections while it restarts the flows after a deploy.
const flows = (request) => again(async () => (await request.get('/flows')).json());

// #196: the toolbar's rung depends on the window width and on the selection, so a spec cannot know
// whether the device picker is in the bar or in the More menu at a given moment. The menu's Preview
// section is a resident: these reach it there at every width, with the same names and no retries.
const moreMenu = (page) => page.getByRole('menu', { name: 'More actions' });
async function pickDevice(page, name) {
  await page.getByRole('toolbar', { name: 'Layout editor' }).getByRole('button', { name: 'More' }).click();
  await moreMenu(page).getByRole('menuitemradio', { name, exact: true }).click();
}
async function rotatePreview(page) {
  await page.getByRole('toolbar', { name: 'Layout editor' }).getByRole('button', { name: 'More' }).click();
  await moreMenu(page)
    .getByRole('menuitem', { name: /^Rotate to / })
    .click();
}
async function pickPreviewData(page, name) {
  await page.getByRole('toolbar', { name: 'Layout editor' }).getByRole('button', { name: 'More' }).click();
  await moreMenu(page).getByRole('menuitemradio', { name, exact: true }).click();
}

// The builder toolbar's Revert lives in the More menu (#196): it is rare and destructive with no
// confirmation, so it is never one misclick away from Undo, and the bar drops it at every width.
async function revert(builder) {
  await builder.getByRole('toolbar', { name: 'Layout editor' }).getByRole('button', { name: 'More' }).click();
  await builder
    .getByRole('menu', { name: 'More actions' })
    .getByRole('menuitem', { name: 'Revert unapplied changes' })
    .click();
}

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
  // #342: the console line of a failed load has no URL; this names it (same "status of N (Text)" wording)
  page.on(
    'response',
    (r) =>
      r.status() >= 400 && problems.push(`${where} response: ${r.url()}: status of ${r.status()} (${r.statusText()})`),
  );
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

module.exports = {
  openTesseraSidebar,
  settledBox,
  deployFlows,
  flows,
  again,
  useFlow,
  watchErrors,
  snapshot,
  sameLayout,
  revert,
  pickDevice,
  rotatePreview,
  pickPreviewData,
};
