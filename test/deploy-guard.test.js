'use strict';
// HMI-16: the editor bridge refuses to deploy while Node-RED's own Deploy would stop with its "not properly
// configured" modal (the builder window never sees that modal), and reports a deploy only when Node-RED confirms it.
// The `// deploy:guard` block of nodes/tessera.html runs here over a fake RED.
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'nodes/tessera.html'), 'utf8');
const src = html.match(/\/\/ deploy:guard\n([\s\S]*?)\/\/ \/deploy:guard/);
assert.ok(src, 'nodes/tessera.html has a `// deploy:guard` block');

function guard({ nodes = [], configs = [], tabs = {} } = {}) {
  const bus = new EventEmitter();
  const log = { deploys: 0, validated: [] };
  const RED = {
    nodes: {
      eachNode: (f) => nodes.forEach(f),
      eachConfig: (f) => configs.forEach(f),
      workspace: (id) => tabs[id],
    },
    editor: {
      validateNode: (n) => {
        log.validated.push(n.id);
        n.valid = true;
      },
    },
    utils: { getNodeLabel: (n, dflt) => n.title || n.name || dflt },
    events: { on: (e, f) => bus.on(e, f), off: (e, f) => bus.off(e, f) },
    actions: { invoke: () => log.deploys++ },
  };
  const api = new Function('RED', `${src[1]}\nreturn { invalidNodes, deployGuarded };`)(RED);
  return { ...api, bus, log };
}

test('invalid nodes are what Node-RED save() warns about: valid false, not disabled; unknown types always', () => {
  const g = guard({
    configs: [
      { id: 'c1', type: 'tessera-page', title: 'Overview', valid: false },
      { id: 'c2', type: 'tessera-page', title: 'Fine', valid: true },
      { id: 'c3', type: 'tessera-page', title: 'Off', valid: false, d: true },
      { id: 'c4', type: 'tessera-page', title: 'Not validated yet' }, // validated first, like save()
    ],
    nodes: [
      { id: 'n1', type: 'tessera-gauge', z: 't1', name: 'Level', valid: false },
      { id: 'n2', type: 'tessera-gauge', z: 't2', name: 'In a disabled flow', valid: false },
      { id: 'n3', type: 'unknown', name: 'some-missing-node', valid: true, d: true },
      { id: 'n4', type: 'debug', z: 't1', valid: true },
    ],
    tabs: { t1: { disabled: false }, t2: { disabled: true } },
  });
  assert.deepEqual(g.invalidNodes(), [
    { id: 'c1', type: 'tessera-page', label: 'Overview' },
    { id: 'n1', type: 'tessera-gauge', label: 'Level' },
    { id: 'n3', type: 'unknown', label: 'some-missing-node' },
  ]);
  assert.deepEqual(g.log.validated, ['c4'], 'only a config node without a verdict is validated');
});

test('blocked: nothing is deployed and the list is bounded with the total', () => {
  const configs = Array.from({ length: 8 }, (_, i) => ({
    id: `c${i}`,
    type: 'tessera-page',
    title: `P${i}`,
    valid: false,
  }));
  const g = guard({ configs });
  const res = g.deployGuarded(() => assert.fail('no deploy result for a blocked deploy'));
  assert.equal(res.deploying, undefined);
  assert.equal(res.blocked.length, 5);
  assert.equal(res.blockedTotal, 8);
  assert.equal(g.log.deploys, 0);
});

test('a valid workspace deploys, and the result is sent only when Node-RED emits deploy', () => {
  const g = guard({ nodes: [{ id: 'n', type: 'debug', valid: true }] });
  const results = [];
  const res = g.deployGuarded((r) => results.push(r));
  assert.deepEqual(res, { deploying: true });
  assert.equal(g.log.deploys, 1);
  assert.deepEqual(results, [], 'invoking the action is not a deploy');
  g.bus.emit('deploy');
  g.bus.emit('deploy');
  assert.deepEqual(results, [{ ok: true }], 'reported once');
});

test('a deploy Node-RED never confirms is reported after the wait, and a late deploy is not reported twice', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const g = guard();
    const results = [];
    g.deployGuarded((r) => results.push(r));
    mock.timers.tick(14_999);
    assert.deepEqual(results, []);
    mock.timers.tick(1);
    assert.equal(results.length, 1);
    assert.equal(results[0].ok, false);
    assert.match(results[0].reason, /did not confirm/);
    g.bus.emit('deploy');
    assert.equal(results.length, 1);
  } finally {
    mock.timers.reset();
  }
});
