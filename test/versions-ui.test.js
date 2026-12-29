'use strict';
// #109 T3: the builder's Versions panel. The request module (ui/src/lib/versions-request.svelte.js) is plain JS plus
// runes, so it loads here with a `$state` stand-in; the dialog itself is covered by e2e/specs/versions.spec.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let V, C;
test.before(async () => {
  globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
  V = await import('../ui/src/lib/versions-request.svelte.js');
  C = await import('../ui/src/lib/catalog.js');
});

const snapshot = () => [
  { id: 'b', type: 'tessera-base', title: 'Plant', gridCols: 24, rowHeight: 44, theme: 'light', accent: 'teal' },
  { id: 'p2', type: 'tessera-page', base: 'b', title: 'Two', path: '/two', order: 1, layout: 'nope', uiIcon: 'x' },
  {
    id: 'p1',
    type: 'tessera-page',
    base: 'b',
    title: 'One',
    path: 'one',
    order: 0,
    layout: 'grid',
    regions: '{"band":{"size":120}}',
    fit: true,
    startHidden: true,
  },
  {
    id: 'w1',
    type: 'tessera-text',
    page: 'p1',
    label: 'Hello',
    width: '6',
    height: 2,
    order: 3,
    col: '',
    row: 1,
    x: 10,
    y: 20,
    z: 'tab',
  },
  { id: 'w2', type: 'tessera-gauge', page: 'p2', label: 'G', width: 3, height: 2, order: 0, region: 'side' },
  { id: 'w3', type: 'tessera-not-installed', page: 'p1', width: 1, height: 1 },
];

test('previewModel: pages and widgets of a snapshot, in what the renderer takes; the real ids never leak', () => {
  const m = V.previewModel(snapshot());
  assert.deepEqual(
    m.pages.map((p) => p.title),
    ['One', 'Two'],
    'pages in order',
  );
  const [one, two] = m.pages;
  assert.equal(one.path, 'one');
  assert.equal(two.path, 'two', 'a leading slash is dropped, as the runtime does');
  assert.equal(two.layout, 'grid', 'an unknown layout falls back to grid');
  assert.equal(two.icon, 'x');
  assert.deepEqual(one.regions, { band: { size: 120 } });
  assert.equal(one.fit, true);
  assert.equal(one.startHidden, true);
  assert.equal(m.widgets.length, 2, 'a type that is not installed is not drawn');
  assert.equal(m.skipped, 1);
  const w = m.widgets.find((x) => x.type === 'text');
  assert.equal(w.page, one.id);
  assert.equal(w.width, 6);
  assert.equal(w.col, null);
  assert.equal(w.row, 1);
  assert.equal(w.region, 'main');
  assert.equal(w.props.label, 'Hello');
  assert.deepEqual(w.hideOn, []);
  const ids = [...m.pages, ...m.widgets].map((x) => x.id);
  for (const real of ['b', 'p1', 'p2', 'w1', 'w2', 'w3']) assert.ok(!ids.includes(real), `${real} is not used as is`);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(m.app.id, undefined, 'no id: the builder drafts of the live dashboard never apply to it');
  assert.equal(m.app.gridCols, 24);
  assert.equal(m.app.title, 'Plant');
});

test('previewModel: a widget has the catalog sample as its state, a chart is drawn too', () => {
  const m = V.previewModel([...snapshot(), { id: 'c1', type: 'tessera-chart', page: 'p1', width: 6, height: 3 }]);
  const g = m.widgets.find((x) => x.type === 'gauge');
  assert.deepEqual(g.state, C.CATALOG.gauge.sample());
  assert.ok(m.widgets.some((x) => x.type === 'chart'));
});

test('previewModel: garbage in a snapshot does not throw', () => {
  const m = V.previewModel([
    null,
    { id: 'b', type: 'tessera-base' },
    { id: 'p', type: 'tessera-page', regions: '{not json', order: 'x' },
    { id: 'w', type: 'tessera-text', page: 'p', width: 'abc', col: 'z', hideOn: 'phone' },
  ]);
  assert.equal(m.pages.length, 1);
  assert.deepEqual(m.pages[0].regions, {});
  assert.equal(m.widgets[0].col, null);
  assert.deepEqual(m.widgets[0].hideOn, []);
  assert.equal(V.previewModel('nope').pages.length, 0);
});

test('formatTime: local date and time of the version, the raw text when it is not a date', () => {
  const t = '2026-03-04T05:06:07.000Z';
  assert.equal(V.formatTime(t), new Date(t).toLocaleString());
  assert.equal(V.formatTime('garbage'), 'garbage');
});

test('versions requests: the editor is asked with the dashboard id and the answer settles that request', async () => {
  const { layout } = await import('../ui/src/lib/edit-state.svelte.js');
  const { ui } = await import('../ui/src/lib/store.svelte.js');
  const sent = [];
  globalThis.window = { opener: { postMessage: (m, origin) => sent.push([m, origin]) } };
  globalThis.location = { origin: 'http://nr' };
  try {
    ui.app = { id: 'app1' };
    layout.linked = true;
    layout.stale = false;
    const p = V.nameVersion('123456789012345', 'good');
    assert.equal(sent.length, 1);
    const [msg, origin] = sent[0];
    assert.equal(origin, 'http://nr');
    assert.deepEqual(
      { ...msg, id: 0 },
      {
        source: 'tessera',
        type: 'versions',
        id: 0,
        appId: 'app1',
        op: 'name',
        versionId: '123456789012345',
        name: 'good',
      },
    );
    V.onVersionsReply({ id: msg.id + 1000, ok: true }); // not ours: ignored
    V.onVersionsReply({ id: msg.id, ok: true, status: 200, data: { name: 'good' } });
    assert.deepEqual(await p, { name: 'good' });

    const r = V.restoreVersion('123456789012345');
    V.onVersionsReply({ id: sent[1][0].id, ok: false, status: 409, error: 'x', rejected: 'node types missing: a' });
    await assert.rejects(r, (e) => e.message === 'node types missing: a' && e.status === 409);

    layout.stale = true;
    await assert.rejects(V.listVersions(), /older version of Tessera/);
    layout.stale = false;
    layout.linked = false;
    await assert.rejects(V.listVersions(), /Open the builder from the Node-RED editor/);
    assert.equal(sent.length, 2, 'nothing was sent without a linked, current editor');
  } finally {
    delete globalThis.window;
    delete globalThis.location;
  }
});

test('the panel is builder-chunk only: the dashboard core never imports it', () => {
  const core = [
    'ui/src/App.svelte',
    'ui/src/main.js',
    'ui/src/lib/store.svelte.js',
    'ui/src/lib/edit-state.svelte.js',
    'ui/src/shell/PageView.svelte',
    'ui/src/widgets/Widget.svelte',
  ];
  for (const f of core) if (fs.existsSync(path.join(ROOT, f))) assert.doesNotMatch(read(f), /[Vv]ersions/, f);
  assert.match(read('ui/src/shell/EditToolbar.svelte'), /import VersionsDialog from '\.\/VersionsDialog\.svelte'/);
  assert.match(read('ui/src/shell/EditToolbar.svelte'), /versions\.open\) return;/, 'the dialog owns the keyboard');
});

test('the panel uses design tokens only and states what restore does', () => {
  const dialog = read('ui/src/shell/VersionsDialog.svelte');
  const style = dialog.slice(dialog.indexOf('<style>'));
  assert.doesNotMatch(style, /#[0-9a-fA-F]{3,8}\b/, 'no hex colors');
  assert.doesNotMatch(
    style,
    /\brgb\((?!0 0 0 \/)/,
    'no raw colors (only the black shadow and backdrop of the other dialogs)',
  );
  assert.match(dialog, /<ModalDialog/);
  const modal = read('ui/src/shell/ModalDialog.svelte');
  assert.match(modal, /role = 'dialog'/);
  assert.match(modal, /aria-modal="true"/);
  assert.match(dialog, /Ctrl\+Z/);
  assert.match(dialog, /inert/, 'the preview cannot be interacted with');
  assert.match(dialog, /maxlength="80"/);
});
