'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { convert, detectDialect, buildReportMarkdown } = require('../nodes/lib/flows-convert.js');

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

test('D2 core: ui-group dissolved', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const group = result.flows.find((n) => n.type === 'ui-group');
  assert.equal(group, undefined);
  assert.equal(result.report.groupsDissolved, 1);
  const entry = result.report.nodes.find((n) => n.id === 'd2group1');
  assert.equal(entry.action, 'dissolved');
});

test('D2 core: ui-spacer removed + reported', () => {
  const result = convert(loadFixture('unconvertible.json'));
  assert.equal(result.report.spacersRemoved, 1);
  const spacer = result.flows.find((n) => n.id === 'd2spacer1');
  assert.equal(spacer, undefined);
  const entry = result.report.nodes.find((n) => n.id === 'd2spacer1');
  assert.equal(entry.action, 'removed');
});

test('D2 core: ui-text → tessera-text', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const text = result.flows.find((n) => n.id === 'd2text1');
  assert.ok(text);
  assert.equal(text.type, 'tessera-text');
  assert.equal(text.page, 'd2page1');
  assert.equal(text.label, 'Status');
  assert.equal(text.format, ''); // {{msg.payload}} → ''
  assert.equal(text.markdown, false);
});

test('D2 core: ui-markdown → tessera-text (markdown:true)', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const md = result.flows.find((n) => n.id === 'd2md1');
  assert.ok(md);
  assert.equal(md.type, 'tessera-text');
  assert.equal(md.markdown, true);
  assert.equal(md.format, '# Hello');
});

test('D2 core: ui-button → tessera-button', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const btn = result.flows.find((n) => n.id === 'd2btn1');
  assert.ok(btn);
  assert.equal(btn.type, 'tessera-button');
  assert.equal(btn.label, 'Start');
  assert.equal(btn.payload, 'start');
  assert.equal(btn.payloadType, 'str');
  assert.equal(btn.topic, 'cmd');
});

test('D2 core: ui-chart (line) → tessera-chart', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const chart = result.flows.find((n) => n.id === 'd2chart1');
  assert.ok(chart);
  assert.equal(chart.type, 'tessera-chart');
  assert.equal(chart.label, 'Trend');
});

test('D2 core: ui-gauge (gauge_half) → tessera-gauge', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const gauge = result.flows.find((n) => n.id === 'd2gauge1');
  assert.ok(gauge);
  assert.equal(gauge.type, 'tessera-gauge');
  assert.equal(gauge.label, 'Temperature');
  assert.equal(gauge.unit, '°C');
  assert.equal(gauge.min, 0);
  assert.equal(gauge.max, 100);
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
  // Reading order
  const sorted = [...widgets].sort((a, b) => a.order - b.order);
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    assert.ok(prev.row < curr.row || (prev.row === curr.row && prev.col < curr.col));
  }
});

// --- Report ---
test('report: counts match reality', () => {
  const result = convert(loadFixture('d2-minimal.json'));
  const converted = result.report.nodes.filter((n) => n.action === 'converted').length;
  assert.equal(result.report.converted, converted);
  assert.equal(result.report.baseGenerated, 1);
  assert.equal(result.report.pagesGenerated, 1);
  assert.equal(result.report.groupsDissolved, 1);
});

test('report: unconverted nodes have marker comments', () => {
  const result = convert(loadFixture('unconvertible.json'));
  const unconverted = result.report.nodes.filter((n) => n.action === 'kept');
  for (const u of unconverted) {
    if (u.type === 'ui-spacer') continue; // spacers removed, not kept
    const marker = result.flows.find((n) => n.type === 'comment' && n.name.startsWith(`NOT CONVERTED: ${u.type}`));
    assert.ok(marker, `marker comment missing for ${u.id}`);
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
test('determinism: two runs byte-identical', () => {
  const input = loadFixture('d2-minimal.json');
  const r1 = convert(input);
  const r2 = convert(input);
  assert.deepEqual(r1.flows, r2.flows);
  assert.equal(JSON.stringify(r1.flows), JSON.stringify(r2.flows));
});

// --- CLI ---
test('CLI: converts D2 minimal, exit 0', () => {
  const r = run(path.join(FIXTURES, 'd2-minimal.json'));
  assert.equal(r.status, 0, r.stderr);
  const output = JSON.parse(r.stdout);
  assert.ok(output.find((n) => n.type === 'tessera-base'));
});

test('CLI: --out writes file', () => {
  const out = path.join(FIXTURES, 'out.json');
  try {
    const r = run(path.join(FIXTURES, 'd2-minimal.json'), '--out', out);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(out));
    const output = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.ok(output.find((n) => n.type === 'tessera-base'));
  } finally {
    if (fs.existsSync(out)) fs.unlinkSync(out);
  }
});

test('CLI: --report writes Markdown', () => {
  const report = path.join(FIXTURES, 'report.md');
  try {
    const r = run(path.join(FIXTURES, 'd2-minimal.json'), '--report', report);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(report));
    const md = fs.readFileSync(report, 'utf8');
    assert.match(md, /# Tessera converter report/);
  } finally {
    if (fs.existsSync(report)) fs.unlinkSync(report);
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
