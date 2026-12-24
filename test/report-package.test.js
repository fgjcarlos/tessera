'use strict';
// The report package, extensions/report (#315), is not a workspace: what it depends on is a devDependency of the root,
// so its tests (part of `npm test`) and the e2e suite find it. Tessera itself never depends on it.
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('the root installs what the report package asks for, only for development', () => {
  const root = require('../package.json');
  for (const [name, range] of Object.entries(require('../extensions/report/package.json').dependencies)) {
    assert.equal(root.devDependencies[name], range, name);
    assert.equal(root.dependencies[name], undefined, name);
  }
});
