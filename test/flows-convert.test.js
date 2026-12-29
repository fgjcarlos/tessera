'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const { convert, detectDialect, buildReportMarkdown } = require('../nodes/lib/flows-convert.js');
const { fakeNodeRed } = require('./helpers/fake-node-red.js');

const FIXTURES = path.join(__dirname, 'fixtures', 'convert');
const BIN = path.join(__dirname, '..', 'nodes', 'bin', 'flows-convert.js');

const loadFixture = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURES, name), 'utf8'));

const run = (...args) => spawnSync(process.execPath, ['--no-warnings', BIN, ...args], { encoding: 'utf8' });

// --- S2 breadth helpers ---
// One base, one page "p", one 12-wide group "g"; each widget gets z/g/x/y/wires unless it sets them.
const d2Flow = (...widgets) => [
  { id: 'b', type: 'ui-base', name: 'B' },
  { id: 'p', type: 'ui-page', name: 'P', path: 'p', order: 1 },
  { id: 'g', type: 'ui-group', page: 'p', width: 12, order: 1 },
  ...widgets.map((w, i) => ({ z: 'z', g: 'g', x: 10 + i, y: 20, wires: [[]], ...w })),
];
const conv = (...widgets) => {
  const result = convert(d2Flow(...widgets), { from: 'd2' });
  const byId = (id) => result.flows.find((n) => n.id === id);
  const losses = (id) => result.report.losses.filter((l) => l.id === id).map((l) => l.what);
  return { result, byId, losses };
};
// Asserts the widget stayed verbatim, got a cvm_ marker and a `kept` report entry with the reason.
const assertKept = ({ result, byId }, id, type, reasonRe) => {
  const kept = byId(id);
  assert.ok(kept && kept.type === type, `${id} should be kept as ${type}`);
  const marker = result.flows.find((n) => n.type === 'comment' && n.id === `cvm_${id}`);
  assert.ok(marker, `marker comment missing for ${id}`);
  assert.match(marker.info, reasonRe);
  const entry = result.report.nodes.find((n) => n.id === id);
  assert.equal(entry.action, 'kept');
  assert.match(entry.reason, reasonRe);
  assert.equal(result.exitCode, 2);
};
const assertGridGeometry = (n, page = 'p') => {
  assert.equal(n.page, page);
  assert.equal(n.region, 'main');
  for (const k of ['col', 'row', 'width', 'height', 'order']) assert.ok(Number.isInteger(n[k]), `${n.id}.${k}`);
  assert.equal(n.g, undefined);
  assert.equal(n.group, undefined);
  assert.equal(n._target, undefined);
};

// --- Dialect detection ---
test('detectDialect: D2 markers (ui-base, ui-page, ui-*)', () => {
  assert.equal(detectDialect([{ type: 'ui-base' }]), 'd2');
  assert.equal(detectDialect([{ type: 'ui-page' }]), 'd2');
  assert.equal(detectDialect([{ type: 'ui-button' }]), 'd2');
});

test('detectDialect: D1 markers (ui_base, ui_tab, ui_*)', () => {
  assert.equal(detectDialect([{ type: 'ui_base' }]), 'd1');
  assert.equal(detectDialect([{ type: 'ui_tab' }]), 'd1');
  assert.equal(detectDialect([{ type: 'ui_button' }]), 'd1');
});

test('detectDialect: mixed D1+D2', () => {
  assert.equal(detectDialect([{ type: 'ui-base' }, { type: 'ui_base' }]), 'mixed');
});

test('detectDialect: no dashboard nodes', () => {
  assert.equal(detectDialect([{ type: 'inject' }, { type: 'function' }]), 'none');
});

test('detectDialect: skips null elements', () => {
  assert.equal(detectDialect([null, { type: 'ui-base' }]), 'd2');
});

// --- Exit codes ---
test('exit 1: no dashboard nodes', () => {
  const result = convert(loadFixture('no-dashboard.json'));
  assert.equal(result.exitCode, 1);
  assert.match(result.error, /no Dashboard 1\/2 nodes found/);
});

test('exit 1: mixed dialects under auto', () => {
  const result = convert(loadFixture('mixed.json'));
  assert.equal(result.exitCode, 1);
  assert.match(result.error, /mixed Dashboard 1 and 2/);
});

test('exit 1: invalid JSON (CLI)', () => {
  const r = run(path.join(FIXTURES, 'broken.json'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /invalid JSON/);
});

test('exit 1: input not an array', () => {
  const result = convert({ not: 'an array' });
  assert.equal(result.exitCode, 1);
});

test('exit 1: array with non-object element', () => {
  const result = convert([null, 42, 'string']);
  assert.equal(result.exitCode, 1);
});

// --- D2 core conversion ---
test('D2 core: ui-base → tessera-base', () => {
  const result = convert(loadFixture('d2-minimal.json'), { path: 'test', title: 'Test' });
  assert.equal(result.exitCode, 0);
  const base = result.flows.find((n) => n.type === 'tessera-base');
  assert.ok(base);
  assert.equal(base.id, 'd2base1');
  assert.equal(base.path, 'test');
  assert.equal(base.title, 'My Dashboard');
  assert.equal(base.theme, 'dark');
  assert.equal(base.gridCols, 12);
  assert.equal(base.rowHeight, 104);
});

test('D2 core: ui-page → tessera-page', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const page = result.flows.find((n) => n.type === 'tessera-page');
  assert.ok(page);
  assert.equal(page.id, 'd2page1');
  assert.equal(page.base, 'd2base1');
  assert.equal(page.title, 'Home');
  assert.equal(page.path, 'home');
  assert.equal(page.layout, 'grid');
});

test('D2 core: ui-group dissolved when all widgets convert', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const group = result.flows.find((n) => n.id === 'd2group1' && n.type === 'ui-group');
  assert.equal(group, undefined, 'group should be dissolved');
  assert.equal(result.report.groupsDissolved, 2); // both groups dissolve (all widgets convert)
  const entry = result.report.nodes.find((n) => n.id === 'd2group1');
  assert.equal(entry.action, 'dissolved');
});

test('D2 core: ui-group KEPT when some widgets do not convert (design amendment)', () => {
  const result = convert(loadFixture('unconvertible.json'));
  // unconvertible.json has a ui-switch with custom on/off values (stays unconverted) → group should be KEPT
  const group = result.flows.find((n) => n.id === 'd2group1' && n.type === 'ui-group');
  assert.ok(group, 'group should be kept verbatim because some widgets do not convert');
  const entry = result.report.nodes.find((n) => n.id === 'd2group1');
  assert.equal(entry.action, 'kept');
  assert.match(entry.reason, /referenced by unconverted/);
});

test('D2 core: ui-spacer removed + reported', () => {
  const result = convert(loadFixture('unconvertible.json'));
  assert.equal(result.report.spacersRemoved, 1);
  const spacer = result.flows.find((n) => n.id === 'd2spacer1');
  assert.equal(spacer, undefined);
  const entry = result.report.nodes.find((n) => n.id === 'd2spacer1');
  assert.equal(entry.action, 'removed');
});

test('D2 core: ui-text → tessera-text (value rule: only payload+msg)', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const text = result.flows.find((n) => n.id === 'd2text1');
  assert.ok(text);
  assert.equal(text.type, 'tessera-text');
  assert.equal(text.page, 'd2page1');
  assert.equal(text.label, 'Status');
  assert.equal(text.format, ''); // {{msg.payload}} → ''
  assert.equal(text.markdown, false);
});

test('D2 core: ui-text with non-default value is kept unconverted', () => {
  const input = [
    { id: 'b', type: 'ui-base', name: 'B' },
    { id: 'p', type: 'ui-page', name: 'P', path: 'p', order: 1 },
    { id: 'g', type: 'ui-group', page: 'p', width: 6, order: 1 },
    { id: 't1', type: 'ui-text', z: 'z', g: 'g', value: 'status', valueType: 'msg', format: '', x: 0, y: 0, wires: [] },
  ];
  const result = convert(input, { from: 'd2' });
  assert.equal(result.exitCode, 2);
  const kept = result.flows.find((n) => n.id === 't1');
  assert.ok(kept, 'non-default value text should be kept verbatim');
  assert.equal(kept.type, 'ui-text');
  const marker = result.flows.find((n) => n.type === 'comment' && n.id?.startsWith('cvm_t1'));
  assert.ok(marker, 'marker comment required');
});

test('D2 core: ui-markdown reads content (not format)', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const md = result.flows.find((n) => n.id === 'd2md1');
  assert.ok(md);
  assert.equal(md.type, 'tessera-text');
  assert.equal(md.markdown, true);
  assert.equal(md.format, '# Hello');
});

test('D2 core: ui-button → tessera-button (no payload fabrication)', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const btn = result.flows.find((n) => n.id === 'd2btn1');
  assert.ok(btn);
  assert.equal(btn.type, 'tessera-button');
  assert.equal(btn.label, 'Start');
  assert.equal(btn.payload, 'start');
  assert.equal(btn.payloadType, 'str');
  assert.equal(btn.topic, 'cmd');
  assert.equal(btn.topicType, undefined, 'tessera-button has no topicType field');
});

test('D2 core: ui-button with empty payload stays empty', () => {
  const input = [
    { id: 'b', type: 'ui-base', name: 'B' },
    { id: 'p', type: 'ui-page', name: 'P', path: 'p', order: 1 },
    { id: 'g', type: 'ui-group', page: 'p', width: 6, order: 1 },
    {
      id: 'btn',
      type: 'ui-button',
      z: 'z',
      g: 'g',
      label: 'X',
      payload: '',
      payloadType: 'str',
      topic: '',
      x: 0,
      y: 0,
      wires: [[]],
    },
  ];
  const result = convert(input, { from: 'd2' });
  const btn = result.flows.find((n) => n.id === 'btn');
  assert.equal(btn.payload, '', 'empty payload should not be fabricated to "clicked"');
});

test('D2 core: ui-chart (line) → tessera-chart', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const chart = result.flows.find((n) => n.id === 'd2chart1');
  assert.ok(chart);
  assert.equal(chart.type, 'tessera-chart');
  assert.equal(chart.label, 'Trend');
});

test('D2 core: ui-chart ymin/ymax → the fixed range of the chart (#449)', () => {
  const c = conv({ id: 'c1', type: 'ui-chart', chartType: 'line', ymin: '-5', ymax: '40' });
  assert.deepEqual([c.byId('c1').min, c.byId('c1').max], [-5, 40]);
  const auto = conv({ id: 'c1', type: 'ui-chart', chartType: 'line', ymin: '', ymax: '' }).byId('c1');
  assert.equal('min' in auto || 'max' in auto, false);
});

test('D2 core: ui-chart removeOlder × removeOlderUnit (numeric strings)', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const chart = result.flows.find((n) => n.id === 'd2chart1');
  assert.equal(chart.window, 3600, '1 × 3600 = 3600 seconds');
});

test('D2 core: ui-chart scatter/histogram → unconverted', () => {
  for (const chartType of ['scatter', 'histogram']) {
    const c = conv({ id: 'c1', type: 'ui-chart', chartType });
    assertKept(c, 'c1', 'ui-chart', new RegExp(chartType));
  }
});

test('D2 core: ui-gauge (gauge-half) → tessera-gauge', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const gauge = result.flows.find((n) => n.id === 'd2gauge1');
  assert.ok(gauge);
  assert.equal(gauge.type, 'tessera-gauge');
  assert.equal(gauge.label, 'Temperature');
  assert.equal(gauge.unit, '°C');
  assert.equal(gauge.min, 0);
  assert.equal(gauge.max, 100);
});

test('D2 core: ui-gauge (gauge-tile) → tessera-stat', () => {
  const result = convert(loadFixture('d2-real.json'));
  const stat = result.flows.find((n) => n.id === 'real_gauge2');
  assert.ok(stat);
  assert.equal(stat.type, 'tessera-stat');
});

// --- Identity and wires ---
test('converted widgets keep id, z, x, y, wires', () => {
  const input = loadFixture('d2-minimal.json');
  const result = convert(input);
  const btn = result.flows.find((n) => n.id === 'd2btn1');
  assert.equal(btn.z, 'tab1');
  assert.equal(btn.x, 100);
  assert.equal(btn.y, 200);
  assert.deepEqual(btn.wires, [[]]);
});

test('non-dashboard nodes pass through byte-identical', () => {
  const input = loadFixture('d2-minimal.json');
  const result = convert(input);
  const inject = result.flows.find((n) => n.id === 'inject1');
  const original = input.find((n) => n.id === 'inject1');
  assert.deepEqual(inject, original);
});

test('no dangling wires', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const ids = new Set(result.flows.map((n) => n.id));
  for (const n of result.flows) {
    if (n.wires) {
      for (const targets of n.wires) {
        for (const t of targets) {
          assert.ok(ids.has(t), `wire target ${t} not found`);
        }
      }
    }
  }
});

test('every page reference resolves', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const pageIds = new Set(result.flows.filter((n) => n.type === 'tessera-page').map((n) => n.id));
  for (const n of result.flows) {
    if (n.page) {
      assert.ok(pageIds.has(n.page), `page ref ${n.page} not found`);
    }
  }
});

// --- Geometry ---
test('geometry: no overlaps, cols within 12, reading order', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const widgets = result.flows.filter((n) => n.type && n.type.startsWith('tessera-') && n.col !== undefined);
  const occupied = new Set();
  for (const w of widgets) {
    assert.ok(w.col >= 0 && w.col + w.width <= 12, `col out of range: ${w.id}`);
    for (let c = w.col; c < w.col + w.width; c++) {
      for (let r = w.row; r < w.row + w.height; r++) {
        const key = `${c},${r}`;
        assert.ok(!occupied.has(key), `overlap at ${key} for ${w.id}`);
        occupied.add(key);
      }
    }
  }
  // Reading order: global row-major across the page
  const sorted = [...widgets].sort((a, b) => a.order - b.order);
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    assert.ok(
      prev.row < curr.row || (prev.row === curr.row && prev.col < curr.col),
      `order violation: ${prev.id} (r${prev.row}c${prev.col}) before ${curr.id} (r${curr.row}c${curr.col})`,
    );
  }
});

test('geometry: multi-group band wrap and clamping', () => {
  // Two groups of width 6 should fit side by side in one row
  const result = convert(loadFixture('d2-minimal.json'));
  const widgets = result.flows.filter((n) => n.type && n.type.startsWith('tessera-') && n.col !== undefined);
  // Group 1 (width 6) starts at col 0, group 2 (width 6) starts at col 6
  const g1Widgets = widgets.filter((w) => w.col < 6);
  const g2Widgets = widgets.filter((w) => w.col >= 6);
  assert.ok(g1Widgets.length > 0, 'group 1 widgets should be in cols 0-5');
  assert.ok(g2Widgets.length > 0, 'group 2 widgets should be in cols 6-11');
});

test('geometry: source width/height preserved through packing', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const btn = result.flows.find((n) => n.id === 'd2btn1');
  assert.ok(btn);
  assert.equal(btn.width, 2, 'button source width 2 should be preserved');
  assert.equal(btn.height, 1, 'button source height 1 should be preserved');
});

test('geometry: group order -1 sorts LAST', () => {
  const input = [
    { id: 'b', type: 'ui-base', name: 'B' },
    { id: 'p', type: 'ui-page', name: 'P', path: 'p', order: 1 },
    { id: 'g1', type: 'ui-group', page: 'p', width: 6, order: 0 },
    { id: 'g2', type: 'ui-group', page: 'p', width: 6, order: -1 },
    {
      id: 'w1',
      type: 'ui-button',
      z: 'z',
      g: 'g1',
      label: 'A',
      payload: '',
      payloadType: 'str',
      x: 0,
      y: 0,
      wires: [[]],
    },
    {
      id: 'w2',
      type: 'ui-button',
      z: 'z',
      g: 'g2',
      label: 'B',
      payload: '',
      payloadType: 'str',
      x: 0,
      y: 0,
      wires: [[]],
    },
  ];
  const result = convert(input, { from: 'd2' });
  const w1 = result.flows.find((n) => n.id === 'w1');
  const w2 = result.flows.find((n) => n.id === 'w2');
  assert.ok(w1.col < w2.col, 'group with order 0 should pack before group with order -1');
});

// --- Format rewrite ---
test('format rewrite: {{msg.payload.x}} → {{payload.x}}', () => {
  const input = [
    { id: 'b', type: 'ui-base', name: 'B' },
    { id: 'p', type: 'ui-page', name: 'P', path: 'p', order: 1 },
    { id: 'g', type: 'ui-group', page: 'p', width: 6, order: 1 },
    {
      id: 't',
      type: 'ui-text',
      z: 'z',
      g: 'g',
      value: 'payload',
      valueType: 'msg',
      format: '{{msg.payload.temp}}',
      x: 0,
      y: 0,
      wires: [],
    },
  ];
  const result = convert(input, { from: 'd2' });
  const text = result.flows.find((n) => n.id === 't');
  assert.equal(text.format, '{{payload.temp}}');
});

test('format rewrite: non-payload template reported', () => {
  const input = [
    { id: 'b', type: 'ui-base', name: 'B' },
    { id: 'p', type: 'ui-page', name: 'P', path: 'p', order: 1 },
    { id: 'g', type: 'ui-group', page: 'p', width: 6, order: 1 },
    {
      id: 't',
      type: 'ui-text',
      z: 'z',
      g: 'g',
      value: 'payload',
      valueType: 'msg',
      format: '{{msg.topic}}',
      x: 0,
      y: 0,
      wires: [],
    },
  ];
  const result = convert(input, { from: 'd2' });
  const loss = result.report.losses.find((l) => l.id === 't' && l.what.includes('template syntax'));
  assert.ok(loss, 'non-payload template should be reported');
});

// --- Text align/size from upstream fields ---
test('text: row-center layout → align center', () => {
  const result = convert(loadFixture('d2-real.json'));
  const text = result.flows.find((n) => n.id === 'real_text1');
  assert.ok(text);
  assert.equal(text.align, 'center');
});

test('text: numeric fontSize 24 → size lg', () => {
  const result = convert(loadFixture('d2-real.json'));
  const text = result.flows.find((n) => n.id === 'real_text1');
  assert.equal(text.size, 'lg');
});

// --- Mixed flow handling ---
test('mixed flow under --from d2: D1 nodes kept + marked', () => {
  const result = convert(loadFixture('mixed.json'), { from: 'd2' });
  assert.equal(result.exitCode, 2);
  const d1Base = result.flows.find((n) => n.id === 'd1base1');
  assert.ok(d1Base, 'D1 base should be kept verbatim');
  assert.equal(d1Base.type, 'ui_base');
  const marker = result.flows.find((n) => n.type === 'comment' && n.id?.startsWith('cvm_d1base1'));
  assert.ok(marker, 'D1 node should have marker comment');
  assert.match(marker.info, /other dashboard dialect/);
});

// --- Typeless nodes ---
test('typeless nodes pass through', () => {
  const input = [
    { id: 'b', type: 'ui-base', name: 'B' },
    { id: 'p', type: 'ui-page', name: 'P', path: 'p', order: 1 },
    { id: 'g', type: 'ui-group', page: 'p', width: 6, order: 1 },
    {
      id: 'w',
      type: 'ui-button',
      z: 'z',
      g: 'g',
      label: 'X',
      payload: '',
      payloadType: 'str',
      x: 0,
      y: 0,
      wires: [[]],
    },
    { id: 'notype', x: 10, y: 10 },
    { id: 'emptytype', type: '', x: 20, y: 20 },
  ];
  const result = convert(input, { from: 'd2' });
  const notype = result.flows.find((n) => n.id === 'notype');
  assert.ok(notype, 'typeless node should pass through');
  const emptytype = result.flows.find((n) => n.id === 'emptytype');
  assert.ok(emptytype, 'empty-type node should pass through');
});

// --- ui-theme / ui-link handling ---
test('ui-theme nothing references is removed + reported (Node-RED never starts a flow with an unregistered type)', () => {
  const result = convert(loadFixture('d2-real.json'));
  assert.equal(
    result.flows.find((n) => n.id === 'real_theme'),
    undefined,
  );
  assert.equal(
    result.flows.find((n) => n.type === 'comment' && n.id?.startsWith('cvm_real_theme')),
    undefined,
  );
  const entry = result.report.nodes.find((n) => n.id === 'real_theme');
  assert.equal(entry.action, 'removed');
  assert.match(entry.reason, /unreferenced config node/);
  assert.equal(result.report.configRemoved, 1);
  assert.equal(result.report.keptUnconverted, 0);
});

test('ui-theme a remaining node still references stays kept + marked', () => {
  const input = [
    { id: 'b', type: 'ui-base', name: 'B' },
    { id: 'th', type: 'ui-theme', name: 'T' },
    { id: 'p', type: 'ui-page', name: 'P', path: 'p', order: 1, theme: 'th' },
    { id: 'x', type: 'my-plugin', z: 'z', theme: 'th', x: 0, y: 0, wires: [] },
  ];
  const result = convert(input, { from: 'd2' });
  assert.ok(
    result.flows.find((n) => n.id === 'th'),
    'referenced ui-theme kept',
  );
  assert.ok(
    result.flows.find((n) => n.type === 'comment' && n.id?.startsWith('cvm_th')),
    'marker comment',
  );
  assert.equal(result.report.nodes.find((n) => n.id === 'th').action, 'kept');
  assert.equal(result.report.configRemoved, 0);
  assert.equal(result.exitCode, 2);
});

test('ui-theme referenced only by a kept ui-link stays kept, whatever the input order', () => {
  const input = [
    { id: 'b', type: 'ui-base', name: 'B' },
    { id: 'th', type: 'ui-theme', name: 'T' },
    { id: 'lk', type: 'ui-link', name: 'L', theme: 'th' },
    { id: 'x', type: 'my-plugin', z: 'z', link: 'lk', x: 0, y: 0, wires: [] },
  ];
  for (const nodes of [input, [...input].reverse()]) {
    const result = convert(nodes, { from: 'd2' });
    assert.ok(
      result.flows.find((n) => n.id === 'lk'),
      'referenced ui-link kept',
    );
    assert.ok(
      result.flows.find((n) => n.id === 'th'),
      'ui-theme the kept ui-link references kept',
    );
    assert.equal(result.report.configRemoved, 0);
  }
});

const textWith = (format) => [
  { id: 'b', type: 'ui-base', name: 'B' },
  { id: 'p', type: 'ui-page', name: 'P', path: 'p', order: 1 },
  { id: 'g', type: 'ui-group', page: 'p', width: 6, order: 1 },
  { id: 't', type: 'ui-text', z: 'z', g: 'g', value: 'payload', valueType: 'msg', format, x: 0, y: 0, wires: [] },
];

test("format rewrite: a filter with an argument is stripped whole ({{msg.payload | number:1}} → '')", () => {
  const result = convert(textWith('{{msg.payload | number:1}}'), { from: 'd2' });
  assert.equal(result.flows.find((n) => n.id === 't').format, '');
  assert.ok(result.report.losses.some((l) => /filter stripped/.test(JSON.stringify(l))));
});

test('format rewrite: {{msg.payload.x | number:2}} → {{payload.x}}', () => {
  const result = convert(textWith('{{msg.payload.temp | number:2}}'), { from: 'd2' });
  assert.equal(result.flows.find((n) => n.id === 't').format, '{{payload.temp}}');
});

test('format rewrite: a plain pipe is not a filter and reports no loss', () => {
  const result = convert(textWith('a | b'), { from: 'd2' });
  assert.equal(result.flows.find((n) => n.id === 't').format, 'a | b');
  assert.ok(!result.report.losses.some((l) => /filter stripped/.test(JSON.stringify(l))));
});

test('format rewrite: {{msg.payload}} inside text → {{payload}}', () => {
  const result = convert(textWith('T: {{msg.payload}} °C'), { from: 'd2' });
  assert.equal(result.flows.find((n) => n.id === 't').format, 'T: {{payload}} °C');
});

// --- Multi-base page.ui ---
test('page.ui honored for multi-base', () => {
  const input = [
    { id: 'b1', type: 'ui-base', name: 'Base1' },
    { id: 'b2', type: 'ui-base', name: 'Base2' },
    { id: 'p1', type: 'ui-page', name: 'P1', path: 'p1', order: 1, ui: 'b1' },
    { id: 'p2', type: 'ui-page', name: 'P2', path: 'p2', order: 2, ui: 'b2' },
  ];
  const result = convert(input, { from: 'd2' });
  const page1 = result.flows.find((n) => n.id === 'p1');
  const page2 = result.flows.find((n) => n.id === 'p2');
  assert.equal(page1.base, 'b1');
  assert.equal(page2.base, 'b2');
});

// --- Page path -1 ---
test('page path -1 treated as unset', () => {
  const input = [
    { id: 'b', type: 'ui-base', name: 'B' },
    { id: 'p', type: 'ui-page', name: 'My Page', path: -1, order: 1 },
  ];
  const result = convert(input, { from: 'd2' });
  const page = result.flows.find((n) => n.id === 'p');
  assert.equal(page.path, 'my-page', 'path -1 should slug the name instead');
});

// --- Wires logic fixture ---
test('wires-logic: inject → button → function → text → debug chain preserved', () => {
  const result = convert(loadFixture('wires-logic.json'));
  const ids = new Set(result.flows.map((n) => n.id));
  // All wire targets should resolve
  for (const n of result.flows) {
    if (n.wires) {
      for (const targets of n.wires) {
        for (const t of targets) {
          assert.ok(ids.has(t), `wire target ${t} not found`);
        }
      }
    }
  }
  // inject → button wire preserved
  const inject = result.flows.find((n) => n.id === 'wl_inject');
  assert.deepEqual(inject.wires, [['wl_btn1']]);
  // button → function wire preserved
  const btn = result.flows.find((n) => n.id === 'wl_btn1');
  assert.deepEqual(btn.wires, [['wl_func']]);
  // function → text wire preserved
  const func = result.flows.find((n) => n.id === 'wl_func');
  assert.deepEqual(func.wires, [['wl_text1']]);
  // text → debug wire preserved
  const text = result.flows.find((n) => n.id === 'wl_text1');
  assert.deepEqual(text.wires, [['wl_debug']]);
});

// --- D2 real fixture ---
test('d2-real: converts successfully with real upstream values', () => {
  const result = convert(loadFixture('d2-real.json'));
  assert.equal(result.exitCode, 0, 'full: the unreferenced ui-theme is removed');
  assert.ok(result.report.converted > 0);
  // Gauge with real gauge-half (hyphen) converts
  const gauge = result.flows.find((n) => n.id === 'real_gauge1');
  assert.ok(gauge);
  assert.equal(gauge.type, 'tessera-gauge');
  // Spacer removed
  assert.equal(result.report.spacersRemoved, 1);
  // S2 breadth widgets in upstream shape all convert
  const expected = {
    real_switch1: 'tessera-switch',
    real_slider1: 'tessera-slider',
    real_num1: 'tessera-input',
    real_tin1: 'tessera-input',
    real_color1: 'tessera-color',
    real_date1: 'tessera-datetime',
    real_dd1: 'tessera-dropdown',
    real_form1: 'tessera-form',
    real_table1: 'tessera-table',
    real_progress1: 'tessera-progress',
    real_gauge3: 'tessera-progress',
    real_chart2: 'tessera-chart',
    real_notif1: 'tessera-notification',
  };
  for (const [id, type] of Object.entries(expected)) {
    assert.equal(result.flows.find((n) => n.id === id)?.type, type, id);
  }
  const form = result.flows.find((n) => n.id === 'real_form1');
  assert.deepEqual(
    form.fields.map((f) => f.type),
    ['text', 'number', 'select', 'toggle'],
  );
  assert.equal(result.flows.find((n) => n.id === 'real_notif1').page, undefined, 'notification is off-grid');
});

// --- Report ---
test('report: counts match reality', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const converted = result.report.nodes.filter((n) => n.action === 'converted').length;
  assert.equal(result.report.converted, converted);
  assert.equal(result.report.pagesGenerated, 1);
  assert.equal(result.report.groupsDissolved, 2);
});

test('report: baseConverted vs baseGenerated distinguished', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  assert.equal(result.report.baseConverted, 1, 'converted base should be baseConverted');
  assert.equal(result.report.baseGenerated, 0, 'no synthetic base');
});

test('report: unconverted nodes have marker comments (matched by id, not type)', () => {
  const result = convert(loadFixture('unconvertible.json'));
  // Groups kept verbatim per design amendment don't need marker comments
  const unconverted = result.report.nodes.filter(
    (n) => n.action === 'kept' && n.type !== 'ui-spacer' && n.type !== 'ui-group',
  );
  for (const u of unconverted) {
    const marker = result.flows.find((n) => n.type === 'comment' && n.id?.startsWith(`cvm_${u.id}`));
    assert.ok(marker, `marker comment missing for ${u.id}`);
  }
});

test('report: dissolved group entries include widget count', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const dissolved = result.report.nodes.filter((n) => n.action === 'dissolved');
  for (const d of dissolved) {
    assert.match(d.reason, /\d+ widgets/, 'dissolved group should report widget count');
  }
});

test('report: Markdown report builds', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const md = buildReportMarkdown(result.report);
  assert.match(md, /# Tessera converter report/);
  assert.match(md, /Converted: \d+/);
  assert.match(md, /## Nodes/);
});

// --- Determinism ---
test('determinism: two runs byte-identical (fresh parse)', () => {
  const input1 = loadFixture('d2-minimal.json');
  const input2 = loadFixture('d2-minimal.json');
  const r1 = convert(input1);
  const r2 = convert(input2);
  assert.equal(JSON.stringify(r1.flows), JSON.stringify(r2.flows));
});

test('determinism: input array not mutated', () => {
  const input = loadFixture('d2-minimal.json');
  const before = JSON.stringify(input);
  convert(input);
  assert.equal(JSON.stringify(input), before, 'input should not be mutated');
});

test('determinism: CLI byte-identical across runs', () => {
  const fixture = path.join(FIXTURES, 'd2-minimal.json');
  const r1 = run(fixture);
  const r2 = run(fixture);
  assert.equal(r1.stdout, r2.stdout, 'CLI output should be byte-identical');
});

// --- CLI ---
test('CLI: converts D2 minimal, exit 0', () => {
  const r = run(path.join(FIXTURES, 'd2-minimal.json'));
  assert.equal(r.status, 0, r.stderr);
  const output = JSON.parse(r.stdout);
  assert.ok(output.find((n) => n.type === 'tessera-base'));
});

test('CLI: --out writes file', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-convert-'));
  const out = path.join(tmpDir, 'out.json');
  try {
    const r = run(path.join(FIXTURES, 'd2-minimal.json'), '--out', out);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(out));
    const output = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.ok(output.find((n) => n.type === 'tessera-base'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CLI: --report writes Markdown', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-convert-'));
  const report = path.join(tmpDir, 'report.md');
  try {
    const r = run(path.join(FIXTURES, 'd2-minimal.json'), '--report', report);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(report));
    const md = fs.readFileSync(report, 'utf8');
    assert.match(md, /# Tessera converter report/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CLI: partial conversion exit 2', () => {
  const r = run(path.join(FIXTURES, 'unconvertible.json'));
  assert.equal(r.status, 2, r.stderr);
});

test('CLI: no dashboard nodes exit 1', () => {
  const r = run(path.join(FIXTURES, 'no-dashboard.json'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no Dashboard 1\/2 nodes found/);
});

test('CLI: mixed dialects exit 1', () => {
  const r = run(path.join(FIXTURES, 'mixed.json'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /mixed Dashboard 1 and 2/);
});

test('CLI: --help prints usage, exit 0', () => {
  const r = run('--help');
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Usage: tessera-flows-convert/);
});

test('CLI: unknown option exit 1', () => {
  const r = run('--wat', path.join(FIXTURES, 'd2-minimal.json'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /unknown option/);
});

test('CLI: stdin input', () => {
  const input = fs.readFileSync(path.join(FIXTURES, 'd2-minimal.json'), 'utf8');
  const r = spawnSync(process.execPath, ['--no-warnings', BIN, '-'], {
    encoding: 'utf8',
    input,
  });
  assert.equal(r.status, 0, r.stderr);
  const output = JSON.parse(r.stdout);
  assert.ok(output.find((n) => n.type === 'tessera-base'));
});

test('CLI: stdout pipe not truncated for large flows', () => {
  // Generate a flow with many widgets to exceed 64KB
  const nodes = [
    { id: 'b', type: 'ui-base', name: 'B' },
    { id: 'p', type: 'ui-page', name: 'P', path: 'p', order: 1 },
    { id: 'g', type: 'ui-group', page: 'p', width: 12, order: 1 },
  ];
  for (let i = 0; i < 200; i++) {
    nodes.push({
      id: `w${i}`,
      type: 'ui-button',
      z: 'z',
      g: 'g',
      label: `Button ${i} with a long label to pad the output`,
      payload: `payload-${i}`,
      payloadType: 'str',
      topic: `topic-${i}`,
      x: 100,
      y: 100 + i * 50,
      wires: [[]],
    });
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-convert-'));
  const inputFile = path.join(tmpDir, 'large.json');
  fs.writeFileSync(inputFile, JSON.stringify(nodes));
  try {
    const r = run(inputFile);
    assert.equal(r.status, 0, r.stderr);
    // Verify the output is valid JSON and not truncated
    const output = JSON.parse(r.stdout);
    assert.ok(output.length > 200, 'output should contain all nodes');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CLI: --report write failure is non-fatal (output already written)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-convert-'));
  const out = path.join(tmpDir, 'out.json');
  const report = '/nonexistent/path/report.md'; // will fail
  try {
    const r = run(path.join(FIXTURES, 'd2-minimal.json'), '--out', out, '--report', report);
    assert.equal(r.status, 0, 'exit 0 because output was written successfully');
    assert.ok(fs.existsSync(out), 'output file should exist');
    assert.match(r.stderr, /warning.*cannot write report/, 'stderr should warn about report failure');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// --- Runtime smoke ---
test('runtime smoke: converted d2-real flow loads through fake Node-RED harness', async () => {
  // Load the fake Node-RED harness pattern from test/helpers/fake-node-red.js
  // and verify the converted output is a valid Tessera flow
  const input = loadFixture('d2-real.json');
  const result = convert(input);
  assert.ok(result.flows, 'conversion should produce flows');

  // Verify the output has the required Tessera structure
  const bases = result.flows.filter((n) => n.type === 'tessera-base');
  const pages = result.flows.filter((n) => n.type === 'tessera-page');
  const widgets = result.flows.filter(
    (n) => n.type && n.type.startsWith('tessera-') && n.type !== 'tessera-base' && n.type !== 'tessera-page',
  );

  assert.ok(bases.length >= 1, 'at least one tessera-base');
  assert.ok(pages.length >= 1, 'at least one tessera-page');
  assert.ok(widgets.length >= 1, 'at least one tessera widget');

  // Node-RED holds every flow while a node type is unregistered: nothing Dashboard-only may survive a full
  // conversion, and every tessera-* type must be one the package registers.
  const nr = await fakeNodeRed({ flows: result.flows });
  const res = await fetch(`${nr.url}/tessera/catalog.json`);
  const catalog = await res.json();
  await nr.close();
  const registered = new Set([catalog.app.node, catalog.page.node, ...catalog.widgets.map((w) => w.node)]);
  for (const n of result.flows) {
    assert.ok(!/^ui[-_]/.test(n.type), `Dashboard type ${n.type} (${n.id}) left in a full conversion`);
    if (n.type.startsWith('tessera-')) assert.ok(registered.has(n.type), `${n.type} is not a registered node`);
  }

  // Every widget has a page reference that resolves
  const pageIds = new Set(pages.map((p) => p.id));
  for (const w of widgets) {
    if (w.page) {
      assert.ok(pageIds.has(w.page), `widget ${w.id} references unknown page ${w.page}`);
    }
  }

  // Every widget has geometry
  for (const w of widgets) {
    if (w.col !== undefined) {
      assert.ok(w.col >= 0 && w.col + w.width <= 12, `widget ${w.id} col out of range`);
      assert.ok(w.row >= 0, `widget ${w.id} row negative`);
      assert.ok(w.width > 0, `widget ${w.id} width zero`);
      assert.ok(w.height > 0, `widget ${w.id} height zero`);
      assert.equal(w.region, 'main', `widget ${w.id} region should be main`);
    }
  }
});

// --- T1: ui-switch ---
test('S2 switch: bool on/off → tessera-switch with grid geometry, ids/wires kept', () => {
  const c = conv({
    id: 's1',
    type: 'ui-switch',
    name: 'Pump',
    label: 'Pump',
    passthru: true,
    onvalue: true,
    onvalueType: 'bool',
    offvalue: false,
    offvalueType: 'bool',
    topic: 'pump',
    topicType: 'str',
    wires: [['x']],
  });
  const n = c.byId('s1');
  assert.equal(n.type, 'tessera-switch');
  assert.equal(n.label, 'Pump');
  assert.equal(n.topic, 'pump');
  assert.equal(n.passthru, true);
  assert.equal(n.name, 'Pump');
  assert.equal(n.z, 'z');
  assert.deepEqual(n.wires, [['x']]);
  assertGridGeometry(n);
  assert.equal(n.height, 1);
  assert.equal(c.result.exitCode, 0);
  assert.deepEqual(c.losses('s1'), []);
});

test('S2 switch: absent onvalue/offvalue use the upstream defaults (bool true/false)', () => {
  const c = conv({ id: 's1', type: 'ui-switch', label: 'x' });
  assert.equal(c.byId('s1').type, 'tessera-switch');
  assert.equal(c.byId('s1').passthru, false);
});

test('S2 switch: custom on value (string) stays unconverted with marker + report', () => {
  const c = conv({
    id: 's1',
    type: 'ui-switch',
    onvalue: 'ON',
    onvalueType: 'str',
    offvalue: false,
    offvalueType: 'bool',
  });
  assertKept(c, 's1', 'ui-switch', /bool/);
  assert.deepEqual(c.losses('s1'), [], 'an unconverted node records no losses');
});

test('S2 switch: custom off type or value stays unconverted', () => {
  assertKept(conv({ id: 's1', type: 'ui-switch', offvalue: 0, offvalueType: 'num' }), 's1', 'ui-switch', /bool/);
  assertKept(conv({ id: 's2', type: 'ui-switch', offvalue: true, offvalueType: 'bool' }), 's2', 'ui-switch', /bool/);
});

test('S2 switch: unsupported topicType (flow/global/env/jsonata) stays unconverted', () => {
  assertKept(conv({ id: 's1', type: 'ui-switch', topic: 'a', topicType: 'flow' }), 's1', 'ui-switch', /topicType/);
});

test('S2 switch: decouple and on/off icons and colours are reported', () => {
  const c = conv({ id: 's1', type: 'ui-switch', decouple: 'true', onicon: 'mdi:flash', oncolor: '#f00' });
  assert.equal(c.byId('s1').type, 'tessera-switch');
  const l = c.losses('s1');
  assert.ok(
    l.some((w) => /decouple/.test(w)),
    l.join('|'),
  );
  assert.ok(
    l.some((w) => /icons and colours/.test(w)),
    l.join('|'),
  );
});

test('S2 topic: topicType msg is not copied and is reported; str is copied', () => {
  const c = conv({ id: 's1', type: 'ui-switch', topic: 'topic', topicType: 'msg' });
  assert.equal(c.byId('s1').topic, '');
  assert.ok(c.losses('s1').some((w) => /msg\.topic/.test(w)));
});

// --- T1: ui-slider ---
test('S2 slider: min/max/step/label → tessera-slider', () => {
  const c = conv({
    id: 'sl',
    type: 'ui-slider',
    label: 'Speed',
    min: 5,
    max: 50,
    step: 5,
    outs: 'end',
    width: 4,
    height: 2,
  });
  const n = c.byId('sl');
  assert.equal(n.type, 'tessera-slider');
  assert.equal(n.label, 'Speed');
  assert.deepEqual([n.min, n.max, n.step], [5, 50, 5]);
  assert.equal(n.width, 4);
  assert.equal(n.height, 2);
  assertGridGeometry(n);
  assert.equal(n.sendOn, 'release');
  assert.deepEqual(c.losses('sl'), []);
});

test('S2 slider: absent min/max/step use the upstream defaults (0/10/1); outs all, the default, sends while dragging', () => {
  const c = conv({ id: 'sl', type: 'ui-slider' });
  const n = c.byId('sl');
  assert.deepEqual([n.min, n.max, n.step], [0, 10, 1]);
  assert.equal(n.sendOn, 'drag');
  assert.deepEqual(c.losses('sl'), []);
});

test('S2 slider: ticks, thumb label and text field are reported when on', () => {
  const c = conv({
    id: 'sl',
    type: 'ui-slider',
    outs: 'end',
    showTicks: 'always',
    thumbLabel: 'true',
    showTextField: true,
  });
  assert.equal(c.losses('sl').filter((w) => /ticks|thumb|text field/.test(w)).length, 1);
});

// --- T1: ui-number-input ---
test('S2 number-input: → tessera-input mode number, upstream min/max/step defaults', () => {
  const c = conv({ id: 'ni', type: 'ui-number-input', label: 'Setpoint', sendOnBlur: false, sendOnEnter: true });
  const n = c.byId('ni');
  assert.equal(n.type, 'tessera-input');
  assert.equal(n.mode, 'number');
  assert.deepEqual([n.min, n.max, n.step], [0, 10, 1]);
  assert.equal(n.sendOn, 'enter');
  assert.equal(n.label, 'Setpoint');
  assertGridGeometry(n);
  assert.deepEqual(c.losses('ni'), [], 'enter-only sending needs no loss');
});

test('S2 number-input: explicit min/max/step are copied as numbers', () => {
  const n = conv({ id: 'ni', type: 'ui-number-input', min: '-5', max: '25', step: '0.5' }).byId('ni');
  assert.deepEqual([n.min, n.max, n.step], [-5, 25, 0.5]);
});

test('S2 number-input: sendOnBlur (default) / sendOnDelay → sendOn enter + loss', () => {
  const a = conv({ id: 'ni', type: 'ui-number-input' });
  assert.equal(a.byId('ni').sendOn, 'enter');
  assert.ok(a.losses('ni').some((w) => /sendOn/.test(w)));
  const b = conv({ id: 'ni', type: 'ui-number-input', sendOnBlur: false, sendOnDelay: true, delay: 300 });
  assert.ok(b.losses('ni').some((w) => /sendOn/.test(w)));
});

// --- T1: ui-text-input ---
test('S2 text-input: text/password/number → tessera-input with that mode', () => {
  const c = conv(
    { id: 't1', type: 'ui-text-input', label: 'Name', mode: 'text', sendOnBlur: false },
    { id: 't2', type: 'ui-text-input', mode: 'password', sendOnBlur: false },
    { id: 't3', type: 'ui-text-input', mode: 'number', sendOnBlur: false },
    { id: 't4', type: 'ui-text-input', sendOnBlur: false },
  );
  assert.deepEqual(
    ['t1', 't2', 't3', 't4'].map((id) => c.byId(id).type),
    Array(4).fill('tessera-input'),
  );
  assert.deepEqual(
    ['t1', 't2', 't3', 't4'].map((id) => c.byId(id).mode),
    ['text', 'password', 'number', 'text'],
  );
  assert.equal(c.byId('t1').label, 'Name');
  assert.equal(c.byId('t1').sendOn, 'enter');
  assertGridGeometry(c.byId('t1'));
  assert.deepEqual(c.losses('t1'), []);
});

test('S2 text-input: email and tel → text mode + loss (no validation)', () => {
  const c = conv(
    { id: 't1', type: 'ui-text-input', mode: 'email', sendOnBlur: false },
    { id: 't2', type: 'ui-text-input', mode: 'tel', sendOnBlur: false },
  );
  for (const id of ['t1', 't2']) {
    assert.equal(c.byId(id).mode, 'text');
    assert.ok(
      c.losses(id).some((w) => /mode/.test(w)),
      id,
    );
  }
});

test('S2 text-input: color → tessera-color', () => {
  const c = conv({
    id: 'tc',
    type: 'ui-text-input',
    mode: 'color',
    label: 'Tint',
    icon: 'mdi:thermometer',
    sendOnBlur: false,
  });
  const n = c.byId('tc');
  assert.equal(n.type, 'tessera-color');
  assert.equal(n.label, 'Tint');
  assert.equal(n.uiIcon, 'thermometer');
  assert.equal(n.mode, undefined);
  assertGridGeometry(n);
});

test('S2 text-input: date/time/datetime-local → tessera-datetime mode date/time/datetime', () => {
  const c = conv(
    { id: 'd1', type: 'ui-text-input', mode: 'date', sendOnBlur: false },
    { id: 'd2', type: 'ui-text-input', mode: 'time', sendOnBlur: false },
    { id: 'd3', type: 'ui-text-input', mode: 'datetime-local', sendOnBlur: false },
  );
  assert.deepEqual(
    ['d1', 'd2', 'd3'].map((id) => c.byId(id).type),
    Array(3).fill('tessera-datetime'),
  );
  assert.deepEqual(
    ['d1', 'd2', 'd3'].map((id) => c.byId(id).mode),
    ['date', 'time', 'datetime'],
  );
  assertGridGeometry(c.byId('d1'));
});

test('S2 text-input: a textarea becomes long text; it never sent on enter, so only a delay or no blur is lost', () => {
  const area = (o) => conv({ id: 'x', type: 'ui-text-input', mode: 'textarea', sendOnEnter: false, ...o });
  const c = area({ sendOnBlur: true });
  assert.deepEqual([c.byId('x').type, c.byId('x').mode, c.byId('x').sendOn], ['tessera-input', 'multiline', 'enter']);
  assert.deepEqual(c.losses('x'), []);
  assert.match(area({ sendOnDelay: true }).losses('x').join(), /sends when the field is left/);
  assert.match(area({ sendOnBlur: false }).losses('x').join(), /sends when the field is left/);
});

test('S2 text-input: month and week stay unconverted', () => {
  for (const mode of ['month', 'week']) {
    const c = conv({ id: 'x', type: 'ui-text-input', mode });
    assertKept(c, 'x', 'ui-text-input', new RegExp(mode));
  }
});

test('S2 text-input: unknown icon is reported, never fails', () => {
  const c = conv({ id: 't1', type: 'ui-text-input', mode: 'text', icon: 'mdi:nope', sendOnBlur: false });
  assert.equal(c.byId('t1').uiIcon, '');
  assert.ok(c.losses('t1').some((w) => /icon/.test(w)));
});

// --- T1: group dissolution agrees with conversion ---
test('S2 T1: a group whose widgets all convert is dissolved; one with a custom switch is kept', () => {
  const ok = conv(
    { id: 's1', type: 'ui-switch' },
    { id: 'sl', type: 'ui-slider' },
    { id: 'ni', type: 'ui-number-input' },
    { id: 'ti', type: 'ui-text-input' },
  );
  assert.equal(
    ok.result.flows.find((n) => n.id === 'g'),
    undefined,
  );
  assert.equal(ok.result.report.groupsDissolved, 1);
  const bad = conv({ id: 's1', type: 'ui-switch', onvalue: 'ON', onvalueType: 'str' });
  assert.ok(bad.byId('g'));
  assert.equal(bad.result.report.groupsDissolved, 0);
});

test('S2 T1: geometry for converted widgets has no overlaps and stays within 12 columns', () => {
  const c = conv(
    { id: 's1', type: 'ui-switch' },
    { id: 'sl', type: 'ui-slider' },
    { id: 'ni', type: 'ui-number-input' },
    { id: 'ti', type: 'ui-text-input' },
  );
  const ws = ['s1', 'sl', 'ni', 'ti'].map((id) => c.byId(id));
  for (const w of ws) assert.ok(w.col + w.width <= 12);
  for (let i = 0; i < ws.length; i++)
    for (let j = i + 1; j < ws.length; j++) {
      const [a, b] = [ws[i], ws[j]];
      const apart =
        a.col + a.width <= b.col || b.col + b.width <= a.col || a.row + a.height <= b.row || b.row + b.height <= a.row;
      assert.ok(apart, `${a.id} overlaps ${b.id}`);
    }
});

test('S2 button (preserved): an unconvertible button records no losses', () => {
  const c = conv({ id: 'bt', type: 'ui-button', payloadType: 'flow', emulateClick: true, icon: 'nope' });
  assertKept(c, 'bt', 'ui-button', /unsupported/);
  assert.deepEqual(c.losses('bt'), []);
});

// --- T2: ui-dropdown ---
test('S2 dropdown: options [{value,label}] → [{label,value,type}], label, passthru, geometry', () => {
  const c = conv({
    id: 'dd',
    type: 'ui-dropdown',
    label: 'Mode',
    passthru: true,
    topic: 'mode',
    topicType: 'str',
    options: [
      { label: 'Auto', value: 'auto', type: 'str' },
      { label: 'Two', value: '2', type: 'num' },
      { label: 'No type', value: 'x' },
    ],
  });
  const n = c.byId('dd');
  assert.equal(n.type, 'tessera-dropdown');
  assert.equal(n.label, 'Mode');
  assert.equal(n.topic, 'mode');
  assert.equal(n.passthru, true);
  assert.deepEqual(n.options, [
    { label: 'Auto', value: 'auto', type: 'str' },
    { label: 'Two', value: '2', type: 'num' },
    { label: 'No type', value: 'x', type: 'str' },
  ]);
  assertGridGeometry(n);
  assert.equal(c.result.exitCode, 0);
  assert.deepEqual(c.losses('dd'), []);
});

test('S2 dropdown: missing label falls back to the value; no options → empty list', () => {
  const c = conv({ id: 'dd', type: 'ui-dropdown', options: [{ value: 'a' }] }, { id: 'd2', type: 'ui-dropdown' });
  assert.deepEqual(c.byId('dd').options, [{ label: 'a', value: 'a', type: 'str' }]);
  assert.deepEqual(c.byId('d2').options, []);
});

test('S2 dropdown: multiple is kept; D2 sends at each choice unless msgTrigger says on close, which is reported', () => {
  const c = conv({ id: 'dd', type: 'ui-dropdown', multiple: true, options: [{ value: 'a' }] });
  assert.deepEqual([c.byId('dd').type, c.byId('dd').multiple], ['tessera-dropdown', true]);
  assert.match(c.losses('dd').join(), /^multiple selection: sent once, when the list closes/);
  assert.deepEqual(conv({ id: 'dd', type: 'ui-dropdown', multiple: true, msgTrigger: 'onClose' }).losses('dd'), []);
  assert.equal(conv({ id: 'dd', type: 'ui-dropdown' }).byId('dd').multiple, false);
});

test('S2 dropdown: multiple:false converts; chips/clearable/comboBox reported only when on', () => {
  const off = conv({
    id: 'dd',
    type: 'ui-dropdown',
    multiple: false,
    chips: false,
    clearable: false,
    typeIsComboBox: false,
  });
  assert.equal(off.byId('dd').type, 'tessera-dropdown');
  assert.deepEqual(off.losses('dd'), []);
  const on = conv({ id: 'dd', type: 'ui-dropdown', chips: true, clearable: true, typeIsComboBox: true });
  const l = on.losses('dd');
  for (const w of ['chips', 'clearable', 'combo'])
    assert.ok(
      l.some((x) => x.includes(w)),
      `${w}: ${l.join('|')}`,
    );
});

test('S2 dropdown: a non-empty initial payload is reported', () => {
  const c = conv({ id: 'dd', type: 'ui-dropdown', payload: 'auto' });
  assert.ok(c.losses('dd').some((w) => /payload/.test(w)));
});

// --- T2: ui-form ---
const formField = (o) => ({ key: 'k', label: 'K', type: 'text', required: false, rows: null, ...o });

test('S2 form: field types map (text/email→text, multiline, password, number, checkbox/switch→toggle, date)', () => {
  const c = conv({
    id: 'f1',
    type: 'ui-form',
    label: 'Settings',
    submit: 'Send',
    cancel: 'Back',
    resetOnSubmit: true,
    options: [
      formField({ key: 'a', label: 'A', type: 'text', required: true }),
      formField({ key: 'b', type: 'multiline', rows: 3 }),
      formField({ key: 'c', type: 'email' }),
      formField({ key: 'd', type: 'password' }),
      formField({ key: 'e', type: 'number' }),
      formField({ key: 'f', type: 'checkbox' }),
      formField({ key: 'g', type: 'switch' }),
      formField({ key: 'h', type: 'date' }),
    ],
  });
  const n = c.byId('f1');
  assert.equal(n.type, 'tessera-form');
  assert.equal(n.label, 'Settings');
  assert.equal(n.submitLabel, 'Send');
  assert.equal(n.cancelLabel, 'Back');
  assert.equal(n.resetOnSubmit, true);
  assert.deepEqual(
    n.fields.map((f) => [f.key, f.type, f.required]),
    [
      ['a', 'text', true],
      ['b', 'multiline', false],
      ['c', 'text', false],
      ['d', 'password', false],
      ['e', 'number', false],
      ['f', 'toggle', false],
      ['g', 'toggle', false],
      ['h', 'date', false],
    ],
  );
  assert.equal(n.fields[0].label, 'A');
  assertGridGeometry(n);
  assert.equal(n.width, 12, 'no source width → the group width');
  assert.equal(n.height, 4);
  const l = c.losses('f1');
  assert.equal(n.fields[1].rows, 3);
  assert.ok(
    l.some((w) => /email/.test(w) && /\bc\b/.test(w)),
    l.join('|'),
  );
  assert.ok(!l.some((w) => /password/.test(w)), l.join('|'));
});

test('S2 form: absent submit/cancel/resetOnSubmit use the upstream defaults', () => {
  const n = conv({ id: 'f1', type: 'ui-form', options: [formField({})] }).byId('f1');
  assert.equal(n.submitLabel, 'submit');
  assert.equal(n.cancelLabel, 'cancel');
  assert.equal(n.resetOnSubmit, true);
});

test('S2 form: formValue becomes field defaults', () => {
  const n = conv({
    id: 'f1',
    type: 'ui-form',
    formValue: { a: 'x', e: 5, f: true },
    options: [
      formField({ key: 'a' }),
      formField({ key: 'e', type: 'number' }),
      formField({ key: 'f', type: 'checkbox' }),
      formField({ key: 'z' }),
    ],
  }).byId('f1');
  assert.deepEqual(
    n.fields.map((f) => f.value),
    ['x', 5, true, undefined],
  );
});

test('S2 form: dropdown choices from upstream dropdownOptions [{dropdown, value, label}] → select options', () => {
  // Upstream ui_form.html oneditsave: one flat entry per choice, `dropdown` = the field key.
  const c = conv({
    id: 'f1',
    type: 'ui-form',
    options: [formField({ key: 'm', type: 'dropdown' }), formField({ key: 'n', type: 'dropdown' })],
    dropdownOptions: [
      { dropdown: 'm', value: 'a', label: 'Alpha' },
      { dropdown: 'n', value: 'x', label: '' },
      { dropdown: 'm', value: 'b', label: 'b' },
    ],
  });
  const [m, n] = c.byId('f1').fields;
  assert.equal(m.type, 'select');
  assert.deepEqual(m.options, [{ label: 'Alpha', value: 'a' }, 'b']);
  assert.deepEqual(n.options, ['x']);
  assert.deepEqual(c.losses('f1'), []);
});

test('S2 form: dropdown without readable choices → whole form unconverted', () => {
  const c = conv({
    id: 'f1',
    type: 'ui-form',
    options: [formField({ key: 'ok' }), formField({ key: 'm', type: 'dropdown' })],
    dropdownOptions: [],
  });
  assertKept(c, 'f1', 'ui-form', /dropdown/);
  assert.deepEqual(c.losses('f1'), []);
});

test('S2 form: a multiselect becomes a select with several; without its choices, or with a time field, the form stays', () => {
  const several = {
    id: 'f1',
    type: 'ui-form',
    options: [formField({ key: 'm', type: 'multiselect' })],
    formValue: { m: ['a'] },
  };
  const dropdownOptions = ['a', 'b'].map((value) => ({ dropdown: 'm', value, label: '' }));
  const c = conv({ ...several, dropdownOptions });
  const [f] = c.byId('f1').fields;
  assert.deepEqual([f.type, f.multiple, f.options, f.value], ['select', true, ['a', 'b'], ['a']]);
  assert.deepEqual(c.losses('f1'), []);
  assertKept(conv(several), 'f1', 'ui-form', /is a multiselect whose choices cannot be read/);
  assertKept(
    conv({ id: 'f2', type: 'ui-form', options: [formField({ key: 't', type: 'time' })] }),
    'f2',
    'ui-form',
    /time/,
  );
});

test('S2 form: a field without key → whole form unconverted', () => {
  assertKept(conv({ id: 'f1', type: 'ui-form', options: [formField({ key: '' })] }), 'f1', 'ui-form', /key/);
});

test('S2 form: unconvertible form keeps its group; convertible widgets next to it still render', () => {
  const c = conv(
    { id: 'f1', type: 'ui-form', options: [formField({ type: 'time' })] },
    { id: 'dd', type: 'ui-dropdown', options: [] },
  );
  assert.ok(c.byId('g'), 'group kept because the form stays');
  assert.equal(c.byId('dd').type, 'tessera-dropdown');
});

// --- T3: ui-table ---
test('S2 table: autocols true (and absent) → columns [], upstream defaults, grid geometry 12x4', () => {
  const c = conv({
    id: 't1',
    type: 'ui-table',
    label: 'Rows',
    autocols: true,
    columns: [{ title: 'ignored', key: 'a' }],
  });
  const n = c.byId('t1');
  assert.equal(n.type, 'tessera-table');
  assert.equal(n.label, 'Rows');
  assert.deepEqual(n.columns, []);
  assert.equal(n.mode, 'replace');
  assert.equal(n.maxRows, 500);
  assert.equal(n.search, true);
  assert.equal(n.clickable, false);
  assertGridGeometry(n);
  assert.deepEqual([n.width, n.height], [12, 4]);
  assert.deepEqual(conv({ id: 't2', type: 'ui-table' }).byId('t2').columns, []);
  assert.deepEqual(c.losses('t1'), []);
});

test('S2 table: width is the group width (tables have no width field)', () => {
  const flow = d2Flow({ id: 't1', type: 'ui-table' });
  flow[2].width = 6;
  const n = convert(flow, { from: 'd2' }).flows.find((x) => x.id === 't1');
  assert.deepEqual([n.width, n.height], [6, 4]);
});

test('S2 table: autocols false maps columns {title,key,type,width,align} → {key,title,format,align,width}', () => {
  const c = conv({
    id: 't1',
    type: 'ui-table',
    autocols: false,
    columns: [
      { title: 'Name', key: 'name', keyType: 'key', type: 'text', width: '', align: 'left' },
      { title: 'Qty', key: 'qty', keyType: 'key', type: 'number', width: '80', align: 'right' },
      { title: 'When', key: 'at', type: 'date', width: 120 },
      { title: 'State', key: 'st', type: 'badge', align: 'center' },
    ],
  });
  assert.deepEqual(c.byId('t1').columns, [
    { key: 'name', title: 'Name', format: 'text', align: 'left' },
    { key: 'qty', title: 'Qty', format: 'number', align: 'right', width: 80 },
    { key: 'at', title: 'When', format: 'date', width: 120 },
    { key: 'st', title: 'State', format: 'badge', align: 'center' },
  ]);
  assert.deepEqual(c.losses('t1'), []);
});

test('S2 table: unsupported column type/width/keyType/key are dropped and reported', () => {
  const c = conv({
    id: 't1',
    type: 'ui-table',
    autocols: false,
    columns: [
      { title: 'Pic', key: 'pic', type: 'image', width: '20%', align: 'justify' },
      { title: 'Deep', key: 'a.b', keyType: 'property', type: 'text' },
      { title: 'NoKey', key: '', type: 'text' },
    ],
  });
  assert.deepEqual(c.byId('t1').columns, [
    { key: 'pic', title: 'Pic' },
    { key: 'a.b', title: 'Deep', format: 'text' },
  ]);
  const l = c.losses('t1');
  for (const re of [/"pic".*type "image"/, /"pic".*width "20%"/, /"pic".*align/, /"a\.b".*keyType/, /without a key/]) {
    assert.ok(
      l.some((w) => re.test(w)),
      `${re}: ${l.join('|')}`,
    );
  }
});

test('S2 table: maxrows 0 → 500, n → n; action append → mode append; showSearch false → search false', () => {
  const a = conv({ id: 't1', type: 'ui-table', maxrows: 0, action: 'replace', showSearch: true }).byId('t1');
  assert.deepEqual([a.maxRows, a.mode, a.search], [500, 'replace', true]);
  const b = conv({ id: 't1', type: 'ui-table', maxrows: '25', action: 'append', showSearch: false }).byId('t1');
  assert.deepEqual([b.maxRows, b.mode, b.search], [25, 'append', false]);
  assert.equal(conv({ id: 't1', type: 'ui-table', showSearch: 'false' }).byId('t1').search, false);
});

test('S2 table: uniqueKey → update mode with that Row key, its differences reported; not used when it replaces (#462)', () => {
  for (const action of ['append', undefined]) {
    const c = conv({ id: 't1', type: 'ui-table', action, uniqueKey: ' id ' });
    const n = c.byId('t1');
    assert.deepEqual([n.mode, n.rowKey], ['update', 'id']);
    assert.equal(c.losses('t1').filter((w) => /uniqueKey "id" kept/.test(w)).length, 1);
  }
  const r = conv({ id: 't1', type: 'ui-table', action: 'replace', uniqueKey: 'id' });
  assert.deepEqual([r.byId('t1').mode, r.byId('t1').rowKey, r.losses('t1')], ['replace', undefined, []]);
  assert.equal(conv({ id: 't1', type: 'ui-table', action: 'append', uniqueKey: '' }).byId('t1').mode, 'append');
});

test('S2 table: selectionType click → clickable; checkbox/uniqueKey are reported', () => {
  assert.equal(conv({ id: 't1', type: 'ui-table', selectionType: 'click' }).byId('t1').clickable, true);
  const c = conv({ id: 't1', type: 'ui-table', selectionType: 'checkbox', uniqueKey: 'id' });
  assert.equal(c.byId('t1').clickable, false);
  assert.ok(c.losses('t1').some((w) => /checkbox/.test(w)));
  assert.ok(c.losses('t1').some((w) => /uniqueKey/.test(w)));
});

test('S2 table: wires and identity are kept (the table outputs selections)', () => {
  const n = conv({ id: 't1', type: 'ui-table', selectionType: 'click', wires: [['dbg']] }).byId('t1');
  assert.deepEqual(n.wires, [['dbg']]);
  assert.equal(n.z, 'z');
});

// --- T3: ui-notification (off-grid) ---
const NOTE_KEYS = ['page', 'region', 'col', 'row', 'width', 'height', 'order', 'g', 'group'];
const noGrid = (n) => {
  for (const k of NOTE_KEYS) assert.equal(n[k], undefined, `notification must not have ${k}`);
};
const note = (extra) => ({ id: 'nt', type: 'ui-notification', ui: 'b', g: undefined, ...extra });

test('S2 notification: defaults → toast, timeout 3, top-right, no page/geometry, placement loss', () => {
  const c = conv(note({ name: 'Alert' }));
  const n = c.byId('nt');
  assert.equal(n.type, 'tessera-notification');
  assert.equal(n.name, 'Alert');
  assert.equal(n.kind, 'toast');
  assert.equal(n.timeout, 3);
  assert.equal(n.position, 'top-right');
  assert.equal(n.z, 'z');
  assert.deepEqual(n.wires, [[]]);
  noGrid(n);
  assert.equal(c.result.exitCode, 0);
  assert.ok(
    c.losses('nt').some((w) => /off-grid/.test(w)),
    c.losses('nt').join('|'),
  );
  assert.equal(c.result.report.nodes.find((x) => x.id === 'nt').action, 'converted');
});

test('S2 notification: displayTime string → number; positions map to hyphenated values', () => {
  for (const [from, to] of [
    ['top right', 'top-right'],
    ['top left', 'top-left'],
    ['bottom center', 'bottom-center'],
    ['bottom right', 'bottom-right'],
  ]) {
    const n = conv(note({ position: from, displayTime: '7' })).byId('nt');
    assert.equal(n.position, to);
    assert.equal(n.timeout, 7);
  }
  assert.equal(conv(note({ displayTime: '0' })).byId('nt').timeout, 0);
});

test('S2 notification: center center has no Tessera value → default + loss; bad displayTime → 3 + loss', () => {
  const c = conv(note({ position: 'center center', displayTime: 'soon' }));
  assert.equal(c.byId('nt').position, 'top-right');
  assert.equal(c.byId('nt').timeout, 3);
  assert.ok(c.losses('nt').some((w) => /center center/.test(w)));
  assert.ok(c.losses('nt').some((w) => /displayTime/.test(w)));
});

test('S2 notification: allowConfirm → kind dialog, confirmText → okLabel; dismiss options reported', () => {
  const c = conv(note({ allowConfirm: true, confirmText: 'Got it', allowDismiss: true, dismissText: 'Close' }));
  const n = c.byId('nt');
  assert.equal(n.kind, 'dialog');
  assert.equal(n.okLabel, 'Got it');
  noGrid(n);
  assert.ok(c.losses('nt').some((w) => /allowDismiss|dismissText/.test(w)));
  assert.equal(conv(note({ allowConfirm: true })).byId('nt').okLabel, 'OK');
  assert.equal(conv(note({ allowConfirm: false })).byId('nt').kind, 'toast');
});

test('S2 notification: custom colour is reported only when colorDefault is off', () => {
  assert.ok(
    conv(note({ colorDefault: false, color: '#f00' }))
      .losses('nt')
      .some((w) => /color/.test(w)),
  );
  assert.ok(
    !conv(note({ colorDefault: true, color: '#f00' }))
      .losses('nt')
      .some((w) => /color/.test(w)),
  );
});

test('S2 notification: showInput:true stays unconverted with marker + report', () => {
  const c = conv(note({ showInput: true }));
  assertKept(c, 'nt', 'ui-notification', /showInput/);
  assert.deepEqual(c.losses('nt'), []);
});

test('S2 notification: does not keep an otherwise convertible group (it has no group)', () => {
  const c = conv({ id: 'tx', type: 'ui-text', value: 'payload', valueType: 'msg' }, note({}));
  assert.equal(c.byId('g'), undefined);
  assert.equal(c.result.report.groupsDissolved, 1);
  assert.equal(c.result.exitCode, 0);
});

test('S2 T3: no dangling references; converted node counts match the report', () => {
  const c = conv({ id: 't1', type: 'ui-table', wires: [['nt']] }, note({}));
  const ids = new Set(c.result.flows.map((n) => n.id));
  for (const n of c.result.flows) for (const out of n.wires || []) for (const t of out) assert.ok(ids.has(t), t);
  assert.equal(c.result.report.converted, c.result.report.nodes.filter((n) => n.action === 'converted').length);
});

// --- T4: ui-progress ---
test('S2 progress: → tessera-progress 0–100, label, grid geometry 3x1; color reported', () => {
  const c = conv({ id: 'pr', type: 'ui-progress', label: 'Fill', color: '#f00', wires: [] });
  const n = c.byId('pr');
  assert.equal(n.type, 'tessera-progress');
  assert.equal(n.label, 'Fill');
  assert.deepEqual([n.min, n.max], [0, 100]);
  assert.equal(n.orientation, 'horizontal');
  assertGridGeometry(n);
  assert.deepEqual([n.width, n.height], [12, 1]);
  assert.ok(c.losses('pr').some((w) => /color/.test(w)));
  assert.deepEqual(conv({ id: 'p2', type: 'ui-progress' }).losses('p2'), []);
});

// --- T4: ui-gauge tank / battery ---
test('S2 gauge: tank → tessera-progress vertical, 0–100 default, title/units, geometry 2x3', () => {
  const c = conv({ id: 'gt', type: 'ui-gauge', gtype: 'gauge-tank', title: 'Tank', units: '%' });
  const n = c.byId('gt');
  assert.equal(n.type, 'tessera-progress');
  assert.equal(n.orientation, 'vertical');
  assert.equal(n.label, 'Tank');
  assert.equal(n.unit, '%');
  assert.deepEqual([n.min, n.max], [0, 100]);
  assertGridGeometry(n);
  assert.equal(n.height, 3);
  assert.deepEqual(c.losses('gt'), []);
});

test('S2 gauge: battery → vertical progress + loss; explicit min/max and segments', () => {
  const c = conv({
    id: 'gb',
    type: 'ui-gauge',
    gtype: 'gauge-battery',
    min: 10,
    max: 20,
    segments: [{ from: 0, color: '#f00' }],
  });
  const n = c.byId('gb');
  assert.deepEqual([n.type, n.orientation, n.min, n.max], ['tessera-progress', 'vertical', 10, 20]);
  const l = c.losses('gb');
  assert.ok(
    l.some((w) => /battery/.test(w)),
    l.join('|'),
  );
  assert.ok(
    l.some((w) => /segments/.test(w)),
    l.join('|'),
  );
});

test('S2 gauge: absent max uses the upstream default per gtype (half/34/tile 10, tank/battery 100)', () => {
  const c = conv(
    { id: 'ga', type: 'ui-gauge', gtype: 'gauge-half' },
    { id: 'gb2', type: 'ui-gauge', gtype: 'gauge-34' },
    { id: 'gc', type: 'ui-gauge', gtype: 'gauge-tile' },
    { id: 'gd', type: 'ui-gauge' },
    { id: 'ge', type: 'ui-gauge', gtype: 'gauge-tank' },
  );
  assert.deepEqual(
    ['ga', 'gb2', 'gc', 'gd', 'ge'].map((id) => c.byId(id).max),
    [10, 10, 10, 10, 100],
  );
  assert.deepEqual(
    ['ga', 'gb2', 'gc', 'gd', 'ge'].map((id) => c.byId(id).min),
    [0, 0, 0, 0, 0],
  );
  assert.equal(c.byId('gc').type, 'tessera-stat');
});

test('S2 gauge: an unknown gtype stays unconverted', () => {
  assertKept(conv({ id: 'gx', type: 'ui-gauge', gtype: 'gauge-weird' }), 'gx', 'ui-gauge', /gauge-weird/);
});

// --- T4: ui-chart area / category ---
test('S2 chart: area → tessera-chart + loss "area reported as line"', () => {
  const c = conv({ id: 'ca', type: 'ui-chart', chartType: 'area', label: 'Trend' });
  const n = c.byId('ca');
  assert.equal(n.type, 'tessera-chart');
  assert.equal(n.label, 'Trend');
  assertGridGeometry(n);
  assert.ok(c.losses('ca').includes('area reported as line'));
});

test('S2 chart: line has no area loss; category (default topic) is reported as no series-by-topic', () => {
  const c = conv({ id: 'cl', type: 'ui-chart', chartType: 'line' });
  assert.ok(!c.losses('cl').includes('area reported as line'));
  const l = c.losses('cl');
  assert.ok(
    l.some((w) => /category "topic"/.test(w) && /series/.test(w)),
    l.join('|'),
  );
  assert.ok(
    conv({ id: 'cm', type: 'ui-chart', category: 'room' })
      .losses('cm')
      .some((w) => /category "room"/.test(w)),
  );
});

test('S2 chart (preserved): bar/pie/doughnut still convert', () => {
  const c = conv(
    { id: 'cb', type: 'ui-chart', chartType: 'bar' },
    { id: 'cp', type: 'ui-chart', chartType: 'pie' },
    { id: 'cd', type: 'ui-chart', chartType: 'doughnut' },
  );
  assert.deepEqual(
    ['cb', 'cp', 'cd'].map((id) => c.byId(id).type),
    ['tessera-bar', 'tessera-pie', 'tessera-pie'],
  );
  assert.deepEqual([c.byId('cp').donut, c.byId('cd').donut], [false, true]);
});

// --- T7: converted widgets inside a KEPT group render (page + geometry) ---
test('S2 T7: a converted widget in a kept group gets page + packed geometry, no g/group', () => {
  const c = conv(
    { id: 'sw', type: 'ui-switch', onvalue: 'ON', onvalueType: 'str' },
    { id: 'sl', type: 'ui-slider', outs: 'end', wires: [['dbg']] },
    { id: 'tx', type: 'ui-text', value: 'payload', valueType: 'msg' },
  );
  assert.ok(c.byId('g'), 'group kept: the custom switch stays');
  assert.equal(c.byId('g').type, 'ui-group');
  assert.equal(c.byId('sw').type, 'ui-switch');
  for (const id of ['sl', 'tx']) {
    const n = c.byId(id);
    assert.ok(n.type.startsWith('tessera-'), id);
    assertGridGeometry(n);
  }
  assert.deepEqual(c.byId('sl').wires, [['dbg']]);
  const [a, b] = [c.byId('sl'), c.byId('tx')];
  assert.ok(
    a.col + a.width <= b.col || b.col + b.width <= a.col || a.row + a.height <= b.row || b.row + b.height <= a.row,
    'no overlap',
  );
  assert.equal(c.result.exitCode, 2);
  assert.equal(c.result.report.converted, 4, 'base + page + 2 widgets');
});

test('S2 T7: kept-group widgets are packed per page with dissolved-group ones (no overlaps, reading order)', () => {
  const flow = d2Flow(
    { id: 'sw', type: 'ui-switch', onvalue: 'ON', onvalueType: 'str', g: 'g' },
    { id: 'sl', type: 'ui-slider', g: 'g' },
    { id: 'tx', type: 'ui-text', value: 'payload', valueType: 'msg', g: 'g2' },
  );
  flow.splice(3, 0, { id: 'g2', type: 'ui-group', page: 'p', width: 12, order: 2 });
  flow[2].width = 6;
  const result = convert(flow, { from: 'd2' });
  const ws = ['sl', 'tx'].map((id) => result.flows.find((n) => n.id === id));
  assert.ok(
    result.flows.find((n) => n.id === 'g'),
    'g kept',
  );
  assert.equal(
    result.flows.find((n) => n.id === 'g2'),
    undefined,
    'g2 dissolved',
  );
  for (const w of ws) assert.equal(w.page, 'p');
  assert.ok(ws[0].row < ws[1].row || ws[0].col < ws[1].col);
  assert.deepEqual(
    ws.map((w) => w.order),
    [0, 1],
  );
});

test('S2 T7: output stays deterministic and report counts match with a kept group', () => {
  const widgets = [
    { id: 'sw', type: 'ui-switch', onvalue: 'ON', onvalueType: 'str' },
    { id: 'sl', type: 'ui-slider' },
  ];
  const a = JSON.stringify(convert(d2Flow(...widgets), { from: 'd2' }));
  const b = JSON.stringify(convert(d2Flow(...widgets), { from: 'd2' }));
  assert.equal(a, b);
  const r = convert(d2Flow(...widgets), { from: 'd2' }).report;
  assert.equal(r.converted, r.nodes.filter((n) => n.action === 'converted').length);
});

// ======================================================================================================
// S3 (#400): Dashboard 1 dialect
// ======================================================================================================
// One base, one tab "P", one 12-wide group "g"; each widget gets z/group/x/y/wires unless it sets them.
const d1Flow = (...widgets) => [
  { id: 'b', type: 'ui_base', site: { name: 'B' }, theme: { name: 'theme-light' } },
  { id: 'p', type: 'ui_tab', name: 'P', order: 1 },
  { id: 'g', type: 'ui_group', tab: 'p', width: 12, order: 1 },
  ...widgets.map((w, i) => ({ z: 'z', group: 'g', x: 10 + i, y: 20, wires: [[]], ...w })),
];
const wrap = (result) => ({
  result,
  byId: (id) => result.flows.find((n) => n.id === id),
  losses: (id) => result.report.losses.filter((l) => l.id === id).map((l) => l.what),
});
const conv1 = (...widgets) => wrap(convert(d1Flow(...widgets), { from: 'd1' }));
const convFlow1 = (flow, opts = { from: 'd1' }) => wrap(convert(flow, opts));

// --- T1: engine, base, tabs, groups, geometry ---
test('S3 detection: a pure ui_* flow converts under auto (picks d1) and under --from d1', () => {
  const auto = convert(d1Flow({ id: 't', type: 'ui_text', format: '{{msg.payload}}' }));
  assert.equal(auto.exitCode, 0);
  assert.equal(auto.error, undefined);
  assert.equal(auto.flows.find((n) => n.id === 't').type, 'tessera-text');
  assert.deepEqual(
    auto.flows,
    convert(d1Flow({ id: 't', type: 'ui_text', format: '{{msg.payload}}' }), { from: 'd1' }).flows,
  );
});

test('S3 detection: a mixed flow still exits 1 under auto; unknown --from is a fatal error', () => {
  assert.equal(convert(loadFixture('mixed.json')).exitCode, 1);
  const r = convert(d1Flow(), { from: 'd3' });
  assert.equal(r.exitCode, 1);
  assert.match(r.error, /unknown dialect "d3"/);
});

test('S3 other dialect: --from d1 keeps D2 nodes + markers naming --from d2; --from d2 still names --from d1', () => {
  const c = convFlow1(loadFixture('mixed.json'), { from: 'd1' });
  assert.equal(c.result.exitCode, 2);
  assert.equal(c.byId('d2base1').type, 'ui-base');
  assert.match(
    c.result.flows.find((n) => n.id === 'cvm_d2btn1').info,
    /other dashboard dialect; run again with --from d2/,
  );
  assert.equal(
    c.result.report.nodes.find((n) => n.id === 'd2btn1').reason,
    'other dashboard dialect; run again with --from d2',
  );
  assert.equal(c.byId('d1base1').type, 'tessera-base');
  const d2 = convFlow1(loadFixture('mixed.json'), { from: 'd2' });
  assert.match(d2.result.flows.find((n) => n.id === 'cvm_d1base1').info, /run again with --from d1/);
});

test('S3 base: ui_base → tessera-base keeping its id; title from site.name, else --title; path from --path', () => {
  const c = convFlow1(d1Flow(), { from: 'd1', path: 'dash', title: 'Fallback' });
  const base = c.byId('b');
  assert.deepEqual(base, {
    id: 'b',
    type: 'tessera-base',
    title: 'B',
    path: 'dash',
    theme: 'light',
    nav: 'topbar',
    gridCols: 12,
    rowHeight: 104,
  });
  assert.equal(c.result.report.baseConverted, 1);
  const noName = d1Flow();
  noName[0].site = {};
  assert.equal(convFlow1(noName, { from: 'd1', title: 'Fallback' }).byId('b').title, 'Fallback');
  const noSite = d1Flow();
  delete noSite[0].site;
  assert.equal(convFlow1(noSite, { from: 'd1', title: 'Fallback' }).byId('b').title, 'Fallback');
});

test('S3 base: theme dark/theme-dark → dark; light/theme-light/unset → light; no loss', () => {
  for (const [name, want] of [
    ['dark', 'dark'],
    ['theme-dark', 'dark'],
    ['light', 'light'],
    ['theme-light', 'light'],
    [undefined, 'light'],
  ]) {
    const flow = d1Flow();
    flow[0].theme = name === undefined ? {} : { name };
    const c = convFlow1(flow);
    assert.equal(c.byId('b').theme, want, String(name));
    assert.deepEqual(c.losses('b'), [], String(name));
  }
  const noTheme = d1Flow();
  delete noTheme[0].theme;
  assert.equal(convFlow1(noTheme).byId('b').theme, 'light');
});

test('S3 base: theme-custom (and an unknown name) → light + loss', () => {
  for (const name of ['theme-custom', 'theme-mystery']) {
    const flow = d1Flow();
    flow[0].theme = { name };
    const c = convFlow1(flow);
    assert.equal(c.byId('b').theme, 'light');
    assert.deepEqual(c.losses('b'), [`theme "${name}" not migrated (using light)`]);
  }
});

test('S3 base: no ui_base → a base is generated with the default light theme', () => {
  const flow = d1Flow().slice(1);
  const c = convFlow1(flow, { from: 'd1', title: 'T' });
  const base = c.result.flows.find((n) => n.type === 'tessera-base');
  assert.equal(base.title, 'T');
  assert.equal(base.theme, 'light');
  assert.equal(c.result.report.baseGenerated, 1);
  assert.equal(c.byId('p').base, base.id);
});

test('S3 tab: ui_tab → tessera-page keeping id; title, order, grid layout, base link; icon dropped + loss', () => {
  const flow = d1Flow();
  flow[1] = { id: 'p', type: 'ui_tab', name: 'Plant', icon: 'dashboard', order: 4, disabled: false, hidden: false };
  const c = convFlow1(flow);
  assert.deepEqual(c.byId('p'), {
    id: 'p',
    type: 'tessera-page',
    base: 'b',
    title: 'Plant',
    path: 'plant',
    order: 4,
    layout: 'grid',
    regions: {},
  });
  assert.deepEqual(c.losses('p'), ['icon "dashboard" not migrated']);
  assert.equal(c.result.report.pagesGenerated, 1);
  assert.deepEqual(
    c.result.report.nodes.find((n) => n.id === 'p'),
    { id: 'p', type: 'ui_tab', action: 'converted', reason: '' },
  );
  const noIcon = d1Flow();
  delete noIcon[1].icon;
  assert.deepEqual(convFlow1(noIcon).losses('p'), []);
});

test('S3 tab: path is the slug of the name, deduped with -2, -3 in source order', () => {
  const flow = d1Flow();
  flow.splice(
    2,
    0,
    { id: 'p2', type: 'ui_tab', name: 'home', order: 2 },
    { id: 'p3', type: 'ui_tab', name: 'Home!', order: 3 },
    { id: 'p4', type: 'ui_tab', name: 'Ünïcode  tab', order: 4 },
  );
  flow[1].name = 'Home';
  const c = convFlow1(flow);
  assert.deepEqual(
    ['p', 'p2', 'p3', 'p4'].map((id) => c.byId(id).path),
    ['home', 'home-2', 'home-3', 'n-code-tab'],
  );
});

const STARTS_HIDDEN = 'page starts hidden: it opens only after a message to tessera-screens shows it';

test('S4 (#463) D1 tab: hidden → startHidden with its loss, disabled → loss only, neither → nothing', () => {
  const tab = (props) => {
    const flow = d1Flow({ id: 't', type: 'ui_text' });
    Object.assign(flow[1], props);
    const c = convFlow1(flow);
    return ['startHidden' in c.byId('p') ? c.byId('p').startHidden : 'absent', c.losses('p')];
  };
  assert.deepEqual(tab({ hidden: true }), [true, [STARTS_HIDDEN]]);
  assert.deepEqual(tab({ disabled: 'true' }), ['absent', ['disabled not migrated']]);
  assert.deepEqual(tab({ hidden: 'true', disabled: true }), [true, [STARTS_HIDDEN, 'disabled not migrated']]);
  assert.deepEqual(tab({ hidden: false, disabled: false }), ['absent', []]);
});

test('S4 (#463) D2 page: visible false → startHidden with its loss, disabled → loss only, neither → nothing', () => {
  const page = (props) => {
    const r = convert([{ id: 'p', type: 'ui-page', name: 'P', path: 'p', order: 1, ...props }], { from: 'd2' });
    const node = r.flows.find((n) => n.id === 'p');
    const losses = r.report.losses.filter((l) => l.id === 'p').map((l) => l.what);
    return ['startHidden' in node ? node.startHidden : 'absent', losses];
  };
  assert.deepEqual(page({ visible: false }), [true, [STARTS_HIDDEN]]);
  assert.deepEqual(page({ visible: 'false' }), [true, [STARTS_HIDDEN]]);
  assert.deepEqual(page({ disabled: true }), ['absent', ['disabled not migrated']]);
  assert.deepEqual(page({ visible: true, disabled: 'false' }), ['absent', []]);
  assert.deepEqual(page({}), ['absent', []]);
});

test('S3 tab/group: hidden or disabled are reported (widgets still convert); disp:false reports the title only', () => {
  const flow = d1Flow({ id: 't', type: 'ui_text' });
  flow[1].hidden = true;
  flow[2].disabled = 'true';
  const c = convFlow1(flow);
  assert.equal(c.byId('t').type, 'tessera-text');
  assert.deepEqual(c.losses('p'), [STARTS_HIDDEN]);
  assert.deepEqual(c.losses('g'), ['hidden/disabled not migrated']);
  const d = d1Flow({ id: 't', type: 'ui_text' });
  d[2].disp = false;
  assert.deepEqual(convFlow1(d).losses('g'), ['group title hidden']);
  const ok = d1Flow({ id: 't', type: 'ui_text' });
  Object.assign(ok[2], { disp: true, hidden: false, disabled: false });
  Object.assign(ok[1], { hidden: false, disabled: false });
  assert.deepEqual(convFlow1(ok).losses('g'), []);
  assert.deepEqual(convFlow1(ok).losses('p'), []);
});

test('S3 group: dissolved via group.tab, reported with its widget count; widgets get page = the group tab', () => {
  const flow = [
    { id: 'b', type: 'ui_base' },
    { id: 'p1', type: 'ui_tab', name: 'One', order: 1 },
    { id: 'p2', type: 'ui_tab', name: 'Two', order: 2 },
    { id: 'g1', type: 'ui_group', tab: 'p1', width: 6, order: 1 },
    { id: 'g2', type: 'ui_group', tab: 'p2', width: 6, order: 1 },
    { id: 'a', type: 'ui_text', group: 'g1', z: 'z', x: 1, y: 2, wires: [] },
    { id: 'c', type: 'ui_text', group: 'g2', z: 'z', x: 1, y: 2, wires: [] },
    { id: 'd', type: 'ui_text', group: 'g2', z: 'z', x: 1, y: 2, wires: [] },
  ];
  const c = convFlow1(flow);
  assert.equal(c.byId('g1'), undefined);
  assert.equal(c.byId('g2'), undefined);
  assert.equal(c.result.report.groupsDissolved, 2);
  assert.deepEqual(
    c.result.report.nodes.find((n) => n.id === 'g2'),
    { id: 'g2', type: 'ui_group', action: 'dissolved', reason: '2 widgets' },
  );
  assert.deepEqual(
    ['a', 'c', 'd'].map((id) => c.byId(id).page),
    ['p1', 'p2', 'p2'],
  );
  assert.equal(c.result.exitCode, 0);
});

test('S3 group: a widget whose group has no tab (or no group) is kept + marked "group not found"', () => {
  const flow = d1Flow({ id: 'a', type: 'ui_text' }, { id: 'o', type: 'ui_text', group: 'nope' });
  flow[2].tab = 'missing';
  const c = convFlow1(flow);
  assertKept(c, 'o', 'ui_text', /group not found/);
  assertKept(c, 'a', 'ui_text', /group not found/);
});

test('S3 group: width > 12 is clamped to 12 with a loss line; widths ≤ 12 add none', () => {
  const flow = d1Flow({ id: 't', type: 'ui_text', width: 14 });
  flow[2].width = '14';
  const c = convFlow1(flow);
  assert.deepEqual(c.losses('g'), ['group width 14 clamped to 12']);
  assert.equal(c.byId('t').width, 12);
  assert.equal(c.byId('t').col, 0);
  const ok = convFlow1(d1Flow({ id: 't', type: 'ui_text' }));
  assert.deepEqual(ok.losses('g'), []);
  const noWidth = d1Flow({ id: 't', type: 'ui_text' });
  delete noWidth[2].width;
  const n = convFlow1(noWidth);
  assert.equal(n.byId('t').width, 6, 'a group without width is 6 wide');
  assert.deepEqual(n.losses('g'), []);
});

test('S3 geometry: D1 heights scale with the 48 px unit (round(h × 48 / 104), min 1); 0/absent → catalog height', () => {
  const heights = [1, 2, 3, 5, 6, 9, 0, undefined, '4'];
  const c = conv1(...heights.map((h, i) => ({ id: `t${i}`, type: 'ui_text', width: 12, height: h })));
  assert.deepEqual(
    heights.map((_, i) => c.byId(`t${i}`).height),
    [1, 1, 1, 2, 3, 4, 1, 1, 2],
  );
  for (let i = 0; i < heights.length; i++) assertGridGeometry(c.byId(`t${i}`));
});

test('S3 geometry: widths clamp to the group width, 0 = group width, rows wrap and never overlap', () => {
  const flow = d1Flow(
    { id: 'a', type: 'ui_text', order: 1, width: 4, height: 2 },
    { id: 'b2', type: 'ui_text', order: 2, width: 4, height: 2 },
    { id: 'c', type: 'ui_text', order: 3, width: 8, height: 2 },
    { id: 'd', type: 'ui_text', order: 4, width: 0, height: 0 },
  );
  const c = convFlow1(flow);
  const pos = (id) => ['col', 'row', 'width', 'height', 'order'].map((k) => c.byId(id)[k]);
  assert.deepEqual(pos('a'), [0, 0, 4, 1, 0]);
  assert.deepEqual(pos('b2'), [4, 0, 4, 1, 1]);
  assert.deepEqual(pos('c'), [0, 1, 8, 1, 2]);
  assert.deepEqual(pos('d'), [0, 2, 12, 1, 3]);
});

test('S3 geometry: D2 heights stay 1:1 (the 48 px unit is D1 only)', () => {
  const c = conv({ id: 't', type: 'ui-text', value: 'payload', valueType: 'msg', width: 12, height: 6 });
  assert.equal(c.byId('t').height, 6);
});

test('S3 spacer: ui_spacer is removed and reported', () => {
  const c = conv1({ id: 't', type: 'ui_text' }, { id: 'sp', type: 'ui_spacer', width: 3, height: 1 });
  assert.equal(c.byId('sp'), undefined);
  assert.equal(c.result.report.spacersRemoved, 1);
  assert.deepEqual(
    c.result.report.nodes.find((n) => n.id === 'sp'),
    { id: 'sp', type: 'ui_spacer', action: 'removed', reason: 'spacer (no ports)' },
  );
  assert.equal(c.result.exitCode, 0);
});

test('S3 unknown D1 widgets: a grouped one is kept with its reason and keeps its group; an ungrouped one says why', () => {
  const c = conv1(
    { id: 't', type: 'ui_text' },
    { id: 'au', type: 'ui_audio' },
    { id: 'uc', type: 'ui_ui_control', group: undefined, wires: [['t']] },
  );
  assertKept(c, 'au', 'ui_audio', /D1 widget "ui_audio" has no Tessera equivalent/);
  assertKept(c, 'uc', 'ui_ui_control', /D1 widget "ui_ui_control" has no Tessera equivalent/);
  assert.equal(c.byId('g').type, 'ui_group', 'the group holding an unconverted widget is kept');
  assert.equal(c.byId('t').type, 'tessera-text');
  assertGridGeometry(c.byId('t'));
});

// --- T1: ui_text (the widget the engine tests ride on) ---
test('S3 text: ui_text → tessera-text, identity/wires kept, label + format rewritten, geometry 12x1', () => {
  const c = conv1(
    {
      id: 't',
      type: 'ui_text',
      name: 'lvl',
      label: 'Level',
      format: '{{msg.payload.level}} %',
      layout: 'row-spread',
      fontSize: 16,
      wires: [['t2']],
    },
    { id: 't2', type: 'ui_text' },
  );
  const n = c.byId('t');
  assert.equal(n.type, 'tessera-text');
  assert.deepEqual(
    [n.label, n.format, n.markdown, n.align, n.size, n.name],
    ['Level', '{{payload.level}} %', false, 'left', 'md', 'lvl'],
  );
  assert.deepEqual([n.z, n.x, n.y, n.wires], ['z', 10, 20, [['t2']]]);
  assert.equal(n.uiIcon, undefined);
  assertGridGeometry(n);
  assert.deepEqual(c.losses('t'), []);
  assert.equal(c.byId('t2').format, '', 'absent format renders the raw value');
});

test('S3 text: {{msg.payload}} → empty format; filters stripped + reported; other msg.* reported', () => {
  assert.equal(conv1({ id: 't', type: 'ui_text', format: '{{msg.payload}}' }).byId('t').format, '');
  const f = conv1({ id: 't', type: 'ui_text', format: '{{msg.payload | number:1}}' });
  assert.equal(f.byId('t').format, '');
  assert.deepEqual(f.losses('t'), ['filter stripped']);
  const m = conv1({ id: 't', type: 'ui_text', format: '{{msg.topic}}: {{msg.payload}}' });
  assert.equal(m.byId('t').format, '{{msg.topic}}: {{payload}}');
  assert.deepEqual(m.losses('t'), ['template syntax may need review']);
});

test('S3 text: layout → align (left/center/right), fontSize → size', () => {
  const align = (layout) => conv1({ id: 't', type: 'ui_text', layout }).byId('t').align;
  assert.deepEqual(['row-left', 'row-spread', 'row-center', 'col-center', 'row-right', undefined].map(align), [
    'left',
    'left',
    'center',
    'center',
    'right',
    'left',
  ]);
  const size = (fontSize) => conv1({ id: 't', type: 'ui_text', fontSize }).byId('t').size;
  assert.deepEqual([12, '10', 16, '16', undefined, 24, '30'].map(size), ['sm', 'sm', 'md', 'md', 'md', 'lg', 'lg']);
});

test('S3 text: colour, style and font are reported only when set', () => {
  const c = conv1({ id: 't', type: 'ui_text', color: '#f00', style: true, font: 'Arial' });
  assert.deepEqual(c.losses('t'), ['color not migrated (token-only)', 'style not migrated', 'font not migrated']);
  assert.deepEqual(conv1({ id: 't', type: 'ui_text', color: '', style: false, font: '' }).losses('t'), []);
});

// --- T1: d1-minimal fixture + invariants ---
test('S3 d1-minimal: converts under auto with exit 0, two pages, packed groups, spacer removed', () => {
  const c = convFlow1(loadFixture('d1-minimal.json'), {});
  assert.equal(c.result.exitCode, 0);
  const base = c.byId('d1base1');
  assert.deepEqual([base.type, base.title, base.theme], ['tessera-base', 'D1 Minimal', 'dark']);
  assert.deepEqual(
    ['d1tab1', 'd1tab2'].map((id) => [c.byId(id).type, c.byId(id).path, c.byId(id).base]),
    [
      ['tessera-page', 'home', 'd1base1'],
      ['tessera-page', 'details', 'd1base1'],
    ],
  );
  const pos = (id) => ['page', 'col', 'row', 'width', 'height', 'order'].map((k) => c.byId(id)[k]);
  assert.deepEqual(pos('d1txt1'), ['d1tab1', 0, 0, 6, 1, 0]);
  assert.deepEqual(pos('d1txt2'), ['d1tab1', 0, 1, 3, 1, 2]);
  assert.deepEqual(pos('d1txt3'), ['d1tab1', 6, 0, 6, 1, 1]);
  assert.deepEqual(pos('d1txt4'), ['d1tab2', 0, 0, 12, 1, 0]);
  assert.equal(c.byId('d1txt2').format, '{{payload.flow}} l/s');
  assert.equal(c.byId('d1txt2').align, 'center');
  assert.equal(c.result.report.groupsDissolved, 3);
  assert.equal(c.result.report.spacersRemoved, 1);
  assert.equal(c.result.report.converted, 1 + 2 + 4);
  assert.equal(c.byId('d1sp1'), undefined);
  assert.equal(c.result.flows.filter((n) => /^ui_/.test(n.type)).length, 0);
});

test('S3 invariants (d1-minimal): non-dashboard nodes untouched, no dangling wires, pages resolve, deterministic', () => {
  const input = loadFixture('d1-minimal.json');
  const before = JSON.stringify(input);
  const a = convert(input, { from: 'd1' });
  assert.equal(JSON.stringify(input), before, 'input not mutated');
  assert.equal(JSON.stringify(a.flows), JSON.stringify(convert(loadFixture('d1-minimal.json')).flows));
  const byId = new Map(a.flows.map((n) => [n.id, n]));
  for (const src of input.filter((n) => !/^ui_/.test(n.type))) assert.deepEqual(byId.get(src.id), src);
  for (const n of a.flows)
    for (const out of n.wires || []) for (const t of out) assert.ok(byId.has(t), `dangling ${t}`);
  for (const n of a.flows) if (n.page) assert.equal(byId.get(n.page).type, 'tessera-page');
  for (const w of input.filter((n) => n.type === 'ui_text')) {
    const o = byId.get(w.id);
    assert.deepEqual([o.z, o.x, o.y, o.wires], [w.z, w.x, w.y, w.wires]);
  }
  assert.equal(a.report.converted, a.report.nodes.filter((n) => n.action === 'converted').length);
});

test('S3 CLI: --from d1 and auto convert d1-minimal (exit 0), byte-identical across runs; usage names d1', () => {
  const file = path.join(FIXTURES, 'd1-minimal.json');
  const r = run(file, '--from', 'd1');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(run(file).stdout, r.stdout);
  assert.equal(JSON.parse(r.stdout).filter((n) => n.type === 'tessera-page').length, 2);
  assert.match(run('--help').stdout, /--from <auto\|d1\|d2>/);
  assert.equal(run(file, '--from', 'd3').status, 1);
});

test('S3 runtime smoke: converted d1-minimal loads through the fake Node-RED harness with registered types only', async () => {
  const result = convert(loadFixture('d1-minimal.json'));
  const nr = await fakeNodeRed({ flows: result.flows });
  const catalog = await (await fetch(`${nr.url}/tessera/catalog.json`)).json();
  await nr.close();
  const registered = new Set([catalog.app.node, catalog.page.node, ...catalog.widgets.map((w) => w.node)]);
  for (const n of result.flows) {
    assert.ok(!/^ui[-_]/.test(n.type), `Dashboard type ${n.type} (${n.id}) left in a full conversion`);
    if (n.type.startsWith('tessera-')) assert.ok(registered.has(n.type), `${n.type} is not a registered node`);
  }
});

// --- T2: ui_gauge ---
const D1_COLORS = ['#00b500', '#e6e600', '#ca3838'];

test('S3 gauge: gage → tessera-gauge: title → label, label → unit, min/max copied, 12x3 geometry, no loss', () => {
  const c = conv1({
    id: 'ga',
    type: 'ui_gauge',
    gtype: 'gage',
    title: 'Temp',
    label: '°C',
    min: '5',
    max: '50',
    format: '{{value}}',
    colors: D1_COLORS,
    seg1: '',
    seg2: '',
    wires: [['ga']],
  });
  const n = c.byId('ga');
  assert.deepEqual([n.type, n.label, n.unit, n.min, n.max], ['tessera-gauge', 'Temp', '°C', 5, 50]);
  assert.equal(n.warn, undefined);
  assert.equal(n.alarm, undefined);
  assert.deepEqual([n.z, n.wires], ['z', [['ga']]]);
  assertGridGeometry(n);
  assert.deepEqual([n.width, n.height], [12, 3]);
  assert.deepEqual(c.losses('ga'), []);
});

test('S3 gauge: absent gtype is gage; absent min/max are 0/10 (D-6)', () => {
  const n = conv1({ id: 'ga', type: 'ui_gauge' }).byId('ga');
  assert.deepEqual([n.type, n.min, n.max, n.label, n.unit], ['tessera-gauge', 0, 10, '', '']);
  const e = conv1({ id: 'ga', type: 'ui_gauge', min: '', max: '' }).byId('ga');
  assert.deepEqual([e.min, e.max], [0, 10]);
});

test('S3 gauge: seg1/seg2 → warn/alarm when numeric; custom sector colours are reported', () => {
  const both = conv1({ id: 'ga', type: 'ui_gauge', seg1: '60', seg2: 80 }).byId('ga');
  assert.deepEqual([both.warn, both.alarm], [60, 80]);
  const one = conv1({ id: 'ga', type: 'ui_gauge', seg1: '', seg2: '90' }).byId('ga');
  assert.deepEqual([one.warn, one.alarm], [undefined, 90]);
  const c = conv1({ id: 'ga', type: 'ui_gauge', colors: ['#ca3838', '#e6e600', '#00b500'] });
  assert.deepEqual(c.losses('ga'), ['sector colours not migrated (Tessera zones use fixed colours)']);
  const upper = D1_COLORS.map((x) => x.toUpperCase());
  assert.deepEqual(conv1({ id: 'ga', type: 'ui_gauge', colors: upper }).losses('ga'), []);
});

test('S3 gauge: a format other than {{value}} is reported', () => {
  assert.deepEqual(conv1({ id: 'ga', type: 'ui_gauge', format: '{{value}} %' }).losses('ga'), ['format not migrated']);
  assert.deepEqual(conv1({ id: 'ga', type: 'ui_gauge', format: '' }).losses('ga'), []);
});

test('S3 gauge: donut → tessera-pie donut:true with a loss (min/max meaningless); geometry 4x3 clamped to the group', () => {
  const c = conv1({
    id: 'gd',
    type: 'ui_gauge',
    gtype: 'donut',
    title: 'Share',
    label: '%',
    width: 4,
    height: 5,
    min: 0,
    max: 100,
  });
  const n = c.byId('gd');
  assert.deepEqual([n.type, n.donut, n.label, n.unit], ['tessera-pie', true, 'Share', '%']);
  assert.equal(n.min, undefined);
  assert.deepEqual(c.losses('gd'), ['donut gauge shown as a pie: min/max not migrated']);
  assertGridGeometry(n);
  assert.deepEqual([n.width, n.height], [4, 2]);
  assert.equal(conv1({ id: 'gd', type: 'ui_gauge', gtype: 'donut' }).byId('gd').height, 3);
});

test('S3 gauge: wave → vertical tessera-progress with min/max/label/unit and 2x3 catalog height', () => {
  const c = conv1({ id: 'gw', type: 'ui_gauge', gtype: 'wave', title: 'Tank', label: 'l', min: 1, max: '20' });
  const n = c.byId('gw');
  assert.deepEqual(
    [n.type, n.orientation, n.label, n.unit, n.min, n.max],
    ['tessera-progress', 'vertical', 'Tank', 'l', 1, 20],
  );
  assertGridGeometry(n);
  assert.equal(n.height, 3);
  assert.deepEqual(c.losses('gw'), []);
  assert.deepEqual(conv1({ id: 'gw', type: 'ui_gauge', gtype: 'wave', seg1: '3' }).losses('gw'), [
    'sectors (seg1/seg2) not migrated',
  ]);
  assert.deepEqual(conv1({ id: 'gd', type: 'ui_gauge', gtype: 'donut', seg2: '3' }).losses('gd'), [
    'donut gauge shown as a pie: min/max not migrated',
    'sectors (seg1/seg2) not migrated',
  ]);
});

test('S3 gauge: compass and unknown gtypes stay unconverted with marker + report, no losses', () => {
  const c = conv1({ id: 'gc', type: 'ui_gauge', gtype: 'compass' }, { id: 'gx', type: 'ui_gauge', gtype: 'speedo' });
  assertKept(c, 'gc', 'ui_gauge', /compass gauge has no Tessera equivalent/);
  assertKept(c, 'gx', 'ui_gauge', /gtype "speedo" has no Tessera widget/);
  assert.deepEqual(c.losses('gc'), []);
  assert.equal(c.byId('g').type, 'ui_group');
});

// --- T2: ui_chart ---
test('S3 chart: line → tessera-chart, label copied, default window 1 × 3600 s, upstream defaults lose nothing', () => {
  const c = conv1({
    id: 'ch',
    type: 'ui_chart',
    chartType: 'line',
    label: 'Trend',
    legend: 'false',
    xformat: 'HH:mm:ss',
    interpolate: 'linear',
    ymin: '',
    ymax: '',
    removeOlder: 1,
    removeOlderUnit: '3600',
    wires: [[], []],
  });
  const n = c.byId('ch');
  assert.deepEqual([n.type, n.label, n.window], ['tessera-chart', 'Trend', 3600]);
  assert.deepEqual(n.wires, [[], []]);
  assertGridGeometry(n);
  assert.deepEqual([n.width, n.height], [12, 3]);
  assert.deepEqual(c.losses('ch'), []);
  assert.equal(conv1({ id: 'ch', type: 'ui_chart' }).byId('ch').type, 'tessera-chart');
});

test('S3 chart: removeOlder × removeOlderUnit → window seconds; non-numeric → 300 + loss; absent → 300 silently', () => {
  const win = (extra) => conv1({ id: 'ch', type: 'ui_chart', ...extra });
  assert.equal(win({ removeOlder: 10, removeOlderUnit: '60' }).byId('ch').window, 600);
  assert.equal(win({ removeOlder: '2', removeOlderUnit: '86400' }).byId('ch').window, 172800);
  assert.equal(win({ removeOlder: 1, removeOlderUnit: '604800' }).byId('ch').window, 604800);
  const bad = win({ removeOlder: 'abc', removeOlderUnit: '3600' });
  assert.equal(bad.byId('ch').window, 300);
  assert.deepEqual(bad.losses('ch'), ['removeOlder/unit not numeric, using default window']);
  assert.equal(win({ removeOlder: 5, removeOlderUnit: 'hours' }).byId('ch').window, 300);
  const none = win({});
  assert.equal(none.byId('ch').window, 300);
  assert.deepEqual(none.losses('ch'), []);
});

test('S3 chart: bar → tessera-bar, horizontalBar → bar orientation horizontal, pie → pie donut:false', () => {
  const c = conv1(
    { id: 'b1', type: 'ui_chart', chartType: 'bar', label: 'B' },
    { id: 'b2', type: 'ui_chart', chartType: 'horizontalBar', label: 'H' },
    { id: 'pi', type: 'ui_chart', chartType: 'pie', label: 'P' },
  );
  assert.deepEqual([c.byId('b1').type, c.byId('b1').orientation, c.byId('b1').label], ['tessera-bar', undefined, 'B']);
  assert.deepEqual([c.byId('b2').type, c.byId('b2').orientation], ['tessera-bar', 'horizontal']);
  assert.deepEqual([c.byId('pi').type, c.byId('pi').donut, c.byId('pi').label], ['tessera-pie', false, 'P']);
  for (const id of ['b1', 'b2', 'pi']) assertGridGeometry(c.byId(id));
  assert.equal(c.byId('pi').height, 3);
  assert.equal(c.result.exitCode, 0);
});

test('S3 chart: polar-area, radar and unknown chart types stay unconverted with marker + report, no losses', () => {
  const c = conv1(
    { id: 'c1', type: 'ui_chart', chartType: 'polar-area', ymin: '1' },
    { id: 'c2', type: 'ui_chart', chartType: 'radar' },
    { id: 'c3', type: 'ui_chart', chartType: 'scatter' },
  );
  assertKept(c, 'c1', 'ui_chart', /chartType "polar-area" has no Tessera widget/);
  assertKept(c, 'c2', 'ui_chart', /chartType "radar" has no Tessera widget/);
  assertKept(c, 'c3', 'ui_chart', /chartType "scatter" has no Tessera widget/);
  assert.deepEqual(c.losses('c1'), []);
});

test('S3 chart: legend true, xformat ≠ default, interpolate ≠ linear, are reported (D-7); ymin/ymax → min/max (#449)', () => {
  const c = conv1({
    id: 'ch',
    type: 'ui_chart',
    legend: 'true',
    xformat: 'mm:ss',
    interpolate: 'bezier',
    ymin: '0',
    ymax: 100,
  });
  assert.deepEqual(c.losses('ch'), [
    'legend not migrated',
    'xformat "mm:ss" not migrated',
    'interpolate "bezier" not migrated',
  ]);
  assert.deepEqual([c.byId('ch').min, c.byId('ch').max], [0, 100]);
  const one = conv1({ id: 'c2', type: 'ui_chart', ymax: '5' });
  assert.deepEqual([one.byId('c2').min, one.byId('c2').max, one.losses('c2')], [undefined, 5, []]);
  assert.deepEqual(conv1({ id: 'c3', type: 'ui_chart', legend: true }).losses('c3'), ['legend not migrated']);
  assert.deepEqual(conv1({ id: 'c4', type: 'ui_chart', ymin: 'x' }).losses('c4'), ['ymin not numeric, left automatic']);
  const bar = conv1({ id: 'c5', type: 'ui_chart', chartType: 'bar', ymin: 0 });
  assert.deepEqual(
    [bar.byId('c5').min, bar.losses('c5')],
    [undefined, ['ymin not migrated (no fixed range on this widget)']],
  );
});

// --- T2: ui_template ---
test('S3 template: local → tessera-template with the source as template, format html, prominent loss, 12x3', () => {
  const src = '<div class="x">{{msg.payload}}</div>';
  const c = conv1({
    id: 'tp',
    type: 'ui_template',
    name: 'tile',
    templateScope: 'local',
    format: src,
    wires: [['tp']],
  });
  const n = c.byId('tp');
  assert.deepEqual([n.type, n.template, n.format, n.name], ['tessera-template', src, 'html', 'tile']);
  assert.deepEqual([n.z, n.wires], ['z', [['tp']]]);
  assertGridGeometry(n);
  assert.deepEqual([n.width, n.height], [12, 3]);
  assert.deepEqual(c.losses('tp'), ['AngularJS markup must be rewritten by hand']);
  assert.equal(c.result.exitCode, 0);
  const noScope = conv1({ id: 't2', type: 'ui_template', format: '<b>x</b>' });
  assert.equal(noScope.byId('t2').type, 'tessera-template', 'absent scope is local');
  assert.equal(conv1({ id: 't3', type: 'ui_template' }).byId('t3').template, '');
});

test('S3 template: fwdInMessages (pass-through) is reported when on', () => {
  const on = conv1({ id: 'tp', type: 'ui_template', fwdInMessages: true });
  assert.deepEqual(on.losses('tp'), [
    'AngularJS markup must be rewritten by hand',
    'fwdInMessages not migrated (Tessera templates send their own messages)',
  ]);
  assert.deepEqual(conv1({ id: 'tp', type: 'ui_template', fwdInMessages: false }).losses('tp'), [
    'AngularJS markup must be rewritten by hand',
  ]);
});

test('S3 template: global scope stays unconverted (also without a group) with a Custom CSS hint, no losses', () => {
  const c = conv1(
    { id: 'tg', type: 'ui_template', templateScope: 'global', format: '<style>body{}</style>', fwdInMessages: true },
    { id: 'tn', type: 'ui_template', templateScope: 'global', group: '' },
  );
  assertKept(c, 'tg', 'ui_template', /global-scope template .* Custom CSS/);
  assertKept(c, 'tn', 'ui_template', /global-scope template .* Custom CSS/);
  assert.deepEqual(c.losses('tg'), []);
  assert.equal(c.byId('tg').format, '<style>body{}</style>', 'kept verbatim');
});

// --- T3: ui_button ---
test('S3 button: → tessera-button with label, typed payload, topic, mapped icon; identity/wires kept; 12x1', () => {
  const c = conv1({
    id: 'bt',
    type: 'ui_button',
    name: 'go',
    label: 'Start',
    payload: '42',
    payloadType: 'num',
    topic: 'cmd',
    topicType: 'str',
    icon: 'fa-play',
    color: '',
    bgcolor: '',
    tooltip: '',
    passthru: false,
    wires: [['bt']],
  });
  const n = c.byId('bt');
  assert.deepEqual(
    [n.type, n.label, n.payload, n.payloadType, n.topic, n.uiIcon, n.name],
    ['tessera-button', 'Start', '42', 'num', 'cmd', 'play', 'go'],
  );
  assert.deepEqual([n.z, n.x, n.y, n.wires], ['z', 10, 20, [['bt']]]);
  assertGridGeometry(n);
  assert.deepEqual([n.width, n.height], [12, 1]);
  assert.deepEqual(c.losses('bt'), []);
  assert.equal(c.result.exitCode, 0);
});

test('S3 button: absent payload stays empty (no fabricated "clicked"), payloadType defaults to str', () => {
  const n = conv1({ id: 'bt', type: 'ui_button', payload: '' }).byId('bt');
  assert.deepEqual([n.payload, n.payloadType, n.topic, n.uiIcon], ['', 'str', '', '']);
  assert.equal(conv1({ id: 'b2', type: 'ui_button' }).byId('b2').payload, '');
});

test('S3 button: the D1 default topic (msg.topic) is not copied and is reported', () => {
  const c = conv1({ id: 'bt', type: 'ui_button', topic: 'topic', topicType: 'msg' });
  assert.equal(c.byId('bt').topic, '');
  assert.deepEqual(c.losses('bt'), ['topic is msg.topic upstream; Tessera sends the configured topic (not migrated)']);
});

test('S3 button: colours, tooltip, pass-through and an unmapped icon are reported only when set', () => {
  const c = conv1({
    id: 'bt',
    type: 'ui_button',
    icon: 'ac_unit',
    color: '#fff',
    bgcolor: '#000',
    tooltip: 'Go',
    passthru: true,
  });
  assert.equal(c.byId('bt').uiIcon, '');
  assert.deepEqual(c.losses('bt'), [
    'icon "ac_unit" not mapped',
    'colours not migrated (token-only)',
    'passthru not migrated',
    'tooltip not migrated',
  ]);
  assert.deepEqual(conv1({ id: 'b2', type: 'ui_button', bgcolor: '#000' }).losses('b2'), [
    'colours not migrated (token-only)',
  ]);
});

test('S3 button: payloadType/topicType flow, global, env or jsonata stay unconverted (no losses)', () => {
  const c = conv1(
    ...['flow', 'global', 'env', 'jsonata'].map((t, i) => ({
      id: `p${i}`,
      type: 'ui_button',
      payload: 'x',
      payloadType: t,
      icon: 'fa-bolt',
    })),
    { id: 'tt', type: 'ui_button', topic: 'a', topicType: 'flow' },
  );
  for (const [i, t] of ['flow', 'global', 'env', 'jsonata'].entries()) {
    assertKept(c, `p${i}`, 'ui_button', new RegExp(`unsupported payloadType "${t}"`));
  }
  assertKept(c, 'tt', 'ui_button', /unsupported topicType "flow"/);
  assert.deepEqual(c.losses('p0'), []);
});

// --- T3: ui_switch ---
test('S3 switch: bool on/off → tessera-switch (label, topic, passthru), 12x1, no loss', () => {
  const c = conv1({
    id: 'sw',
    type: 'ui_switch',
    label: 'Pump',
    topic: 'pump',
    topicType: 'str',
    passthru: true,
    decouple: 'false',
    onvalue: true,
    onvalueType: 'bool',
    offvalue: false,
    offvalueType: 'bool',
    wires: [['sw']],
  });
  const n = c.byId('sw');
  assert.deepEqual([n.type, n.label, n.topic, n.passthru, n.wires], ['tessera-switch', 'Pump', 'pump', true, [['sw']]]);
  assertGridGeometry(n);
  assert.deepEqual([n.width, n.height], [12, 1]);
  assert.deepEqual(c.losses('sw'), []);
  assert.equal(
    conv1({ id: 's2', type: 'ui_switch', onvalue: 'true', offvalue: 'false' }).byId('s2').type,
    'tessera-switch',
  );
});

test('S3 switch: custom on/off values and unsupported topicType stay unconverted (no losses)', () => {
  const c = conv1(
    { id: 's1', type: 'ui_switch', onvalue: 'ON', onvalueType: 'str', offvalue: 'OFF', offvalueType: 'str' },
    { id: 's2', type: 'ui_switch', onvalue: 1, onvalueType: 'num', offvalue: false, offvalueType: 'bool' },
    { id: 's3', type: 'ui_switch', onvalue: true, onvalueType: 'bool', offvalue: 0, offvalueType: 'num' },
    { id: 's4', type: 'ui_switch', topic: 'x', topicType: 'global' },
  );
  for (const id of ['s1', 's2', 's3']) assertKept(c, id, 'ui_switch', /only bool true\/false converts/);
  assertKept(c, 's4', 'ui_switch', /topicType "global"/);
  assert.deepEqual(c.losses('s1'), []);
});

test('S3 switch: decouple "true" and on/off icons/colours are reported; decouple "false" is not', () => {
  const c = conv1({ id: 's1', type: 'ui_switch', decouple: 'true', onicon: 'fa-bolt', oncolor: '#0f0' });
  assert.deepEqual(c.losses('s1'), ['decouple not migrated', 'on/off icons and colours not migrated']);
  assert.deepEqual(conv1({ id: 's2', type: 'ui_switch', decouple: 'false' }).losses('s2'), []);
});

// --- T3: ui_slider ---
test('S3 slider: min/max/step/label/topic/passthru → tessera-slider; outs "all" sends while dragging', () => {
  const c = conv1({
    id: 'sl',
    type: 'ui_slider',
    label: 'Speed',
    min: '5',
    max: '50',
    step: '5',
    outs: 'all',
    topic: 'speed',
    topicType: 'str',
    passthru: true,
  });
  const n = c.byId('sl');
  assert.deepEqual(
    [n.type, n.label, n.min, n.max, n.step, n.topic, n.passthru, n.unit],
    ['tessera-slider', 'Speed', 5, 50, 5, 'speed', true, ''],
  );
  assertGridGeometry(n);
  assert.deepEqual([n.width, n.height], [12, 1]);
  assert.equal(n.sendOn, 'drag');
  assert.deepEqual(c.losses('sl'), []);
});

test('S3 slider: outs "end" has no loss; absent min/max/step use the upstream defaults 0/10/1', () => {
  const n = conv1({ id: 'sl', type: 'ui_slider', outs: 'end' });
  assert.deepEqual([n.byId('sl').min, n.byId('sl').max, n.byId('sl').step], [0, 10, 1]);
  assert.deepEqual(n.losses('sl'), []);
  assert.deepEqual(conv1({ id: 's2', type: 'ui_slider', min: '', max: '' }).byId('s2').max, 10);
  assertKept(
    conv1({ id: 's3', type: 'ui_slider', topic: 'a', topicType: 'env' }),
    's3',
    'ui_slider',
    /topicType "env"/,
  );
});

// --- T3: ui_numeric ---
test('S3 numeric: → tessera-input mode number with min/max/step, passthru, send on enter, 12x1', () => {
  const c = conv1({
    id: 'nu',
    type: 'ui_numeric',
    label: 'Setpoint',
    min: '1',
    max: '99',
    step: '0.5',
    format: '{{value}}',
    wrap: false,
    passthru: true,
    topic: 'sp',
    wires: [['nu']],
  });
  const n = c.byId('nu');
  assert.deepEqual(
    [n.type, n.mode, n.label, n.min, n.max, n.step, n.passthru, n.sendOn, n.topic],
    ['tessera-input', 'number', 'Setpoint', 1, 99, 0.5, true, 'enter', 'sp'],
  );
  assert.deepEqual(n.wires, [['nu']]);
  assertGridGeometry(n);
  assert.deepEqual([n.width, n.height], [12, 1]);
  assert.deepEqual(c.losses('nu'), []);
  const d = conv1({ id: 'n2', type: 'ui_numeric' }).byId('n2');
  assert.deepEqual([d.min, d.max, d.step], [0, 10, 1]);
});

test('S3 numeric: wrap and a format other than {{value}} are reported', () => {
  const c = conv1({ id: 'nu', type: 'ui_numeric', wrap: true, format: '{{value}} rpm' });
  assert.deepEqual(c.losses('nu'), ['wrap not migrated', 'format not migrated']);
  assert.deepEqual(conv1({ id: 'n2', type: 'ui_numeric', wrap: 'false', format: '' }).losses('n2'), []);
  assertKept(
    conv1({ id: 'n3', type: 'ui_numeric', topic: 'a', topicType: 'jsonata' }),
    'n3',
    'ui_numeric',
    /topicType "jsonata"/,
  );
});

// --- T3: ui_text_input ---
const SEND_LOSS = 'sendOnBlur/sendOnDelay/delay not migrated (Tessera sends on enter)';

test('S3 text_input: text/password/number → tessera-input with the same mode and sendOn enter', () => {
  const c = conv1(
    ...['text', 'password', 'number'].map((mode) => ({
      id: mode,
      type: 'ui_text_input',
      mode,
      label: 'L',
      topic: 't',
      topicType: 'str',
      passthru: true,
      sendOnBlur: false,
      delay: 0,
    })),
  );
  for (const mode of ['text', 'password', 'number']) {
    const n = c.byId(mode);
    assert.deepEqual(
      [n.type, n.mode, n.sendOn, n.label, n.topic, n.passthru],
      ['tessera-input', mode, 'enter', 'L', 't', true],
    );
    assertGridGeometry(n);
    assert.deepEqual([n.width, n.height], [12, 1]);
    assert.deepEqual(c.losses(mode), []);
  }
  assert.equal(conv1({ id: 'x', type: 'ui_text_input', sendOnBlur: false, delay: 0 }).byId('x').mode, 'text');
});

test('S3 text_input: email and tel → text mode + loss', () => {
  const c = conv1(
    { id: 'e', type: 'ui_text_input', mode: 'email', sendOnBlur: false, delay: 0 },
    { id: 't', type: 'ui_text_input', mode: 'tel', sendOnBlur: false, delay: 0 },
  );
  assert.deepEqual([c.byId('e').type, c.byId('e').mode], ['tessera-input', 'text']);
  assert.deepEqual(c.losses('e'), ['email mode → text (no validation)']);
  assert.deepEqual([c.byId('t').type, c.byId('t').mode], ['tessera-input', 'text']);
  assert.deepEqual(c.losses('t'), ['tel mode → text (no validation)']);
});

test('S3 text_input: color → tessera-color; date/time/datetime-local → tessera-datetime date/time/datetime', () => {
  const c = conv1(
    ...['color', 'date', 'time', 'datetime-local'].map((mode) => ({
      id: mode,
      type: 'ui_text_input',
      mode,
      label: 'L',
      sendOnBlur: false,
      delay: 0,
    })),
  );
  assert.deepEqual(
    [c.byId('color').type, c.byId('color').mode, c.byId('color').sendOn],
    ['tessera-color', undefined, undefined],
  );
  assert.deepEqual([c.byId('date').type, c.byId('date').mode], ['tessera-datetime', 'date']);
  assert.deepEqual([c.byId('time').type, c.byId('time').mode], ['tessera-datetime', 'time']);
  assert.deepEqual([c.byId('datetime-local').type, c.byId('datetime-local').mode], ['tessera-datetime', 'datetime']);
  for (const id of ['color', 'date', 'time', 'datetime-local']) {
    assertGridGeometry(c.byId(id));
    assert.deepEqual(c.losses(id), []);
  }
});

test('S3 text_input: sendOnBlur (default true, also absent) is ALWAYS reported; delay only when > 0 (D-8)', () => {
  assert.deepEqual(conv1({ id: 'a', type: 'ui_text_input', sendOnBlur: true, delay: 0 }).losses('a'), [SEND_LOSS]);
  assert.deepEqual(conv1({ id: 'b', type: 'ui_text_input', delay: 0 }).losses('b'), [SEND_LOSS]);
  assert.deepEqual(conv1({ id: 'c', type: 'ui_text_input', sendOnBlur: false, delay: 300 }).losses('c'), [SEND_LOSS]);
  assert.deepEqual(conv1({ id: 'd', type: 'ui_text_input', sendOnBlur: false, delay: '250' }).losses('d'), [SEND_LOSS]);
  assert.deepEqual(conv1({ id: 'e', type: 'ui_text_input', sendOnBlur: false, delay: 0 }).losses('e'), []);
  assert.deepEqual(conv1({ id: 'f', type: 'ui_text_input', sendOnBlur: false }).losses('f'), []);
  assert.deepEqual(conv1({ id: 'g', type: 'ui_text_input', mode: 'color', delay: 300 }).losses('g'), [SEND_LOSS]);
});

test('S3 text_input: week, month and unknown modes stay unconverted; unsupported topicType too (no losses)', () => {
  const c = conv1(
    { id: 'w', type: 'ui_text_input', mode: 'week' },
    { id: 'm', type: 'ui_text_input', mode: 'month' },
    { id: 'u', type: 'ui_text_input', mode: 'url' },
    { id: 't', type: 'ui_text_input', topic: 'a', topicType: 'flow' },
  );
  assertKept(c, 'w', 'ui_text_input', /mode "week" has no Tessera widget/);
  assertKept(c, 'm', 'ui_text_input', /mode "month" has no Tessera widget/);
  assertKept(c, 'u', 'ui_text_input', /mode "url" has no Tessera widget/);
  assertKept(c, 't', 'ui_text_input', /topicType "flow"/);
  assert.deepEqual(c.losses('w'), []);
});

// --- T3: ui_dropdown ---
test('S3 dropdown: options {label,value,type} → tessera-dropdown, place → placeholder, 12x1', () => {
  const c = conv1({
    id: 'dd',
    type: 'ui_dropdown',
    label: 'Mode',
    place: 'Pick one',
    multiple: false,
    payload: '',
    topic: 'mode',
    topicType: 'str',
    passthru: true,
    options: [
      { label: 'Auto', value: 'auto', type: 'str' },
      { label: 'Level', value: 3, type: 'num' },
      { label: '', value: 'raw' },
      { label: 'On', value: true, type: 'bool' },
      null,
    ],
    wires: [['dd']],
  });
  const n = c.byId('dd');
  assert.deepEqual(
    [n.type, n.label, n.placeholder, n.topic, n.passthru],
    ['tessera-dropdown', 'Mode', 'Pick one', 'mode', true],
  );
  assert.deepEqual(n.options, [
    { label: 'Auto', value: 'auto', type: 'str' },
    { label: 'Level', value: 3, type: 'num' },
    { label: 'raw', value: 'raw', type: 'str' },
    { label: 'On', value: true, type: 'bool' },
  ]);
  assert.deepEqual(n.wires, [['dd']]);
  assertGridGeometry(n);
  assert.deepEqual([n.width, n.height], [12, 1]);
  assert.deepEqual(c.losses('dd'), []);
  const d = conv1({ id: 'd2', type: 'ui_dropdown' }).byId('d2');
  assert.deepEqual([d.options, d.placeholder], [[], '']);
});

test('S3 dropdown: multiple is kept, and both send when the list closes; a non-empty initial payload is reported', () => {
  for (const multiple of [true, 'true']) {
    const c = conv1({ id: 'dd', type: 'ui_dropdown', multiple });
    assert.equal(c.byId('dd').multiple, true);
    assert.deepEqual(c.losses('dd'), []);
  }
  assertKept(
    conv1({ id: 'd3', type: 'ui_dropdown', topic: 'a', topicType: 'env' }),
    'd3',
    'ui_dropdown',
    /topicType "env"/,
  );
  assert.deepEqual(conv1({ id: 'd4', type: 'ui_dropdown', payload: 'auto' }).losses('d4'), [
    'initial payload not migrated',
  ]);
});

// --- T3: ui_date_picker ---
test('S3 date_picker: → tessera-datetime mode date, passthru kept, always reports the output format change', () => {
  const c = conv1({
    id: 'dp',
    type: 'ui_date_picker',
    label: 'Day',
    passthru: true,
    topic: 'day',
    topicType: 'str',
    wires: [['dp']],
  });
  const n = c.byId('dp');
  assert.deepEqual(
    [n.type, n.mode, n.label, n.passthru, n.topic, n.wires],
    ['tessera-datetime', 'date', 'Day', true, 'day', [['dp']]],
  );
  assertGridGeometry(n);
  assert.deepEqual([n.width, n.height], [12, 1]);
  assert.deepEqual(c.losses('dp'), [
    'output is epoch milliseconds in D1; Tessera sends YYYY-MM-DD (msg.timestamp carries the number)',
  ]);
});

// --- T3: ui_colour_picker ---
test('S3 colour_picker: string outformat, hex format → tessera-color with no loss', () => {
  const c = conv1({
    id: 'cp',
    type: 'ui_colour_picker',
    label: 'Tint',
    format: 'hex',
    outformat: 'string',
    showPicker: true,
    passthru: true,
    wires: [['cp']],
  });
  const n = c.byId('cp');
  assert.deepEqual([n.type, n.label, n.passthru, n.wires], ['tessera-color', 'Tint', true, [['cp']]]);
  assertGridGeometry(n);
  assert.deepEqual([n.width, n.height], [12, 1]);
  assert.deepEqual(c.losses('cp'), []);
  assert.deepEqual(conv1({ id: 'c2', type: 'ui_colour_picker' }).losses('c2'), []);
});

test('S3 colour_picker: outformat object and a non-hex format still convert, with loss lines', () => {
  const c = conv1({ id: 'cp', type: 'ui_colour_picker', format: 'rgb', outformat: 'object' });
  assert.equal(c.byId('cp').type, 'tessera-color');
  assert.deepEqual(c.losses('cp'), [
    'outformat "object" not migrated (Tessera sends a #rrggbb string)',
    'format "rgb" not migrated (Tessera sends #rrggbb)',
  ]);
  assert.equal(c.result.exitCode, 0);
  assertKept(
    conv1({ id: 'c3', type: 'ui_colour_picker', topic: 'a', topicType: 'flow' }),
    'c3',
    'ui_colour_picker',
    /topicType "flow"/,
  );
});

test('S3 T3: converted controls keep group packing deterministic, no overlaps and no dangling wires', () => {
  const widgets = [
    'ui_button',
    'ui_switch',
    'ui_slider',
    'ui_numeric',
    'ui_text_input',
    'ui_dropdown',
    'ui_date_picker',
    'ui_colour_picker',
  ].map((type, i) => ({ id: `w${i}`, type, width: 6, height: 1, order: i + 1, wires: [['w0']] }));
  const a = conv1(...widgets);
  const b = conv1(...widgets);
  assert.equal(JSON.stringify(a.result.flows), JSON.stringify(b.result.flows));
  const grid = widgets.map((w) => a.byId(w.id));
  assert.deepEqual(
    grid.map((n) => [n.col, n.row]),
    [
      [0, 0],
      [6, 0],
      [0, 1],
      [6, 1],
      [0, 2],
      [6, 2],
      [0, 3],
      [6, 3],
    ],
  );
  const ids = new Set(a.result.flows.map((n) => n.id));
  for (const n of a.result.flows) for (const out of n.wires || []) for (const t of out) assert.ok(ids.has(t), t);
  assert.equal(a.result.report.converted, a.result.report.nodes.filter((n) => n.action === 'converted').length);
});

// --- T4: ui_form ---
const noGrid1 = (n) => {
  for (const k of ['page', 'region', 'col', 'row', 'width', 'height', 'order', 'g', 'group', '_target']) {
    assert.equal(n[k], undefined, `${n.id}.${k}`);
  }
};

test('S3 form: options are keyed by `value` (not `key`); text/email → text, multiline, password, number, checkbox/switch → toggle, date', () => {
  const c = conv1({
    id: 'fm',
    type: 'ui_form',
    label: 'Order',
    submit: 'Send',
    cancel: 'Clear',
    formValue: {},
    options: [
      { value: 'name', label: 'Name', type: 'text', required: true, rows: null },
      { value: 'bio', label: 'Bio', type: 'multiline', required: false, rows: 3 },
      { value: 'mail', label: '', type: 'email', required: false },
      { value: 'pw', label: 'Password', type: 'password', required: 'true' },
      { value: 'age', label: 'Age', type: 'number', required: false },
      { value: 'ok', label: 'OK?', type: 'checkbox', required: false },
      { value: 'on', label: 'On', type: 'switch', required: false },
      { value: 'dob', label: 'Born', type: 'date', required: false, key: 'ignored' },
    ],
    wires: [['fm']],
  });
  const n = c.byId('fm');
  assert.deepEqual([n.type, n.label, n.submitLabel, n.cancelLabel], ['tessera-form', 'Order', 'Send', 'Clear']);
  assert.deepEqual(
    n.fields.map((f) => [f.key, f.label, f.type, f.required]),
    [
      ['name', 'Name', 'text', true],
      ['bio', 'Bio', 'multiline', false],
      ['mail', 'mail', 'text', false],
      ['pw', 'Password', 'password', true],
      ['age', 'Age', 'number', false],
      ['ok', 'OK?', 'toggle', false],
      ['on', 'On', 'toggle', false],
      ['dob', 'Born', 'date', false],
    ],
  );
  assert.deepEqual(n.wires, [['fm']]);
  assertGridGeometry(n);
  assert.deepEqual([n.width, n.height], [12, 4]);
  assert.equal(n.fields[1].rows, 3);
  assert.deepEqual(c.losses('fm'), ['field "mail": email → text (no validation)']);
  assert.equal(c.result.exitCode, 0);
});

test('form: the default of a password field is reported, never copied', () => {
  const c = conv1({
    id: 'fm',
    type: 'ui_form',
    formValue: { pw: 'hunter2', pin: '' },
    options: [
      { value: 'pw', label: 'Password', type: 'password' },
      { value: 'pin', label: 'PIN', type: 'password' },
    ],
  });
  assert.equal(JSON.stringify(c.byId('fm')).includes('hunter2'), false);
  assert.deepEqual(c.losses('fm'), ['field "pw": the default of a password is not kept']);
});

test('S3 form: formValue becomes field defaults (empty ones are skipped); absent submit/cancel use the defaults', () => {
  const c = conv1({
    id: 'fm',
    type: 'ui_form',
    formValue: { name: 'Ann', age: 7, ok: false, bio: '' },
    options: [
      { value: 'name', label: 'Name', type: 'text' },
      { value: 'age', label: 'Age', type: 'number' },
      { value: 'ok', label: 'OK', type: 'checkbox' },
      { value: 'bio', label: 'Bio', type: 'text' },
    ],
  });
  const f = Object.fromEntries(c.byId('fm').fields.map((x) => [x.key, x]));
  assert.deepEqual([f.name.value, f.age.value, f.ok.value, f.bio.value], ['Ann', 7, false, undefined]);
  assert.deepEqual([c.byId('fm').submitLabel, c.byId('fm').cancelLabel], ['submit', 'cancel']);
  assert.deepEqual(conv1({ id: 'f2', type: 'ui_form' }).byId('f2').fields, []);
});

test('S3 form: an unknown field type, a dropdown field or a field without value → whole form unconverted (no losses)', () => {
  const field = (type, extra) => ({ value: 'k', label: 'K', type, ...extra });
  const c = conv1(
    { id: 'f1', type: 'ui_form', options: [field('text'), field('time')] },
    { id: 'f2', type: 'ui_form', options: [field('dropdown')] },
    { id: 'f3', type: 'ui_form', options: [field('text', { value: '' })] },
    { id: 'f4', type: 'ui_form', options: [field('multiline')], topic: 'x', topicType: 'flow' },
  );
  assertKept(c, 'f1', 'ui_form', /form field "k" type "time" has no Tessera field type/);
  assertKept(c, 'f2', 'ui_form', /form field "k" type "dropdown" has no Tessera field type/);
  assertKept(c, 'f3', 'ui_form', /a form field has no key/);
  assertKept(c, 'f4', 'ui_form', /topicType "flow"/);
  assert.deepEqual(c.losses('f1'), []);
  assert.deepEqual(c.losses('f4'), []);
});

// --- T4: ui_toast ---
const toast = (extra = {}) => ({
  id: 'ts',
  type: 'ui_toast',
  position: 'top right',
  displayTime: '3',
  ok: 'OK',
  cancel: '',
  highlight: '',
  sendall: true,
  raw: false,
  topic: '',
  outputs: 0,
  wires: [],
  ...extra,
});
const OFF_GRID = 'off-grid: the notification has no page/placement in Tessera (it is global)';

test('S3 toast: defaults → tessera-notification toast, 3 s, top-right, off-grid (no page/geometry), only the placement loss', () => {
  const c = conv1(toast());
  const n = c.byId('ts');
  assert.deepEqual(
    [n.type, n.kind, n.timeout, n.position, n.z, n.wires],
    ['tessera-notification', 'toast', 3, 'top-right', 'z', []],
  );
  noGrid1(n);
  assert.deepEqual(c.losses('ts'), [OFF_GRID]);
  assert.deepEqual(
    c.result.report.nodes.find((x) => x.id === 'ts'),
    { id: 'ts', type: 'ui_toast', action: 'converted', reason: '' },
  );
  assert.equal(c.result.exitCode, 0);
});

test('S3 toast: the four corner positions are hyphenated; displayTime string → seconds', () => {
  for (const [from, to] of [
    ['top right', 'top-right'],
    ['top left', 'top-left'],
    ['bottom right', 'bottom-right'],
    ['bottom left', 'bottom-left'],
  ]) {
    const n = conv1(toast({ position: from, displayTime: '7' })).byId('ts');
    assert.deepEqual([n.kind, n.position, n.timeout], ['toast', to, 7]);
  }
  assert.equal(conv1(toast({ displayTime: '0' })).byId('ts').timeout, 0);
  assert.equal(conv1(toast({ displayTime: 4.5 })).byId('ts').timeout, 4.5);
  assert.equal(conv1(toast({ position: undefined, displayTime: undefined })).byId('ts').timeout, 3);
});

test('S3 toast: a non-numeric displayTime → 3 + loss', () => {
  const c = conv1(toast({ displayTime: 'soon' }));
  assert.equal(c.byId('ts').timeout, 3);
  assert.deepEqual(c.losses('ts'), [OFF_GRID, 'displayTime "soon" is not a number (using 3)']);
});

test('S3 toast: position dialog → kind dialog, ok → okLabel, cancel → cancelLabel (empty cancel → empty label, no Cancel button); no position', () => {
  const n = conv1(toast({ position: 'dialog', ok: 'Yes', cancel: 'No' })).byId('ts');
  assert.deepEqual([n.kind, n.okLabel, n.cancelLabel, n.position], ['dialog', 'Yes', 'No', undefined]);
  noGrid1(n);
  const d = conv1(toast({ position: 'dialog', ok: '', cancel: '' })).byId('ts');
  assert.deepEqual([d.kind, d.okLabel, d.cancelLabel], ['dialog', 'OK', '']);
});

test('S3 toast: prompt (takes typed input) and unknown positions stay unconverted (no losses)', () => {
  const c = conv1(toast({ id: 'p1', position: 'prompt' }), toast({ id: 'p2', position: 'center' }));
  assertKept(c, 'p1', 'ui_toast', /prompt dialog \(takes typed input\) has no Tessera equivalent/);
  assertKept(c, 'p2', 'ui_toast', /position "center" has no Tessera equivalent/);
  assert.deepEqual(c.losses('p1'), []);
});

test('S3 toast: highlight, raw true, sendall false and a topic are reported only when set', () => {
  const c = conv1(toast({ highlight: 'red', raw: true, sendall: false, topic: 'Alarm' }));
  assert.deepEqual(c.losses('ts'), [
    OFF_GRID,
    'highlight colour not migrated',
    'raw HTML not migrated',
    'sendall false (only the originating client): use msg._client',
    'topic (toast title) not migrated',
  ]);
  assert.deepEqual(conv1(toast({ raw: 'false', sendall: 'true' })).losses('ts'), [OFF_GRID]);
  assert.deepEqual(conv1(toast({ sendall: undefined, raw: undefined })).losses('ts'), [OFF_GRID]);
});

test('S3 toast: it has no group, so it does not keep an otherwise convertible group', () => {
  const c = conv1({ id: 'tx', type: 'ui_text' }, toast({ group: undefined }));
  assert.equal(c.byId('g'), undefined);
  assert.equal(c.result.report.groupsDissolved, 1);
  assert.equal(c.result.exitCode, 0);
  const flow = d1Flow(toast({ group: undefined }));
  assert.equal(convFlow1(flow).byId('p').type, 'tessera-page');
});

// --- T4: ui_table ---
test('S3 table: columns {field,title,width,align,formatter} → {key,title,align,width}; plaintext adds no format', () => {
  const c = conv1({
    id: 'tb',
    type: 'ui_table',
    name: 'Orders',
    columns: [
      { field: 'id', title: 'ID', width: '60', align: 'right', formatter: 'plaintext', formatterParams: {} },
      { field: 'name', title: '', width: '', align: 'left', formatter: '' },
      { field: 'qty', title: 'Qty', align: 'center' },
    ],
    outputs: 0,
    cts: false,
    wires: [[]],
  });
  const n = c.byId('tb');
  assert.deepEqual(
    [n.type, n.label, n.mode, n.maxRows, n.clickable],
    ['tessera-table', 'Orders', 'replace', 500, false],
  );
  assert.deepEqual(n.columns, [
    { key: 'id', title: 'ID', align: 'right', width: 60 },
    { key: 'name', title: 'name', align: 'left' },
    { key: 'qty', title: 'Qty', align: 'center' },
  ]);
  assertGridGeometry(n);
  assert.deepEqual([n.width, n.height], [12, 4]);
  assert.deepEqual(c.losses('tb'), []);
  assert.equal(c.result.exitCode, 0);
});

test('S3 table: other formatters, unusable widths/aligns and field-less columns are dropped + reported', () => {
  const c = conv1({
    id: 'tb',
    type: 'ui_table',
    columns: [
      { field: 'ok', title: 'OK', formatter: 'tickCross', formatterParams: { crossElement: false } },
      { field: 'pct', title: 'Pct', width: '30%', align: 'justify' },
      { field: '', title: 'Ghost' },
      { title: 'NoField' },
      null,
    ],
  });
  assert.deepEqual(c.byId('tb').columns, [
    { key: 'ok', title: 'OK' },
    { key: 'pct', title: 'Pct' },
  ]);
  assert.deepEqual(c.losses('tb'), [
    'column "ok": formatter "tickCross" not migrated (shown as text)',
    'column "pct": align "justify" not migrated',
    'column "pct": width "30%" not migrated',
    'column "Ghost" without a field dropped',
    'column "NoField" without a field dropped',
    'column "" without a field dropped',
  ]);
});

test('S3 table: empty or absent columns stay [] (automatic); cts or outputs > 0 → clickable', () => {
  assert.deepEqual(conv1({ id: 't1', type: 'ui_table', columns: [] }).byId('t1').columns, []);
  assert.deepEqual(conv1({ id: 't2', type: 'ui_table' }).byId('t2').columns, []);
  assert.equal(conv1({ id: 't3', type: 'ui_table', cts: true }).byId('t3').clickable, true);
  assert.equal(conv1({ id: 't4', type: 'ui_table', outputs: 1 }).byId('t4').clickable, true);
  assert.equal(conv1({ id: 't5', type: 'ui_table', outputs: '1', cts: 'false' }).byId('t5').clickable, true);
  assert.equal(conv1({ id: 't6', type: 'ui_table', outputs: 0, cts: false }).byId('t6').clickable, false);
});

test('S3 table: width/height 0 = group width × catalog height; explicit ones use the D1 unit (height 8 → 4)', () => {
  const c = conv1(
    { id: 'a', type: 'ui_table', width: 0, height: 0, order: 1 },
    { id: 'b2', type: 'ui_table', width: 6, height: 8, order: 2 },
  );
  assert.deepEqual([c.byId('a').width, c.byId('a').height], [12, 4]);
  assert.deepEqual([c.byId('b2').width, c.byId('b2').height], [6, 4]);
});

test('S3 table: identity and wires are kept (the table outputs row clicks); no dangling wires', () => {
  const c = conv1(
    { id: 'tb', type: 'ui_table', outputs: 1, cts: true, x: 5, y: 6, wires: [['tx']] },
    { id: 'tx', type: 'ui_text' },
  );
  const n = c.byId('tb');
  assert.deepEqual([n.z, n.x, n.y, n.wires], ['z', 5, 6, [['tx']]]);
  assert.ok(c.byId('tx'));
});

// --- D1 real fixture (upstream node-red-dashboard defaults) ---
test('d1-real: upstream-default D1 flow converts partially with a truthful report', () => {
  const result = convert(loadFixture('d1-real.json'));
  assert.equal(result.exitCode, 2);
  const kept = Object.fromEntries(result.report.nodes.filter((n) => n.action === 'kept').map((n) => [n.id, n.type]));
  assert.deepEqual(kept, {
    d1_grp1: 'ui_group',
    d1_grp2: 'ui_group',
    d1_compass: 'ui_gauge',
    d1_radar: 'ui_chart',
    d1_tplg: 'ui_template',
    d1_week: 'ui_text_input',
    d1_prompt: 'ui_toast',
  });
  // Kept groups carry no marker (design amendment, as in D2); every kept widget does.
  for (const id of Object.keys(kept).filter((k) => kept[k] !== 'ui_group')) {
    assert.ok(
      result.flows.find((n) => n.type === 'comment' && n.id.startsWith(`cvm_${id}`)),
      `marker for ${id}`,
    );
  }
  const expected = {
    d1_base: 'tessera-base',
    d1_home: 'tessera-page',
    d1_text: 'tessera-text',
    d1_gauge: 'tessera-gauge',
    d1_donut: 'tessera-pie',
    d1_wave: 'tessera-progress',
    d1_chart: 'tessera-chart',
    d1_hbar: 'tessera-bar',
    d1_tpl: 'tessera-template',
    d1_table: 'tessera-table',
    d1_btn: 'tessera-button',
    d1_switch: 'tessera-switch',
    d1_slider: 'tessera-slider',
    d1_num: 'tessera-input',
    d1_tin: 'tessera-input',
    d1_dd: 'tessera-dropdown',
    d1_date: 'tessera-datetime',
    d1_color: 'tessera-color',
    d1_form: 'tessera-form',
    d1_toast: 'tessera-notification',
    d1_dialog: 'tessera-notification',
  };
  for (const [id, type] of Object.entries(expected)) {
    assert.equal(result.flows.find((n) => n.id === id)?.type, type, id);
  }
  assert.equal(result.report.converted, Object.keys(expected).length, 'base and page count as converted, as in D2');
  assert.equal(result.flows.find((n) => n.id === 'd1_base').theme, 'dark', 'theme-dark migrated');
  assert.deepEqual(result.flows.find((n) => n.id === 'd1_func').wires, [['d1_text', 'd1_gauge', 'd1_chart']]);
});

test('d1-real without the unconvertible nodes converts fully (exit 0)', () => {
  const drop = new Set(['d1_compass', 'd1_radar', 'd1_tplg', 'd1_week', 'd1_prompt']);
  const result = convert(loadFixture('d1-real.json').filter((n) => !drop.has(n.id)));
  assert.equal(result.exitCode, 0);
  assert.ok(!result.flows.some((n) => /^ui[-_]/.test(n.type)), 'no Dashboard type left');
});

// --- S4 T2 (#401): radio/button group → segmented, file input, audio ---
const SEG_OPTS = [
  { label: 'Auto', value: 'auto', type: 'str' },
  { label: 'Two', value: 2, type: 'num' },
  { label: 'On', value: true, type: 'bool' },
];
const quiet = { topic: 'sel', topicType: 'str' }; // a str topic: no topic loss

test('S4 radio: ui-radio-group → tessera-segmented keeping id/wires, options, topic, passthru; columns 1 → vertical', () => {
  const c = conv({
    id: 'r1',
    type: 'ui-radio-group',
    name: 'Mode',
    label: 'Pick',
    columns: 1,
    passthru: true,
    options: SEG_OPTS,
    ...quiet,
    wires: [['x']],
  });
  const n = c.byId('r1');
  assert.equal(n.type, 'tessera-segmented');
  assert.equal(n.label, 'Pick');
  assert.equal(n.name, 'Mode');
  assert.deepEqual(n.options, SEG_OPTS);
  assert.equal(n.orientation, 'vertical');
  assert.equal(n.passthru, true);
  assert.equal(n.topic, 'sel');
  assert.deepEqual(n.wires, [['x']]);
  assert.equal(n.height, 3, 'a vertical list gets 3 rows');
  assertGridGeometry(n);
  assert.deepEqual(c.losses('r1'), []);
  assert.equal(c.result.exitCode, 0);
});

test('S4 radio: columns > 1 → horizontal (catalog 3x1 height) + loss; missing columns/type default to 1 and str', () => {
  const c = conv(
    { id: 'r2', type: 'ui-radio-group', columns: 3, options: [{ value: 'a', label: 'A' }, { value: 'b' }], ...quiet },
    { id: 'r3', type: 'ui-radio-group', options: [{ value: 'a' }, { value: 'b' }], ...quiet },
  );
  const n = c.byId('r2');
  assert.equal(n.orientation, 'horizontal');
  assert.equal(n.height, 1);
  assert.deepEqual(n.options, [
    { label: 'A', value: 'a', type: 'str' },
    { label: '', value: 'b', type: 'str' },
  ]);
  assert.deepEqual(c.losses('r2'), ['columns 3: the option grid is not migrated (shown as one horizontal row)']);
  assert.equal(c.byId('r3').orientation, 'vertical');
  assert.deepEqual(c.losses('r3'), []);
});

test('S4 radio: a msg topic is reported like every widget (default topic/topicType)', () => {
  const c = conv({ id: 'r4', type: 'ui-radio-group', options: SEG_OPTS, topic: 'topic', topicType: 'msg' });
  assert.equal(c.byId('r4').type, 'tessera-segmented');
  assert.ok(c.losses('r4').some((w) => /topic is msg\.topic upstream/.test(w)));
});

test('S4 segmented: option count and value types decide, each with a precise reason; the group is kept', () => {
  const opts = (n) => Array.from({ length: n }, (_, i) => ({ label: `L${i}`, value: `v${i}`, type: 'str' }));
  const cases = [
    ['one', { type: 'ui-radio-group', options: opts(1) }, /1 option: Tessera segmented takes 2 to 6/],
    ['seven', { type: 'ui-radio-group', options: opts(7) }, /7 options: Tessera segmented takes 2 to 6/],
    ['none', { type: 'ui-button-group', options: [] }, /0 options: Tessera segmented takes 2 to 6/],
    [
      'json',
      { type: 'ui-button-group', options: [{ label: 'A', value: '{}', valueType: 'json' }, ...opts(1)] },
      /option "A": valueType "json" has no Tessera option type \(str, num or bool\)/,
    ],
    [
      'empty',
      { type: 'ui-radio-group', options: [{ label: 'A', value: '', type: 'str' }, ...opts(1)] },
      /option "A": empty value \(Tessera drops options without a value\)/,
    ],
    [
      'nan',
      { type: 'ui-radio-group', options: [{ label: 'N', value: 'abc', type: 'num' }, ...opts(1)] },
      /option "N": value "abc" is not a number/,
    ],
    [
      'bool',
      { type: 'ui-button-group', options: [{ label: 'B', value: 'maybe', valueType: 'bool' }, ...opts(1)] },
      /option "B": value "maybe" is not true or false/,
    ],
    ['topic', { type: 'ui-radio-group', options: opts(2), topicType: 'flow' }, /unsupported topicType "flow"/],
  ];
  for (const [name, node, re] of cases) {
    const c = conv({ id: 'x', ...node }, { id: 't', type: 'ui-markdown', content: 'hi' });
    assertKept(c, 'x', node.type, re);
    assert.equal(c.byId('g').type, 'ui-group', `${name}: group kept`);
    assert.equal(c.byId('t').type, 'tessera-text', `${name}: sibling still converts`);
    assert.deepEqual(c.losses('x'), [], `${name}: an unconverted node records no losses`);
  }
});

test('S4 segmented: exactly 2 and 6 options convert', () => {
  const opts = (n) => Array.from({ length: n }, (_, i) => ({ label: `L${i}`, value: `v${i}`, type: 'str' }));
  const c = conv(
    { id: 'two', type: 'ui-radio-group', options: opts(2), ...quiet },
    { id: 'six', type: 'ui-button-group', options: opts(6).map((o) => ({ ...o, valueType: 'str' })), ...quiet },
  );
  assert.equal(c.byId('two').type, 'tessera-segmented');
  assert.equal(c.byId('six').type, 'tessera-segmented');
  assert.equal(c.byId('six').options.length, 6);
});

test('S4 button-group: → tessera-segmented (horizontal, 3x1 height); valueType → type; label default kept', () => {
  const c = conv({
    id: 'bg',
    type: 'ui-button-group',
    label: 'button group',
    passthru: 'true',
    options: [
      { label: 'One', icon: '', value: '1', valueType: 'num', color: '#009192' },
      { label: 'Yes', icon: '', value: 'true', valueType: 'bool', color: '#f00' },
      { label: 'Txt', value: 'txt' },
    ],
    useThemeColors: true,
    rounded: true,
    ...quiet,
  });
  const n = c.byId('bg');
  assert.equal(n.type, 'tessera-segmented');
  assert.equal(n.orientation, 'horizontal');
  assert.equal(n.height, 1);
  assert.equal(n.passthru, true);
  assert.equal(n.label, 'button group');
  assert.deepEqual(n.options, [
    { label: 'One', value: '1', type: 'num' },
    { label: 'Yes', value: 'true', type: 'bool' },
    { label: 'Txt', value: 'txt', type: 'str' },
  ]);
  assertGridGeometry(n);
  assert.deepEqual(c.losses('bg'), [], 'theme colours and rounded corners (the defaults) lose nothing');
});

test('S4 button-group: option icons, custom colours and square corners are reported only when set', () => {
  const base = { type: 'ui-button-group', ...quiet };
  const c = conv(
    {
      id: 'i',
      ...base,
      options: [
        { label: 'A', icon: 'home', value: 'a', valueType: 'str' },
        { label: 'B', value: 'b', valueType: 'str' },
      ],
    },
    {
      id: 'k',
      ...base,
      useThemeColors: false,
      options: [
        { label: 'A', value: 'a', valueType: 'str', color: '#f00' },
        { label: 'B', value: 'b', valueType: 'str', color: '#0f0' },
      ],
    },
    {
      id: 'r',
      ...base,
      rounded: false,
      options: [
        { label: 'A', value: 'a', valueType: 'str' },
        { label: 'B', value: 'b', valueType: 'str' },
      ],
    },
  );
  assert.deepEqual(c.losses('i'), ['option icons not migrated (Tessera has one icon for the whole widget)']);
  assert.deepEqual(c.losses('k'), ['option colours not migrated (token-only)']);
  assert.deepEqual(c.losses('r'), ['rounded false: square corners not migrated']);
});

test('S4 D1: a ui_radio-group stays an unknown ui_ node (no D1 mapping)', () => {
  const c = conv1({ id: 'rg', type: 'ui_radio-group' }, { id: 't', type: 'ui_text' });
  assertKept(c, 'rg', 'ui_radio-group', /D1 widget "ui_radio-group" has no Tessera equivalent/);
});

const FILE_LOSS =
  /saved file's \{ path, size, type, name \} in msg\.payload.*not the file data.*read the file at msg\.payload\.path/;

test('S4 file-input: → tessera-file-input; accept → extensions; icon mapped; always the output-contract loss', () => {
  const c = conv({
    id: 'f1',
    type: 'ui-file-input',
    name: 'Up',
    label: 'Upload a file',
    icon: 'mdi:cog',
    accept: '.CSV, .pdf  .csv',
    allowMultiple: false,
    topic: 'file',
    topicType: 'str',
    wires: [['x']],
  });
  const n = c.byId('f1');
  assert.equal(n.type, 'tessera-file-input');
  assert.equal(n.label, 'Upload a file');
  assert.equal(n.name, 'Up');
  assert.equal(n.uiIcon, 'settings');
  assert.equal(n.extensions, '.csv,.pdf');
  assert.equal(n.topic, 'file');
  assert.deepEqual(n.wires, [['x']]);
  assert.equal(n.height, 2);
  assertGridGeometry(n);
  const l = c.losses('f1');
  assert.equal(l.length, 1, l.join('|'));
  assert.match(l[0], FILE_LOSS);
  assert.equal(c.result.exitCode, 0);
});

test('S4 file-input: MIME patterns, unsupported extensions and an empty accept keep the Tessera default + loss', () => {
  const c = conv(
    { id: 'm', type: 'ui-file-input', accept: 'image/*,.pdf', topicType: 'str' },
    { id: 'o', type: 'ui-file-input', accept: 'image/*', topicType: 'str' },
    { id: 'x', type: 'ui-file-input', accept: '.xml,.json', topicType: 'str' },
    { id: 'e', type: 'ui-file-input', accept: '', topicType: 'str' },
  );
  assert.equal(c.byId('m').extensions, '.pdf');
  assert.deepEqual(c.losses('m').slice(1), ['accept "image/*" not migrated (Tessera accepts file extensions only)']);
  assert.equal(c.byId('o').extensions, undefined, 'Tessera default');
  assert.deepEqual(c.losses('o').slice(1), [
    'accept "image/*" not migrated (Tessera accepts file extensions only)',
    'no usable accept entry: Tessera default extensions (.csv,.txt,.json,.pdf,.png,.jpg)',
  ]);
  assert.equal(c.byId('x').extensions, '.json');
  assert.deepEqual(c.losses('x').slice(1), ['accept ".xml" not migrated (Tessera cannot check that extension)']);
  assert.equal(c.byId('e').extensions, undefined);
  assert.deepEqual(c.losses('e').slice(1), [
    'accept empty (any file): Tessera accepts only its default extensions (.csv,.txt,.json,.pdf,.png,.jpg)',
  ]);
  for (const id of ['m', 'o', 'x', 'e']) assert.match(c.losses(id)[0], FILE_LOSS);
});

test('S4 file-input: unmapped icon and a msg topic are reported; allowMultiple stays unconverted', () => {
  const c = conv(
    { id: 'f2', type: 'ui-file-input', icon: 'paperclip2', accept: '.csv', topic: 'topic', topicType: 'msg' },
    { id: 'f3', type: 'ui-file-input', allowMultiple: true },
    { id: 'f4', type: 'ui-file-input', allowMultiple: 'true' },
    { id: 'f5', type: 'ui-file-input', topicType: 'flow' },
  );
  assert.ok(c.losses('f2').includes('icon "paperclip2" not mapped'));
  assert.ok(c.losses('f2').some((w) => /topic is msg\.topic upstream/.test(w)));
  assertKept(c, 'f3', 'ui-file-input', /allowMultiple: several files per upload has no Tessera equivalent/);
  assertKept(c, 'f4', 'ui-file-input', /allowMultiple/);
  assertKept(c, 'f5', 'ui-file-input', /unsupported topicType "flow"/);
});

test('S4 file-input: the upstream default icon (paperclip) maps to the same Lucide name', () => {
  const c = conv({ id: 'f', type: 'ui-file-input', icon: 'paperclip', accept: '.csv', topicType: 'str' });
  assert.equal(c.byId('f').uiIcon, 'paperclip');
  assert.equal(c.losses('f').length, 1);
});

test('S4 audio (D-1): D2 ui-audio stays unconverted in both modes, D1 ui_audio too, each with a precise reason', () => {
  const tts = /text-to-speech has no Tessera equivalent \(tessera-audio plays tones or URLs\)/;
  const c = conv(
    { id: 'a1', type: 'ui-audio', mode: 'tts' },
    { id: 'a2', type: 'ui-audio', mode: 'src', src: 'x.mp3' },
    { id: 'a3', type: 'ui-audio' },
    { id: 't', type: 'ui-markdown', content: 'hi' },
  );
  const src = /plays only on msg\.playback 'play'; tessera-audio plays on arrival — replace by hand with tessera-audio/;
  assertKept(c, 'a1', 'ui-audio', tts);
  assertKept(c, 'a2', 'ui-audio', src);
  assertKept(c, 'a3', 'ui-audio', src);
  assert.equal(c.byId('g').type, 'ui-group');
  assert.equal(c.byId('t').type, 'tessera-text');
  const d1 = conv1({ id: 'au', type: 'ui_audio', voice: 'en-US', always: true }, { id: 't', type: 'ui_text' });
  assertKept(d1, 'au', 'ui_audio', tts);
  assertKept(d1, 'au', 'ui_audio', /D1 widget "ui_audio" has no Tessera equivalent/);
});

test('S4 audio: an ungrouped D1 ui_audio says why too', () => {
  const c = conv1({ id: 't', type: 'ui_text' }, { id: 'au', type: 'ui_audio', group: undefined });
  assertKept(c, 'au', 'ui_audio', /text-to-speech has no Tessera equivalent/);
});

test('S4 segmented/file-input/audio kept nodes keep the conversion of their neighbours byte-stable (PRESERVE)', () => {
  const text = { id: 't', type: 'ui_text', format: 'x' };
  const alone = convert(d1Flow(text), { from: 'd1' }).flows.find((n) => n.id === 't');
  const withAudio = convert(d1Flow(text, { id: 'au', type: 'ui_audio' }), { from: 'd1' }).flows.find(
    (n) => n.id === 't',
  );
  assert.deepEqual(withAudio, alone);
  const c = conv(
    { id: 'sw', type: 'ui-switch', topicType: 'str' },
    { id: 'tx', type: 'ui-text', value: 'payload', valueType: 'msg' },
  );
  assert.equal(c.byId('sw').type, 'tessera-switch');
  assert.equal(c.byId('tx').type, 'tessera-text');
});

test('S4 file-input: the extensions the converter accepts are the ones the upload runtime can check', () => {
  const { configOf } = require('../nodes/lib/upload.js');
  const all = '.csv,.tsv,.txt,.log,.json,.png,.jpg,.jpeg,.gif,.webp,.pdf,.zip,.xlsx,.docx';
  const c = conv({ id: 'f', type: 'ui-file-input', accept: all, topicType: 'str' });
  assert.equal(c.byId('f').extensions, all);
  assert.equal(configOf({ extensions: c.byId('f').extensions }, 'f').exts.length, all.split(',').length);
});

// --- S4 T3 (#401): --sections, mixed-dialect hint ---
const secFlow = (groups, widgets) => [
  { id: 'b', type: 'ui-base', name: 'B' },
  { id: 'p', type: 'ui-page', name: 'P', path: 'p', order: 1 },
  ...groups.map((g) => ({ type: 'ui-group', page: 'p', ...g })),
  ...widgets.map((w, i) => ({ z: 'z', x: 10 + i, y: 100, wires: [[]], ...w })),
];
const md = (id, g, width) => ({ id, type: 'ui-markdown', content: id, g, width });
const secConv = (groups, widgets, opts = {}) =>
  wrap(convert(secFlow(groups, widgets), { from: 'd2', sections: true, ...opts }));
const sectionsOf = (c) => c.result.flows.filter((n) => n.type === 'tessera-section');
const rectOf = (n) => ({ col: n.col, row: n.row, width: n.width, height: n.height });
const THREE_GROUPS = [
  { id: 'g1', name: 'Left', width: 6, order: 1 },
  { id: 'g2', name: 'Right', width: 6, order: 2 },
  { id: 'g3', name: 'Below', width: 12, order: 3 },
];
const THREE_WIDGETS = [md('t1', 'g1', 3), md('t2', 'g1', 3), md('t3', 'g1', 3), md('r1', 'g2', 2), md('b1', 'g3', 12)];

test('S4 sections: one tessera-section per named dissolved group, framing exactly the packed rectangle of its widgets', () => {
  const c = secConv(THREE_GROUPS, THREE_WIDGETS);
  assert.deepEqual(
    sectionsOf(c).map((s) => s.id),
    ['cvs_g1', 'cvs_g2', 'cvs_g3'],
  );
  assert.deepEqual(rectOf(c.byId('cvs_g1')), { col: 0, row: 0, width: 6, height: 2 });
  assert.deepEqual(
    rectOf(c.byId('cvs_g2')),
    { col: 6, row: 0, width: 2, height: 1 },
    'the widgets, not the group width',
  );
  assert.deepEqual(rectOf(c.byId('cvs_g3')), { col: 0, row: 2, width: 12, height: 1 });
  assert.equal(c.result.report.groupsDissolved, 3);
  assert.equal(c.result.exitCode, 0);
});

test('S4 sections: node shape (label = group name, page, region main, canvas position from its first widget, no wires)', () => {
  const s = secConv(THREE_GROUPS, THREE_WIDGETS).byId('cvs_g1');
  assert.deepEqual(
    { ...s, order: undefined },
    {
      id: 'cvs_g1',
      type: 'tessera-section',
      z: 'z',
      x: 10,
      y: 60,
      name: '',
      wires: [],
      page: 'p',
      label: 'Left',
      col: 0,
      row: 0,
      width: 6,
      height: 2,
      order: undefined,
      region: 'main',
    },
  );
});

test('S4 sections: every section frames exactly its own widgets (membersOf rule), sections never overlap, orders stay unique', async () => {
  const { membersOf } = await import('../ui/src/lib/members.js');
  const c = secConv(THREE_GROUPS, THREE_WIDGETS);
  const widgets = c.result.flows.filter((n) => n.type === 'tessera-text');
  const items = widgets.map((n) => ({ id: n.id, col: n.col, row: n.row, w: n.width, h: n.height }));
  const secs = sectionsOf(c);
  assert.equal(secs.length, 3);
  const expected = { cvs_g1: ['t1', 't2', 't3'], cvs_g2: ['r1'], cvs_g3: ['b1'] };
  for (const s of secs) {
    const members = membersOf(items, { col: s.col, row: s.row, w: s.width, h: s.height }).map((m) => m.id);
    assert.deepEqual(members.sort(), expected[s.id], s.id);
    for (const m of widgets.filter((w) => expected[s.id].includes(w.id)))
      assert.ok(s.order < m.order, `${s.id} under ${m.id}`);
  }
  for (const [i, a] of secs.entries()) {
    for (const b of secs.slice(i + 1)) {
      const apart =
        a.col + a.width <= b.col || b.col + b.width <= a.col || a.row + a.height <= b.row || b.row + b.height <= a.row;
      assert.ok(apart, `${a.id} and ${b.id} overlap`);
    }
  }
  const orders = [...widgets, ...secs].map((n) => n.order).sort((x, y) => x - y);
  assert.deepEqual(
    orders,
    orders.map((_, i) => i),
  );
});

test('S4 sections: widget geometry is the same as without the flag (sections only add nodes; orders are renumbered around them)', () => {
  const plain = secConv(THREE_GROUPS, THREE_WIDGETS, { sections: false });
  const withSec = secConv(THREE_GROUPS, THREE_WIDGETS);
  for (const id of ['t1', 't2', 't3', 'r1', 'b1']) {
    const { order: _a, ...a } = plain.byId(id);
    const { order: _b, ...b } = withSec.byId(id);
    assert.deepEqual(b, a, id);
  }
  assert.equal(plain.result.flows.length + 3, withSec.result.flows.length);
});

test('S4 sections: groups without a name, with unconverted widgets or without widgets get none; kept groups stay as before', () => {
  const c = secConv(
    [
      { id: 'a', name: '', width: 6, order: 1 },
      { id: 'b2', name: '   ', width: 6, order: 2 },
      { id: 'k', name: 'Kept', width: 6, order: 3 },
      { id: 'e', name: 'Empty', width: 6, order: 4 },
      { id: 'n', width: 6, order: 5 },
      { id: 'ok', name: 'Ok', width: 6, order: 6 },
    ],
    [
      md('ta', 'a'),
      md('tb', 'b2'),
      md('tk', 'k'),
      { id: 'au', type: 'ui-audio', g: 'k' },
      md('tn', 'n'),
      md('tok', 'ok'),
    ],
  );
  assert.deepEqual(
    sectionsOf(c).map((s) => s.id),
    ['cvs_ok'],
  );
  assert.equal(c.byId('k').type, 'ui-group', 'the kept group is untouched');
  assert.equal(c.byId('tk').type, 'tessera-text', 'its converted widget is still packed');
  assert.equal(c.result.exitCode, 2);
});

test('S4 sections: hidden group title → a section without a label (D2 showTitle/disp, D1 disp); the frame still groups', () => {
  const c = secConv(
    [
      { id: 'a', name: 'A', width: 6, order: 1, showTitle: false },
      { id: 'b2', name: 'B', width: 6, order: 2, disp: 'false' },
      { id: 'c2', name: 'C', width: 6, order: 3, showTitle: true },
    ],
    [md('ta', 'a'), md('tb', 'b2'), md('tc', 'c2')],
  );
  assert.deepEqual(
    ['cvs_a', 'cvs_b2', 'cvs_c2'].map((id) => c.byId(id).label),
    ['', '', 'C'],
  );
  const d1 = convFlow1(
    [
      { id: 'b', type: 'ui_base', site: { name: 'B' } },
      { id: 'p', type: 'ui_tab', name: 'P', order: 1 },
      { id: 'g1', type: 'ui_group', name: 'Motors', tab: 'p', width: 6, order: 1, disp: true },
      { id: 'g2', type: 'ui_group', name: 'Quiet', tab: 'p', width: 6, order: 2, disp: false },
      { id: 'g3', type: 'ui_group', name: '', tab: 'p', width: 6, order: 3 },
      { id: 'x1', type: 'ui_text', z: 'z', group: 'g1', width: 6, x: 5, y: 6, wires: [] },
      { id: 'x2', type: 'ui_text', z: 'z', group: 'g2', width: 6, x: 5, y: 6, wires: [] },
      { id: 'x3', type: 'ui_text', z: 'z', group: 'g3', width: 6, x: 5, y: 6, wires: [] },
    ],
    { from: 'd1', sections: true },
  );
  assert.deepEqual(
    d1.result.flows.filter((n) => n.type === 'tessera-section').map((n) => [n.id, n.label, n.col, n.width]),
    [
      ['cvs_g1', 'Motors', 0, 6],
      ['cvs_g2', '', 6, 6],
    ],
  );
});

test('S4 sections: report line per section, a count in the Markdown, ids stay unique, other pages get their own', () => {
  const flow = secFlow(THREE_GROUPS, THREE_WIDGETS);
  flow.push({ id: 'cvs_g1', type: 'inject', z: 'z' }); // takes the deterministic id
  flow.push(
    { id: 'p2', type: 'ui-page', name: 'P2', path: 'p2', order: 2 },
    { id: 'g9', type: 'ui-group', page: 'p2', name: 'Second', width: 6 },
    { ...md('s1', 'g9', 6), z: 'z' },
  );
  const c = wrap(convert(flow, { from: 'd2', sections: true }));
  assert.equal(c.byId('cvs_g1').type, 'inject', 'the existing node keeps its id');
  const ids = sectionsOf(c).map((s) => s.id);
  assert.deepEqual(ids, ['cvs_g1_2', 'cvs_g2', 'cvs_g3', 'cvs_g9']);
  assert.equal(c.byId('cvs_g9').page, 'p2');
  assert.deepEqual(
    c.result.report.nodes.find((n) => n.id === 'cvs_g1_2'),
    {
      id: 'cvs_g1_2',
      type: 'tessera-section',
      action: 'generated',
      reason: 'section for group "Left" (g1)',
    },
  );
  assert.equal(c.result.report.nodes.filter((n) => n.type === 'tessera-section').length, 4);
  assert.match(buildReportMarkdown(c.result.report), /- Sections generated: 4/);
});

test('S4 sections: off by default and with sections:false the output is the same, and no section or report line appears', () => {
  for (const name of ['d1-minimal.json', 'd2-minimal.json', 'd1-real.json', 'd2-real.json']) {
    const flow = loadFixture(name);
    const plain = convert(flow);
    assert.deepEqual(convert(flow, { sections: false }), plain, name);
    assert.ok(!plain.flows.some((n) => n.type === 'tessera-section'), name);
    assert.ok(!plain.report.nodes.some((n) => n.action === 'generated'), name);
    assert.doesNotMatch(buildReportMarkdown(plain.report), /Sections generated/);
    const on = convert(flow, { sections: true });
    assert.equal(on.exitCode, plain.exitCode, name);
    assert.equal(on.report.converted, plain.report.converted, name);
    if (name.includes('minimal'))
      assert.ok(
        on.flows.some((n) => n.type === 'tessera-section'),
        name,
      );
  }
});

test('S4 CLI --sections: a boolean flag (no value, any position) adds the sections; the other options still need a value', () => {
  const input = path.join(FIXTURES, 'd2-minimal.json');
  const parse = (r) => JSON.parse(r.stdout);
  const plain = run(input);
  assert.ok(!parse(plain).some((n) => n.type === 'tessera-section'));
  for (const args of [
    ['--sections', input],
    [input, '--sections'],
    ['--from', 'd2', '--sections', input],
  ]) {
    const r = run(...args);
    assert.equal(r.status, plain.status, args.join(' '));
    const secs = parse(r).filter((n) => n.type === 'tessera-section');
    assert.ok(secs.length > 0, args.join(' '));
    assert.match(r.stderr, /sections: \d+/);
  }
  assert.doesNotMatch(plain.stderr, /sections:/);
  assert.deepEqual(
    parse(run('--sections', input)).filter((n) => n.type !== 'tessera-section' && n.type !== 'comment').length,
    parse(plain).filter((n) => n.type !== 'comment').length,
  );
});

test('S4 CLI: options other than --sections keep their value rule and errors; --help documents --sections', () => {
  const input = path.join(FIXTURES, 'd2-minimal.json');
  for (const opt of ['--out', '--from', '--report', '--path', '--title']) {
    const r = run(input, opt);
    assert.equal(r.status, 1, opt);
    assert.match(r.stderr, new RegExp(`tessera-flows-convert: ${opt} needs a value\n`), opt);
  }
  const r = run('--sections', '--bogus', input);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /unknown option --bogus/);
  const help = run('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--sections\s+add a tessera-section for each named group/);
});

test('S4 mixed (D-2): the exit-1 message keeps its text and says a mixed flow converts once per dialect; usage mentions it', () => {
  const result = convert(loadFixture('mixed.json'));
  assert.equal(result.exitCode, 1);
  assert.ok(
    result.error.startsWith('mixed Dashboard 1 and 2 nodes found; specify --from d1 or --from d2'),
    'the old text stays as the prefix',
  );
  assert.match(
    result.error,
    /a mixed flow can be converted once per dialect: run it with --from d1 and again with --from d2/,
  );
  const r = run(path.join(FIXTURES, 'mixed.json'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /once per dialect/);
  assert.match(run('--help').stdout, /once per dialect/);
});

// --- D2 long-tail fixture (upstream FlowFuse editor defaults) ---
test('d2-tail: radio, button group and file input convert; audio and its group stay kept', () => {
  const result = convert(loadFixture('d2-tail.json'));
  assert.equal(result.exitCode, 2);
  const kept = Object.fromEntries(result.report.nodes.filter((n) => n.action === 'kept').map((n) => [n.id, n.type]));
  assert.deepEqual(kept, { tail_g3: 'ui-group', tail_audio: 'ui-audio' });
  const type = (id) => result.flows.find((n) => n.id === id)?.type;
  assert.deepEqual(['tail_md', 'tail_radio', 'tail_bgrp', 'tail_file'].map(type), [
    'tessera-text',
    'tessera-segmented',
    'tessera-segmented',
    'tessera-file-input',
  ]);
  assert.deepEqual(result.flows.find((n) => n.id === 'tail_radio').wires, [['tail_debug']]);
});

test('d2-tail with --sections frames each dissolved named group, and only those', () => {
  const sections = convert(loadFixture('d2-tail.json'), { sections: true }).flows.filter(
    (n) => n.type === 'tessera-section',
  );
  assert.deepEqual(sections.map((s) => s.label).sort(), ['Files', 'Mode']);
});

// --- The shipped D1 demo: the before/after pair of #310 (docs/public/flows/d1-demo.json) ---
test('the D1 demo example converts fully: exit 0, no D1 node left, ids and wires kept', () => {
  const before = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'docs', 'public', 'flows', 'd1-demo.json'), 'utf8'),
  );
  const result = convert(before, { from: 'd1' });
  assert.equal(result.exitCode, 0, 'every node of the demo must convert');
  assert.ok(!result.flows.some((n) => n.type.startsWith('ui_')), 'a D1 node survived the conversion');
  const beforeIds = new Set(before.map((n) => n.id));
  for (const n of result.flows)
    assert.ok(beforeIds.has(n.id) || n.type === 'comment', `unexpected new id ${n.id} (${n.type})`);
  for (const n of before)
    if (n.wires?.length) assert.deepEqual(result.flows.find((m) => m.id === n.id)?.wires, n.wires, `wires of ${n.id}`);
});

test('the D1 demo pair feeds its charts in the format of each dashboard', () => {
  const read = (...p) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8'));
  const before = read('docs', 'public', 'flows', 'd1-demo.json');
  const after = read('examples', '07 Migration', 'Migrated Dashboard 1.json');
  const run = (flows, id, msg) =>
    new Function('msg', 'flow', flows.find((n) => n.id === id).func)(msg, { get() {}, set() {} });

  // D1's bar chart only takes a number per message, named by msg.topic
  const bars = run(before, 'ex_d1demo_shiftfn', {})[0];
  assert.equal(bars.length, 3);
  for (const m of bars) assert.ok(typeof m.payload === 'number' && m.topic, 'one named number per bar');
  // Tessera's takes the same figures as one object
  assert.deepEqual(
    run(after, 'ex_d1demo_shiftfn', {}).payload,
    Object.fromEntries(bars.map((m) => [m.topic, m.payload])),
  );
  // the slider's _client must not reach the chart: the point would not be stored
  const point = run(after, 'ex_d1demo_set', { payload: 80, topic: 'setpoint', _client: { id: 'a' } });
  assert.deepEqual(point, { payload: 80, topic: 'Setpoint' });
});

// --- bar and pie have no time window: only tessera-chart has a `window` default (surfaced by #310) ---
test('D1 chart bar/pie: no window key, removeOlder reported as loss; line keeps its window', () => {
  const c = conv1(
    { id: 'bar', type: 'ui_chart', chartType: 'bar', removeOlder: 1, removeOlderUnit: '3600' },
    { id: 'pie', type: 'ui_chart', chartType: 'pie', removeOlder: 2, removeOlderUnit: '60' },
    { id: 'line', type: 'ui_chart', chartType: 'line', removeOlder: 10, removeOlderUnit: '60' },
  );
  assert.equal(c.result.exitCode, 0);
  assert.equal(c.byId('bar').type, 'tessera-bar');
  assert.equal(c.byId('pie').type, 'tessera-pie');
  assert.ok(!('window' in c.byId('bar')), 'bar must not carry window');
  assert.ok(!('window' in c.byId('pie')), 'pie must not carry window');
  assert.equal(c.byId('line').window, 600, 'the line chart keeps its window');
  assert.match(c.losses('bar').join('\n'), /removeOlder/);
  assert.match(c.losses('pie').join('\n'), /removeOlder/);
});

test('D2 chart bar/doughnut: no window key; line keeps it', () => {
  const c = conv(
    { id: 'bar', type: 'ui-chart', chartType: 'bar', removeOlder: 1, removeOlderUnit: '3600' },
    { id: 'don', type: 'ui-chart', chartType: 'doughnut', removeOlder: 1, removeOlderUnit: '3600' },
    { id: 'line', type: 'ui-chart', chartType: 'line', removeOlder: 10, removeOlderUnit: '60' },
  );
  assert.ok(!('window' in c.byId('bar')), 'bar must not carry window');
  assert.ok(!('window' in c.byId('don')), 'pie must not carry window');
  assert.equal(c.byId('line').window, 600);
});
