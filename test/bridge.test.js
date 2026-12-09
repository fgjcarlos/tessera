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
  assert.match(html, /const BRIDGE = 33;/);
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
        new RegExp(`['"]?\\b${type}\\b['"]?: \\(\\) => import\\(`), // a hyphenated type is a quoted key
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

test('a rejected or unpinned apply is refused with a reason, and the builder keeps its work', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const html = read('nodes/tessera.html');
  const layout = read('ui/src/lib/layout.svelte.js');
  // the pin guard needs a defined appId equal to the pinned one (undefined === undefined must not pass)
  assert.match(html, /!m\.appId \|\| windowApps\.get\(e\.source\) !== m\.appId/);
  assert.doesNotMatch(html, /if \(windowApps\.get\(e\.source\) !== m\.appId\)/);
  // every refusal says why
  assert.match(html, /count: 0, rejected: 'this builder window is not linked/);
  assert.match(html, /refuse\('the template library is invalid'\)/);
  assert.match(html, /res\.invalid \? \{ rejected: res\.reason \|\| 'the template library is invalid' \}/);
  // the builder returns before any baseline/history reset when nothing was applied
  const applied = layout.slice(layout.indexOf('function onApplied(m)'));
  assert.ok(
    applied.indexOf('m.rejected') > -1 && applied.indexOf('m.rejected') < applied.indexOf('layout.baseline = clone'),
    'rejection is handled before the baselines are reset',
  );
  assert.ok(applied.indexOf('!m.count') < applied.indexOf('hist.reset(layout)'));
});

test('the builder says hello only once the dashboard app id is known', () => {
  const layout = fs.readFileSync(path.join(__dirname, '..', 'ui/src/lib/layout.svelte.js'), 'utf8');
  assert.doesNotMatch(layout, /post\(\{ type: 'hello', appId: ui\.app\?\.id \}\)/);
  assert.match(layout, /function hello\(\)/);
  assert.match(layout, /if \(!id\) return;/);
  assert.match(layout, /ui\.app\.id !== helloFor/);
});

test('a no-op apply does not claim a deploy, and a re-hello with pending edits only refreshes baselines', () => {
  const layout = fs.readFileSync(path.join(__dirname, '..', 'ui/src/lib/layout.svelte.js'), 'utf8');
  const early = layout.slice(layout.indexOf('function onApplied(m)'), layout.indexOf('// temp page ids'));
  assert.match(early, /if \(m\.deploying\) deployingSince = Date\.now\(\);/);
  assert.doesNotMatch(early, /layout\.undeployed = false/);
  assert.match(layout, /if \(helloFor && changeCount\(\)\) layout\.relinking = true;/);
});

test('an unreadable stored library is reported, never replaced, and kept out of the dialog (S11)', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const html = read('nodes/tessera.html');
  const layout = read('ui/src/lib/layout.svelte.js');
  // the editor flags it (instead of reporting [] silently) and documents the field in the protocol comment
  assert.match(html, /userTemplatesUnreadable: /);
  assert.match(html, /apps\[baseId\]\.userTemplatesUnreadable/);
  // an apply that would replace an unreadable stored library is refused as a whole, with its own reason
  assert.match(html, /refuse\('the stored template library is unreadable/);
  // the builder refuses library writes for that dashboard
  assert.match(layout, /userTemplatesUnreadable === true/);
  assert.match(layout, /if \(unreadableLibrary\[id\]\) \{/);
  // the base dialog does not round-trip the library: a stale form copy could overwrite a builder Apply
  assert.doesNotMatch(html, /node-config-input-userTemplates/);
});

test('the media handler sits behind the origin, known-window and app-pin gates (#108)', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const html = read('nodes/tessera.html');
  const listener = html.match(/window\.addEventListener\('message',[\s\S]*?\n  \}\);/)[0];
  const gate = listener.indexOf('e.origin !== location.origin');
  const known = listener.indexOf('if (!known) return;');
  const media = listener.indexOf("if (m.type === 'media')");
  assert.ok(gate > -1 && gate < media, 'the origin is checked before the media handler');
  assert.ok(known > -1 && known < media, 'only known windows reach the media handler');
  // the window name is not a credential: media needs the dashboard a hello pinned to the window
  const branch = listener.slice(media, listener.indexOf("if (m.type === 'hello'"));
  assert.ok(branch.length > 0, 'the media branch is before the hello handling');
  assert.ok(branch.indexOf('mediaGateOk(m, e.source, windowApps)') > -1, 'media requires the appId pinned by hello');
  assert.ok(branch.indexOf('mediaGateOk') < branch.indexOf('mediaCall('), 'gated before the admin call');
  assert.ok(branch.indexOf('if (!mediaMessageOk(m))') < branch.indexOf('mediaCall('), 'shapes checked before the call');
});

test('the versions handler sits behind the same origin, known-window and app-pin gates as media (#109)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'nodes/tessera.html'), 'utf8');
  const listener = html.match(/window\.addEventListener\('message',[\s\S]*?\n  \}\);/)[0];
  const gate = listener.indexOf('e.origin !== location.origin');
  const known = listener.indexOf('if (!known) return;');
  const at = listener.indexOf("if (m.type === 'versions')");
  assert.ok(gate > -1 && gate < at, 'the origin is checked before the versions handler');
  assert.ok(known > -1 && known < at, 'only known windows reach the versions handler');
  const branch = listener.slice(at, listener.indexOf("if (m.type === 'hello' && m.appId === undefined)"));
  assert.ok(branch.length > 0, 'the versions branch is before the hello handling');
  const gated = branch.indexOf('mediaGateOk(m, e.source, windowApps)');
  const shaped = branch.indexOf('!versionsMessageOk(m)');
  assert.ok(gated > -1 && gated < shaped, 'the window must be pinned to the appId before anything else');
  assert.ok(
    shaped < branch.indexOf('versionsRestore(m,') && shaped < branch.indexOf('versionsCall(m)'),
    'shape checked first',
  );
  // a refused restore says why, and the replies carry the request id
  assert.match(branch, /refuse\(403, 'this window is not the builder of this dashboard'\)/);
  assert.match(branch, /rejected: error/);
  // the restore fetches the snapshot itself with the pinned appId and the validated versionId, never the message body
  const restore = html.slice(html.indexOf('async function versionsRestore(m,'));
  assert.match(restore.slice(0, 600), /op: 'get', appId: m\.appId, versionId: m\.versionId/);
  // the admin call is relative to httpAdminRoot with the token, like media
  assert.match(
    html,
    /async function versionsCall\(m\)[\s\S]*?headers: mediaHeaders\(\)[\s\S]*?adminFetch\(path, opts, 'versions'\)/,
  );
  assert.match(html, /const BRIDGE = 33;/);
});
