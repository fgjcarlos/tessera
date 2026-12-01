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
