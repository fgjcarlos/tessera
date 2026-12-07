// #204: a browser receives the state of the page it shows, not of the others. The socket frames are read with
// `page.on('websocket')` (or, when a spec has to hold or drop frames, `routeWebSocket`). Pages and flow:
// e2e/fixtures/per-page.flow.json (two pages, a text on each, `GET /e2e/pp/<a|b>/<value>` sets one, a button that
// answers its presser through `_client`). The spec deploys nothing.
const { test, expect } = require('@playwright/test');

const A = '#/perpage-a';
const B = '#/perpage-b';
const cell = (page, id) => page.locator(`[data-cell="${id}"]`);
const set = async (request, which, value) => expect((await request.get(`/e2e/pp/${which}/${value}`)).ok()).toBe(true);

/** Every frame of the dashboard socket(s) this page opens: { url, dir: 'in' | 'out', msg }. */
function frames(page) {
  const log = [];
  page.on('websocket', (ws) => {
    const rec = (dir) => (f) => log.push({ url: ws.url(), dir, msg: JSON.parse(f.payload) });
    ws.on('framereceived', rec('in'));
    ws.on('framesent', rec('out'));
  });
  return log;
}
const touches = (log, id) =>
  log.filter((f) => f.dir === 'in' && ['state', 'append', 'sample'].includes(f.msg.t) && f.msg.id === id);
const init = (log) => log.find((f) => f.dir === 'in' && f.msg.t === 'init');

test('a browser on page A gets no state of page B, and its socket says which page it shows', async ({
  page,
  request,
}) => {
  await set(request, 'a', 'a-1');
  await set(request, 'b', 'b-1');
  const log = frames(page);
  await page.goto(`/tessera/${A}`);
  await expect(cell(page, 'e2e_pp_a_text')).toContainText('a-1');

  const first = init(log);
  expect(new URL(first.url).searchParams.get('page')).toBe('perpage-a');
  const defs = Object.fromEntries(first.msg.widgets.map((w) => [w.id, w]));
  expect(first.msg.page).toBe('e2e_pp_page_a');
  expect(defs.e2e_pp_a_text.state.value).toBe('a-1');
  expect(defs.e2e_pp_b_text, 'the widgets of the other page are known (nav, preload)').toBeTruthy();
  expect('state' in defs.e2e_pp_b_text, 'but without their state').toBe(false);

  // an update of B, then one of A: the stream is ordered, so when A's has landed B's would have too
  await set(request, 'b', 'b-2');
  await set(request, 'a', 'a-2');
  await expect(cell(page, 'e2e_pp_a_text')).toContainText('a-2');
  expect(touches(log, 'e2e_pp_b_text')).toEqual([]);
  expect(touches(log, 'e2e_pp_a_text').length).toBeGreaterThan(0);
});

test('switching to B: skeleton first, then B as it is now, never the value of the last visit (S3, S7)', async ({
  page,
  request,
}) => {
  await set(request, 'a', 'a-1');
  await set(request, 'b', 'b-1');
  let holding = false;
  const held = [];
  const seen = []; // [dir, message] of the one dashboard socket
  let release = () => {};
  await page.routeWebSocket(/\/tessera\/ws(\?.*)?$/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => (seen.push(['out', JSON.parse(m)]), server.send(m)));
    server.onMessage((m) => {
      const msg = JSON.parse(m);
      seen.push(['in', msg]);
      if (holding && msg.t === 'page') held.push(m);
      else ws.send(m);
    });
    release = () => {
      holding = false;
      for (const m of held.splice(0)) ws.send(m);
    };
  });

  await page.goto(`/tessera/${B}`);
  await expect(cell(page, 'e2e_pp_b_text')).toContainText('b-1');
  await page.evaluate((h) => (location.hash = h), A); // leave B; its value changes while nobody on B listens
  await expect(cell(page, 'e2e_pp_a_text')).toContainText('a-1');
  await set(request, 'b', 'b-2');

  holding = true; // the reply to the switch is on its way but not here yet
  await page.evaluate((h) => (location.hash = h), B);
  await expect.poll(() => held.length, { message: 'the hub answers the switch' }).toBe(1);
  await expect(cell(page, 'e2e_pp_b_text').locator('[aria-busy="true"]')).toBeVisible();
  await expect(cell(page, 'e2e_pp_b_text')).not.toContainText('b-1');
  expect(seen).toContainEqual(['out', { t: 'page', path: 'perpage-b' }]);

  release();
  await expect(cell(page, 'e2e_pp_b_text')).toContainText('b-2');
  await expect(cell(page, 'e2e_pp_b_text').locator('[aria-busy="true"]')).toHaveCount(0);

  // and back: the widgets of the page left show the skeleton until its reply, then the current value (the reply is the page's states)
  await set(request, 'a', 'a-3');
  await page.evaluate((h) => (location.hash = h), A);
  await expect(cell(page, 'e2e_pp_a_text')).toContainText('a-3');
});

test('a reconnect brings the current value of the page the screen is on (S1)', async ({ page, request }) => {
  await set(request, 'b', 'b-1');
  let blocked = false;
  const opened = [];
  const live = [];
  await page.routeWebSocket(/\/tessera\/ws(\?.*)?$/, (ws) => {
    opened.push(ws.url());
    if (blocked) return ws.close(); // the server is "down": every reconnect attempt is refused
    const server = ws.connectToServer();
    live.push(() => (server.close(), ws.close()));
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => ws.send(m));
  });

  await page.goto(`/tessera/${B}`);
  await expect(cell(page, 'e2e_pp_b_text')).toContainText('b-1');
  blocked = true;
  live.pop()(); // the socket drops
  await expect.poll(() => opened.length, { message: 'the page tries to reconnect' }).toBeGreaterThan(1);
  await set(request, 'b', 'b-3'); // changes while the screen is away
  blocked = false;

  await expect(cell(page, 'e2e_pp_b_text')).toContainText('b-3', { timeout: 15_000 });
  expect(new URL(opened.at(-1)).searchParams.get('page'), 'it asks for the page it is on, not the first').toBe(
    'perpage-b',
  );
});

test('a _client message reaches only the browser that caused it, whatever page the widget is on (S2)', async ({
  context,
  request,
}) => {
  const one = await context.newPage();
  const two = await context.newPage();
  const log1 = frames(one);
  const log2 = frames(two);
  await Promise.all([one.goto(`/tessera/${A}`), two.goto(`/tessera/${A}`)]);
  await set(request, 'a', 'a-1');
  await expect(cell(one, 'e2e_pp_a_text')).toContainText('a-1');
  await expect(cell(two, 'e2e_pp_a_text')).toContainText('a-1');

  await cell(one, 'e2e_pp_button').getByRole('button').click();
  await expect(cell(one, 'e2e_pp_a_echo')).toContainText('targeted');
  await set(request, 'a', 'a-2'); // a broadcast after the click: when two shows it, a targeted frame would be there too
  await expect(cell(two, 'e2e_pp_a_text')).toContainText('a-2');
  await expect(cell(one, 'e2e_pp_a_text')).toContainText('a-2');

  expect(touches(log2, 'e2e_pp_a_echo')).toEqual([]);
  expect(touches(log2, 'e2e_pp_b_echo')).toEqual([]);
  // the widget on page B is not shown by `one`, and it still gets what was sent to it
  expect(touches(log1, 'e2e_pp_b_echo').map((f) => f.msg.state.value)).toContain('targeted');
});

test('the builder (?edit) gets the full stream (S6)', async ({ page, request }) => {
  await set(request, 'b', 'b-1');
  const log = frames(page);
  await page.goto(`/tessera/?edit=1${A}`);
  await expect.poll(() => !!init(log)).toBe(true);
  const first = init(log);
  expect(new URL(first.url).searchParams.has('page')).toBe(false);
  expect(first.msg.page).toBeUndefined();
  expect(first.msg.widgets.find((w) => w.id === 'e2e_pp_b_text').state.value).toBe('b-1');

  await set(request, 'b', 'b-2');
  await expect.poll(() => touches(log, 'e2e_pp_b_text').map((f) => f.msg.state.value)).toContain('b-2');
});
