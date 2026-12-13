'use strict';
// Audit log (#301, S5): `tessera: { audit: { enabled: false } }` turns it off: no handler, no folder, no file, and
// hub.audit(entry) is a no-op. Its own file: the hub is a singleton per process.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-audit-off-'));
const handlers = [];
const RED = {
  settings: { httpNodeRoot: '/', userDir, tessera: { audit: { enabled: false } } },
  events: new EventEmitter(),
  httpNode: { get() {}, use() {} },
  httpAdmin: { get() {}, post() {}, put() {}, delete() {} },
  auth: { needsPermission: () => (_req, _res, next) => next() },
  log: { warn() {}, error() {}, addHandler: (h) => handlers.push(h) },
  nodes: { registerType() {} },
};

after(() => fs.rmSync(userDir, { recursive: true, force: true }));

test('enabled: false writes nothing, on deploys or through hub.audit', async () => {
  const { hub } = require('../nodes/lib/hub')(RED);
  RED.events.emit('flows:started', {
    config: {
      flows: [
        { id: 'b1', type: 'tessera-base' },
        { id: 'p1', type: 'tessera-page', base: 'b1' },
      ],
    },
  });
  await hub.audit({ kind: 'alarm' });
  await hub.audit.idle();
  await new Promise((r) => setTimeout(r, 50)); // the version store writes too: let it finish
  assert.equal(handlers.length, 0);
  assert.ok(!fs.existsSync(path.join(userDir, 'tessera-audit')));
});
