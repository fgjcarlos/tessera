'use strict';
// Version restore (#109, T2/S2/S3/S4/D3): the pure diff (ui/src/lib/version-restore.js), its application in the
// editor script (nodes/tessera.html, over a fake RED), the bridge message validation and a snapshot → change →
// restore round trip through the T1 store.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'nodes/tessera.html'), 'utf8');
const block = (name) => {
  const m = html.match(new RegExp(`// ${name}\\n([\\s\\S]*?)// /${name}`));
  assert.ok(m, `nodes/tessera.html has a \`// ${name}\` block`);
  return m[1];
};
const clone = (v) => JSON.parse(JSON.stringify(v));

// What every plan test works with: one dashboard (base, a page, two widgets) and an unrelated one.
const isWidget = (t) => t.startsWith('tessera-') && t !== 'tessera-base' && t !== 'tessera-page';
const installed = (t) => t.startsWith('tessera-') || t === 'tab';
const saved = () => [
  { id: 'b', type: 'tessera-base', title: 'Plant', path: 'plant' },
  { id: 'p', type: 'tessera-page', base: 'b', title: 'Home', path: 'home', order: 0 },
  { id: 'g', type: 'tessera-gauge', z: 't1', x: 100, y: 80, name: '', page: 'p', width: 3, height: 1 },
  { id: 's', type: 'tessera-stat', z: 't1', x: 100, y: 140, name: '', page: 'p', width: 2, height: 1 },
];
// the editor's nodes: the dashboard as saved (with wires, which the snapshot never has) plus other people's nodes
const editor = () => [
  ...saved().map((n) => (n.z ? { ...n, wires: [['dbg']] } : n)),
  { id: 'dbg', type: 'debug', z: 't1', wires: [] },
  { id: 'b2', type: 'tessera-base', title: 'Other', path: 'other' },
  { id: 'p2', type: 'tessera-page', base: 'b2', title: 'Elsewhere', path: 'e' },
  { id: 'w2', type: 'tessera-text', z: 't1', page: 'p2', width: 1, wires: [] },
];
// The config keys the editor knows for a type (RED.nodes.getType(t).defaults): the only ones restore may unset.
// Includes keys the editor owns (x, z, g, wires) to prove they are never unset.
const configKeys = () => [
  'name',
  'page',
  'width',
  'height',
  'title',
  'path',
  'order',
  'base',
  'extra',
  'x',
  'z',
  'g',
  'wires',
];
let planRestore;
before(async () => {
  ({ planRestore } = await import('../ui/src/lib/version-restore.js'));
});
const plan = async (over = {}) =>
  planRestore({
    appId: 'b',
    snapshot: saved(),
    current: editor(),
    isWidget,
    installed,
    configKeys,
    tabs: ['t1'],
    fallbackTab: 't1',
    ...over,
  });

test('S3: nothing changed since the version: an empty plan', async () => {
  assert.deepEqual(await plan(), { update: [], recreate: [], remove: [], moved: 0 });
});

test('S3: nodes that exist get only the keys that differ set back; wires, position and foreign nodes are not touched', async () => {
  const current = editor().map((n) =>
    n.id === 'g' ? { ...n, width: 6, x: 400, name: 'moved' } : n.id === 'w2' ? { ...n, width: 9 } : n,
  );
  const p = await plan({ current });
  assert.deepEqual(p.update, [{ id: 'g', set: { width: 3, name: '' } }]);
  assert.deepEqual([p.recreate, p.remove, p.moved], [[], [], 0]);
});

test('S3: a node the snapshot has and the editor lost is recreated with its id, x, y and z, unwired, base and pages first', async () => {
  const current = editor().filter((n) => !['b', 'p', 'g'].includes(n.id));
  const p = await plan({ current, tabs: ['t1'] });
  assert.deepEqual(
    p.recreate.map((n) => n.id),
    ['b', 'p', 'g'],
  );
  assert.deepEqual(p.recreate[2], {
    id: 'g',
    type: 'tessera-gauge',
    z: 't1',
    x: 100,
    y: 80,
    name: '',
    page: 'p',
    width: 3,
    height: 1,
  });
  assert.ok(p.recreate.every((n) => !('wires' in n)));
  assert.equal(p.moved, 0);
});

test('S3: a recreated widget whose flow tab is gone goes to the fallback tab and is counted as moved', async () => {
  const current = editor().filter((n) => n.id !== 'g');
  const p = await plan({ current, tabs: ['t9'], fallbackTab: 't9' });
  assert.equal(p.recreate[0].z, 't9');
  assert.equal(p.recreate[0].x, 100);
  assert.equal(p.moved, 1);
  // no tab at all: refused, nothing half applied
  assert.match((await plan({ current, tabs: [], fallbackTab: undefined })).rejected, /no flow tab/);
  // config nodes (no tab) never need one
  const noTab = await plan({ current: editor().filter((n) => n.id !== 'p'), tabs: [], fallbackTab: undefined });
  assert.deepEqual(
    noTab.recreate.map((n) => n.id),
    ['p'],
  );
});

test('S3: dashboard nodes added after the version are removed (widgets first), other dashboards and flows are not', async () => {
  const current = [
    ...editor(),
    { id: 'p9', type: 'tessera-page', base: 'b', title: 'New', path: 'new' },
    { id: 'n1', type: 'tessera-gauge', z: 't1', page: 'p9', wires: [] },
    { id: 'n2', type: 'tessera-stat', z: 't1', page: 'p', wires: [] },
  ];
  const p = await plan({ current });
  assert.deepEqual(p.remove, ['n1', 'n2', 'p9']);
  assert.deepEqual([p.update, p.recreate], [[], []]);
});

test('S3: a widget moved to another page of the dashboard is set back, never removed and recreated', async () => {
  const current = [...editor(), { id: 'p9', type: 'tessera-page', base: 'b', title: 'New', path: 'new' }].map((n) =>
    n.id === 's' ? { ...n, page: 'p9' } : n,
  );
  const p = await plan({ current });
  assert.deepEqual(p.update, [{ id: 's', set: { page: 'p' } }]);
  assert.deepEqual(p.remove, ['p9']);
});

test('S3: snapshot values are copied, not shared', async () => {
  const snapshot = saved().map((n) => (n.id === 'g' ? { ...n, regions: { a: [1] } } : n));
  const p = await plan({ snapshot });
  p.update[0].set.regions.a.push(2);
  assert.deepEqual(snapshot[2].regions, { a: [1] });
});

test('S3 exact: a key a node gained after the version is unset, so a second restore is an empty plan', async () => {
  const current = editor().map((n) => (n.id === 'g' ? { ...n, extra: 'later', width: 6 } : n));
  const p = await plan({ current });
  assert.deepEqual(p.update, [{ id: 'g', set: { width: 3, extra: undefined } }]);
  assert.ok('extra' in p.update[0].set, 'unset is an explicit undefined, not a missing key');
  // apply it the way the editor does (n[k] = set[k]) and restore again
  const after = current.map((n) => (n.id === 'g' ? { ...n, ...p.update[0].set } : n));
  assert.deepEqual(await plan({ current: after }), { update: [], recreate: [], remove: [], moved: 0 });
});

test('S3 exact: editor-owned and runtime keys are never unset (x, y, z, g, wires, and keys that are not config)', async () => {
  const current = editor().map((n) =>
    n.id === 'g' ? { ...n, g: 'group1', x: 1, wires: [['a']], _def: {}, changed: true, dirty: true, valid: true } : n,
  );
  assert.deepEqual(await plan({ current }), { update: [], recreate: [], remove: [], moved: 0 });
});

test('S3: a version with a node type that is not installed is refused as a whole', async () => {
  const snapshot = [...saved(), { id: 'k', type: 'fgjcarlos-knob', z: 't1', page: 'p' }];
  const p = await plan({ snapshot });
  assert.match(p.rejected, /not installed \(fgjcarlos-knob\)/);
  assert.deepEqual(Object.keys(p), ['rejected']);
});

test('S3: a version that is damaged or of another dashboard is refused', async () => {
  for (const [snapshot, why] of [
    [null, /damaged/],
    [[...saved(), { id: 'g', type: 'tessera-gauge', page: 'p' }], /damaged/], // duplicate id
    [saved().filter((n) => n.id !== 'b'), /not of this dashboard/],
    [saved().map((n) => (n.id === 'b' ? { ...n, id: 'zzz' } : n)), /not of this dashboard/],
    [saved().map((n) => (n.id === 'g' ? { ...n, page: 'nope' } : n)), /damaged/],
    [saved().map((n) => (n.id === 'p' ? { ...n, base: 'b2' } : n)), /damaged/],
    [[...saved(), { id: 'f', type: 'function', z: 't1', page: 'p' }], /not a Tessera|damaged/],
  ]) {
    const p = await plan({ snapshot, installed: (t) => installed(t) || t === 'function' });
    assert.match(p.rejected, why);
  }
  // an id that is now another type of node
  const current = editor().map((n) => (n.id === 'g' ? { ...n, type: 'function' } : n));
  assert.match((await plan({ current })).rejected, /node g is now a function/);
});

// ------------------------------------------------------------------ the editor side

// A fake of the part of RED that restoring touches. Nodes are plain objects; history.push keeps the events.
function fakeRED(nodes, tabs = [{ id: 't1', label: 'Flow 1' }]) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const types = new Set(['tessera-base', 'tessera-page', 'tessera-gauge', 'tessera-stat', 'tessera-text', 'debug']);
  const log = { history: [], deploys: 0, notified: [], removed: [], imported: [] };
  const isConfig = (n) => n.type === 'tessera-base' || n.type === 'tessera-page';
  const RED = {
    nodes: {
      eachConfig: (cb) => [...byId.values()].filter(isConfig).forEach(cb),
      eachNode: (cb) => [...byId.values()].filter((n) => !isConfig(n)).forEach(cb),
      eachWorkspace: (cb) => tabs.forEach(cb),
      node: (id) => byId.get(id),
      getType: (t) => (types.has(t) ? { outputs: t === 'debug' ? 0 : 1, defaults: { extra: {} } } : undefined),
      import(list) {
        log.imported.push(list.map((n) => n.id));
        list.forEach((n) => byId.set(n.id, { ...n }));
        return { nodes: list.map((n) => byId.get(n.id)) };
      },
      remove(id) {
        log.removed.push(id);
        byId.delete(id);
        return { nodes: [], links: [] };
      },
      removeGroup() {},
      dirty: (v) => (v === undefined ? log.dirty === true : (log.dirty = v)),
    },
    history: { push: (ev) => log.history.push(ev) },
    editor: { validateNode() {} },
    view: { redraw() {} },
    actions: { invoke: (a) => a === 'core:deploy-flows' && log.deploys++ },
    notify: (msg) => log.notified.push(msg),
    group: { markDirty() {} },
  };
  return { RED, log, byId };
}
// `deployGuarded` is the bridge's deploy (tested in deploy-guard.test.js): by default it deploys and says so.
function editorRestore(RED, deployGuarded) {
  deployGuarded ??= () => (RED.actions.invoke('core:deploy-flows'), { deploying: true });
  const removeNodes = (nodes, dirty) => ({
    t: 'delete',
    nodes: nodes.map((n) => RED.nodes.remove(n.id) && n),
    links: [],
    groups: [],
    dirty,
  });
  const make = new Function(
    'RED',
    'planRestore',
    'isWidget',
    'removeNodes',
    'nodeWidth',
    'UI_TAB',
    'deployGuarded',
    'tr',
    `${block('versions:restore')}\nreturn restoreSnapshot;`,
  );
  return make(
    RED,
    planRestore,
    isWidget,
    removeNodes,
    () => 100,
    'Tessera UI',
    deployGuarded,
    String,
    () => '',
  );
}

test('D3: the editor applies the whole diff as ONE history event, then deploys once', async () => {
  const nodes = editor()
    .filter((n) => n.id !== 'g') // deleted after the version
    .map((n) => (n.id === 's' ? { ...n, width: 7 } : n)) // edited
    .concat([{ id: 'n1', type: 'tessera-stat', z: 't1', page: 'p', wires: [] }]); // added
  const { RED, log, byId } = fakeRED(nodes);
  const res = editorRestore(RED)('b', saved());

  assert.deepEqual(
    {
      changed: res.changed,
      recreated: res.recreated,
      removed: res.removed,
      moved: res.moved,
      deploying: res.deploying,
    },
    { changed: 1, recreated: 1, removed: 1, moved: 0, deploying: true },
  );
  assert.equal(log.history.length, 1, 'one history entry: Ctrl+Z undoes the whole restore');
  assert.equal(log.history[0].t, 'multi');
  assert.deepEqual(log.history[0].events.map((e) => e.t).sort(), ['add', 'delete', 'edit']);
  assert.equal(log.deploys, 1);
  assert.equal(log.dirty, true);
  assert.deepEqual(log.removed, ['n1']);
  // the edit event holds what undo needs
  const edit = log.history[0].events.find((e) => e.t === 'edit');
  assert.deepEqual([edit.node.id, edit.changes], ['s', { width: 7 }]);
  // recreated widget: unwired, one empty output list, where it was; the foreign node is untouched
  assert.deepEqual(byId.get('g').wires, [[]]);
  assert.deepEqual([byId.get('g').x, byId.get('g').y, byId.get('g').z], [100, 80, 't1']);
  assert.deepEqual(byId.get('dbg'), { id: 'dbg', type: 'debug', z: 't1', wires: [] });
  assert.deepEqual(byId.get('s').wires, [['dbg']], 'the wires of a node that still exists are kept');
  assert.equal(byId.get('s').width, 2);
});

test('HMI-16: a restore the guard blocks stays applied in the editor and reports the nodes, with no deploy', async () => {
  const nodes = editor().map((n) => (n.id === 's' ? { ...n, width: 7 } : n));
  const { RED, log } = fakeRED(nodes);
  const blocked = [{ id: 'p', type: 'tessera-page', label: 'Home' }];
  const res = editorRestore(RED, () => ({ blocked, blockedTotal: 1 }))('b', saved());
  assert.equal(res.changed, 1);
  assert.deepEqual([res.blocked, res.blockedTotal, res.deploying], [blocked, 1, undefined]);
  assert.deepEqual([log.history.length, log.deploys, log.dirty], [1, 0, true]);
  assert.match(log.notified.join(' '), /Not deployed/);
});

test('S3 exact: the editor unsets a key added later, and undo puts it back', () => {
  const nodes = editor().map((n) => (n.id === 'g' ? { ...n, extra: 'later' } : n));
  const { RED, log, byId } = fakeRED(nodes);
  const res = editorRestore(RED)('b', saved());
  assert.equal(res.changed, 1);
  assert.equal(byId.get('g').extra, undefined);
  const edit = log.history[0].events.find((e) => e.t === 'edit');
  assert.deepEqual(edit.changes, { extra: 'later' });
});

test('S3: a recreated widget on a missing tab is placed on an existing one and the notice says so', async () => {
  const nodes = editor().filter((n) => n.id !== 'g');
  const { RED, log, byId } = fakeRED(nodes, [{ id: 't9', label: 'Tessera UI' }]);
  const res = editorRestore(RED)('b', saved());
  assert.equal(res.moved, 1);
  assert.equal(byId.get('g').z, 't9');
  assert.match(log.notified.join(' '), /1 widget .*"Tessera UI"|moved/);
});

test('S3: nothing to restore: no history entry, no deploy', async () => {
  const { RED, log } = fakeRED(editor());
  const res = editorRestore(RED)('b', saved());
  assert.deepEqual([res.changed, res.recreated, res.removed, res.deploying], [0, 0, 0, undefined]);
  assert.deepEqual([log.history.length, log.deploys], [0, 0]);
});

test('S3: a refused restore changes nothing (not installed types, wrong dashboard)', async () => {
  for (const snapshot of [[...saved(), { id: 'k', type: 'fgjcarlos-knob', z: 't1', page: 'p' }], saved().slice(1)]) {
    const nodes = editor().filter((n) => n.id !== 'g');
    const before = clone(nodes);
    const { RED, log, byId } = fakeRED(nodes);
    const res = editorRestore(RED)('b', snapshot);
    assert.equal(typeof res.rejected, 'string');
    assert.deepEqual([log.history.length, log.deploys, log.removed.length, log.imported.length], [0, 0, 0, 0]);
    assert.deepEqual([...byId.values()], before);
  }
});

// ------------------------------------------------------------------ bridge message validation

test('D3: versions messages: list, get, name and restore are validated before any request', () => {
  const { versionsMessageOk: ok } = new Function(`${block('versions:messages')}; return { versionsMessageOk };`)();
  const id = '000001790000000';
  assert.equal(ok({ op: 'list' }), true);
  assert.equal(ok({ op: 'get', versionId: id }), true);
  assert.equal(ok({ op: 'restore', versionId: id }), true);
  assert.equal(ok({ op: 'name', versionId: id, name: 'Release' }), true);
  assert.equal(ok({ op: 'name', versionId: id, name: '' }), true);
  assert.equal(ok({ op: 'name', versionId: id, name: 'x'.repeat(80) }), true);
  assert.equal(ok({ op: 'name', versionId: id, name: 'x'.repeat(81) }), false);
  assert.equal(ok({ op: 'name', versionId: id }), false);
  assert.equal(ok({ op: 'name', versionId: id, name: 5 }), false);
  for (const versionId of [
    '../../x',
    '12345',
    '00000179000000a',
    '0000017900000000',
    15,
    undefined,
    '000001790000000/',
  ])
    for (const op of ['get', 'name', 'restore'])
      assert.equal(ok({ op, versionId, name: 'x' }), false, `${op} ${versionId}`);
  for (const bad of [null, undefined, 'list', {}, { op: 'delete', versionId: id }, { op: 'upload' }])
    assert.equal(ok(bad), false);
});

// ------------------------------------------------------------------ round trip through the T1 store

test('S4: snapshot → change → restore: the dashboard is back as the snapshot says (minus wires)', async () => {
  const userDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'tessera-restore-'));
  try {
    const routes = [];
    const RED = {
      settings: { httpNodeRoot: '/', userDir, tessera: {} },
      events: new EventEmitter(),
      httpNode: { get() {}, use() {} },
      httpAdmin: {},
      auth: { needsPermission: () => (_req, _res, next) => next() },
      log: { warn() {}, error() {} },
      nodes: { registerType() {} },
    };
    for (const m of ['get', 'post', 'put', 'delete']) RED.httpAdmin[m] = (p, ...h) => routes.push({ m, p, h });
    require('../nodes/lib/hub')(RED);
    const call = async (url) => {
      const route = routes.find((r) => r.m === 'get' && r.p === '/tessera/versions/:app/:id');
      const [, , , app, id] = url.split('/');
      const res = {
        json(o) {
          this.body = o;
          return this;
        },
        status() {
          return this;
        },
      };
      await route.h[1]({ params: { app, id } }, res);
      return res.body;
    };
    const list = async () => {
      const route = routes.find((r) => r.m === 'get' && r.p === '/tessera/versions/:app');
      const res = {
        json(o) {
          this.body = o;
          return this;
        },
        status() {
          return this;
        },
      };
      await route.h[1]({ params: { app: 'b' } }, res);
      return res.body;
    };

    // the deployed flow: the dashboard, wired to a debug node, plus another dashboard
    const deployed = editor();
    RED.events.emit('flows:started', { config: { flows: deployed } });
    const [v] = await list();
    const snapshot = (await call(`/tessera/versions/b/${v.id}`)).nodes;

    // change it every way: edit, delete, add, move a widget out of its page's position; and touch a foreign node
    const changed = clone(deployed)
      .filter((n) => n.id !== 'g')
      .map((n) =>
        n.id === 's'
          ? { ...n, width: 9, name: 'later', x: 999 }
          : n.id === 'p'
            ? { ...n, title: 'Renamed' }
            : n.id === 'dbg'
              ? { ...n, x: 5 }
              : n,
      )
      .concat([
        { id: 'p9', type: 'tessera-page', base: 'b', title: 'New', path: 'new' },
        { id: 'n1', type: 'tessera-gauge', z: 't1', page: 'p9', wires: [] },
      ]);
    const p = await plan({ snapshot, current: changed });
    assert.deepEqual(
      [p.update.map((u) => u.id), p.recreate.map((n) => n.id), p.remove],
      [['p', 's'], ['g'], ['n1', 'p9']],
    );

    // apply the plan the way the editor does (update keys, add, delete), keeping the wires of what stays
    const after = changed
      .filter((n) => !p.remove.includes(n.id))
      .map((n) => ({ ...n, ...(p.update.find((u) => u.id === n.id) || { set: {} }).set }))
      .concat(p.recreate.map((n) => (n.z ? { ...n, wires: [[]] } : n)));
    const strip = ({ wires, ...n }) => n;
    const dash = (nodes) =>
      nodes
        .filter((n) => n.type.startsWith('tessera-') && (n.id === 'b' || n.base === 'b' || n.page === 'p'))
        .map(strip)
        .sort((a, b) => (a.id < b.id ? -1 : 1));
    const want = dash(deployed);
    // the position of a widget that was only moved on the canvas is not dashboard content: compare without it
    const noPos = (nodes) => nodes.map(({ x, y, ...n }) => n);
    assert.deepEqual(noPos(dash(after)), noPos(want));
    assert.deepEqual(
      dash(after).find((n) => n.id === 'g'),
      want.find((n) => n.id === 'g'),
      'the recreated one keeps x, y, z',
    );
    // foreign nodes and wires are as the change left them
    assert.equal(after.find((n) => n.id === 'dbg').x, 5);
    assert.deepEqual(after.find((n) => n.id === 's').wires, [['dbg']]);
    assert.ok(after.some((n) => n.id === 'w2'));
    // and restoring again is a no-op
    const again = await plan({ snapshot, current: after });
    assert.deepEqual([again.update.length, again.recreate.length, again.remove.length], [0, 0, 0]);
  } finally {
    await fsp.rm(userDir, { recursive: true, force: true });
  }
});
