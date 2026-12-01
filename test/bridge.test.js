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

test('every catalog widget is registered in the editor, the bridge and the runtime', async () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  // every node set: package.json `node-red.nodes`, each .js with its .html
  const sets = Object.values(JSON.parse(read('package.json'))['node-red'].nodes);
  const html = sets.map((f) => read(f.replace(/\.js$/, '.html'))).join('\n');
  const runtime = sets.map((f) => read(f)).join('\n');
  const list = html.match(/const WIDGETS = \[([^\]]+)\]/)[1];
  const bridged = [...list.matchAll(/'([\w-]+)'/g)].map((m) => m[1]);
  const { CATALOG } = await import('../ui/src/lib/catalog.js');
  const registry = read('ui/src/widgets/index.svelte.js');
  for (const type of Object.keys(CATALOG)) {
    assert.ok(bridged.includes(type), `${type}: missing from the bridge WIDGETS list`);
    assert.ok(html.includes(`registerType('tessera-${type}'`), `${type}: no editor registerType`);
    assert.ok(html.includes(`data-template-name="tessera-${type}"`), `${type}: no editor template`);
    assert.ok(
      runtime.includes(`defineWidget('tessera-${type}'`) || runtime.includes(`registerType('tessera-${type}'`),
      `${type}: not registered in the runtime`,
    );
    // page-less widgets (notifications) render in the app shell, not as grid components
    if (CATALOG[type].placement !== 'none') {
      assert.match(
        registry,
        new RegExp(`\\b${type}: \\(\\) => import\\(`),
        `${type}: not in ui/src/widgets/index.svelte.js`,
      );
    }
  }
});

test('the geometry keys the builder sends are the ones the editor applies (#105: hideOn, phoneOrder, phoneHeight)', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const keys = (src, re) => [...src.match(re)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
  const editor = keys(read('nodes/tessera.html'), /const LAYOUT_KEYS = \[([^\]]+)\]/);
  const builder = keys(read('ui/src/lib/layout.svelte.js'), /const KEYS = \[([^\]]+)\]/);
  assert.deepEqual(editor, builder);
  for (const k of ['hideOn', 'phoneOrder', 'phoneHeight']) assert.ok(builder.includes(k), `${k} is builder geometry`);
});

test('every inline script of the editor files is valid JavaScript (a bad merge would only show in the editor)', () => {
  const vm = require('node:vm');
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const sets = Object.values(JSON.parse(read('package.json'))['node-red'].nodes);
  for (const f of sets.map((s) => s.replace(/\.js$/, '.html'))) {
    const scripts = [...read(f).matchAll(/<script(?: type="text\/javascript")?>([\s\S]*?)<\/script>/g)];
    assert.ok(scripts.length, `${f}: has scripts`);
    for (const [i, m] of scripts.entries()) assert.doesNotThrow(() => new vm.Script(m[1]), `${f}: script ${i}`);
  }
});
