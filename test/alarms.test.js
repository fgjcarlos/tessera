'use strict';
// Alarm list (#33): life cycle on the server (nodes/data.js) and the
// display helpers in the browser (ui/src/lib/alarms.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { applyAlarms, ackAlarms, shelveAlarm, unshelveAlarm, escalateAlarm } = require('../nodes/data.js').alarms;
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
  // #259: the cleared, unacknowledged first occurrence is kept in history, not dropped
  assert.deepEqual(
    s.history.map((a) => [a.id, a.text, a.time, a.cleared, a.clearTime, a.ack]),
    [['V1', 'Valve', 1, true, 2, false]],
  );
});

test('raising again an alarm that is still active only updates it: no new occurrence, history unchanged (#259)', () => {
  let s = applyAlarms(EMPTY, { id: 'V1', text: 'Valve', time: 1 }, { now: 1 });
  s = applyAlarms(s, { id: 'V1', text: 'Valve still' }, { now: 3 });
  assert.deepEqual(
    s.active.map((a) => [a.text, a.time]),
    [['Valve still', 1]],
  );
  assert.deepEqual(s.history, []);
});

test('the re-raise into history respects maxHistory (#259)', () => {
  let s = applyAlarms(EMPTY, { id: 'V1', text: 'Valve' }, { now: 1, maxHistory: 1 });
  s = applyAlarms(s, { id: 'V1', active: false }, { now: 2, maxHistory: 1 });
  s = applyAlarms(s, { id: 'V1', text: 'again' }, { now: 3, maxHistory: 1 });
  s = applyAlarms(s, { id: 'V1', active: false }, { now: 4, maxHistory: 1 });
  s = applyAlarms(s, { id: 'V1', text: 'third' }, { now: 5, maxHistory: 1 });
  assert.deepEqual(
    s.history.map((a) => a.text),
    ['again'],
  );
  assert.deepEqual(
    s.active.map((a) => a.text),
    ['third'],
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

test('CSV export (#252): fixed columns, ISO UTC times, true/false text, the list as shown', async () => {
  const { alarmsCsv } = await import('../ui/src/lib/alarms-csv.js');
  const { sortAlarms } = await import('../ui/src/lib/alarms.js');
  const t = Date.UTC(2026, 11, 9, 14, 3, 22, 500);
  const unacked = { id: 'P1', severity: 'critical', text: 'Pump, "A" overload', time: t, ack: false, ackTime: null };
  const acked = { id: 'T1', severity: 'minor', text: 'High temp', time: t - 60000, ack: true, ackTime: t + 1000 };
  const cleared = { ...acked, id: 'V1', cleared: true, clearTime: t + 2000 };
  const out = alarmsCsv(sortAlarms([acked, unacked], 'severity'));
  // #329: the first 8 columns keep their place; the new ones are at the end
  assert.deepEqual(out.columns.slice(0, 8), [
    'time',
    'severity',
    'id',
    'text',
    'ack',
    'ackTime',
    'cleared',
    'clearTime',
  ]);
  assert.deepEqual(
    out.rows.map((r) => r.slice(0, 8)),
    [
      ['2026-12-09T14:03:22.500Z', 'critical', 'P1', 'Pump, "A" overload', 'false', '', 'false', ''],
      ['2026-12-09T14:02:22.500Z', 'minor', 'T1', 'High temp', 'true', '2026-12-09T14:03:23.500Z', 'false', ''],
    ],
    'the order given is the order exported; an alarm without cleared/clearTime is false and empty',
  );
  assert.deepEqual(alarmsCsv([cleared]).rows[0].slice(6, 8), ['true', '2026-12-09T14:03:24.500Z']);
  // as shown: nothing shown, header only; a bad time is an empty cell, never a throw
  assert.deepEqual(alarmsCsv([]).rows, []);
  assert.deepEqual(
    alarmsCsv([{ ...unacked, time: 'x', ackTime: NaN }]).rows[0].filter((_, i) => [0, 5].includes(i)),
    ['', ''],
  );
  // the file text goes through the shared helper
  const { serialize } = await import('../ui/src/lib/csv-export.js');
  assert.equal(
    serialize(out.columns, out.rows).split('\r\n')[1],
    '2026-12-09T14:03:22.500Z,critical,P1,"Pump, ""A"" overload",false,,false,,,,,,,,',
  );
});

test('history cap (#329): shelve and escalation entries have their own maxHistory, apart from the alarms', () => {
  let s = EMPTY;
  for (const id of ['A', 'B', 'C']) {
    s = applyAlarms(s, { id, severity: 'major' }, { maxHistory: 2 });
    s = applyAlarms(s, { id, active: false }, { maxHistory: 2 });
    s = ackAlarms(s, id, { maxHistory: 2 }).state;
  }
  assert.deepEqual(ids(s.history), ['C', 'B'], 'alarms: the newest 2');
  s = applyAlarms(s, { id: 'N', severity: 'major' }, { maxHistory: 2 });
  for (let i = 0; i < 5; i++) {
    s = shelveAlarm(s, 'N', { until: 9e12, reason: 'r' + i, user: 'u' }, { maxHistory: 2 }).state;
    s = unshelveAlarm(s, 'N', { user: 'u', reason: 'manual' }, { maxHistory: 2 }).state;
  }
  s = escalateAlarm(s, 'N', 1, 5, { maxHistory: 2 });
  assert.deepEqual(
    s.history.map((h) => h.kind ?? h.id),
    ['escalated', 'unshelved', 'C', 'B'],
    'a noisy alarm keeps the newest 2 events and pushes no alarm out',
  );
  assert.deepEqual(escalateAlarm(s, 'N', 2, 9, { maxHistory: 0 }).history, [], '0: no history at all');
});

test('CSV export (#329): event entries and ackUser in trailing columns', async () => {
  const { alarmsCsv } = await import('../ui/src/lib/alarms-csv.js');
  const t = Date.UTC(2026, 11, 9, 14, 3, 22, 500);
  const out = alarmsCsv([
    {
      id: 'P1',
      kind: 'shelved',
      severity: 'major',
      text: 'Pump',
      time: t,
      user: 'ana',
      reason: 'maint',
      until: t + 60000,
    },
    { id: 'P1', kind: 'escalated', severity: 'major', text: 'Pump', time: t, level: 2, elapsed: 15 },
    { id: 'T1', severity: 'minor', text: 'Temp', time: t, ack: true, ackTime: t, ackUser: 'bob' },
  ]);
  assert.deepEqual(out.columns.slice(8), ['ackUser', 'kind', 'user', 'reason', 'until', 'level', 'elapsed']);
  assert.deepEqual(out.rows[0], [
    '2026-12-09T14:03:22.500Z',
    'major',
    'P1',
    'Pump',
    'false',
    '',
    'false',
    '',
    '',
    'shelved',
    'ana',
    'maint',
    '2026-12-09T14:04:22.500Z',
    '',
    '',
  ]);
  assert.deepEqual(out.rows[1].slice(8), ['', 'escalated', '', '', '', '2', '15']);
  assert.deepEqual(out.rows[2].slice(8), ['bob', '', '', '', '', '', ''], 'an alarm row: ackUser, no event fields');
});
