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

test('the per-base template bridge is versioned, isolated from runtime config and structurally guarded', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const html = read('nodes/tessera.html');
  const layout = read('ui/src/lib/layout.svelte.js');
  const runtime = read('nodes/tessera.js');
  assert.match(html, /const BRIDGE = 26;/);
  assert.match(html, /userTemplates: \{ value: '\[\]' \}/);
  assert.match(html, /function cleanUserTemplates\(raw\)/);
  assert.match(html, /function validTemplateDocument\(doc\)/);
  assert.match(html, /function exactShape\(value, allowed, required\)/);
  assert.match(html, /function safeTemplateJson\(value, depth\)/);
  assert.match(html, /cleanUserTemplates\(app\.userTemplates\) === null/);
  assert.match(html, /function selectedAppState\(appId\)/);
  assert.match(html, /id === m\.appId && Object\.prototype\.hasOwnProperty\.call\(apps\[id\], 'userTemplates'\)/);
  assert.match(layout, /'userTemplates'/);
  assert.match(layout, /k === 'userTemplates' \? clone\(d\[k\]\) : d\[k\]/);
  assert.match(layout, /function userTemplateLibrary\(\)/);
  assert.match(layout, /function setUserTemplateLibrary\(entries\)/);
  assert.doesNotMatch(runtime, /userTemplates/);
});

test('editor nested-document structure matches the T1 model shape and page layouts', async () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const html = read('nodes/tessera.html');
  const model = read('ui/src/lib/user-templates.js');
  const literal = (source, re) => new Function(`return (${source.match(re)[1]})`)();
  const editorKeys = literal(html, /const TEMPLATE_ITEM_KEYS = (\[[\s\S]*?\n  \]);/);
  const modelKeys = [...model.match(/const allowed = \[([\s\S]*?)\n    \];/)[1].matchAll(/'([^']+)'/g)].map(
    (m) => m[1],
  );
  assert.deepEqual(editorKeys, modelKeys);
  const required = editorKeys.filter((key) => key !== 'section');
  assert.match(html, /TEMPLATE_ITEM_KEYS\.filter\(\(key\) => key !== 'section'\)/);
  const modelRequired = [
    ...model
      .match(/!exactKeys\(item, allowed\) \|\|\s*!\[([\s\S]*?)\]\.every\(\(k\) => own\(item, k\)\)/)[1]
      .matchAll(/'([^']+)'/g),
  ].map((m) => m[1]);
  assert.deepEqual(required, modelRequired);
  const editorLayouts = literal(html, /const TEMPLATE_LAYOUTS = (\{[\s\S]*?\n  \});/);
  const { TEMPLATES } = await import('../ui/src/lib/regions.js');
  assert.deepEqual(
    editorLayouts,
    Object.fromEntries(Object.entries(TEMPLATES).map(([id, value]) => [id, value.stack])),
  );
  const editorSourceKeys = literal(html, /const TEMPLATE_SOURCE_KEYS = new Set\((\[[^\n]+\])\)/);
  const modelSourceKeys = literal(model, /const EXTENSION_SOURCE_KEYS = new Set\((\[[^\n]+\])\)/);
  assert.deepEqual(new Set(editorSourceKeys), new Set([...modelSourceKeys, 'topic', 'locked']));
  // top-level document keys, including the source grid and its column bound, stay in step with the model
  const docKeys = (source, re) => [...source.match(re)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(docKeys(html, /exactShape\(doc, \[([^\]]*)\]/), docKeys(model, /!exactKeys\(value, \[([^\]]*)\]/));
  assert.match(html, /!validTemplateGrid\(doc\.grid\)/);
  assert.match(html, /item\.col \+ item\.width > doc\.grid\.cols/);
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
