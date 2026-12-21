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
  // unconvertible.json has ui-switch and ui-slider (S2 scope) → group should be KEPT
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

test('D2 core: ui-chart removeOlder × removeOlderUnit (numeric strings)', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const chart = result.flows.find((n) => n.id === 'd2chart1');
  assert.equal(chart.window, 3600, '1 × 3600 = 3600 seconds');
});

test('D2 core: ui-chart area/scatter/histogram → unconverted (S2 scope)', () => {
  const input = [
    { id: 'b', type: 'ui-base', name: 'B' },
    { id: 'p', type: 'ui-page', name: 'P', path: 'p', order: 1 },
    { id: 'g', type: 'ui-group', page: 'p', width: 6, order: 1 },
    { id: 'c1', type: 'ui-chart', z: 'z', g: 'g', chartType: 'area', x: 0, y: 0, wires: [[]] },
  ];
  const result = convert(input, { from: 'd2' });
  const kept = result.flows.find((n) => n.id === 'c1');
  assert.ok(kept, 'area chart should be kept unconverted (S2 scope)');
  assert.equal(kept.type, 'ui-chart');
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

test('D2 core: ui-gauge (gauge-tank) → unconverted (S2 scope)', () => {
  const input = [
    { id: 'b', type: 'ui-base', name: 'B' },
    { id: 'p', type: 'ui-page', name: 'P', path: 'p', order: 1 },
    { id: 'g', type: 'ui-group', page: 'p', width: 6, order: 1 },
    { id: 'g1', type: 'ui-gauge', z: 'z', g: 'g', gtype: 'gauge-tank', x: 0, y: 0, wires: [] },
  ];
  const result = convert(input, { from: 'd2' });
  const kept = result.flows.find((n) => n.id === 'g1');
  assert.ok(kept, 'gauge-tank should be kept unconverted (S2 scope)');
  assert.equal(kept.type, 'ui-gauge');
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
