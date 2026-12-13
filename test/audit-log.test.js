'use strict';
// Audit log (#301, odd/tasks/audit-log.md S1-S5): who changed which widget, page or dashboard setting, with
// before/after, from Node-RED's own `flows.set` audit event (user, ip) and the `flows:started` that follows it.
// Exercised through a minimal fake of RED.log / RED.events, like versions-store.test.js.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const handlers = []; // what RED.log.addHandler received
const RED = {
  settings: { httpNodeRoot: '/', userDir: '', tessera: {} },
  events: new EventEmitter(),
  httpNode: { get() {}, use() {} },
  httpAdmin: { get() {}, post() {}, put() {}, delete() {} },
  auth: { needsPermission: () => (_req, _res, next) => next() },
  log: { warn() {}, error() {}, addHandler: (h) => handlers.push(h) },
  nodes: { registerType() {} },
};

let userDir;
let dir;
let hub;
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const DAY = 86400000;

// Node-RED's log.audit(msg, req): msg.user = req.user, msg.ip = req.ip, then every handler gets emit('log', msg).
const audit = (msg) => handlers.forEach((h) => h.emit('log', { level: 98, timestamp: Date.now(), ...msg }));
const deploy = (flows, { user, ip = '10.0.0.7' } = {}) => {
  audit({ event: 'flows.set', type: 'full', user, ip, path: '/flows' });
  RED.events.emit('flows:started', { config: { flows }, type: 'full', diff: {} });
};
const entries = async () => {
  await hub.audit.idle();
  const files = (await fsp.readdir(dir)).filter((f) => f.endsWith('.jsonl')).sort();
  const lines = [];
  for (const f of files)
    lines.push(
      ...(await fsp.readFile(path.join(dir, f), 'utf8'))
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l)),
    );
  return lines;
};

const base = { id: 'b1', type: 'tessera-base', name: 'Plant', path: 'tessera', x: 10, y: 20, z: 'tab' };
const page = { id: 'p1', type: 'tessera-page', base: 'b1', name: 'Line 1', x: 10, y: 60, z: 'tab' };
const gauge = { id: 'w1', type: 'tessera-gauge', page: 'p1', label: 'Temp', max: 100, x: 1, y: 2, z: 'tab', wires: [] };
const other = { id: 'f1', type: 'function', func: 'return msg', x: 5, y: 5, z: 'tab', wires: [] };

// The state left by the previous run: the gauge had max 80 then (changed while Node-RED was stopped).
// As the runtime writes it: without canvas keys (x, y, z, wires).
const cfg = ({ x, y, z, wires, ...n }) => n;
const OLD_STATE = {
  nodes: {
    b1: { dashboard: 'b1', node: cfg(base) },
    p1: { dashboard: 'b1', node: cfg(page) },
    w1: { dashboard: 'b1', node: cfg({ ...gauge, max: 80 }) },
  },
};

before(async () => {
  userDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'tessera-audit-'));
  dir = path.join(userDir, 'tessera-audit');
  RED.settings.userDir = userDir;
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, 'state.json'), JSON.stringify(OLD_STATE));
  // retention (365 days by default): a file older than that goes at start, a recent one and other files stay
  await fsp.writeFile(path.join(dir, `${day(Date.now() - 400 * DAY)}.jsonl`), '{"old":1}\n');
  await fsp.writeFile(path.join(dir, `${day(Date.now() - 10 * DAY)}.jsonl`), '{"recent":1}\n');
  await fsp.writeFile(path.join(dir, 'notes.txt'), 'kept');
  const init = require('../nodes/lib/hub');
  hub = init(RED).hub;
  init(RED); // a second node set loading must not add a second handler
});

after(async () => {
  await fsp.rm(userDir, { recursive: true, force: true });
});

test('S3/S5: retention removes day files older than 365 days at start, keeps the rest; one handler only', async () => {
  await hub.audit.idle();
  const names = (await fsp.readdir(dir)).sort();
  assert.ok(!names.includes(`${day(Date.now() - 400 * DAY)}.jsonl`), names.join());
  assert.ok(names.includes(`${day(Date.now() - 10 * DAY)}.jsonl`));
  assert.ok(names.includes('notes.txt'));
  assert.equal(handlers.length, 1);
});

test('D3: the first start logs what changed while Node-RED was stopped, with no user', async () => {
  RED.events.emit('flows:started', { config: { flows: [base, page, gauge, other] }, type: 'full', diff: {} });
  const e = (await entries()).at(-1);
  assert.equal(e.kind, 'config');
  assert.equal(e.source, 'start');
  assert.equal(e.user, null);
  assert.deepEqual(e.changes, [
    {
      dashboard: 'b1',
      id: 'w1',
      type: 'tessera-gauge',
      name: 'Temp',
      action: 'changed',
      before: { max: 80 },
      after: { max: 100 },
    },
  ]);
  assert.ok(!Number.isNaN(Date.parse(e.time)));
});

test('S1: a deploy logs the user, the ip and each changed node with only the keys that changed', async () => {
  const n = (await entries()).length;
  const gauge2 = { ...gauge, label: 'Temperature', x: 300 }; // x is canvas only: not a change
  const chart = { id: 'w2', type: 'tessera-chart', page: 'p1', label: 'Trend', wires: [], x: 1, y: 1, z: 'tab' };
  deploy([{ ...base, theme: 'dark' }, page, gauge2, chart, other], { user: { username: 'ana', permissions: '*' } });
  const all = await entries();
  assert.equal(all.length, n + 1);
  const e = all.at(-1);
  assert.deepEqual(
    { source: e.source, deploy: e.deploy, user: e.user, ip: e.ip },
    { source: 'deploy', deploy: 'full', user: { name: 'ana' }, ip: '10.0.0.7' },
  );
  assert.deepEqual(e.changes, [
    {
      dashboard: 'b1',
      id: 'b1',
      type: 'tessera-base',
      name: 'Plant',
      action: 'changed',
      before: { theme: null },
      after: { theme: 'dark' },
    },
    {
      dashboard: 'b1',
      id: 'w1',
      type: 'tessera-gauge',
      name: 'Temperature',
      action: 'changed',
      before: { label: 'Temp' },
      after: { label: 'Temperature' },
    },
    {
      dashboard: 'b1',
      id: 'w2',
      type: 'tessera-chart',
      name: 'Trend',
      action: 'added',
      before: null,
      after: { id: 'w2', type: 'tessera-chart', page: 'p1', label: 'Trend' },
    },
  ]);
});

test('S1: a removed widget keeps its last config as before; a deploy that changes nothing of Tessera logs nothing', async () => {
  const n = (await entries()).length;
  deploy([{ ...base, theme: 'dark' }, page, { ...gauge, label: 'Temperature' }, { ...other, func: 'return null' }]);
  const all = await entries();
  assert.equal(all.length, n + 1);
  const e = all.at(-1);
  assert.equal(e.user, null, 'no adminAuth: no user');
  assert.deepEqual(e.changes, [
    {
      dashboard: 'b1',
      id: 'w2',
      type: 'tessera-chart',
      name: 'Trend',
      action: 'removed',
      before: { id: 'w2', type: 'tessera-chart', page: 'p1', label: 'Trend' },
      after: null,
    },
  ]);
  deploy([{ ...base, theme: 'dark' }, page, { ...gauge, label: 'Temperature', x: 999 }, other]);
  assert.equal((await entries()).length, n + 1);
});

test('S2: secret-like keys and URL credentials are never written, in entries or in the state', async () => {
  const cam = {
    id: 'w3',
    type: 'tessera-camera',
    page: 'p1',
    url: 'rtsp://admin:hunter2@10.0.0.9/stream',
    apiKey: 'k-hunter2',
    password: 'hunter2',
    headers: { Authorization: 'Bearer hunter2' },
  };
  deploy([{ ...base, theme: 'dark' }, page, { ...gauge, label: 'Temperature' }, cam], { user: { username: 'ana' } });
  const e = (await entries()).at(-1);
  assert.deepEqual(e.changes[0].after, {
    id: 'w3',
    type: 'tessera-camera',
    page: 'p1',
    url: 'rtsp://[redacted]@10.0.0.9/stream',
    apiKey: '[redacted]',
    password: '[redacted]',
    headers: { Authorization: '[redacted]' },
  });
  for (const f of await fsp.readdir(dir))
    assert.ok(!(await fsp.readFile(path.join(dir, f), 'utf8')).includes('hunter2'), `${f} holds a secret`);
});

test("S3: entries go to today's UTC file, readable by the owner only; the store is only appended to", async () => {
  const file = path.join(dir, `${day(Date.now())}.jsonl`);
  const text = await fsp.readFile(file, 'utf8');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  deploy([{ ...base, theme: 'light' }, page, { ...gauge, label: 'Temperature' }], { user: { username: 'bo' } });
  await hub.audit.idle();
  const now = await fsp.readFile(file, 'utf8');
  assert.ok(now.startsWith(text), 'earlier lines are untouched');
});

test('#302 hook: hub.audit(entry) appends any entry with its time', async () => {
  await hub.audit({ kind: 'alarm', action: 'ack', user: { name: 'ana' } });
  const e = (await entries()).at(-1);
  assert.equal(e.kind, 'alarm');
  assert.ok(e.time);
});

// ---- T3 (verifier fixes): attribution of single-flow API changes, stale pending, secret changes, query tokens, days ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CUR = () => [{ ...base, theme: 'light' }, page, { ...gauge, label: 'Temperature' }];
const started = (flows) => RED.events.emit('flows:started', { config: { flows }, type: 'flows', diff: {} });
const stateFile = async () => JSON.parse(await fsp.readFile(path.join(dir, 'state.json'), 'utf8'));
const fields = (e) => ({ deploy: e.deploy, user: e.user, ip: e.ip });

test('S1/D7: two single-flow changes in quick succession keep their own authors', async () => {
  // Node-RED order: each flow.* audit just before its flows:started, the second one < 100 ms after the first
  audit({ event: 'flow.update', id: 'tab', user: { username: 'bo' }, ip: '10.0.0.5' });
  started([...CUR().slice(0, 2), { ...gauge, label: 'quick A' }]);
  audit({ event: 'flow.update', id: 'tab', user: { username: 'ana' }, ip: '10.0.0.6' });
  started([...CUR().slice(0, 2), { ...gauge, label: 'quick B' }]);
  const [a, b] = (await entries()).slice(-2);
  assert.deepEqual(
    [fields(a), a.changes[0].after.label],
    [{ deploy: 'flow.update', user: { name: 'bo' }, ip: '10.0.0.5' }, 'quick A'],
  );
  assert.deepEqual(
    [fields(b), b.changes[0].after.label],
    [{ deploy: 'flow.update', user: { name: 'ana' }, ip: '10.0.0.6' }, 'quick B'],
  );
});

test('D7: a flows.set older than 60 s is dropped: the next flows:started has no user', async () => {
  audit({ event: 'flows.set', type: 'full', user: { username: 'old' }, ip: '10.9.9.9' });
  const real = Date.now;
  Date.now = () => real() + 61000;
  try {
    started([...CUR().slice(0, 2), { ...gauge, label: 'expired' }]);
  } finally {
    Date.now = real;
  }
  assert.deepEqual(fields((await entries()).at(-1)), { deploy: null, user: null, ip: null });
});

test('S2/D7: changing only a secret is logged as [redacted] on both sides; no secret and no hash in a day file', async () => {
  const cam = (password, url) => ({ id: 'w3', type: 'tessera-camera', page: 'p1', password, url });
  const url = 'rtsp://admin:one@10.0.0.9/s';
  const go = (c) => deploy([...CUR(), c], { user: { username: 'ana' } });
  go(cam('hunter2', url));
  const n = (await entries()).length;
  go(cam('hunter2', url)); // same secret: nothing changed
  assert.equal((await entries()).length, n);
  go(cam('hunter3', url));
  let all = await entries();
  assert.equal(all.length, n + 1);
  assert.deepEqual(all.at(-1).changes[0].before, { password: '[redacted]' });
  assert.deepEqual(all.at(-1).changes[0].after, { password: '[redacted]' });
  go(cam('hunter3', 'rtsp://admin:two@10.0.0.9/s'));
  all = await entries();
  assert.equal(all.length, n + 2);
  assert.deepEqual(all.at(-1).changes[0].after, { url: 'rtsp://[redacted]@10.0.0.9/s' });
  assert.deepEqual(all.at(-1).changes[0].before, { url: 'rtsp://[redacted]@10.0.0.9/s' });
  const st = await stateFile();
  assert.match(st.salt, /^[0-9a-f]{64}$/);
  assert.match(st.nodes.w3.node.password, /^\[redacted:[0-9a-f]{16}\]$/);
  for (const f of (await fsp.readdir(dir)).filter((f) => f.endsWith('.jsonl'))) {
    const text = await fsp.readFile(path.join(dir, f), 'utf8');
    assert.ok(!/hunter|admin:|:one@|:two@|redacted:/.test(text), `${f} holds a secret or a hash`);
  }
  deploy(CUR()); // back to the base state for the next tests
});

test('D6: secret-like query parameters in URLs are redacted, the others stay', async () => {
  const cam = (u) => ({ id: 'w4', type: 'tessera-camera', page: 'p1', url: u });
  deploy([...CUR(), cam('http://h/x?token=abc123&q=1&api_key=zzz999&Password=pw1')]);
  let e = (await entries()).at(-1);
  assert.equal(e.changes[0].after.url, 'http://h/x?token=[redacted]&q=1&api_key=[redacted]&Password=[redacted]');
  const n = (await entries()).length;
  deploy([...CUR(), cam('http://h/x?token=def456&q=1&api_key=zzz999&Password=pw1')]);
  e = (await entries()).at(-1);
  assert.equal((await entries()).length, n + 1, 'a changed token is a change');
  assert.equal(e.changes[0].before.url, e.changes[0].after.url);
  for (const f of await fsp.readdir(dir)) {
    const text = await fsp.readFile(path.join(dir, f), 'utf8');
    assert.ok(!/abc123|def456|zzz999|pw1/.test(text), `${f} holds a secret`);
  }
});

test('e: an invalid tessera.audit.days warns once and keeps 365 days', async () => {
  const { init } = require('../nodes/lib/audit');
  for (const days of [0, 'abc', -5]) {
    const ud = await fsp.mkdtemp(path.join(os.tmpdir(), 'tessera-audit-days-'));
    try {
      const d = path.join(ud, 'tessera-audit');
      await fsp.mkdir(d);
      await fsp.writeFile(path.join(d, `${day(Date.now() - 400 * DAY)}.jsonl`), 'x\n');
      await fsp.writeFile(path.join(d, `${day(Date.now() - 100 * DAY)}.jsonl`), 'x\n');
      const warns = [];
      const log = { warn: (m) => warns.push(m), addHandler() {} };
      const a = init(
        { settings: { userDir: ud, tessera: { audit: { days } } }, events: new EventEmitter(), log },
        { collect: () => [], isWidgetType: () => false },
      );
      await a.idle();
      assert.equal(warns.length, 1, `${days}: ${warns.join()}`);
      assert.match(warns[0], /days/);
      assert.deepEqual(await fsp.readdir(d), [`${day(Date.now() - 100 * DAY)}.jsonl`]);
    } finally {
      await fsp.rm(ud, { recursive: true, force: true });
    }
  }
});

test('S1/D7: Node-RED logs flow.* BEFORE flows:started; a stale 409 flows.set is not blamed', async () => {
  audit({ event: 'flows.set', type: 'full', user: { username: 'stale' }, ip: '10.9.9.9', path: '/flows' }); // 409
  for (const event of ['flow.update', 'flow.add', 'flow.remove']) {
    audit({ event, id: 'tab', user: { username: 'cy' }, ip: '10.0.0.8' });
    started([...CUR().slice(0, 2), { ...gauge, label: event }]); // audit first, start right after (NR 4/5 order)
    await sleep(10);
    assert.deepEqual(fields((await entries()).at(-1)), { deploy: event, user: { name: 'cy' }, ip: '10.0.0.8' });
  }
});

test('S1/D7: a flow.* audit with error before a start is not its author', async () => {
  audit({ event: 'flow.update', id: 'x', error: 'not_found', user: { username: 'cy' }, ip: '10.0.0.8' });
  started([...CUR().slice(0, 2), { ...gauge, label: 'no-author' }]);
  await sleep(10);
  assert.deepEqual(fields((await entries()).at(-1)), { deploy: null, user: null, ip: null });
});

test('S1/D7: the api.error of a rejected POST /flows (409) drops its flows.set', async () => {
  audit({ event: 'flows.set', type: 'full', user: { username: 'stale' }, ip: '10.9.9.9', path: '/flows' });
  audit({ event: 'api.error', error: 'version_mismatch', user: { username: 'stale' }, ip: '10.9.9.9', path: '/flows' });
  started([...CUR().slice(0, 2), { ...gauge, label: 'after-409' }]);
  await sleep(10);
  assert.deepEqual(fields((await entries()).at(-1)), { deploy: null, user: null, ip: null });
});

test('S3: a huge tessera.audit.days (keep "for ever") keeps every file and entries are still written', async () => {
  const { init } = require('../nodes/lib/audit');
  const ud = await fsp.mkdtemp(path.join(os.tmpdir(), 'tessera-audit-days-'));
  try {
    const d = path.join(ud, 'tessera-audit');
    await fsp.mkdir(d);
    await fsp.writeFile(path.join(d, '2000-01-01.jsonl'), 'x\n');
    const warns = [];
    const log = { warn: (m) => warns.push(m), addHandler() {} };
    const a = init(
      { settings: { userDir: ud, tessera: { audit: { days: 999999999 } } }, events: new EventEmitter(), log },
      { collect: () => [], isWidgetType: () => false },
    );
    await a({ kind: 'alarm' });
    await a.idle();
    assert.deepEqual(warns, []);
    assert.deepEqual((await fsp.readdir(d)).sort(), ['2000-01-01.jsonl', `${day(Date.now())}.jsonl`]);
  } finally {
    await fsp.rm(ud, { recursive: true, force: true });
  }
});
