'use strict';
// tessera-schedule node (#295): what it sends, its tag and its status, across boundaries, restarts and DST, through
// its outputs and the hub's tag table, with mock timers. Spec: odd/tasks/schedule.md.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');

const types = {};
const events = new EventEmitter(); // Node-RED's RED.events: 'flows:started' once every node of the flow exists
let server;
let hub;
let seq = 0;
function fakeRED() {
  return {
    settings: { httpNodeRoot: '/' },
    server,
    httpNode: { use() {}, get() {} },
    httpAdmin: { get() {}, post() {} },
    auth: { needsPermission: () => (_q, _s, n) => n() },
    log: { warn() {} },
    util: { cloneMessage: (m) => structuredClone(m) },
    events,
    nodes: {
      registerType: (name, ctor) => (types[name] = ctor),
      getNode: () => undefined,
      createNode(node, config) {
        EventEmitter.call(node);
        for (const k of ['on', 'emit', 'once', 'removeAllListeners', 'listeners']) node[k] = EventEmitter.prototype[k];
        node.id = config.id;
        node.sent = [];
        node.send = (m) => node.sent.push(m);
        node.status = (s) => (node.lastStatus = s);
        node.warnings = [];
        node.warn = (w) => node.warnings.push(String(w));
      },
    },
  };
}

before(async () => {
  server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
});
after(() => new Promise((r) => server.close(r)));

const WEEK = ['mon', 'tue', 'wed', 'thu', 'fri'];
const SHIFTS = [
  { name: 'Morning', days: WEEK, start: '06:00', end: '14:00' },
  { name: 'Afternoon', days: WEEK, start: '14:00', end: '22:00' },
  { name: 'Night', days: WEEK, start: '22:00', end: '06:00' },
];
const H = 3600000;
const make = (config) => {
  const n = new types['tessera-schedule']({ id: `sch${++seq}`, tz: 'Europe/Madrid', ...config });
  events.emit('flows:started');
  return n;
};
const close = (node, removed = false) => new Promise((r) => node.emit('close', removed, r));
const payloads = (node) => node.sent.map((m) => m.payload);
const mocked = async (local, fn) => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(local).getTime() });
  try {
    await fn();
  } finally {
    mock.timers.reset();
  }
};

test('S3/S4/D1/D2: on start it sends the current slot with its real from, sets the tag and the status', () =>
  mocked('2026-12-14T10:00:00+01:00', async () => {
    const n = make({ slots: SHIFTS, tag: 'Plant/Shift' });
    assert.deepEqual(n.sent, [
      {
        topic: 'Morning',
        payload: {
          event: 'start',
          slot: 'Morning',
          from: '2026-12-14T06:00:00+01:00',
          to: '2026-12-14T14:00:00+01:00',
        },
      },
    ]);
    assert.equal(hub.tags.get('Plant/Shift').value, 'Morning');
    assert.equal(hub.tags.get('Plant/Shift').quality, 'good');
    assert.deepEqual(n.lastStatus, { fill: 'green', shape: 'dot', text: 'Morning' });
    await close(n);
  }));

test('S3/D1: at a boundary it sends end of the old slot, then start of the new one, and nothing in between', () =>
  mocked('2026-12-14T10:00:00+01:00', async () => {
    const n = make({ slots: SHIFTS, tag: 'Plant/Shift' });
    n.sent.length = 0;
    mock.timers.tick(4 * H - 1);
    assert.deepEqual(n.sent, []);
    mock.timers.tick(2);
    assert.deepEqual(n.sent, [
      {
        topic: 'Morning',
        payload: { event: 'end', slot: 'Morning', from: '2026-12-14T06:00:00+01:00', to: '2026-12-14T14:00:00+01:00' },
      },
      {
        topic: 'Afternoon',
        payload: {
          event: 'start',
          slot: 'Afternoon',
          from: '2026-12-14T14:00:00+01:00',
          to: '2026-12-14T22:00:00+01:00',
        },
      },
    ]);
    assert.equal(hub.tags.get('Plant/Shift').value, 'Afternoon');
    await close(n);
  }));

test('D1/D2: going off shift sends only end; the tag is null; the next slot sends start', () =>
  mocked('2026-12-19T05:00:00+01:00', async () => {
    const n = make({ slots: SHIFTS, tag: 'Plant/Off' });
    n.sent.length = 0;
    mock.timers.tick(H + 1); // Saturday 06:00: Friday's night ends, nothing starts until Monday
    assert.deepEqual(
      payloads(n).map((p) => [p.event, p.slot, p.to]),
      [['end', 'Night', '2026-12-19T06:00:00+01:00']],
    );
    assert.equal(hub.tags.get('Plant/Off').value, null);
    assert.deepEqual(n.lastStatus, { fill: 'grey', shape: 'ring', text: 'no slot' });
    mock.timers.tick(48 * H);
    assert.deepEqual(
      payloads(n).map((p) => [p.event, p.slot, p.from]),
      [
        ['end', 'Night', '2026-12-18T22:00:00+01:00'],
        ['start', 'Morning', '2026-12-21T06:00:00+01:00'],
      ],
    );
    await close(n);
  }));

test('D2: started off shift it sends nothing and the tag is null', () =>
  mocked('2026-12-19T10:00:00+01:00', async () => {
    const n = make({ slots: SHIFTS, tag: 'Plant/Idle' });
    assert.deepEqual(n.sent, []);
    assert.equal(hub.tags.get('Plant/Idle').value, null);
    await close(n);
  }));

test('S2/D3: a planned stop ends the shift and starts the stop; the shift starts again after it', () =>
  mocked('2026-12-16T09:00:00+01:00', async () => {
    const n = make({
      slots: SHIFTS,
      exceptions: [{ from: '2026-12-16', start: '10:00', end: '12:00', name: 'Planned stop' }],
    });
    for (let i = 0; i < 3; i++) mock.timers.tick(H + 1); // one boundary per tick
    assert.deepEqual(
      payloads(n).map((p) => [p.event, p.slot, p.from, p.to]),
      [
        ['start', 'Morning', '2026-12-16T06:00:00+01:00', '2026-12-16T10:00:00+01:00'],
        ['end', 'Morning', '2026-12-16T06:00:00+01:00', '2026-12-16T10:00:00+01:00'],
        ['start', 'Planned stop', '2026-12-16T10:00:00+01:00', '2026-12-16T12:00:00+01:00'],
        ['end', 'Planned stop', '2026-12-16T10:00:00+01:00', '2026-12-16T12:00:00+01:00'],
        ['start', 'Morning', '2026-12-16T12:00:00+01:00', '2026-12-16T14:00:00+01:00'],
      ],
    );
    await close(n);
  }));

test('S4: across the spring change the night ends at 06:00 local, 6 real hours after 23:00', () =>
  mocked('2027-03-27T23:00:00+01:00', async () => {
    const n = make({ slots: [{ name: 'Night', days: ['sat'], start: '22:00', end: '06:00' }] });
    n.sent.length = 0;
    mock.timers.tick(6 * H - 1);
    assert.deepEqual(n.sent, []);
    mock.timers.tick(2);
    assert.deepEqual(payloads(n), [
      { event: 'end', slot: 'Night', from: '2027-03-27T22:00:00+01:00', to: '2027-03-28T06:00:00+02:00' },
    ]);
    await close(n);
  }));

test('S4: a restart in the middle of a slot sends it again with the same from', () =>
  mocked('2026-12-14T10:00:00+01:00', async () => {
    const config = { id: 'schRestart', slots: SHIFTS };
    const a = make(config);
    await close(a);
    mock.timers.tick(H);
    const b = make(config);
    assert.deepEqual(payloads(b), [
      { event: 'start', slot: 'Morning', from: '2026-12-14T06:00:00+01:00', to: '2026-12-14T14:00:00+01:00' },
    ]);
    mock.timers.tick(8 * H);
    assert.deepEqual(payloads(a).length, 1); // the closed one stopped its timer
    await close(b);
  }));

test('D6: a removed node leaves its tag stale; a redeploy does not', () =>
  mocked('2026-12-14T10:00:00+01:00', async () => {
    const a = make({ slots: SHIFTS, tag: 'Plant/Gone' });
    await close(a, false);
    assert.equal(hub.tags.get('Plant/Gone').stale, false);
    const b = make({ slots: SHIFTS, tag: 'Plant/Gone' });
    await close(b, true);
    assert.equal(hub.tags.get('Plant/Gone').stale, true);
    assert.equal(hub.tags.get('Plant/Gone').value, 'Morning');
  }));

test('D4: an unknown time zone sends nothing, sets no tag and says so', () =>
  mocked('2026-12-14T10:00:00+01:00', async () => {
    const n = make({ slots: SHIFTS, tag: 'Plant/BadZone', tz: 'Mars/Olympus' });
    assert.deepEqual(n.sent, []);
    assert.equal(hub.tags.has('Plant/BadZone'), false);
    assert.deepEqual(n.lastStatus, { fill: 'red', shape: 'ring', text: 'unknown time zone Mars/Olympus' });
    assert.deepEqual(n.warnings, ['[tessera] schedule: unknown time zone "Mars/Olympus"']);
    await close(n);
  }));

test('S4: the start sent on deploy waits for the flow to start (the nodes wired to it exist by then)', () =>
  mocked('2026-12-14T10:00:00+01:00', async () => {
    const others = events.listenerCount('flows:started'); // the hub's own
    const n = new types['tessera-schedule']({
      id: `sch${++seq}`,
      tz: 'Europe/Madrid',
      slots: SHIFTS,
      tag: 'Plant/Early',
    });
    assert.deepEqual(n.sent, []);
    assert.equal(hub.tags.get('Plant/Early').value, 'Morning'); // the tag does not wait
    events.emit('flows:started');
    assert.deepEqual(
      payloads(n).map((p) => [p.event, p.slot]),
      [['start', 'Morning']],
    );
    events.emit('flows:started'); // a later deploy of other flows sends nothing again
    assert.equal(n.sent.length, 1);
    await close(n);
    assert.equal(events.listenerCount('flows:started'), others);
  }));

test('D3: invalid entries are warned about, the valid ones still run', () =>
  mocked('2026-12-14T10:00:00+01:00', async () => {
    const n = make({ slots: [...SHIFTS, { name: 'Lunch', days: WEEK, start: '13:00', end: '14:30' }] });
    assert.deepEqual(n.warnings, [
      '[tessera] schedule: slot "Lunch" overlaps "Morning"',
      '[tessera] schedule: slot "Lunch" overlaps "Afternoon"',
    ]);
    assert.equal(payloads(n)[0].slot, 'Morning');
    await close(n);
  }));
