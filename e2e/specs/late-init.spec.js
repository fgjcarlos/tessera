// #140: a late `init` (built by the hub after a deploy, 250 ms later) can reach a browser after the user's
// local change and show the old value. The event's echo, which follows on the same socket, corrects it.
// The post-deploy frames are held (routeWebSocket), the user moves a slider, then they are released in order.
// The page and flow are e2e/fixtures/roundtrip.flow.json.
const { test, expect } = require('@playwright/test');
const { deployFlows } = require('../helpers');

let original; // the flow as found: restored afterwards, the instance is shared with other specs

test.beforeAll(async ({ request }) => {
  original = await (await request.get('/flows')).json();
});

test.afterAll(async ({ request }) => {
  await deployFlows(request, original);
});

test.beforeEach(async ({ request }) => {
  expect((await request.post('/inject/e2e_rt_reset')).ok()).toBe(true); // switch off, slider 0
});

test('a stale init held back, then the echo of a local change: the widget ends on the new value', async ({
  page,
  request,
}) => {
  let holding = false;
  const held = []; // server → browser frames kept back, in order
  let release = () => {};
  await page.routeWebSocket(/\/tessera\/ws$/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => (holding ? held.push(m) : ws.send(m)));
    release = () => {
      holding = false;
      for (const m of held.splice(0)) ws.send(m);
    };
  });
  const types = () => held.map((m) => JSON.parse(m).t);

  await page.goto('/tessera/#/roundtrip');
  const cell = page.locator('[data-cell="e2e_rt_slider"]');
  const slider = cell.getByRole('slider');
  await expect(slider).toHaveValue('0');

  // deploy: the hub rebuilds the widgets and sends a fresh `init` (value 0) 250 ms later: hold it
  holding = true;
  const res = await request.post('/flows', { data: original, headers: { 'Node-RED-Deployment-Type': 'full' } });
  expect(res.ok()).toBe(true);
  await expect.poll(types, { message: 'the post-deploy init reaches the page' }).toContain('init');

  // meanwhile the operator moves the slider: local change, the event reaches the flow
  await slider.fill('37');
  await expect(cell).toContainText('37');
  await expect.poll(async () => (await request.get('/e2e/last')).json()).toEqual({ slider: 37 });
  // the server answers the sender too, after the init
  await expect
    .poll(() => held.some((m) => /"t":"state"/.test(m) && /e2e_rt_slider/.test(m)), {
      message: 'the sender gets the echo of its own change',
    })
    .toBe(true);

  release(); // the stale init (0) lands first, then the echo (37)
  await expect(slider).toHaveValue('37');
  await expect(cell).toContainText('37');
});
