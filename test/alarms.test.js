'use strict';
// Alarm list (#33): life cycle on the server (nodes/data.js) and the
// display helpers in the browser (ui/src/lib/alarms.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { applyAlarms, ackAlarms } = require('../nodes/data.js').alarms;
const EMPTY = { active: [], history: [] };
const ids = (list) => list.map((a) => a.id);

test('raise, update, clear and acknowledge (ISA-18.2 life cycle)', () => {
  let s = applyAlarms(
    EMPTY,
    [
      { id: 'P1', severity: 'critical', text: 'Pump overload', time: 1000 },
      { id: 'T1', text: 'High temp' },
      { id: '' },
      'junk',
      null,
    ],
    { now: 5000 },
  );
  assert.deepEqual(ids(s.active), ['P1', 'T1']);
  assert.equal(s.active[1].severity, 'major', 'default severity');
  assert.equal(s.active[1].time, 5000, 'default time: now');

  // update while active: text and severity change, time and ack stay
  s = ackAlarms(s, 'T1', { now: 6000 }).state;
  s = applyAlarms(s, { id: 'T1', text: 'Very high temp', severity: 'critical' }, { now: 7000 });
  assert.deepEqual(
    [s.active[1].text, s.active[1].severity, s.active[1].time, s.active[1].ack],
    ['Very high temp', 'critical', 5000, true],
  );

  // cleared before ack: stays in the list until acknowledged
  s = applyAlarms(s, { id: 'P1', active: false }, { now: 8000 });
  assert.deepEqual([s.active[0].cleared, s.active[0].clearTime, s.history.length], [true, 8000, 0]);
  s = applyAlarms(s, { id: 'P1', ack: true }, { now: 9000 });
  assert.deepEqual(ids(s.active), ['T1']);
  assert.deepEqual([s.history[0].id, s.history[0].ackTime], ['P1', 9000]);

  // acked, then cleared: straight to history
  s = applyAlarms(s, { id: 'T1', active: false }, { now: 10000 });
  assert.deepEqual([ids(s.active), ids(s.history)], [[], ['T1', 'P1']]);
});

test('raising a cleared alarm again is a new occurrence', () => {
  let s = applyAlarms(EMPTY, { id: 'V1', text: 'Valve', time: 1 }, { now: 1 });
  s = applyAlarms(s, { id: 'V1', active: false }, { now: 2 });
  s = applyAlarms(s, { id: 'V1', text: 'Valve again' }, { now: 3 });
  assert.equal(s.active.length, 1);
  assert.deepEqual(
    [s.active[0].text, s.active[0].time, s.active[0].cleared, s.active[0].ack],
    ['Valve again', 3, false, false],
  );
});

test('ack all, history length, and nothing to do for unknown ids', () => {
  let s = applyAlarms(EMPTY, [{ id: 'A' }, { id: 'B' }, { id: 'C' }], { now: 1 });
  s = applyAlarms(
    s,
    [
      { id: 'A', active: false },
      { id: 'B', active: false },
      { id: 'nope', active: false },
    ],
    { now: 2 },
  );
  const r = ackAlarms(s, '*', { maxHistory: 1, now: 3 });
  assert.deepEqual(ids(r.acked), ['A', 'B', 'C']);
  assert.deepEqual([ids(r.state.active), ids(r.state.history)], [['C'], ['B']], 'history keeps the newest');
  assert.equal(ackAlarms(r.state, 'C', { now: 4 }).acked.length, 0, 'already acknowledged');
  assert.equal(ackAlarms(r.state, 'nope').acked.length, 0, 'unknown id');
});

test('browser helpers: order, counts, times', async () => {
  const { sortAlarms, counts, duration, alarmTime } = await import('../ui/src/lib/alarms.js');
  const list = [
    { id: 'a', severity: 'minor', time: 3, ack: false },
    { id: 'b', severity: 'critical', time: 1, ack: false },
    { id: 'c', severity: 'critical', time: 2, ack: true },
    { id: 'd', severity: 'info', time: 4, ack: false, cleared: true },
  ];
  assert.deepEqual(ids(sortAlarms(list, 'severity')), ['b', 'a', 'd', 'c'], 'unacked first, then severity');
  assert.deepEqual(ids(sortAlarms(list, 'time')), ['d', 'a', 'b', 'c']);
  assert.deepEqual(counts(list), { critical: 2, major: 0, minor: 1, info: 0 });
  assert.deepEqual(
    [duration(45000), duration(12 * 60000), duration(185 * 60000), duration(52 * 3600000)],
    ['45 s', '12 min', '3 h 5 min', '2 d 4 h'],
  );
  const t = new Date(2026, 10, 29, 14, 3, 22).getTime();
  assert.equal(alarmTime(t, t + 1000), '14:03:22');
  assert.equal(alarmTime(t, t + 86400000 * 2), '29 Nov 14:03');
});
