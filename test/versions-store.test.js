'use strict';
// Version store (#109, T1/S1/S4/D1/D2): snapshots on `flows:started`, dedup by hash, retention, and the admin
// endpoints, exercised over a minimal fake of RED.httpAdmin / RED.events (like media-store.test.js).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const routes = []; // { method, path, handlers }: everything the hub mounts on httpAdmin
const RED = {
  // the audit log (#301) also listens to deploys: off here, it has its own tests
  settings: { httpNodeRoot: '/', userDir: '', tessera: { audit: { enabled: false } } },
  events: new EventEmitter(),
  httpNode: { get() {}, use() {} },
  httpAdmin: {},
  auth: {
    needsPermission(permission) {
      const mw = (_req, _res, next) => next();
      mw.permission = permission;
      return mw;
    },
  },
  log: { warn() {}, error() {} },
  nodes: { registerType() {} },
};
for (const m of ['get', 'post', 'put', 'delete'])
  RED.httpAdmin[m] = (p, ...handlers) => routes.push({ method: m.toUpperCase(), path: p, handlers });

let userDir;
let hub;

before(async () => {
  userDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'tessera-versions-'));
  RED.settings.userDir = userDir;
  const init = require('../nodes/lib/hub');
  hub = init(RED).hub;
  init(RED); // a second node set loading must not register a second listener
  hub.extensions.set('fgjcarlos-knob', {});
});

after(async () => {
  await fsp.rm(userDir, { recursive: true, force: true });
});

async function http(method, url, body) {
  const pathname = url.split('?')[0];
  for (const route of routes) {
    if (route.method !== method) continue;
    const keys = [...route.path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => m[1]);
    const m = new RegExp('^' + route.path.replace(/:[A-Za-z0-9_]+/g, '([^/]+)') + '$').exec(pathname);
    if (!m) continue;
    const req = {
      method,
      url,
      body,
      params: Object.fromEntries(keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])),
    };
    const res = {
      statusCode: 200,
      status(c) {
        this.statusCode = c;
        return this;
      },
      json(o) {
        this.body = o;
        return this;
      },
    };
    for (const h of route.handlers) {
      if (h.length >= 3) await new Promise((resolve) => h(req, res, resolve));
      else await h(req, res);
    }
    return res;
  }
  return { statusCode: 404, body: undefined };
}

const list = async (app) => (await http('GET', `/tessera/versions/${app}`)).body;
const get = (app, id) => http('GET', `/tessera/versions/${app}/${id}`);
const rename = (app, id, name) => http('POST', `/tessera/versions/${app}/${id}/name`, { name });

/** The deployed config of one dashboard (`id`) with a gauge, plus an unrelated node that must never be stored. */
function dashboard(id, widgets = {}) {
  return [
    { id: 'tab', type: 'tab', label: 'Flow' },
    { id, type: 'tessera-base', title: id, path: id },
    { id: `${id}-p`, type: 'tessera-page', base: id, title: 'Home', path: 'home' },
    {
      id: `${id}-g`,
      type: 'tessera-gauge',
      z: 'tab',
      x: 120,
      y: 80,
      page: `${id}-p`,
      width: 3,
      wires: [['dbg']],
      credentials: { password: 's3cret' },
      ...widgets,
    },
    { id: 'dbg', type: 'debug', z: 'tab', x: 300, y: 80, wires: [] },
  ];
}

/** A deploy: Node-RED emits `flows:started` with the active config; reads wait for the snapshot to settle. */
const deploy = (flows) => RED.events.emit('flows:started', { config: { flows, rev: 'r' }, type: 'full' });
const strip = (nodes) => nodes.map(({ wires, credentials, ...n }) => n);

test('registers one flows:started listener however many node sets load', () => {
  assert.equal(RED.events.listenerCount('flows:started'), 1);
});

test('S4: list and get need flows.read, naming needs flows.write', () => {
  const perm = (method, p) => routes.find((r) => r.method === method && r.path === p).handlers[0].permission;
  assert.equal(perm('GET', '/tessera/versions/:app'), 'flows.read');
  assert.equal(perm('GET', '/tessera/versions/:app/:id'), 'flows.read');
  assert.equal(perm('POST', '/tessera/versions/:app/:id/name'), 'flows.write');
});

test('D1/S1: a deploy stores the dashboard (base, pages, widgets), config only, and get returns it', async () => {
  const flows = dashboard('a1');
  deploy(flows);
  const versions = await list('a1');
  assert.equal(versions.length, 1);
  const [v] = versions;
  assert.match(v.id, /^\d{15}$/);
  assert.equal(new Date(v.time).toISOString(), v.time);
  assert.equal(v.name, '');
  assert.deepEqual(v.counts, { pages: 1, widgets: 1 });

  const res = await get('a1', v.id);
  assert.equal(res.statusCode, 200);
  // round trip: exactly the deployed Tessera nodes of that dashboard, minus wires, with x/y/z kept
  assert.deepEqual(res.body.nodes, strip(flows.filter((n) => n.type.startsWith('tessera-'))));
  assert.equal(res.body.nodes.find((n) => n.type === 'tessera-gauge').x, 120);
  assert.equal(res.body.nodes.find((n) => n.type === 'tessera-gauge').z, 'tab');

  // on disk: one dir per dashboard, no wires and no credentials anywhere
  const files = await fsp.readdir(path.join(userDir, 'tessera-versions', 'a1'));
  assert.deepEqual(files, [`${v.id}.json`]);
  const raw = await fsp.readFile(path.join(userDir, 'tessera-versions', 'a1', files[0]), 'utf8');
  assert.ok(
    !raw.includes('wires') && !raw.includes('credentials') && !raw.includes('s3cret') && !raw.includes('debug'),
  );
});

test('extension widgets of the dashboard are stored too', async () => {
  const flows = dashboard('ext1');
  flows.push(
    { id: 'k', type: 'fgjcarlos-knob', page: 'ext1-p', wires: [] },
    { id: 'o', type: 'inject', page: 'ext1-p' },
  );
  deploy(flows);
  const [v] = await list('ext1');
  assert.deepEqual(v.counts, { pages: 1, widgets: 2 });
  assert.deepEqual(
    (await get('ext1', v.id)).body.nodes.map((n) => n.id),
    ['ext1', 'ext1-p', 'ext1-g', 'k'],
  );
});

test('an unchanged deploy (even if wires or other nodes change) adds no version; a change adds one', async () => {
  deploy(dashboard('d1'));
  deploy(dashboard('d1'));
  deploy([
    ...dashboard('d1').map((n) => (n.id === 'dbg' ? { ...n, x: 999 } : { ...n, wires: [] })),
    { id: 'z', type: 'inject' },
  ]);
  assert.equal((await list('d1')).length, 1);

  deploy(dashboard('d1', { width: 6 }));
  const versions = await list('d1');
  assert.equal(versions.length, 2);
  assert.ok(versions[0].id > versions[1].id, 'newest first');
  assert.equal((await get('d1', versions[0].id)).body.nodes.find((n) => n.id === 'd1-g').width, 6);
  assert.equal((await get('d1', versions[1].id)).body.nodes.find((n) => n.id === 'd1-g').width, 3);

  // removing a widget is a change too
  deploy(dashboard('d1').filter((n) => n.id !== 'd1-g'));
  assert.deepEqual((await list('d1'))[0].counts, { pages: 1, widgets: 0 });
});

test('two dashboards are isolated: a change in one adds nothing to the other', async () => {
  deploy([...dashboard('i1'), ...dashboard('i2')]);
  assert.equal((await list('i1')).length, 1);
  assert.equal((await list('i2')).length, 1);
  deploy([...dashboard('i1', { width: 5 }), ...dashboard('i2')]);
  assert.equal((await list('i1')).length, 2);
  assert.equal((await list('i2')).length, 1);
  assert.deepEqual(
    (await get('i2', (await list('i2'))[0].id)).body.nodes.map((n) => n.id),
    ['i2', 'i2-p', 'i2-g'],
  );
});

test('D2: retention prunes the oldest unnamed versions beyond versionsMax; named ones survive and do not count', async () => {
  RED.settings.tessera.versionsMax = 3;
  try {
    for (let w = 1; w <= 3; w++) deploy(dashboard('r1', { width: w }));
    const first = (await list('r1')).at(-1); // width 1: the oldest
    assert.equal((await rename('r1', first.id, 'Release')).statusCode, 200);
    for (let w = 4; w <= 8; w++) deploy(dashboard('r1', { width: w }));
    const versions = await list('r1');
    // 3 unnamed (widths 6, 7, 8) + the named one
    assert.equal(versions.length, 4);
    assert.deepEqual(
      versions.map((v) => v.name),
      ['', '', '', 'Release'],
    );
    assert.equal((await get('r1', first.id)).statusCode, 200);
    assert.equal((await fsp.readdir(path.join(userDir, 'tessera-versions', 'r1'))).length, 4);
  } finally {
    delete RED.settings.tessera.versionsMax;
  }
});

test('default retention is 50 unnamed versions', async () => {
  for (let w = 1; w <= 53; w++) deploy(dashboard('r2', { width: w }));
  assert.equal((await list('r2')).length, 50);
});

test('naming: set, rename, empty clears, trimmed; the snapshot itself is untouched', async () => {
  deploy(dashboard('n1'));
  const [v] = await list('n1');
  const before = (await get('n1', v.id)).body.nodes;
  let res = await rename('n1', v.id, '  Before the change  ');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ...v, name: 'Before the change' });
  assert.equal((await list('n1'))[0].name, 'Before the change');
  assert.equal((await rename('n1', v.id, 'Second')).body.name, 'Second');
  res = await rename('n1', v.id, '');
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.name, '');
  assert.deepEqual((await get('n1', v.id)).body.nodes, before);
  assert.equal((await get('n1', v.id)).body.name, '');
});

test('errors: 400 for bad ids and names, 404 for unknown versions, state unchanged', async () => {
  deploy(dashboard('e1'));
  const [v] = await list('e1');
  for (const bad of ['..', '.hidden', 'a%2Fb', 'x'.repeat(200)]) {
    const res = await http('GET', `/tessera/versions/${encodeURIComponent(bad)}`);
    assert.equal(res.statusCode, 400, bad);
    assert.match(res.body.error, /dashboard id/);
  }
  assert.equal((await get('e1', encodeURIComponent('../x'))).statusCode, 400);
  assert.equal((await get('e1', 'abc')).statusCode, 400);
  assert.equal((await get('e1', '000000000000001')).statusCode, 404);
  assert.equal((await get('nope', v.id)).statusCode, 404);
  assert.deepEqual(await list('nope'), []);

  assert.equal((await rename('e1', '000000000000001', 'x')).statusCode, 404);
  for (const body of [undefined, {}, { name: 5 }, { name: 'x'.repeat(81) }, { name: 'a\nb' }]) {
    const res = await http('POST', `/tessera/versions/e1/${v.id}/name`, body);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(typeof res.body.error, 'string');
  }
  assert.equal((await list('e1'))[0].name, '');
  assert.equal((await rename('e1', v.id, 'x'.repeat(80))).statusCode, 200);
});

test('a dashboard whose id is not a safe folder name is skipped, others still saved', async () => {
  deploy([...dashboard('s1'), { id: '../evil', type: 'tessera-base' }, { id: 'a b', type: 'tessera-base' }]);
  assert.equal((await list('s1')).length, 1);
  assert.deepEqual(
    (await fsp.readdir(path.join(userDir, 'tessera-versions'))).filter((d) => d.includes('evil') || d.includes(' ')),
    [],
  );
});

test('exclusions: a pageless tessera-notification and an unregistered extension type are not stored', async () => {
  const flows = dashboard('x1');
  flows.push(
    { id: 'note', type: 'tessera-notification', z: 'tab', wires: [] }, // no page: not part of any dashboard
    { id: 'note2', type: 'tessera-notification', z: 'tab', page: 'nowhere' }, // a page that is not of this dashboard
    { id: 'ghost', type: 'unloaded-knob', z: 'tab', page: 'x1-p' }, // extension whose package is not loaded
  );
  deploy(flows);
  const [v] = await list('x1');
  assert.deepEqual(v.counts, { pages: 1, widgets: 1 });
  assert.deepEqual(
    (await get('x1', v.id)).body.nodes.map((n) => n.id),
    ['x1', 'x1-p', 'x1-g'],
  );
  // a deploy with only such nodes (no dashboard) stores nothing
  deploy([{ id: 'note', type: 'tessera-notification', z: 'tab' }]);
  await list('x1');
  assert.ok(!(await fsp.readdir(path.join(userDir, 'tessera-versions'))).includes('note'));
});

test('a snapshot write error is logged, leaves no temp file, and a later deploy still snapshots', async () => {
  const warn = RED.log.warn;
  const writeFile = fsp.writeFile;
  const warnings = [];
  RED.log.warn = (m) => warnings.push(m);
  // a write that leaves a partial temp file behind and then fails (disk full)
  fsp.writeFile = async (file, _text, opts) => {
    await writeFile(file, 'partial', opts);
    throw Object.assign(new Error('ENOSPC: no space left'), { code: 'ENOSPC' });
  };
  try {
    deploy(dashboard('w1'));
    assert.deepEqual(await list('w1'), []);
  } finally {
    fsp.writeFile = writeFile;
    RED.log.warn = warn;
  }
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /could not save a version of dashboard w1: ENOSPC/);
  assert.deepEqual(await fsp.readdir(path.join(userDir, 'tessera-versions', 'w1')), [], 'no .tmp file left');

  // the queue is not stuck: the same dashboard, deployed again, is saved
  deploy(dashboard('w1'));
  assert.equal((await list('w1')).length, 1);
});

test('a corrupt version file is skipped in the list, not counted for retention and not pruned', async () => {
  RED.settings.tessera.versionsMax = 2;
  const dir = path.join(userDir, 'tessera-versions', 'c1');
  try {
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, '000000000000005.json'), '{ not json');
    for (let w = 1; w <= 5; w++) deploy(dashboard('c1', { width: w }));
    const versions = await list('c1');
    assert.equal(versions.length, 2, 'the corrupt file is not listed and does not take a retention slot');
    assert.deepEqual(
      (await fsp.readdir(dir)).filter((f) => f.startsWith('0000000000000')),
      ['000000000000005.json'],
      'corrupt file kept, not pruned',
    );
    assert.equal((await fsp.readdir(dir)).length, 3);
    assert.equal((await get('c1', '000000000000005')).statusCode, 500);
  } finally {
    delete RED.settings.tessera.versionsMax;
  }
});

test('R4: a prune that cannot delete a file logs a warning and the snapshot still succeeds', async () => {
  RED.settings.tessera.versionsMax = 1;
  const warn = RED.log.warn;
  const unlink = fsp.unlink;
  const warnings = [];
  RED.log.warn = (m) => warnings.push(m);
  fsp.unlink = async (file) => {
    if (/\/p1\/\d{15}\.json$/.test(file)) throw Object.assign(new Error('EPERM: nope'), { code: 'EPERM' });
    return unlink(file);
  };
  try {
    deploy(dashboard('p1', { width: 1 }));
    deploy(dashboard('p1', { width: 2 }));
    assert.equal((await list('p1')).length, 2, 'the old one could not be deleted, the new one is saved');
  } finally {
    fsp.unlink = unlink;
    RED.log.warn = warn;
    delete RED.settings.tessera.versionsMax;
  }
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /could not prune .*EPERM/);
});
