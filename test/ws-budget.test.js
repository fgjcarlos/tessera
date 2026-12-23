'use strict';
// WebSocket payload budget (issue #201): the `init` every new browser (and every browser, after each deploy)
// receives, built through the real hub snapshot. Sizes are raw JSON bytes, what the
// hub builds and the browser parses; on the wire they are about a quarter (#431, test/ws-compression.test.js). Re-measure with `npm run ws-size`; a budget is the measured size + 20 %, rounded.
// Going over means `init` grew: check what the change added to a widget's def or state before raising it.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHarness, syntheticFlow, fill } = require('../ui/scripts/ws-harness.cjs');

const h = createHarness();
afterEach(() => h.reset());

// measured 16638 B (38 widgets, 6 pages, empty charts)
const DEMO_BUDGET = 20_000;
// measured 85835 B (one chart at the default maxPoints, 2000)
const CHART_BUDGET = 103_000;
// measured 1582840 B (6 pages, 18 charts at 2000 points, 36 stats, 12 gauges)
const LARGE_BUDGET = 1_900_000;
// the same dashboard, one page shown (#204): every widget def, the state of that page only. Measured 279955 B (18 % of the full init)
const PAGED_BUDGET = 336_000;
// the `page` reply of a switch: the states of one page (3 filled charts, 6 stats, 2 gauges). Measured 260729 B
const PAGE_SWITCH_BUDGET = 313_000;

test('the demo init stays under its byte budget', () => {
  h.load(require('../examples/tessera-demo.json'));
  const init = h.init();
  assert.ok(init.widgets >= 30 && init.pages === 6, 'the demo is loaded');
  assert.ok(init.raw <= DEMO_BUDGET, `demo init is ${init.raw} B, budget ${DEMO_BUDGET}`);
  assert.equal(h.hub.snapshot().hb, 5000, 'the heartbeat interval is in init (#243): ~10 B, inside the budget');
});

test('a chart at maxPoints keeps init under its byte budget', () => {
  const flow = syntheticFlow({ pages: 1, charts: 1, stats: 0, gauges: 0 });
  h.load(flow);
  fill(h, flow);
  const chart = h.hub.snapshot().widgets.find((w) => w.type === 'chart');
  assert.equal(chart.state.points.length, 2000);
  const { raw } = h.init();
  assert.ok(raw <= CHART_BUDGET, `chart init is ${raw} B, budget ${CHART_BUDGET}`);
});

test('a 6-page dashboard with 18 filled charts keeps init under its byte budget', () => {
  const flow = syntheticFlow();
  h.load(flow);
  fill(h, flow);
  const { raw, pages } = h.init();
  assert.equal(pages, 6);
  assert.ok(raw <= LARGE_BUDGET, `large init is ${raw} B, budget ${LARGE_BUDGET}`);
});

test('a paged init of the 6-page dashboard has the state of one page only, and stays under its byte budget', () => {
  const flow = syntheticFlow();
  h.load(flow);
  fill(h, flow);
  const full = h.init();
  const paged = h.init({ page: 'syn_p0' });
  const { widgets } = h.hub.snapshot('syn_p0');
  assert.equal(paged.widgets, full.widgets, 'every widget def');
  assert.ok(widgets.filter((w) => w.page !== 'syn_p0').every((w) => !('state' in w)));
  assert.ok(widgets.filter((w) => w.page === 'syn_p0').every((w) => 'state' in w));
  assert.ok(
    paged.raw < full.raw * 0.25,
    `paged ${paged.raw} B is ${((paged.raw / full.raw) * 100).toFixed(0)} % of full`,
  );
  assert.ok(paged.raw <= PAGED_BUDGET, `paged init is ${paged.raw} B, budget ${PAGED_BUDGET}`);
});

test('the reply to a page switch of the 6-page dashboard stays under its byte budget', () => {
  const flow = syntheticFlow();
  h.load(flow);
  fill(h, flow);
  const { raw } = h.pageReply('syn_p0');
  assert.ok(raw <= PAGE_SWITCH_BUDGET, `page reply is ${raw} B, budget ${PAGE_SWITCH_BUDGET}`);
});
