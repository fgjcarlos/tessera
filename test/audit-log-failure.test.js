'use strict';
// Audit log (#351): an entry whose append fails is kept (in memory, bounded) and written before the next one, with
// its own user, time and changes, never re-attributed to a later deploy; state.json only follows what was written.
// Failures are real: the day file or state.json replaced by a directory. Its own file: the hub is a singleton.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const handlers = [];
const warnings = [];
const RED = {
  settings: { httpNodeRoot: '/', userDir: '', tessera: {} },
  events: new EventEmitter(),
  httpNode: { get() {}, use() {} },
  httpAdmin: { get() {}, post() {}, put() {}, delete() {} },
  auth: { needsPermission: () => (_req, _res, next) => next() },
  log: { warn: (m) => warnings.push(m), error() {}, addHandler: (h) => handlers.push(h) },
  nodes: { registerType() {} },
};

let userDir;
let dir;
let hub;
const today = () => new Date().toISOString().slice(0, 10);
const dayFile = () => path.join(dir, `${today()}.jsonl`);
const stateFile = () => path.join(dir, 'state.json');

const deploy = (flows, username) => {
  handlers.forEach((h) =>
    h.emit('log', { level: 98, event: 'flows.set', type: 'full', user: { username }, ip: '10.0.0.7', path: '/flows' }),
  );
  RED.events.emit('flows:started', { config: { flows }, type: 'full', diff: {} });
};
const settle = () => hub.audit.idle();
const entries = async () => {
  await settle();
  const text = await fsp.readFile(dayFile(), 'utf8').catch(() => '');
  return text
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
};
const state = async () => JSON.parse(await fsp.readFile(stateFile(), 'utf8')).nodes;

const base = { id: 'b1', type: 'tessera-base', name: 'Plant', path: 'tessera' };
const page = { id: 'p1', type: 'tessera-page', base: 'b1', name: 'Line 1' };
const gauge = (max) => ({ id: 'w1', type: 'tessera-gauge', page: 'p1', label: 'Temp', max });

before(async () => {
  userDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'tessera-audit-fail-'));
  dir = path.join(userDir, 'tessera-audit');
  RED.settings.userDir = userDir;
  hub = require('../nodes/lib/hub')(RED).hub;
  RED.events.emit('flows:started', { config: { flows: [base, page, gauge(80)] }, type: 'full', diff: {} });
  await settle(); // baseline: nothing logged, state.json written
});

after(async () => {
  await fsp.rm(userDir, { recursive: true, force: true });
});

test('a failed append is written before the next entry, with its own user, time and changes', async () => {
  const stateBefore = await state();
  await fsp.mkdir(dayFile()); // appendFile fails with EISDIR
  deploy([base, page, gauge(90)], 'ana');
  await settle();
  assert.ok(
    warnings.some((w) => /audit log/.test(w)),
    'the failure is logged',
  );
  assert.deepEqual(await state(), stateBefore, 'state.json does not move past what was written');

  await fsp.rmdir(dayFile());
  deploy([{ ...base, theme: 'dark' }, page, gauge(90)], 'bob');
  const all = await entries();
  assert.equal(all.length, 2);
  const [a, b] = all;
  assert.equal(a.user.name, 'ana');
  assert.equal(a.source, 'deploy');
  assert.deepEqual(
    a.changes.map((c) => [c.id, c.before, c.after]),
    [['w1', { max: 80 }, { max: 90 }]],
  );
  assert.equal(b.user.name, 'bob');
  assert.deepEqual(
    b.changes.map((c) => [c.id, c.before, c.after]),
    [['b1', { theme: null }, { theme: 'dark' }]],
  );
  assert.ok(a.time <= b.time);
  assert.equal((await state()).b1.node.theme, 'dark');
});

test('hub.audit(entry) keeps a failed entry too and writes it first', async () => {
  const n = (await entries()).length;
  await fsp.rename(dayFile(), dayFile() + '.bak');
  await fsp.mkdir(dayFile());
  await hub.audit({ kind: 'alarm', n: 1 }).catch(() => {});
  await fsp.rmdir(dayFile());
  await fsp.rename(dayFile() + '.bak', dayFile());
  await hub.audit({ kind: 'alarm', n: 2 });
  const all = await entries();
  assert.deepEqual(
    all.slice(n).map((e) => e.n),
    [1, 2],
  );
});

test('a failed state write is retried, so state.json catches up with what was written', async () => {
  const n = (await entries()).length;
  await fsp.rm(stateFile());
  await fsp.mkdir(stateFile()); // rename onto a directory fails
  deploy([base, page, gauge(95)], 'carla');
  const all = await entries();
  assert.equal(all.length, n + 1, 'the entry itself is written');
  assert.equal(all.at(-1).user.name, 'carla');

  await fsp.rmdir(stateFile());
  await hub.audit({ kind: 'alarm', n: 3 }); // any later write retries the state
  await settle();
  assert.equal((await state()).w1.node.max, 95);
  assert.equal((await entries()).length, n + 2, 'nothing logged twice');
});
