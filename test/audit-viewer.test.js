'use strict';
// Audit log viewer (#303, odd/tasks/audit-viewer.md S1-S3, D1-D2): GET /tessera/audit filters the day files and
// exports them as CSV, only for editor users who may deploy. Over a fake RED.httpAdmin, like versions-store.test.js.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const routes = [];
const RED = {
  settings: { httpNodeRoot: '/', userDir: '', tessera: {} },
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
  log: { warn() {}, error() {}, addHandler() {} },
  nodes: { registerType() {} },
};
for (const m of ['get', 'post', 'put', 'delete'])
  RED.httpAdmin[m] = (p, ...handlers) => routes.push({ method: m.toUpperCase(), path: p, handlers });

let userDir;
let hub;
const route = () => routes.find((r) => r.method === 'GET' && r.path === '/tessera/audit');

async function get(query = {}) {
  const res = {
    statusCode: 200,
    headers: {},
    status(c) {
      this.statusCode = c;
      return this;
    },
    set(k, v) {
      if (typeof k === 'object') Object.assign(this.headers, k);
      else this.headers[k] = v;
      return this;
    },
    json(o) {
      this.body = o;
      return this;
    },
    send(s) {
      this.text = s;
      return this;
    },
  };
  for (const h of route().handlers) {
    if (h.length >= 3) await new Promise((resolve) => h({ query }, res, resolve));
    else await h({ query }, res);
  }
  return res;
}

const CONFIG = {
  time: '2026-12-10T09:00:00.000Z',
  kind: 'config',
  source: 'deploy',
  deploy: 'full',
  user: { name: 'Ana' },
  ip: '10.0.0.7',
  changes: [
    {
      dashboard: 'b1',
      id: 'w1',
      type: 'tessera-gauge',
      name: 'Temp',
      action: 'changed',
      before: { max: 80 },
      after: { max: 100 },
    },
    {
      dashboard: 'b1',
      id: 'w2',
      type: 'tessera-text',
      name: '=HYPERLINK("http://x")',
      action: 'added',
      before: null,
      after: { id: 'w2', page: 'p2', label: '=HYPERLINK("http://x")' },
    },
  ],
};
const START = {
  time: '2026-12-11T06:00:00.000Z',
  kind: 'config',
  source: 'start',
  deploy: null,
  user: null,
  ip: null,
  changes: [
    {
      dashboard: 'b1',
      id: 'p2',
      type: 'tessera-page',
      name: 'Line 2',
      action: 'removed',
      before: { id: 'p2' },
      after: null,
    },
  ],
};
const ALARM = {
  time: '2026-12-12T08:12:40.115Z',
  kind: 'alarm',
  action: 'shelved',
  node: 'r1',
  alarm: 'Tank/Level:>90',
  text: 'Tank high',
  user: { name: 'bob' },
  reason: 'sensor drift',
  until: Date.parse('2026-12-12T09:12:40.115Z'),
};

before(async () => {
  userDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'tessera-audit-viewer-'));
  RED.settings.userDir = userDir;
  const dir = path.join(userDir, 'tessera-audit');
  await fsp.mkdir(dir, { recursive: true });
  const line = (e) => JSON.stringify(e) + '\n';
  await fsp.writeFile(path.join(dir, '2026-12-10.jsonl'), line(CONFIG) + 'not json\n');
  await fsp.writeFile(path.join(dir, '2026-12-11.jsonl'), line(START));
  await fsp.writeFile(path.join(dir, '2026-12-12.jsonl'), line(ALARM));
  hub = require('../nodes/lib/hub')(RED).hub;
});

after(async () => {
  await fsp.rm(userDir, { recursive: true, force: true });
});

const ids = (res) => res.body.rows.map((r) => `${r.time.slice(8, 10)}:${r.node}`);

test('S3: the viewer route needs flows.write, the permission to deploy', () => {
  assert.equal(route().handlers[0].permission, 'flows.write');
});

test('S1/D2: no filter → one row per change or alarm action, newest first; a malformed line is skipped', async () => {
  const res = await get({ to: '2026-12-12' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.enabled, true);
  assert.equal(res.body.truncated, false);
  assert.deepEqual(ids(res), ['12:r1', '11:p2', '10:w1', '10:w2']);
  assert.deepEqual(res.body.rows[2], {
    time: CONFIG.time,
    kind: 'config',
    action: 'changed',
    user: 'Ana',
    ip: '10.0.0.7',
    source: 'deploy',
    deploy: 'full',
    dashboard: 'b1',
    node: 'w1',
    type: 'tessera-gauge',
    name: 'Temp',
    alarm: null,
    before: { max: 80 },
    after: { max: 100 },
    reason: null,
    until: null,
  });
  assert.deepEqual(res.body.rows[0], {
    time: ALARM.time,
    kind: 'alarm',
    action: 'shelved',
    user: 'bob',
    ip: null,
    source: null,
    deploy: null,
    dashboard: null,
    node: 'r1',
    type: null,
    name: 'Tank high',
    alarm: 'Tank/Level:>90',
    before: null,
    after: null,
    reason: 'sensor drift',
    until: '2026-12-12T09:12:40.115Z',
  });
});

test('S1: filters by user (case-insensitive, "-" = no user), kind, date and page/widget', async () => {
  const all = { to: '2026-12-12' };
  assert.deepEqual(ids(await get({ ...all, user: 'ana' })), ['10:w1', '10:w2']);
  assert.deepEqual(ids(await get({ ...all, user: '-' })), ['11:p2']);
  assert.deepEqual(ids(await get({ ...all, kind: 'alarm' })), ['12:r1']);
  assert.deepEqual(ids(await get({ ...all, kind: 'config' })), ['11:p2', '10:w1', '10:w2']);
  assert.deepEqual(ids(await get({ from: '2026-12-11', to: '2026-12-11' })), ['11:p2']);
  assert.deepEqual(ids(await get({ from: '2026-12-11', to: '2026-12-12' })), ['12:r1', '11:p2']);
  // a page id finds the page and the widgets placed on it; a name or an alarm text finds its row
  assert.deepEqual(ids(await get({ ...all, target: 'p2' })), ['11:p2', '10:w2']);
  assert.deepEqual(ids(await get({ ...all, target: 'temp' })), ['10:w1']);
  assert.deepEqual(ids(await get({ ...all, target: 'TANK' })), ['12:r1']);
  assert.deepEqual(ids(await get({ ...all, user: 'ana', target: 'w2' })), ['10:w2']);
});

test('D1: invalid filters are a 400 with the reason', async () => {
  for (const [q, msg] of [
    [{ from: '12/10/2026' }, /from must be a date YYYY-MM-DD/],
    [{ to: '2026-13-40' }, /to must be a date YYYY-MM-DD/],
    [{ from: '2026-12-12', to: '2026-12-10' }, /from is after to/],
    [{ kind: 'deploy' }, /kind must be config or alarm/],
    [{ format: 'xml' }, /format must be json or csv/],
    [{ user: 'x'.repeat(201) }, /user is too long/],
    [{ target: ['a', 'b'] }, /target must be a string/],
  ]) {
    const res = await get(q);
    assert.equal(res.statusCode, 400, JSON.stringify(q));
    assert.match(res.body.error, msg);
  }
});

test('S2/D2: format=csv → a download with BOM, header row, JSON before/after and formula cells neutralised', async () => {
  const res = await get({ from: '2026-12-10', to: '2026-12-12', format: 'csv' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Content-Type'], 'text/csv; charset=utf-8');
  assert.equal(res.headers['Content-Disposition'], 'attachment; filename="tessera-audit-2026-12-10-2026-12-12.csv"');
  assert.ok(res.text.startsWith('﻿'));
  const lines = res.text.slice(1).split('\r\n');
  assert.equal(
    lines[0],
    'time,kind,action,user,ip,source,deploy,dashboard,node,type,name,alarm,before,after,reason,until',
  );
  assert.equal(lines.length, 5);
  assert.equal(
    lines[3],
    '2026-12-10T09:00:00.000Z,config,changed,Ana,10.0.0.7,deploy,full,b1,w1,tessera-gauge,Temp,,"{""max"":80}","{""max"":100}",,',
  );
  // a name starting with = is text in a spreadsheet, not a formula
  assert.ok(lines[4].includes(',"\'=HYPERLINK(""http://x"")",'), lines[4]);
});

test('D1: an entry still being written is listed; the JSON answer is capped at 500 rows', async () => {
  const today = new Date().toISOString().slice(0, 10);
  await Promise.all(
    Array.from({ length: 501 }, (_, i) =>
      hub.audit({ kind: 'alarm', action: 'acknowledged', node: 'r9', alarm: `a${i}`, text: 'x', user: null }),
    ),
  );
  hub.audit({ kind: 'alarm', action: 'acknowledged', node: 'last', alarm: 'z', text: 'x', user: null });
  const res = await get({ from: today, to: today });
  assert.equal(res.body.rows.length, 500);
  assert.equal(res.body.truncated, true);
  assert.equal(res.body.rows[0].node, 'last');
  const csv = await get({ from: today, to: today, format: 'csv' });
  assert.equal(csv.text.split('\r\n').length, 503); // header + every row, no cap at 500
});

test('S3: with the audit log off the route is still behind flows.write; it lists nothing, the CSV is the header', async () => {
  const reg = [];
  const off = {
    ...RED,
    settings: { ...RED.settings, tessera: { audit: { enabled: false } } },
    events: new EventEmitter(),
    httpAdmin: { get: (p, ...handlers) => reg.push({ method: 'GET', path: p, handlers }) },
  };
  require('../nodes/lib/audit').init(off, { collect: () => [], isWidgetType: () => true });
  routes.unshift(...reg); // get() takes the first /tessera/audit route
  try {
    assert.equal(route().handlers[0].permission, 'flows.write');
    assert.deepEqual((await get({ to: '2026-12-12' })).body, { enabled: false, rows: [], truncated: false });
    const csv = await get({ format: 'csv' });
    assert.equal(
      csv.text,
      '﻿time,kind,action,user,ip,source,deploy,dashboard,node,type,name,alarm,before,after,reason,until',
    );
  } finally {
    routes.splice(0, reg.length);
  }
});

test('S1: a page id finds a widget edit that did not move it, by the page it is on now; a cut CSV says so', async () => {
  const flows = [
    { id: 'b1', type: 'tessera-base', name: 'Plant' },
    { id: 'p2', type: 'tessera-page', base: 'b1', name: 'Line 2' },
    { id: 'w1', type: 'tessera-gauge', page: 'p2', label: 'Temp', max: 100 },
  ];
  RED.events.emit('flows:started', { config: { flows }, type: 'full', diff: {} });
  assert.deepEqual(ids(await get({ to: '2026-12-12', target: 'p2' })), ['11:p2', '10:w1', '10:w2']);
  assert.equal((await get({ to: '2026-12-12', format: 'csv' })).headers['X-Tessera-Truncated'], 'false');
});
