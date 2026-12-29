'use strict';
// Node sets (#58): Tessera ships one Node-RED node set per widget category, so
// users can disable a category in Manage palette. Each type must live in the
// set the catalog says, in both its runtime (.js) and editor (.html) file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const sets = JSON.parse(read('package.json'))['node-red'].nodes;
const runtimeTypes = (src) =>
  [...src.matchAll(/(?:defineWidget|registerType)\('(tessera-[\w-]+)'/g)].map((m) => m[1]).sort();
const editorTypes = (src) => [...src.matchAll(/registerType\('(tessera-[\w-]+)'/g)].map((m) => m[1]).sort();

test('the core set keeps the name `tessera` (upgrades from one set stay enabled)', () => {
  assert.equal(sets.tessera, 'nodes/tessera.js');
});

test('every catalog widget is in its category set, in the runtime and the editor', async () => {
  const { CATALOG, nodeSet } = await import('../ui/src/lib/catalog.js');
  const expected = Object.fromEntries(Object.keys(sets).map((s) => [s, []]));
  expected.tessera.push('tessera-base', 'tessera-page', 'tessera-tags', 'tessera-screens');
  expected['tessera-data'].push('tessera-alarm-rules', 'tessera-alarm-figures', 'tessera-history', 'tessera-schedule'); // not widgets: no catalog entry (#262, #464, #266, #295)
  for (const type of Object.keys(CATALOG)) {
    assert.ok(expected[nodeSet(type)], `${type}: set ${nodeSet(type)} is not in package.json`);
    expected[nodeSet(type)].push(`tessera-${type}`);
  }
  for (const [name, js] of Object.entries(sets)) {
    const html = js.replace(/\.js$/, '.html');
    assert.deepEqual(runtimeTypes(read(js)), expected[name].sort(), `${js}: runtime types`);
    assert.deepEqual(editorTypes(read(html)), expected[name].sort(), `${html}: editor types`);
    for (const t of expected[name]) {
      assert.ok(read(html).includes(`data-template-name="${t}"`), `${t}: template in ${html}`);
    }
  }
});

test('the hmi set (#112) ships the synoptic (and the equipment widget, #118) and can be disabled on its own', () => {
  assert.equal(sets['tessera-hmi'], 'nodes/hmi.js');
  assert.deepEqual(runtimeTypes(read('nodes/hmi.js')), ['tessera-equipment', 'tessera-synoptic']);
  assert.deepEqual(editorTypes(read('nodes/hmi.html')), ['tessera-equipment', 'tessera-synoptic']);
  assert.equal(
    Object.entries(sets).filter(([, js]) => read(js).includes('tessera-synoptic')).length,
    1,
    'only in its own set',
  );
});

test('sets other than the core only use shared editor helpers lazily', () => {
  for (const [name, js] of Object.entries(sets)) {
    if (name === 'tessera') continue;
    const html = read(js.replace(/\.js$/, '.html'));
    // The core file may load after this one: no top-level access to its globals.
    for (const line of html.split('\n')) {
      if (/^ {2}\S/.test(line) && line.includes('TesseraEditor')) {
        assert.match(line, /=> window\.TesseraEditor\./, `${js}: ${line.trim()}`);
      }
    }
  }
});

test('the runtime catalog hides the widgets and templates of disabled sets', () => {
  const { filterCatalog } = require('../nodes/lib/hub.js');
  const catalog = {
    widgets: [
      { type: 'stat', node: 'tessera-stat', set: 'tessera-indicators' },
      { type: 'table', node: 'tessera-table', set: 'tessera-data' },
    ],
    pageTemplates: [
      { id: 'a', widgets: [{ type: 'stat' }] },
      { id: 'b', widgets: [{ type: 'stat' }, { type: 'table' }] },
    ],
  };
  const out = filterCatalog(catalog, new Set(['tessera-base', 'tessera-stat']));
  assert.deepEqual(
    out.widgets.map((w) => w.type),
    ['stat'],
  );
  assert.deepEqual(out.disabled, [{ type: 'table', node: 'tessera-table', set: 'tessera-data' }]);
  assert.deepEqual(
    out.pageTemplates.map((t) => t.id),
    ['a'],
  );
});
