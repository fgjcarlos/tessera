'use strict';
// examples/tessera-demo.json writes its widget sizes for a 12 × 104 grid, so it must say so: a
// dashboard with another base grid (24 × 44, say) would otherwise show them at half size.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const demo = require(path.join(__dirname, '..', 'examples', 'tessera-demo.json'));
const widgets = demo.filter((n) => n.page);

test('the demo base declares the 12 × 104 grid its sizes are written for', () => {
  const [base, ...more] = demo.filter((n) => n.type === 'tessera-base');
  assert.equal(more.length, 0);
  assert.equal(base.gridCols, 12);
  assert.equal(base.rowHeight, 104);
});

test('placed widgets stay inside the 12 columns and never overlap', () => {
  const placed = widgets.filter((w) => Number.isInteger(w.col) && Number.isInteger(w.row));
  assert.ok(placed.length > 0);
  for (const w of placed) assert.ok(w.col + w.width <= 12, `${w.id} runs past column 12`);
  const hit = (a, b) =>
    a.page === b.page &&
    a.region === b.region &&
    a.col < b.col + b.width &&
    b.col < a.col + a.width &&
    a.row < b.row + b.height &&
    b.row < a.row + a.height;
  for (const [i, a] of placed.entries())
    for (const b of placed.slice(i + 1)) assert.ok(!hit(a, b), `${a.id} overlaps ${b.id}`);
});

test('every widget fits the 12 columns', () => {
  for (const w of widgets) assert.ok(w.width >= 1 && w.width <= 12, `${w.id} width ${w.width}`);
});
