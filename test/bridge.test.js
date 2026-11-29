'use strict';
// The builder (browser) and the Node-RED editor bridge must speak the same
// protocol version, or the builder can't detect a stale editor tab.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('BRIDGE version matches between the editor bridge and the builder', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const editor = read('nodes/tessera.html').match(/const BRIDGE = (\d+);/);
  const builder = read('ui/src/lib/layout.svelte.js').match(/export const BRIDGE = (\d+);/);
  assert.ok(editor && builder, 'both files declare BRIDGE');
  assert.equal(editor[1], builder[1]);
});
