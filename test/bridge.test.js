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
  assert.match(html, /const BRIDGE = 50;/);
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
  // the grid's keys too, gap optional (#390): a template saved on a Tight or None dashboard must pass the editor
  const gridKeys = (source, re) => [...source.match(re)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(
    gridKeys(html, /exactShape\(g, \[([^\]]*)\]/),
    gridKeys(model, /!exactKeys\(value, \[('cols'[^\]]*)\]/),
  );
  assert.match(html, /const gap = Object\.prototype\.hasOwnProperty\.call\(g, 'gap'\) \? g\.gap : '';/);
  assert.match(html, /c\.rowHeight === g\.rowHeight && c\.gap === gap;/);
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
  assert.match(early, /answered\(m\);/); // notes when a deploy started, and drops the confirmation of the one before
  assert.match(layout, /function answered\(m\) \{[^}]*if \(m\.deploying\) deployingSince = Date\.now\(\);/);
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
  assert.match(html, /const BRIDGE = 50;/);
});

// ---- several dashboards (#186): a builder window sees only the base it is pinned to
/** The source of `function name(...) { ... }` in the editor file (braces counted; none of these has one in a string). */
function editorFunction(html, name) {
  const start = html.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} is declared`);
  let depth = 0;
  for (let i = html.indexOf('{', start); i < html.length; i++) {
    if (html[i] === '{') depth++;
    if (html[i] === '}' && --depth === 0) return html.slice(start, i + 1);
  }
  assert.fail(`${name} is not closed`);
}

/** A fake RED: dashboard /plant = bases a1 (pages p1, p2; widgets w1, w2) and a2 (page p4; widget w4), dashboard /lab = b1 (page p3; widget w3). */
function twoDashboards() {
  const configs = [
    { id: 'a1', type: 'tessera-base', path: 'plant' },
    { id: 'b1', type: 'tessera-base', path: 'lab' },
    { id: 'a2', type: 'tessera-base', path: '/plant/', title: 'Second' },
    { id: 'p1', type: 'tessera-page', base: 'a1', title: 'One' },
    { id: 'p2', type: 'tessera-page', base: 'a1', title: 'Two' },
    { id: 'p3', type: 'tessera-page', base: 'b1', title: 'Three' },
    { id: 'p4', type: 'tessera-page', base: 'a2', title: 'Four' },
  ];
  const widgets = [
    { id: 'w1', type: 'tessera-text', page: 'p1', _def: { defaults: {} } },
    { id: 'w2', type: 'tessera-text', page: 'p2', _def: { defaults: {} } },
    { id: 'w3', type: 'tessera-text', page: 'p3', _def: { defaults: {} } },
    { id: 'w4', type: 'tessera-text', page: 'p4', _def: { defaults: {} } },
    { id: 'x1', type: 'inject', _def: { defaults: {} } },
  ];
  const imported = [];
  const RED = {
    nodes: {
      eachConfig: (f) => configs.forEach(f),
      eachNode: (f) => widgets.forEach(f),
      node: (id) => configs.find((n) => n.id === id),
      filterLinks: () => [],
      id: () => `new${imported.length + 1}`,
      import: (list) => imported.push(...list),
    },
  };
  return { RED, imported };
}

test('the builder state is filtered by the pinned dashboard (its path): the pages of every base on it and their widgets only', () => {
  const html = require('node:fs').readFileSync(path.join(__dirname, '..', 'nodes/tessera.html'), 'utf8');
  const { RED } = twoDashboards();
  const src = `${editorFunction(html, 'dashboardBases')}\n${editorFunction(html, 'widgetState')}\n${editorFunction(html, 'pageState')}\nreturn { widgetState, pageState };`;
  const { widgetState, pageState } = new Function(
    'RED',
    'isWidget',
    'cellOf',
    'cleanHideOn',
    'REGION_IDS',
    'widgetType',
    'previewConfig',
    'window',
    src,
  )(
    RED,
    (t) => t === 'tessera-text',
    () => null,
    () => [],
    ['main'],
    (t) => t.replace('tessera-', ''),
    () => ({}),
    { TesseraEditor: new Function('RED', `${editorFunction(html, 'basePath')}\nreturn { basePath };`)(RED) },
  );
  assert.deepEqual(Object.keys(widgetState('a1')).sort(), ['w1', 'w2', 'w4'], 'the bases of /plant share it');
  assert.deepEqual(Object.keys(widgetState('a2')).sort(), ['w1', 'w2', 'w4']);
  assert.deepEqual(Object.keys(widgetState('b1')), ['w3']);
  assert.deepEqual(Object.keys(pageState('a1')).sort(), ['p1', 'p2', 'p4']);
  assert.deepEqual(Object.keys(pageState('b1')), ['p3']);
  assert.deepEqual(Object.keys(widgetState('nope')), [], 'an unknown dashboard sees nothing');
  // the sidebar asks without an appId: everything, as before
  assert.deepEqual(Object.keys(widgetState()).sort(), ['w1', 'w2', 'w3', 'w4']);
  assert.deepEqual(Object.keys(pageState()).sort(), ['p1', 'p2', 'p3', 'p4']);
  // the hello reply is built with the id the window is pinned to
  assert.match(html, /widgets: widgetState\(m\.appId\), pages: pageState\(m\.appId\)/);
});

test('createPages adds pages to the pinned dashboard only: no fallback to the first base', () => {
  const html = require('node:fs').readFileSync(path.join(__dirname, '..', 'nodes/tessera.html'), 'utf8');
  const { RED, imported } = twoDashboards();
  const { cleanInstances } = require('../nodes/lib/shared/instances');
  const createPages = new Function('RED', 'window', `${editorFunction(html, 'createPages')}\nreturn createPages;`)(
    RED,
    {
      TesseraEditor: { instances: { clean: cleanInstances } },
    },
  );
  const instances = [{ id: 'tank-1', name: 'Tank 1', prefix: 'T1' }];
  const list = [{ id: 'tmp', title: 'New', path: 'new', instances }];
  assert.deepEqual(createPages(list, undefined, [], false), {}, 'no appId: nothing is created');
  assert.deepEqual(createPages(list, 'p1', [], false), {}, 'an id that is not a base: nothing is created');
  assert.equal(imported.length, 0);
  assert.deepEqual(createPages(list, 'b1', [], false), { tmp: 'new1' });
  assert.equal(imported[0].base, 'b1');
  assert.deepEqual(imported[0].instances, instances, 'a copy of a page with instances has them (#461)');
});

test('the editor says when two apps share a path (dialog, sidebar) and whose settings apply, ignoring slashes and itself', () => {
  const html = require('node:fs').readFileSync(path.join(__dirname, '..', 'nodes/tessera.html'), 'utf8');
  const { RED } = twoDashboards();
  const sharedPath = new Function(
    'RED',
    `${editorFunction(html, 'basePath')}\n${editorFunction(html, 'sharedPath')}\nreturn sharedPath;`,
  )(RED);
  const ids = (r) => [r.others.map((n) => n.id), r.winner && r.winner.id];
  // b1 typed /plant: it joins a1 (first in the flow, so its settings apply) and a2
  assert.deepEqual(ids(sharedPath('plant', 'b1')), [['a1', 'a2'], 'a1']);
  assert.deepEqual(ids(sharedPath('/plant/', 'b1')), [['a1', 'a2'], 'a1'], 'the runtime trims the slashes too');
  assert.deepEqual(ids(sharedPath('plant', 'a2')), [['a1'], 'a1']);
  assert.deepEqual(ids(sharedPath('plant', 'a1')), [['a2'], 'a1'], 'a dashboard is not shared with itself');
  assert.deepEqual(ids(sharedPath('free', 'b1')), [[], 'b1']);
  assert.deepEqual(ids(sharedPath('', 'a1')), [[], 'a1'], 'empty is the default path, tessera');
  assert.match(html, /id="node-config-path-clash"/);
  assert.match(html, /window\.TesseraEditor\.sharedPath\(base\.path, base\.id\)/);
});

test("a page's Start hidden (#463) goes through the bridge: state, apply, new page and copy", () => {
  const html = require('node:fs').readFileSync(path.join(__dirname, '..', 'nodes/tessera.html'), 'utf8');
  const pageKeys = new Function(`return (${html.match(/const PAGE_KEYS = (\[[^\]]+\]);/)[1]})`)();
  const load = (name, deps) =>
    new Function(...Object.keys(deps), `${editorFunction(html, name)}\nreturn ${name};`)(...Object.values(deps));

  const hidden = { id: 'p1', type: 'tessera-page', base: 'a1', startHidden: true };
  const pageState = load('pageState', { RED: { nodes: { eachConfig: (f) => f(hidden) } } });
  assert.equal(pageState().p1.startHidden, true);

  const page = { id: 'p1', type: 'tessera-page', startHidden: false };
  const RED = {
    nodes: { node: () => page, dirty: () => false },
    history: { push: () => {} },
    view: { redraw: () => {} },
  };
  const applyLayout = load('applyLayout', {
    RED,
    PAGE_KEYS: pageKeys,
    createPages: () => ({}),
    createWidgets: () => ({}),
    copyWidgets: () => ({}),
    deleteWidgets: () => 0,
    deletePages: () => 0,
  });
  assert.equal(applyLayout({ pages: { p1: { startHidden: true } } }).count, 1);
  assert.equal(page.startHidden, true);
  applyLayout({ pages: { p1: { startHidden: 'no' } } });
  assert.equal(page.startHidden, false, 'only true is true');

  const fake = twoDashboards();
  const { cleanInstances } = require('../nodes/lib/shared/instances');
  const createPages = load('createPages', {
    RED: fake.RED,
    window: { TesseraEditor: { instances: { clean: cleanInstances } } },
  });
  createPages([{ id: 'tmp', startHidden: true }, { id: 'tmp2' }], 'b1', [], false);
  assert.deepEqual(
    fake.imported.map((n) => n.startHidden),
    [true, false],
  );

  const copies = [];
  const duplicatePage = load('duplicatePage', {
    RED: {
      nodes: { dirty: () => false, id: () => 'c1', import: (list) => copies.push(...list) },
      notify: () => {},
    },
    uniquePath: () => 'x-copy',
    widgetsOf: () => [],
    createWidgets: () => {},
    commit: () => {},
    tr: (s) => s,
    esc: (s) => s,
    UI_TAB: 'Tessera UI',
  });
  duplicatePage({ id: 'a1' }, { id: 'p1', startHidden: true });
  assert.equal(copies[0].startHidden, true);

  const layout = require('node:fs').readFileSync(path.join(__dirname, '..', 'ui/src/lib/layout.svelte.js'), 'utf8');
  assert.match(layout, /const PAGE_KEYS = \[[^\]]*'startHidden'/);
  assert.match(layout, /startHidden: !!p\.startHidden,/);
  assert.match(layout, /pickPage\(\{[^}]*startHidden: g\.startHidden/, 'a copy made in the builder keeps it');
});

// ---- #479: a control that waits for the value has a second output, there only while `waitFor` is set
const WAITING = ['tessera-switch', 'tessera-slider', 'tessera-segmented', 'tessera-dropdown', 'tessera-input'];
const waitDef = { outputs: 1, defaults: { waitFor: { value: '' }, outputs: { value: 1 } } };
const tesseraHtml = () => fs.readFileSync(path.join(__dirname, '..', 'nodes/tessera.html'), 'utf8');
const loadFns = (names, deps) => {
  const html = tesseraHtml();
  const src = names.map((n) => editorFunction(html, n)).join('\n');
  return new Function(...Object.keys(deps), `${src}\nreturn { ${names.join(', ')} };`)(...Object.values(deps));
};
const { portsFor } = loadFns(['portsFor'], {});

test('#479: the five controls declare waitFor, stateTag, tolerance and outputs; output 2 is named', async () => {
  const { editorDefaults, editorHtml } = await import('../ui/scripts/build-catalog.mjs');
  const pkg = require('../package.json');
  const html = editorHtml(pkg);
  const defs = editorDefaults(html);
  for (const type of WAITING) {
    const d = defs[type];
    assert.deepEqual(d.outputs, { value: 1 }, `${type}: outputs`);
    assert.equal(d.waitFor.value, '', `${type}: waitFor`);
    assert.equal(d.stateTag.value, '', `${type}: stateTag`);
    assert.equal('tolerance' in d, ['tessera-slider', 'tessera-input'].includes(type), `${type}: tolerance`);
    for (const ok of [undefined, '', '1', '0.5', '3600']) assert.ok(d.waitFor.validate(ok), `${type}: ${ok}`);
    for (const bad of ['0', '-1', '3601', 'abc']) assert.ok(!d.waitFor.validate(bad), `${type}: ${bad}`);
    if (d.tolerance) {
      for (const ok of [undefined, '', '0', '0.5']) assert.ok(d.tolerance.validate(ok), `${type}: ${ok}`);
      for (const bad of ['-1', 'abc']) assert.ok(!d.tolerance.validate(bad), `${type}: ${bad}`);
    }
    const block = html.slice(html.indexOf(`registerType('${type}'`)).split('RED.nodes.registerType')[0];
    assert.match(block, /\n {4}outputs: 1,/, `${type}: literal registration outputs`);
    assert.match(block, /outputLabels: \(i\) => \(i === 1 \? tr\('order not confirmed'\) : undefined\)/, type);
    assert.match(block, /waitRows\(this\);/, type);
    const template = html.slice(html.indexOf(`data-template-name="${type}"`)).split('</script>')[0];
    for (const k of ['waitFor', 'stateTag', 'outputs'])
      assert.ok(template.includes(`node-input-${k}"`), `${type}: ${k}`);
  }
  assert.deepEqual(
    Object.keys(defs)
      .filter((t) => defs[t].waitFor)
      .sort(),
    [...WAITING, 'tessera-equipment', 'tessera-synoptic'].sort(),
    'the five controls, the equipment card and the synoptic wait',
  );
});

test('#479: waitFor gives 2 ports only when it is a time the server takes', () => {
  for (const v of ['1', '0.5', '3600', 5]) assert.equal(portsFor(v), 2, String(v));
  for (const v of [undefined, '', '0', '-1', '3601', 'abc']) assert.equal(portsFor(v), 1, String(v));
});

/** A fake editor whose updateNodeProperties drops the wires of the ports that go, as Node-RED's does. */
function portsRED(nodes, links, history) {
  return {
    nodes: {
      node: (id) => nodes[id],
      dirty: () => false,
    },
    editor: {
      validateNode: () => {},
      updateNodeProperties: (n) => {
        const gone = n.outputs < n.__outputs ? links.filter((l) => l.sourcePort >= n.outputs) : [];
        delete n.__outputs;
        return gone;
      },
    },
    history: { push: (e) => history.push(e) },
    view: { redraw: () => {} },
  };
}

test('#479: Apply sets the outputs from waitFor, drops the wires of output 2 and keeps undo able to restore both', () => {
  const links = [{ sourcePort: 0 }, { sourcePort: 1 }];
  const history = [];
  const node = { id: 'w1', type: 'tessera-switch', waitFor: '5', outputs: 2, _def: waitDef };
  const RED = portsRED({ w1: node }, links, history);
  const window = { TesseraEditor: { portsFor } };
  const { syncPorts } = loadFns(['syncPorts'], { RED, window });
  const { applyLayout } = loadFns(['applyLayout'], {
    RED,
    syncPorts,
    isWidget: () => true,
    createPages: () => ({}),
    createWidgets: () => ({}),
    copyWidgets: () => ({}),
    deleteWidgets: () => 0,
    deletePages: () => 0,
  });
  applyLayout({ config: { w1: { waitFor: '' } } });
  assert.equal(node.outputs, 1);
  const [off] = history[0].events;
  assert.deepEqual(off.changes, { waitFor: '5', outputs: 2 });
  assert.deepEqual(off.links, [links[1]]);

  applyLayout({ config: { w1: { waitFor: '10' } } });
  assert.equal(node.outputs, 2);
  assert.deepEqual(history[1].events[0].changes, { waitFor: '', outputs: 1 });
  assert.deepEqual(history[1].events[0].links, []);

  applyLayout({ config: { w1: { outputs: 7 } } });
  assert.equal(node.outputs, 2, 'the builder cannot set outputs itself');
  assert.equal(history.length, 2);
});

test('#479: restoring a version from before the option leaves 1 output, never none', () => {
  const links = [{ sourcePort: 1 }];
  const history = [];
  const node = { id: 'w1', type: 'tessera-switch', waitFor: '5', outputs: 2, _def: waitDef };
  const RED = portsRED({ w1: node }, links, history);
  Object.assign(RED.nodes, { eachConfig: () => {}, eachNode: () => {}, eachWorkspace: () => {} });
  const { syncPorts } = loadFns(['syncPorts'], { RED, window: { TesseraEditor: { portsFor } } });
  const { restoreSnapshot } = loadFns(['restoreSnapshot'], {
    RED,
    syncPorts,
    UI_TAB: 'Tessera UI',
    isWidget: () => true,
    planRestore: () => ({
      update: [{ id: 'w1', set: { waitFor: undefined, outputs: undefined } }],
      recreate: [],
      remove: [],
      moved: 0,
    }),
    deployGuarded: () => ({}),
    deployNote: () => '',
    tr: (s) => s,
  });
  RED.nodes.dirty = () => false;
  RED.notify = () => {};
  restoreSnapshot('a1', [], () => {});
  assert.equal(node.outputs, 1);
  const [e] = history[0].events;
  assert.deepEqual(e.changes, { waitFor: '5', outputs: 2 });
  assert.deepEqual(e.links, links);
});

test('#479: a widget the builder creates or copies has the outputs its waitFor asks for', () => {
  const imported = [];
  const def = {
    outputs: 1,
    defaults: { page: {}, waitFor: { value: '' }, outputs: { value: 1 } },
  };
  const source = {
    id: 's',
    type: 'tessera-switch',
    x: 0,
    y: 0,
    z: 't',
    page: 'p1',
    waitFor: '5',
    outputs: 2,
    _def: def,
  };
  let n = 0;
  const RED = {
    nodes: {
      node: (id) => (id === 's' ? source : id === 'p1' ? { title: 'P' } : null),
      id: () => `n${++n}`,
      getType: () => def,
      eachWorkspace: (f) => f({ id: 't', label: 'Tessera UI' }),
      groups: () => [],
      filterNodes: () => [],
      import: (list) => {
        imported.push(...list);
        return { nodes: list };
      },
      group: () => null,
    },
    group: { createGroup: () => null },
  };
  const shared = {
    RED,
    window: { TesseraEditor: { portsFor } },
    UI_TAB: 'Tessera UI',
    FEEDBACK: '__feedback',
    PROP_TO_CONFIG: {},
    nodeType: (t) => `tessera-${t}`,
    deviceCfg: () => ({}),
    nodeWidth: () => 100,
  };
  const { setPorts } = loadFns(['setPorts'], shared);
  const { createWidgets } = loadFns(['createWidgets'], { ...shared, setPorts });
  const { copyWidgets } = loadFns(['copyWidgets'], { ...shared, setPorts });
  const item = { type: 'switch', page: 'p1', order: 0 };
  createWidgets(
    [
      { ...item, id: 'a', props: { waitFor: '3', outputs: 1 } },
      { ...item, id: 'b', props: { outputs: 2 } },
    ],
    [],
    false,
  );
  copyWidgets(
    [
      { ...item, id: 'c', copyOf: 's' },
      { ...item, id: 'd', copyOf: 's', edits: { waitFor: '' } },
    ],
    [],
    false,
  );
  assert.deepEqual(
    imported.filter((x) => x.type === 'tessera-switch').map((x) => [x.outputs ?? 1, x.wires.length]),
    [
      [2, 2],
      [1, 1],
      [2, 2],
      [1, 1],
    ],
  );
});

test('#479: restoring a version from before the option, with nothing changed, changes nothing', async () => {
  const { editorDefaults, editorHtml } = await import('../ui/scripts/build-catalog.mjs');
  const { planRestore } = await import('../ui/src/lib/version-restore.js');
  const defs = editorDefaults(editorHtml(require('../package.json')));
  const snapshot = [
    { id: 'a1', type: 'tessera-base' },
    { id: 'p1', type: 'tessera-page', base: 'a1' },
    { id: 'w1', type: 'tessera-switch', page: 'p1', z: 't' },
  ];
  // the editor gives every loaded node `outputs`, also one saved without it
  const live = { ...snapshot[2], outputs: 1, _def: { outputs: 1, defaults: defs['tessera-switch'] } };
  const nodes = [{ ...snapshot[0] }, { ...snapshot[1] }, live];
  const history = [];
  const RED = portsRED(Object.fromEntries(nodes.map((n) => [n.id, n])), [], history);
  Object.assign(RED.nodes, {
    eachConfig: (f) => nodes.slice(0, 2).forEach(f),
    eachNode: (f) => f(live),
    eachWorkspace: (f) => f({ id: 't', label: 'Tessera UI' }),
    getType: (t) => ({ defaults: defs[t] }),
  });
  RED.notify = () => {};
  const { syncPorts } = loadFns(['syncPorts'], { RED, window: { TesseraEditor: { portsFor } } });
  const { restoreSnapshot } = loadFns(['restoreSnapshot'], {
    RED,
    syncPorts,
    planRestore,
    UI_TAB: 'Tessera UI',
    isWidget: (t) => t === 'tessera-switch',
    deployGuarded: () => ({}),
    deployNote: () => '',
    tr: (s) => s,
  });
  assert.equal(restoreSnapshot('a1', snapshot, () => {}).changed, 0);
  assert.equal(history.length, 0);
});

// ---- #479 S6, D13: the equipment card and the synoptic wait too, with no State tag nor Tolerance of their own
const WAITING_HMI = ['tessera-equipment', 'tessera-synoptic'];

test('#479 S6: the equipment card and the synoptic declare waitFor and outputs, with the row and the help', async () => {
  const { editorDefaults, editorHtml } = await import('../ui/scripts/build-catalog.mjs');
  const html = editorHtml(require('../package.json'));
  const defs = editorDefaults(html);
  for (const type of WAITING_HMI) {
    const d = defs[type];
    assert.deepEqual(d.outputs, { value: 1 }, `${type}: outputs`);
    assert.equal(d.waitFor.value, '', `${type}: waitFor`);
    assert.ok(!('stateTag' in d) && !('tolerance' in d), `${type}: no node-level State tag nor Tolerance`);
    for (const ok of [undefined, '', '1', '0.5', '3600']) assert.ok(d.waitFor.validate(ok), `${type}: ${ok}`);
    for (const bad of ['0', '-1', '3601', 'abc']) assert.ok(!d.waitFor.validate(bad), `${type}: ${bad}`);
    const block = html.slice(html.indexOf(`registerType('${type}'`)).split('RED.nodes.registerType')[0];
    assert.match(block, /\n {4}outputs: 1,/, `${type}: literal registration outputs`);
    assert.match(block, /outputLabels: \(i\) => \(i === 1 \? tr\('order not confirmed'\) : undefined\)/, type);
    assert.match(block, /waitRows\(this\);/, type);
    const template = html.slice(html.indexOf(`data-template-name="${type}"`)).split('</script>')[0];
    for (const k of ['waitFor', 'outputs']) assert.ok(template.includes(`node-input-${k}"`), `${type}: ${k}`);
    for (const k of ['stateTag', 'tolerance']) assert.ok(!template.includes(`node-input-${k}"`), `${type}: no ${k}`);
    const help = html.slice(html.indexOf(`data-help-name="${type}"`)).split('</script>')[0];
    assert.match(help, /<b>Wait for the value<\/b>/, `${type}: help`);
    assert.match(help, /state: 'unconfirmed', item, part\?, action, sent, value/, `${type}: the message of D17`);
  }
});

test('#479 S6: the builder sets the outputs of a card and a synoptic from waitFor, on Apply and on a new node', async () => {
  const { editorDefaults, editorHtml } = await import('../ui/scripts/build-catalog.mjs');
  const defs = editorDefaults(editorHtml(require('../package.json')));
  const window = { TesseraEditor: { portsFor } };
  for (const type of WAITING_HMI) {
    const def = { outputs: 1, defaults: defs[type] };
    const links = [{ sourcePort: 0 }, { sourcePort: 1 }];
    const node = { id: 'w1', type, waitFor: '5', outputs: 2, _def: def };
    const RED = portsRED({ w1: node }, links, []);
    const { syncPorts } = loadFns(['syncPorts'], { RED, window });
    const old = {};
    node.waitFor = '';
    assert.deepEqual(syncPorts(node, old), [links[1]], type);
    assert.deepEqual([node.outputs, old.outputs], [1, 2], type);

    const { setPorts } = loadFns(['setPorts'], { window });
    const made = { waitFor: '5', outputs: 1 };
    setPorts(made, def);
    assert.deepEqual([made.outputs, made.wires], [2, [[], []]], type);
  }
});
