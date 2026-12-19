'use strict';
// Rules shared by the dashboard (ESM), the runtime (CommonJS) and the editor are generated from
// ui/src/lib by ui/scripts/build-shared.mjs (#149): the committed copies must not be stale.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

test('generated copies are up to date (run node ui/scripts/build-shared.mjs)', async () => {
  const { generate } = await import('../ui/scripts/build-shared.mjs');
  for (const [file, want] of Object.entries(generate()))
    assert.equal(fs.readFileSync(path.join(ROOT, file), 'utf8'), want, `${file} is stale`);
});

test('the runtime copy of the status rules is the ESM module', async () => {
  const esm = await import('../ui/src/lib/status.js');
  const cjs = require('../nodes/lib/shared/status.js');
  assert.deepEqual(Object.keys(cjs).sort(), Object.keys(esm).sort());
  assert.deepEqual(cjs.STATUS_COLORS, esm.STATUS_COLORS);
  for (const list of [undefined, [], [{ value: 2, color: 'pink', blink: 'true', icon: 3 }, { label: 'x' }, null]])
    assert.deepEqual(cjs.cleanStates(list), esm.cleanStates(list));
});

test('the runtime copies of options and form (one imports the other) are the ESM modules', async () => {
  for (const name of ['options', 'form']) {
    const esm = await import(`../ui/src/lib/${name}.js`);
    const cjs = require(`../nodes/lib/shared/${name}.js`);
    assert.deepEqual(Object.keys(cjs).sort(), Object.keys(esm).sort());
  }
  const cjs = require('../nodes/lib/shared/form.js');
  const f = cjs.cleanFields([{ key: 'm', type: 'select', options: 'a, b' }]);
  assert.deepEqual(f[0].options, [
    { label: 'a', value: 'a' },
    { label: 'b', value: 'b' },
  ]);
});

test('rules: the runtime copy is the ESM module and bounds clamp as the runtime and the editor did', async () => {
  const esm = await import('../ui/src/lib/rules.js');
  const cjs = require('../nodes/lib/shared/rules.js');
  assert.deepEqual(Object.keys(cjs).sort(), Object.keys(esm).sort());
  assert.deepEqual(cjs.LIMITS, esm.LIMITS);
  const { cellIn, LIMITS, cleanHideOn, clamp } = cjs;
  assert.equal(cellIn('', LIMITS.col), null);
  assert.equal(cellIn(undefined, LIMITS.col), null);
  assert.equal(cellIn('x', LIMITS.col), null);
  assert.equal(cellIn(-3, LIMITS.col), 0);
  assert.equal(cellIn('7.6', LIMITS.col), 8);
  assert.equal(cellIn(80, LIMITS.col), 47);
  assert.equal(cellIn(5000, LIMITS.row), 999);
  assert.equal(cellIn(0, LIMITS.phoneHeight), 1);
  assert.equal(clamp(500, LIMITS.width), 48);
  assert.equal(clamp(0, LIMITS.height), 1);
  assert.deepEqual(cleanHideOn(['tablet', 'tv', 'phone']), ['phone', 'tablet']);
  assert.deepEqual(cleanHideOn('phone'), []);
  assert.equal(cjs.toBool('on'), true);
  assert.equal(cjs.toBool('no'), false);
  // kiosk is a display mode (#151): not a navigation style; the old nav value maps to top bar + kiosk by default
  assert.deepEqual(
    esm.NAV_STYLES.map((n) => n.id),
    ['topbar', 'sidebar', 'sidebar-topbar'],
  );
  for (const m of [esm, cjs]) {
    assert.deepEqual(m.cleanNav({ nav: 'kiosk' }), { nav: 'topbar', kioskDefault: true });
    assert.deepEqual(m.cleanNav({ nav: 'sidebar', kioskDefault: true }), { nav: 'sidebar', kioskDefault: true });
    assert.deepEqual(m.cleanNav({ nav: 'tabs', kioskDefault: 'false' }), { nav: 'topbar', kioskDefault: false });
    assert.deepEqual(m.cleanNav({}), { nav: 'topbar', kioskDefault: false });
  }
});

test('the page layouts are the templates of regions.js and its regions and navigation styles come from rules.js', async () => {
  const rules = await import('../ui/src/lib/rules.js');
  const regions = await import('../ui/src/lib/regions.js');
  assert.deepEqual(Object.keys(regions.TEMPLATES), rules.PAGE_LAYOUTS);
  assert.equal(regions.REGIONS, rules.REGIONS);
  assert.equal(regions.NAV_STYLES, rules.NAV_STYLES);
  for (const t of Object.values(regions.TEMPLATES)) for (const id of t.stack) assert.ok(id in rules.REGIONS, id);
});

test('the widget type rule is one definition for the dashboard, the runtime and the editor (#192)', async () => {
  const esm = await import('../ui/src/lib/rules.js');
  assert.ok(esm.WIDGET_TYPE instanceof RegExp, 'ui/src/lib/rules.js exports WIDGET_TYPE');
  const cjs = require('../nodes/lib/shared/rules.js');
  const html = fs.readFileSync(path.join(ROOT, 'nodes/tessera.html'), 'utf8');
  const src = html.match(/\/\/ shared:rules\n([\s\S]*?)\/\/ \/shared:rules/)[1];
  const editor = new Function(`${src}; return WIDGET_TYPE;`)();
  for (const [where, rule] of [
    ['dashboard', esm.WIDGET_TYPE],
    ['runtime', cjs.WIDGET_TYPE],
    ['editor', editor],
  ]) {
    assert.equal(rule.source, '^[a-z][a-z0-9-]*$', `${where} uses the runtime rule`);
    for (const type of ['a', 'my-widget', 'w2', 'a-b-c']) assert.ok(rule.test(type), `${where} accepts ${type}`);
    for (const type of ['2fa-knob', 'my_widget', 'MyWidget', 'my widget', 'my.widget', 'myWid-get', '', '-x'])
      assert.equal(rule.test(type), false, `${where} refuses ${type}`);
  }
  // the editor's template validator applies that shared rule, not a private copy
  assert.match(html, /!WIDGET_TYPE\.test\(item\.type\)/);
});

test('the MCP server (#86) places widgets with generated copies of the builder modules, and only it ships them', async () => {
  for (const [name, file] of [
    ['placement', 'placement'],
    ['members', 'members'],
    ['gridConvert', 'grid-convert'],
    ['grid', 'grid'],
    ['rules', 'rules'],
  ]) {
    const esm = await import(`../ui/src/lib/${file}.js`);
    const cjs = require(`../mcp/lib/shared/${name}.js`);
    assert.deepEqual(Object.keys(cjs).sort(), Object.keys(esm).sort(), name);
  }
  const esm = await import('../ui/src/lib/placement.js');
  const cjs = require('../mcp/lib/shared/placement.js');
  const items = [
    { id: 'a', col: 0, row: 0, w: 4, h: 2 },
    { id: 'b', col: null, row: null, w: 3, h: 1 },
    { id: 'c', col: 2, row: 1, w: 5, h: 2 },
  ];
  assert.deepEqual(cjs.resolve(cjs.autoPlace(items, 12), ['c'], 12), esm.resolve(esm.autoPlace(items, 12), ['c'], 12));
  assert.deepEqual(cjs.firstFree(cjs.autoPlace(items, 12), 4, 2), esm.firstFree(esm.autoPlace(items, 12), 4, 2));
  const grid = await import('../ui/src/lib/grid-convert.js');
  assert.deepEqual(
    require('../mcp/lib/shared/gridConvert.js').sizeIn([3, 3], { cols: 24, rowHeight: 44 }),
    grid.sizeIn([3, 3], { cols: 24, rowHeight: 44 }),
  );
  // the gap (#385) is in the generated copies too: same answers as the source for every gap
  const g0 = await import('../ui/src/lib/grid.js');
  const mg = require('../mcp/lib/shared/grid.js');
  const mc = require('../mcp/lib/shared/gridConvert.js');
  for (const gap of ['', 'tight', 'none', 'x'])
    for (const cols of [4, 24, 25, 48]) assert.equal(mg.gapOf(cols, gap), g0.gapOf(cols, gap), `${cols} ${gap}`);
  const wide = { cols: 24, rowHeight: 44, gap: 'none' };
  assert.deepEqual(mc.sizeIn([3, 3], wide), grid.sizeIn([3, 3], wide));
  assert.deepEqual(
    mc.convert({ width: 3, height: 3, col: 1, row: 1 }, g0.GRIDS.normal, wide),
    grid.convert({ width: 3, height: 3, col: 1, row: 1 }, g0.GRIDS.normal, wide),
  );
  // the main package has no use for the placement modules: they are generated into mcp/ only
  for (const f of ['placement', 'members', 'gridConvert'])
    assert.equal(fs.existsSync(path.join(ROOT, 'nodes/lib/shared', `${f}.js`)), false, f);
});
