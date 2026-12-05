// #112: the synoptic follows the tag table in the browser (tank level and text, pump `is-running`, per-element
// `is-bad`), commands reach the flow as { item, action, value } with the browser in `_client`, and double-click fits.
// Page and flow: e2e/fixtures/synoptic.flow.json. The spec sends through inject nodes and changes no flow, so there is
// nothing to restore. The tag table of the shared Node-RED outlives it: the tags of the node SYN are named so that the
// searches of tags-builder.spec.js ("lev") do not match them, and each test starts by writing known values.
const { test, expect } = require('@playwright/test');

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const outputs = async (request) => (await request.get('/e2e/synoptic-out')).json();

test.beforeEach(async ({ page, request }) => {
  await inject(request, 'e2e_syn_reset');
  await inject(request, 'e2e_syn_on'); // Run, Open true, Fill 62, good quality
  await page.goto('/tessera/#/synoptic');
});

const cell = (page) => page.locator('[data-cell="e2e_syn"]');
const item = (page, part) => cell(page).locator(`.sy-item:has([data-part="${part}"])`);
const stage = (page) => cell(page).locator('.sy > svg > g');

test('a tag change moves the tank level and text and the pump; bad quality is per element', async ({
  page,
  request,
}) => {
  const tank = item(page, 'value'); // the valve has a level part too (its stem)
  const lamp = item(page, 'lamp'); // only the stack light has lamp parts
  const pump = item(page, 'rotor');
  const valve = item(page, 'flow');
  await expect(tank.locator('[data-part="value"]')).toHaveText('62%');
  await expect(tank).toHaveAttribute('style', /--sym-level:\s*0\.62;/);
  await expect(pump).toHaveClass(/is-running/);
  await expect(valve).toHaveClass(/is-open/);
  await expect(lamp).toHaveAttribute('style', /--sym-green:\s*1;/); // a boolean tag lights a numeric lamp
  const dots = cell(page).locator('.sy-dots'); // the flow dots of p1: faded in by the motion loop while Run is on
  await expect(dots).toHaveCSS('opacity', '1');
  await expect(cell(page).locator('.is-bad')).toHaveCount(0);

  await inject(request, 'e2e_syn_off');
  await expect(tank.locator('[data-part="value"]')).toHaveText('20%');
  await expect(tank).toHaveAttribute('style', /--sym-level:\s*0\.2;/);
  await expect(pump).not.toHaveClass(/is-running/);
  await expect(lamp).toHaveAttribute('style', /--sym-green:\s*0;/);
  await expect(dots).toHaveCSS('opacity', '0');

  // bad quality on Fill only: the tank shows no data, the pump and the valve keep their state
  await inject(request, 'e2e_syn_bad');
  await expect(tank).toHaveClass(/is-bad/);
  await expect(tank.locator('[data-part="value"]')).toHaveText('—');
  await expect(pump).not.toHaveClass(/is-bad/);
  await expect(valve).not.toHaveClass(/is-bad/);

  // a good message brings it back
  await inject(request, 'e2e_syn_on');
  await expect(tank).not.toHaveClass(/is-bad/);
  await expect(tank.locator('[data-part="value"]')).toHaveText('62%');
});

// #113 (S9): the loop spins a running rotor up and coasts it down, and the level eases (a registered --lv). With the user's
// reduced-motion setting nothing moves and the end state is drawn at once.
const rotor = (page) => item(page, 'rotor').locator('[data-part="rotor"]');
const angle = (page) => rotor(page).evaluate((el) => parseFloat(el.style.rotate) || 0);

test('motion: a running pump spins with inertia and coasts to a stop; the level settles on its value', async ({
  page,
  request,
}) => {
  const level = item(page, 'value').locator('[data-part="level"]');
  await expect(level).toHaveCSS('scale', '1 0.62');
  await expect
    .poll(
      async () =>
        new Set([
          await angle(page),
          await page.waitForTimeout(120).then(() => angle(page)),
          await page.waitForTimeout(120).then(() => angle(page)),
        ]).size,
    )
    .toBeGreaterThan(1); // the rotor transform changes over time

  await inject(request, 'e2e_syn_off');
  await expect(level).toHaveCSS('scale', '1 0.2');
  await expect(item(page, 'rotor')).not.toHaveClass(/is-running/);
  const still = async () => (await angle(page)) === (await page.waitForTimeout(400).then(() => angle(page)));
  await expect.poll(still, { timeout: 15000 }).toBe(true); // coasted down, it holds its angle
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('nothing moves: no rotor transform over time, the dots and the level are drawn in their end state', async ({
    page,
  }) => {
    await expect(item(page, 'rotor')).toHaveClass(/is-running/);
    await expect(cell(page).locator('.sy-dots')).toHaveCSS('opacity', '1'); // flowing, shown, not moving
    await expect(item(page, 'value').locator('[data-part="level"]')).toHaveCSS('scale', '1 0.62');
    await page.waitForTimeout(600);
    expect(await angle(page)).toBe(0);
    expect(
      await cell(page)
        .locator('.sy-dots')
        .evaluate((el) => el.style.strokeDashoffset),
    ).toMatch(/^-?0(px)?$/);
  });
});

// #113 (S11): the node SYS of the fixture goes stale 1.5 s after its last message
test('a stale tag keeps its last value, dimmed; only bad shows "—"', async ({ page, request }) => {
  const age = cell(page).locator('.sy-item:has(.sy-val)');
  await expect(age).toContainText('21.5');
  await expect(age).toHaveClass(/is-stale/);
  await expect(age).toContainText('21.5');
  await expect(age).not.toHaveClass(/is-bad/);
  await expect(age).toHaveCSS('opacity', '0.6');

  await inject(request, 'e2e_syn_temp_bad');
  await expect(age).toHaveClass(/is-bad/);
  await expect(age).not.toHaveClass(/is-stale/);
  await expect(age).toContainText('—');
});

test('a browser opened later gets the tag state, including the quality, in init', async ({ page, request }) => {
  await inject(request, 'e2e_syn_bad');
  await page.reload();
  await expect(item(page, 'value')).toHaveClass(/is-bad/);
  await expect(item(page, 'rotor')).toHaveClass(/is-running/);
});

test('a command with confirmation sends { item, action, value } only after Confirm', async ({ page, request }) => {
  const send = cell(page).getByRole('button', { name: 'Send 42' });
  await send.click();
  const dialog = cell(page).getByRole('alertdialog', { name: 'Send 42 to the plant?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await outputs(request)).toEqual([]); // cancelled: nothing went out

  await send.click();
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => outputs(request)).toHaveLength(1);
  const [out] = await outputs(request);
  expect(out.payload).toEqual({ item: 'send', action: 'set', value: 42 });
  expect(out.topic).toBe('syn');
  expect(out.client).toEqual(expect.any(String)); // _client.id: the browser that did it
});

test('a toggle command sends the opposite of the tag, and is refused without good data', async ({ page, request }) => {
  const pump = cell(page).getByRole('button', { name: 'pump pump' });
  await pump.click(); // Run is true: the opposite goes out, no confirmation on this one
  await expect.poll(() => outputs(request)).toHaveLength(1);
  expect((await outputs(request))[0].payload).toEqual({ item: 'pump', action: 'toggle', value: false });

  await inject(request, 'e2e_syn_reset');
  await inject(request, 'e2e_syn_run_bad');
  await expect(item(page, 'rotor')).toHaveClass(/is-bad/);
  await pump.click();
  await page.waitForTimeout(500); // nothing to wait for: the runtime refuses, so no message comes
  expect(await outputs(request)).toEqual([]);
});

// S4 (HMI alignment): the zoom and pan controls are a per-node option, off by default (e2e_sig); e2e_syn has `zoom: true`.
test('a synoptic without the zoom option has no buttons and the wheel and drag leave the diagram fitted', async ({
  page,
}) => {
  await page.goto('/tessera/#/signature');
  const fit = 'translate(0 0) scale(1)';
  const cellSig = page.locator('[data-cell="e2e_sig"]');
  const stageSig = cellSig.locator('.sy > svg > g');
  await expect(stageSig).toHaveAttribute('transform', fit);
  await expect(cellSig.getByRole('button', { name: /Zoom|Fit to tile/ })).toHaveCount(0);
  await expect(cellSig.locator('.sy-zoom')).toHaveCount(0);
  const svg = cellSig.locator('.sy > svg');
  await svg.hover({ position: { x: 150, y: 60 } });
  await page.mouse.wheel(0, -400);
  await page.mouse.down();
  await page.mouse.move(250, 150, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  await expect(stageSig).toHaveAttribute('transform', fit);
});

test('double-click on the background fits the diagram after zooming', async ({ page }) => {
  const fit = 'translate(0 0) scale(1)';
  await expect(stage(page)).toHaveAttribute('transform', fit);
  await cell(page).getByRole('button', { name: 'Zoom in' }).click();
  await expect(stage(page)).not.toHaveAttribute('transform', fit);
  expect(Number((await stage(page).getAttribute('transform')).match(/scale\(([\d.]+)\)/)[1])).toBeGreaterThan(1);

  await cell(page)
    .locator('.sy > svg')
    .dblclick({ position: { x: 6, y: 6 } });
  await expect(stage(page)).toHaveAttribute('transform', fit);

  // the wheel zooms too, and the Fit button does the same as the double-click
  await cell(page)
    .locator('.sy > svg')
    .hover({ position: { x: 150, y: 60 } });
  await page.mouse.wheel(0, -400);
  await expect(stage(page)).not.toHaveAttribute('transform', fit);
  await cell(page).getByRole('button', { name: 'Fit to tile' }).click();
  await expect(stage(page)).toHaveAttribute('transform', fit);
});

// #113 T1c (S10, S12): the state signature "B · Rail" is its own chunk (SynopticSignature-*.js and .css), requested by
// the first symbol in alarm, bad, stale, manual or interlocked state, never by a diagram of normal items.
const signatureChunk = /SynopticSignature-[\w-]+\.(js|css)$/;
const chunkRequests = (page) => {
  const seen = [];
  page.on('request', (r) => signatureChunk.test(new URL(r.url()).pathname) && seen.push(r.url()));
  return seen;
};

test('the signature chunk is requested only when an item needs it', async ({ page, request }) => {
  const seen = chunkRequests(page);
  await page.reload(); // from here on the page is counted; the diagram has a running pump and a good tank
  await expect(item(page, 'rotor')).toHaveClass(/is-running/);
  await expect(cell(page).locator('.sy-item.is-stale')).toHaveCount(1); // a stale value text needs no signature: it has no box
  await page.waitForTimeout(800);
  expect(seen).toEqual([]);
  await expect(cell(page).locator('g[role="img"]')).toHaveCount(0);

  await inject(request, 'e2e_syn_bad'); // the tank loses its data: the first item that needs the rail
  await expect(cell(page).getByRole('img', { name: 'No data' })).toBeVisible();
  expect(seen.filter((u) => u.endsWith('.js'))).toHaveLength(1);
  expect(seen.filter((u) => u.endsWith('.css'))).toHaveLength(1);
});

// S2 (synoptic UX): the viewer frames what is drawn plus a margin, whatever the canvas size. The fixture "Frame" draws about
// 400 × 160 units in the top left corner of a 2000 × 1200 canvas; framed on the canvas it would take 20% of the tile width.
test('the viewer frames the drawn content, not the canvas; Fit to tile keeps that framing', async ({ page }) => {
  await page.goto('/tessera/#/frame');
  const frm = page.locator('[data-cell="e2e_frm"]');
  const svg = frm.locator('.sy > svg');
  const g = frm.locator('.sy > svg > g');
  await expect(frm.locator('.sy-item')).toHaveCount(5); // tank, pump, text and the pipe's wall and bore
  const fill = async () => {
    const [t, c] = await Promise.all([svg.boundingBox(), g.evaluate((el) => el.getBoundingClientRect().toJSON())]);
    return Math.max(c.width / t.width, c.height / t.height);
  };
  expect(await fill()).toBeGreaterThan(0.7);
  expect(await fill()).toBeLessThanOrEqual(1);
  await expect(g).toHaveAttribute('transform', 'translate(0 0) scale(1)');
});

const sig = (page) => page.locator('[data-cell="e2e_sig"]');
const pump = (page, i) => sig(page).locator('.sy-item:has([data-part="rotor"])').nth(i); // the pumps of the fixture, in order
const NORMAL = 0;
const RUNNING = 1;
const STOPPED = 2;
const [P1, P2, P3, P4, K1, K3, BAD, OLD, MAN, LOCK] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const rail = (page, name) => sig(page).getByRole('img', { name });
const css = (loc, prop) => loc.evaluate((el, p) => getComputedStyle(el)[p], prop);

test.describe('state signature', () => {
  test.beforeEach(async ({ page, request }) => {
    await inject(request, 'e2e_sig_clear');
    await inject(request, 'e2e_sig_on');
    await inject(request, 'e2e_sig_bad'); // Bad: no data; Old goes stale 1.5 s after the last message
    await page.goto('/tessera/#/signature');
    await expect(rail(page, 'Stale value')).toBeVisible();
  });
  test.afterEach(({ request }) => inject(request, 'e2e_sig_clear'));

  test('normal, running and stopped are the drawing only: no rail; colour is the grey of normal', async ({ page }) => {
    for (const i of [NORMAL, RUNNING, STOPPED]) await expect(pump(page, i)).not.toHaveAttribute('data-pri');
    await expect(pump(page, RUNNING)).toHaveClass(/is-running/);
    await expect(pump(page, STOPPED)).toHaveClass(/is-off/);
    await expect(pump(page, NORMAL)).not.toHaveClass(/is-(running|off)/);
    const tint = (i) => css(pump(page, i).locator('[data-part="fill"]').first(), 'fillOpacity');
    expect(await tint(RUNNING)).toBe('0.2'); // filled = on
    expect(await tint(STOPPED)).toBe('0'); // hollow = off
    expect(await tint(NORMAL)).toBe('0.09');
    expect(await css(pump(page, STOPPED).locator('[data-part="body"]').first(), 'opacity')).toBe('0.55'); // it recedes
    for (const i of [NORMAL, RUNNING, STOPPED]) await expect(pump(page, i)).not.toHaveAttribute('style', /--sym-state/);
  });

  test('alarm priority 1–4: the color is the token, the lit segments count the urgency, the drawing does not flash', async ({
    page,
  }) => {
    for (const [i, n] of [
      [P1, 1],
      [P2, 2],
      [P3, 3],
      [P4, 4],
    ]) {
      await expect(pump(page, i)).toHaveAttribute('data-pri', String(n));
      await expect(pump(page, i)).toHaveAttribute('style', new RegExp(`--sym-state:\\s*var\\(--hmi-alarm-${n}\\)`));
      const r = rail(page, `Alarm priority ${n}, unacknowledged`);
      await expect(r.locator('rect')).toHaveCount(4);
      await expect(r.locator('rect.on')).toHaveCount(5 - n); // P1 = 4 … P4 = 1
      await expect(r.locator('rect.off')).toHaveCount(n - 1);
      expect(await css(pump(page, i), 'animationName')).toBe('none'); // the rail chases, the machine stays calm
    }
  });

  test('unacknowledged is solid and chases; acknowledged is outlined and still; acknowledging a live alarm switches it', async ({
    page,
    request,
  }) => {
    const first = (name) => rail(page, name).locator('rect.on').first();
    const un = first('Alarm priority 1, unacknowledged');
    const ack = first('Alarm priority 1, acknowledged'); // K1 is already acknowledged
    expect(await css(un, 'animationName')).toMatch(/chase/);
    expect(await css(un, 'stroke')).toBe('none');
    expect(await css(ack, 'animationName')).toBe('none');
    expect(await css(ack, 'strokeWidth')).toBe('1px');
    expect(await css(ack, 'fill')).not.toBe(await css(un, 'fill'));
    await expect(rail(page, 'Alarm priority 3, acknowledged').locator('rect.on')).toHaveCount(2);

    await inject(request, 'e2e_sig_ack'); // P1 acknowledged: same priority, same color, other look
    await expect(rail(page, 'Alarm priority 1, unacknowledged')).toHaveCount(0);
    await expect(rail(page, 'Alarm priority 1, acknowledged')).toHaveCount(2);
    await expect(pump(page, P1)).toHaveAttribute('data-pri', '1');
    expect(await css(pump(page, P1), 'animationName')).toBe('none');
  });

  test('bad, stale, manual and interlocked have each their own cue, and none of them is an alarm', async ({ page }) => {
    await expect(pump(page, BAD)).toHaveClass(/is-bad/);
    await expect(rail(page, 'No data').locator('rect.bad')).toHaveCount(4); // dashed, empty
    expect(await css(rail(page, 'No data').locator('rect').first(), 'strokeDasharray')).toBe('2px, 2px');
    expect(await css(pump(page, BAD).locator('[data-part="body"]').first(), 'strokeDasharray')).toBe('4px, 3px');

    await expect(pump(page, OLD)).toHaveClass(/is-stale/);
    await expect(rail(page, 'Stale value').locator('rect.stale')).toHaveCount(4); // fading dots

    const manual = rail(page, 'Manual mode');
    await expect(manual.locator('rect.solid')).toHaveCount(1);
    await expect(manual.locator('text')).toHaveText('M');
    const locked = rail(page, 'Interlocked');
    await expect(locked.locator('rect.solid')).toHaveCount(1);
    await expect(locked.locator('path.tick')).toHaveCount(1); // end stops
    await expect(locked.locator('text')).toHaveCount(0);

    for (const i of [BAD, OLD, MAN, LOCK]) await expect(pump(page, i)).not.toHaveAttribute('data-pri');
    await expect(sig(page).locator('.sy-item.is-blink:not([data-pri])')).toHaveCount(0);
  });

  test('the rail follows the data: alarm clear, mode off', async ({ page, request }) => {
    await inject(request, 'e2e_sig_clear');
    await expect(sig(page).getByRole('img', { name: /Alarm|Manual|Interlocked/ })).toHaveCount(0);
    await expect(pump(page, P1)).not.toHaveAttribute('data-pri');
  });

  test.describe('reduced motion', () => {
    test.use({ reducedMotion: 'reduce' });

    test('unacknowledged is still solid against outlined, with nothing moving', async ({ page }) => {
      const un = rail(page, 'Alarm priority 1, unacknowledged').locator('rect.on').first();
      const ack = rail(page, 'Alarm priority 1, acknowledged').locator('rect.on').first();
      expect(await css(un, 'animationName')).toBe('none');
      expect(await css(un, 'stroke')).toBe('none');
      expect(await css(ack, 'strokeWidth')).toBe('1px');
      expect(await css(un, 'fill')).not.toBe(await css(ack, 'fill'));
    });
  });
});

// #113 T4b (S1, S5): `needle` turns and `slide` travels by the bound value (pivot and travel are declared in the SVG), and the
// shapes stretch to the item's box. Page "Parts" of the fixture: gauge, cylinder, selector and a 160 × 30 rectangle.
const parts = (page) => page.locator('[data-cell="e2e_prt"]');
const sym = (page, name) => parts(page).locator(`.sy-item:has([data-part="${name}"])`);
const rot = (loc) => loc.evaluate((el) => parseFloat(getComputedStyle(el).rotate) || 0);
const dy = (loc) => loc.evaluate((el) => parseFloat(getComputedStyle(el).translate.split(' ')[1]) || 0);
const box = (loc) => loc.evaluate((el) => el.getBoundingClientRect().toJSON());

test.describe('needle, slide and shapes (T4b)', () => {
  test.beforeEach(async ({ page, request }) => {
    await inject(request, 'e2e_prt_lo');
    await page.goto('/tessera/#/parts');
    await expect(sym(page, 'needle').first()).toBeVisible();
  });

  test('the gauge needle turns about its hub with the value; the selector knob points at the lit position', async ({
    page,
    request,
  }) => {
    const needle = parts(page).locator('[data-part="needle"]').first(); // the gauge (the selector comes later)
    const knob = parts(page).locator('[data-part="needle"]').nth(1);
    const hub = parts(page).locator('circle[r="3"]').first();
    const cx = async (l) => (({ x, width }) => x + width / 2)(await box(l));
    await expect.poll(() => rot(needle)).toBeCloseTo(-75, 0); // eased from the first render, so wait for rest
    await expect.poll(() => rot(knob)).toBeCloseTo(-45, 0);
    expect(await cx(needle)).toBeLessThan(await cx(hub)); // value 0: pointing left of up

    await inject(request, 'e2e_prt_hi');
    await expect.poll(() => rot(needle)).toBeCloseTo(75, 0); // eased, then at rest
    await expect.poll(() => rot(knob)).toBeCloseTo(45, 0);
    expect(await cx(needle)).toBeGreaterThan(await cx(hub)); // value 1: pointing right of up, still about the hub
    await expect(needle).toHaveCSS('transition-property', /rotate/);
  });

  test('the cylinder piston and rod slide up with the level', async ({ page, request }) => {
    const slide = parts(page).locator('[data-part="slide"]');
    const top = async () => (await box(slide)).y;
    await expect.poll(() => dy(slide)).toBeCloseTo(0, 0);
    const rest = await top();
    await inject(request, 'e2e_prt_hi');
    await expect.poll(() => dy(slide)).toBeCloseTo(-30, 0);
    const out = await top();
    expect(rest - out).toBeGreaterThan(20); // the drawn rod end rose
    await inject(request, 'e2e_prt_lo');
    await expect.poll(() => dy(slide)).toBeCloseTo(0, 0);
  });

  test('a rectangle stretches to its box without letterboxing, its contour at a constant weight', async ({ page }) => {
    const rect = sym(page, 'fill').filter({ has: page.locator('svg[preserveAspectRatio="none"]') });
    await expect(rect).toHaveCount(1);
    const body = rect.locator('[data-part="body"] rect').first(); // 70 × 40 of an 80 × 50 drawing, in a 160 × 30 box
    const b = await box(body);
    expect(b.width / b.height).toBeCloseTo(140 / 24, 0); // letterboxed it would be 70 / 40
    await expect(body).toHaveCSS('vector-effect', 'non-scaling-stroke');
    const sw = parseFloat(await rect.locator('svg').evaluate((el) => getComputedStyle(el).strokeWidth));
    const svg = parts(page).locator('.sy > svg');
    const vb = (await svg.getAttribute('viewBox')).split(' ').map(Number); // the framed box: units per pixel follow it
    const r = await box(svg);
    const scale = Math.min(r.width / vb[2], r.height / vb[3]);
    expect(sw).toBeCloseTo(2 * scale, 0);
    // the other symbols keep their proportions
    await expect(parts(page).locator('svg[preserveAspectRatio]')).toHaveCount(1);
  });

  test.describe('reduced motion', () => {
    test.use({ reducedMotion: 'reduce' });

    test('needle and slide jump to their end position, with no transition', async ({ page, request }) => {
      await inject(request, 'e2e_prt_hi');
      const needle = parts(page).locator('[data-part="needle"]').first();
      const slide = parts(page).locator('[data-part="slide"]');
      await expect(needle).toHaveCSS('transition-duration', '0s');
      await expect.poll(() => rot(needle)).toBe(75);
      await expect.poll(() => dy(slide)).toBe(-30);
      await expect(slide).toHaveCSS('transition-duration', '0s');
    });
  });
});

// T2 of the synoptic style (S1, S2): a synoptic without `theme` is Tessera (data-hmi classic): process items in the accent,
// machinery in --series-2, a pipe's bore filled while it flows and hollow when it does not. The ISA-101 node is unchanged.
// Page and flow: e2e/fixtures/synoptic-style.flow.json (the node STY, nothing deployed or edited).
const sty = (page, id) => page.locator(`[data-cell="${id}"]`);
const bodyOf = (page, id, part) =>
  sty(page, id).locator(`.sy-item:has([data-part="${part}"]) [data-part="body"]`).first();
// the computed colour of a token as seen from inside the node (a probe element, so alias and theme are resolved)
const token = (loc, name) =>
  loc.evaluate((el, v) => {
    const p = el.ownerDocument.createElement('i');
    p.style.color = `var(${v})`;
    el.appendChild(p);
    const c = getComputedStyle(p).color;
    p.remove();
    return c;
  }, name);

test.describe('style', () => {
  test.beforeEach(async ({ page, request }) => {
    await inject(request, 'e2e_sty_on');
    await page.goto('/tessera/#/synoptic-style');
    await expect(sty(page, 'e2e_sty').locator('.sy-item[class*="is-running"]')).toHaveCount(1);
  });

  test('without a theme the synoptic is Tessera: the pump takes the machine token, the tank the medium token', async ({
    page,
  }) => {
    const root = sty(page, 'e2e_sty').locator('.sy');
    await expect(root).toHaveAttribute('data-hmi', 'classic');
    const pump = bodyOf(page, 'e2e_sty', 'rotor');
    const tank = bodyOf(page, 'e2e_sty', 'level');
    await expect(pump).toHaveCSS('stroke', await token(root, '--series-2')); // --sy-machine
    await expect(tank).toHaveCSS('stroke', await token(root, '--accent')); // --sy-medium
    await expect(sty(page, 'e2e_sty').locator('.sy-item.is-running [data-part="fill"]').first()).toHaveCSS(
      'fill',
      await token(root, '--series-2'),
    );
    // a stopped pump loses its hue and is hollow
    await inject(page.request, 'e2e_sty_off');
    await expect(pump).toHaveCSS('stroke', await token(root, '--muted'));
    await expect(sty(page, 'e2e_sty').locator('.sy-item.is-off [data-part="fill"]').first()).toHaveCSS(
      'fill-opacity',
      '0',
    );
  });

  test('the ISA-101 node is unchanged: grey bodies whatever the class of the symbol', async ({ page }) => {
    const root = sty(page, 'e2e_sty_isa').locator('.sy');
    await expect(root).toHaveAttribute('data-hmi', 'isa101');
    const grey = await token(root, '--hmi-normal');
    await expect(bodyOf(page, 'e2e_sty_isa', 'rotor')).toHaveCSS('stroke', grey);
    await expect(bodyOf(page, 'e2e_sty_isa', 'level')).toHaveCSS('stroke', grey);
  });

  // the fault drawing, in both themes: the fan binds `fault` (F-301 of the design); the pump does not
  for (const [id, name] of [
    ['e2e_sty', 'Tessera'],
    ['e2e_sty_isa', 'ISA-101'],
  ])
    test(`${name}: a symbol in fault shows the octagon ✖ badge, a solid rail and the word Fault, and its contour is the alarm red`, async ({
      page,
    }) => {
      const cell = sty(page, id);
      const root = cell.locator('.sy');
      const mark = cell.getByRole('img', { name: 'Fault' });
      const red = await token(root, '--hmi-alarm-1');
      await expect(mark).toHaveCount(1); // the pump has none
      await expect(mark.locator('.bdg polygon')).toHaveCount(1);
      await expect(mark.locator('.bdg path')).toHaveCount(1); // the ✖
      await expect(mark.locator('.bdg polygon')).toHaveCSS('fill', red);
      await expect(mark.locator('rect.flt')).toHaveCSS('fill', red); // solid rail
      await expect(mark).toContainText('Fault');
      const fan = cell.locator('.sy-item.is-fault');
      await expect(fan).toHaveCount(1);
      await expect(fan.locator('[data-part="body"]').first()).toHaveCSS('stroke', red);
      await expect(fan.locator('[data-part="fill"]').first()).toHaveCSS('fill-opacity', '0.24');
      // the rest of the plant is untouched by it
      await expect(bodyOf(page, id, 'level')).not.toHaveCSS('stroke', red);

      await inject(page.request, 'e2e_sty_off'); // Fault false: the drawing returns to normal
      await expect(mark).toHaveCount(0);
      await expect(cell.locator('.sy-item.is-fault')).toHaveCount(0);
    });

  test('a pipe shows a filled bore while it flows and a hollow one when it does not; ISA-101 keeps one bore for both', async ({
    page,
  }) => {
    const bore = (id, n) => sty(page, id).locator('.sy-bore').nth(n); // 0: the flowing pipe, 1: the idle one
    const root = sty(page, 'e2e_sty').locator('.sy');
    const surface = await token(root, '--surface');
    await expect(bore('e2e_sty', 1)).toHaveCSS('stroke', surface); // Idle is false: hollow
    await expect(bore('e2e_sty', 0)).not.toHaveCSS('stroke', surface); // Flow is true: filled
    const filled = await bore('e2e_sty', 0).evaluate((el) => getComputedStyle(el).stroke);

    await inject(page.request, 'e2e_sty_off'); // Flow false: it empties
    await expect(bore('e2e_sty', 0)).toHaveCSS('stroke', surface);
    await expect(bore('e2e_sty', 0)).not.toHaveCSS('stroke', filled);
    await inject(page.request, 'e2e_sty_on');
    await expect(bore('e2e_sty', 0)).toHaveCSS('stroke', filled);

    const isa = (n) => bore('e2e_sty_isa', n).evaluate((el) => getComputedStyle(el).stroke);
    expect(await isa(0)).toBe(await isa(1));
    expect(await isa(0)).not.toBe(surface);
  });
});
