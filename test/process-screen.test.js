'use strict';
// Process screen (synoptic-ux S3): a page layout where the first widget fills the area under the header.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('the screen layout is one `main` region and is a known page layout everywhere', async () => {
  const { TEMPLATES, regionsOf, gridStyle, regionFor } = await import('../ui/src/lib/regions.js');
  assert.deepEqual(TEMPLATES.screen, { label: 'Process screen', rows: [['main']], stack: ['main'] });
  assert.deepEqual(regionsOf('screen'), ['main']);
  assert.equal(regionFor('side', 'screen'), 'main');
  assert.deepEqual(gridStyle('screen', {}), gridStyle('grid', {}));
  const rules = require('../nodes/lib/shared/rules.js'); // what the runtime validates `layout` with
  assert.ok(rules.PAGE_LAYOUTS.includes('screen'));
  assert.deepEqual(rules.PAGE_LAYOUTS, Object.keys(TEMPLATES));
  assert.ok(!('screen' in rules.REGIONS), 'no region of its own');
});

test('the editor offers the layout in the page select and the template guard', () => {
  const html = read('nodes/tessera.html');
  assert.ok(/<option value="screen">Process screen<\/option>/.test(html), 'page select option');
  assert.ok(/screen: \['main'\]/.test(html), 'template guard');
});

test('catalog.json lists the layout and a Process screen page template with one synoptic', async () => {
  const { buildCatalog } = await import('../ui/scripts/build-catalog.mjs');
  const c = await buildCatalog();
  const l = c.page.layouts.find((x) => x.id === 'screen');
  assert.deepEqual(l.regions, ['main']);
  assert.equal(l.label, 'Process screen');
  assert.match(l.note, /first widget/);
  const t = c.pageTemplates.find((x) => x.id === 'process-screen');
  assert.equal(t.layout, 'screen');
  assert.deepEqual(
    t.widgets.map((w) => w.type),
    ['synoptic'],
  );
});

test('the grid layout is unchanged: no note, and its template list entry keeps its shape', async () => {
  const { buildCatalog } = await import('../ui/scripts/build-catalog.mjs');
  const c = await buildCatalog();
  const g = c.page.layouts.find((x) => x.id === 'grid');
  assert.deepEqual(g, { id: 'grid', label: 'Grid', regions: ['main'], rows: [['main']], phoneOrder: ['main'] });
});
