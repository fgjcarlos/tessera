'use strict';
// tessera-schedule engine (#295): weekly slots, exceptions, time zones and DST.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../nodes/lib/shared/schedule');

const TZ = 'Europe/Madrid';
const WEEK = ['mon', 'tue', 'wed', 'thu', 'fri'];
const SHIFTS = [
  { name: 'Morning', days: WEEK, start: '06:00', end: '14:00' },
  { name: 'Afternoon', days: WEEK, start: '14:00', end: '22:00' },
  { name: 'Night', days: WEEK, start: '22:00', end: '06:00' },
];
const at = (local) => new Date(local).getTime(); // local strings carry their offset
// the segment at an ISO instant, with from/to as ISO in TZ
const seg = (config, local, tz = TZ) => {
  const s = S.segmentAt(S.clean(config), at(local), tz);
  return { slot: s.slot, from: S.iso(s.from, tz), to: S.iso(s.to, tz) };
};

test('S2: three weekday shifts: the active one with its real edges, in the zone of the node', () => {
  assert.deepEqual(seg({ slots: SHIFTS }, '2026-12-14T10:00:00+01:00'), {
    slot: 'Morning',
    from: '2026-12-14T06:00:00+01:00',
    to: '2026-12-14T14:00:00+01:00',
  });
  assert.deepEqual(seg({ slots: SHIFTS }, '2026-12-14T14:00:00+01:00').slot, 'Afternoon'); // the end is exclusive
  assert.deepEqual(seg({ slots: SHIFTS }, '2026-12-16T03:00:00+01:00'), {
    slot: 'Night',
    from: '2026-12-15T22:00:00+01:00',
    to: '2026-12-16T06:00:00+01:00',
  });
});

test('S2: a slot belongs to the day it starts; off shift is null until the next slot', () => {
  // Friday's night runs into Saturday; nothing starts on Saturday or Sunday
  assert.equal(seg({ slots: SHIFTS }, '2026-12-19T05:00:00+01:00').slot, 'Night');
  assert.deepEqual(seg({ slots: SHIFTS }, '2026-12-19T10:00:00+01:00'), {
    slot: null,
    from: '2026-12-19T06:00:00+01:00',
    to: '2026-12-21T06:00:00+01:00',
  });
});

test('S2: the same zone gives other instants in another zone', () => {
  assert.deepEqual(seg({ slots: SHIFTS }, '2026-12-14T10:00:00-05:00', 'America/New_York'), {
    slot: 'Morning',
    from: '2026-12-14T06:00:00-05:00',
    to: '2026-12-14T14:00:00-05:00',
  });
});

test('S4: a night across the spring change lasts 7 h, across the autumn change 9 h', () => {
  const night = { slots: [{ name: 'Night', days: ['sat'], start: '22:00', end: '06:00' }] };
  assert.deepEqual(seg(night, '2027-03-28T04:00:00+02:00'), {
    slot: 'Night',
    from: '2027-03-27T22:00:00+01:00',
    to: '2027-03-28T06:00:00+02:00',
  });
  assert.deepEqual(seg(night, '2026-10-25T04:00:00+01:00'), {
    slot: 'Night',
    from: '2026-10-24T22:00:00+02:00',
    to: '2026-10-25T06:00:00+01:00',
  });
});

test('S4: a start in the spring gap moves forward by the gap; an ambiguous one is its first occurrence', () => {
  const s = { slots: [{ name: 'Early', days: ['sun'], start: '02:30', end: '05:00' }] };
  assert.equal(seg(s, '2027-03-28T04:00:00+02:00').from, '2027-03-28T03:30:00+02:00');
  assert.equal(seg(s, '2026-10-25T02:45:00+02:00').from, '2026-10-25T02:30:00+02:00');
  assert.equal(seg(s, '2026-10-25T02:45:00+01:00').slot, 'Early'); // the second 02:45 is still inside
});

test('S2/D3: a planned stop replaces the shift in its span; the shift resumes after it', () => {
  const c = {
    slots: SHIFTS,
    exceptions: [{ from: '2026-12-16', start: '10:00', end: '12:00', name: 'Planned stop' }],
  };
  assert.deepEqual(seg(c, '2026-12-16T09:00:00+01:00'), {
    slot: 'Morning',
    from: '2026-12-16T06:00:00+01:00',
    to: '2026-12-16T10:00:00+01:00',
  });
  assert.deepEqual(seg(c, '2026-12-16T11:00:00+01:00'), {
    slot: 'Planned stop',
    from: '2026-12-16T10:00:00+01:00',
    to: '2026-12-16T12:00:00+01:00',
  });
  assert.deepEqual(seg(c, '2026-12-16T12:30:00+01:00').from, '2026-12-16T12:00:00+01:00');
});

test('S2/D2/D3: a holiday (no name, whole day) is null; it cuts the night that runs into it', () => {
  const c = { slots: SHIFTS, exceptions: [{ from: '2026-12-25', name: '' }] };
  assert.deepEqual(seg(c, '2026-12-24T23:00:00+01:00').to, '2026-12-25T00:00:00+01:00');
  assert.deepEqual(seg(c, '2026-12-25T10:00:00+01:00'), {
    slot: null,
    from: '2026-12-25T00:00:00+01:00',
    to: '2026-12-26T00:00:00+01:00', // Friday's night, started on the holiday, shows from midnight
  });
});

test('D5: a long holiday is one segment, and the slot after it ends where the week says', () => {
  const c = {
    slots: [{ name: 'Day', days: WEEK, start: '00:00', end: '24:00' }],
    exceptions: [{ from: '2027-01-01', to: '2027-01-20' }],
  };
  assert.deepEqual(seg(c, '2027-01-10T12:00:00+01:00'), {
    slot: null,
    from: '2027-01-01T00:00:00+01:00',
    to: '2027-01-21T00:00:00+01:00',
  });
  assert.deepEqual(seg(c, '2027-01-21T12:00:00+01:00'), {
    slot: 'Day',
    from: '2027-01-21T00:00:00+01:00',
    to: '2027-01-23T00:00:00+01:00',
  });
});

test('D5: adjacent spans of the same slot are one segment', () => {
  const c = {
    slots: [
      { name: 'Night', days: ['mon'], start: '22:00', end: '24:00' },
      { name: 'Night', days: ['tue'], start: '00:00', end: '06:00' },
    ],
  };
  assert.deepEqual(seg(c, '2026-12-15T01:00:00+01:00'), {
    slot: 'Night',
    from: '2026-12-14T22:00:00+01:00',
    to: '2026-12-15T06:00:00+01:00',
  });
});

test('D1: no slot at all is null with no edges', () => {
  assert.deepEqual(seg({}, '2026-12-14T10:00:00+01:00'), { slot: null, from: null, to: null });
});

test('D3: invalid entries and overlapping weekly slots are reported; the first overlapping slot wins', () => {
  const c = S.clean({
    slots: [
      ...SHIFTS,
      { name: 'Overtime', days: ['fri'], start: '20:00', end: '23:00' },
      { name: 'Sunday night', days: ['sun'], start: '23:00', end: '07:00' }, // runs into Monday's morning
      { name: '', days: ['mon'], start: '01:00', end: '02:00' },
      { name: 'X', days: ['someday'], start: '01:00', end: '02:00' },
      { name: 'Y', days: ['sat'], start: '25:00', end: '02:00' },
    ],
    exceptions: [
      { from: '2026-02-30' },
      { from: '2026-12-20', to: '2026-12-19' },
      { from: '2026-12-24', start: '10:00' },
    ],
  });
  assert.deepEqual(c.errors, [
    'slot 6 has no name',
    'slot 7 has no valid days',
    'slot 8 has an invalid time',
    'slot "Overtime" overlaps "Afternoon"',
    'slot "Overtime" overlaps "Night"',
    'slot "Sunday night" overlaps "Morning"',
    'exception 1 has an invalid date',
    'exception 2 has an invalid date',
    'exception 3 has an invalid time',
  ]);
  assert.deepEqual(
    c.slots.map((s) => s.name),
    ['Morning', 'Afternoon', 'Night'],
  );
  assert.deepEqual(c.exceptions, []);
});

test('D4: time zone names are checked; empty is the server zone', () => {
  assert.equal(S.zoneOk(''), true);
  assert.equal(S.zoneOk('Europe/Madrid'), true);
  assert.equal(S.zoneOk('Mars/Olympus'), false);
});

// #361: exceptions without a year apply every year
test('#361: a yearly holiday applies in any year, far from any written date', () => {
  const c = { slots: SHIFTS, exceptions: [{ from: '12-25', name: '' }] };
  for (const y of [2026, 2031, 2040]) {
    const s = seg(c, `${y}-12-25T10:00:00+01:00`);
    assert.equal(s.slot, null);
    assert.equal(s.from, `${y}-12-25T00:00:00+01:00`);
  }
  // the edge search finds the yearly holiday ahead of a shift in another year
  assert.equal(seg(c, '2031-12-24T23:00:00+01:00').to, '2031-12-25T00:00:00+01:00');
  assert.equal(seg(c, '2031-12-26T10:00:00+01:00').slot, 'Morning');
});

test('#361: a yearly range may cross the new year', () => {
  const c = {
    slots: [{ name: 'Day', days: S.DAYS, start: '00:00', end: '24:00' }],
    exceptions: [{ from: '12-31', to: '01-01', name: 'Closed' }],
  };
  assert.deepEqual(seg(c, '2035-01-01T12:00:00+01:00'), {
    slot: 'Closed',
    from: '2034-12-31T00:00:00+01:00',
    to: '2035-01-02T00:00:00+01:00',
  });
  assert.equal(seg(c, '2035-12-31T08:00:00+01:00').slot, 'Closed');
  assert.equal(seg(c, '2035-12-30T08:00:00+01:00').slot, 'Day');
  assert.equal(seg(c, '2035-01-02T08:00:00+01:00').slot, 'Day');
});

test('#361: 02-29 only applies in leap years; a range drops the days a year does not have', () => {
  const day = [{ name: 'Day', days: S.DAYS, start: '00:00', end: '24:00' }];
  const leap = { slots: day, exceptions: [{ from: '02-29', name: 'Leap' }] };
  assert.equal(seg(leap, '2028-02-29T12:00:00+01:00').slot, 'Leap');
  assert.equal(seg(leap, '2027-02-28T12:00:00+01:00').slot, 'Day');
  assert.equal(seg(leap, '2027-03-01T12:00:00+01:00').slot, 'Day');
  const range = { slots: day, exceptions: [{ from: '02-28', to: '02-29', name: 'Off' }] };
  assert.deepEqual(seg(range, '2027-02-28T12:00:00+01:00'), {
    slot: 'Off',
    from: '2027-02-28T00:00:00+01:00',
    to: '2027-03-01T00:00:00+01:00',
  });
});

test('#361: yearly dates are validated like full ones; from and to must be the same kind', () => {
  const errs = (e) => S.clean({ exceptions: [e] }).errors;
  assert.deepEqual(errs({ from: '12-25' }), []);
  assert.deepEqual(errs({ from: '02-29' }), []);
  assert.deepEqual(errs({ from: '12-31', to: '01-01' }), []);
  assert.deepEqual(errs({ from: '02-30' }), ['exception 1 has an invalid date']);
  assert.deepEqual(errs({ from: '13-01' }), ['exception 1 has an invalid date']);
  assert.deepEqual(errs({ from: '12-24', to: '2026-12-26' }), ['exception 1 has an invalid date']);
  assert.deepEqual(errs({ from: '2026-12-24', to: '12-26' }), ['exception 1 has an invalid date']);
  assert.deepEqual(errs({ from: '2026-12-26', to: '2026-12-24' }), ['exception 1 has an invalid date']);
});

test('#361: yearly() converts an exception between dated and yearly', () => {
  assert.deepEqual(S.yearly({ from: '2026-12-24', to: '2026-12-26' }, true, 2026), { from: '12-24', to: '12-26' });
  assert.deepEqual(S.yearly({ from: '2026-12-31', to: '' }, true, 2026), { from: '12-31', to: '' });
  assert.deepEqual(S.yearly({ from: '12-31', to: '01-01' }, false, 2026), { from: '2026-12-31', to: '2027-01-01' });
  assert.deepEqual(S.yearly({ from: '12-25', to: '' }, false, 2030), { from: '2030-12-25', to: '' });
  assert.deepEqual(S.yearly({ from: '', to: '' }, true, 2026), { from: '', to: '' });
});

test('#306: recent() lists the last slots, newest first, as segmentAt sees them', () => {
  const sched = S.clean({
    slots: [
      { name: 'Day', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '06:00', end: '18:00' },
      { name: 'Night', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '18:00', end: '06:00' },
    ],
    exceptions: [
      { from: '2026-10-22', name: 'Stop', start: '10:00', end: '12:00' },
      { from: '2026-10-20', name: '' }, // a holiday
    ],
  });
  const tz = 'Europe/Madrid';
  const now = Date.parse('2026-10-26T08:00:00+01:00'); // the Monday after the clocks go back
  const want = [];
  for (let t = now; want.length < 9;) {
    const s = S.segmentAt(sched, t, tz);
    if (s.slot !== null) want.push(s);
    t = s.from - 1;
  }
  assert.deepEqual(S.recent(sched, now, tz, 9), want);
  assert.ok(want.some((s) => s.slot === 'Stop'));
  assert.ok(S.recent(sched, now, tz, 99, 3).every((s) => s.from > now - 5 * 864e5));
  assert.deepEqual(S.recent(S.clean({}), now, tz), []);
  // a slot that never ends has no edges to replay between
  const all = S.clean({ slots: [{ name: 'All', days: S.DAYS, start: '00:00', end: '24:00' }] });
  assert.deepEqual(S.recent(all, now, tz), []);
});
