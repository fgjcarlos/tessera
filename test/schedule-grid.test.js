'use strict';
// The week grid of the schedule dialog (#296): the pure math behind it (minutes <-> pixels, snapping, overnight
// slots split per day, drag -> slot, the week an exception shows in). The Svelte component only draws these results.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');

let G;
before(async () => {
  G = await import('../ui/src/lib/schedule-grid.js');
});

const slot = (days, start, end, name = 'S') => ({ name, days, start, end });

test('S3: snaps to 15 minutes and stays inside the day', () => {
  assert.equal(G.STEP, 15);
  assert.equal(G.snap(7), 0);
  assert.equal(G.snap(8), 15);
  assert.equal(G.snap(61), 60);
  assert.equal(G.snap(-40), 0);
  assert.equal(G.snap(1500), 1440);
});

test('S3: minutes <-> pixels, clamped to the day; HH:MM text with 24:00 as the end of the day', () => {
  assert.equal(G.minToY(90, 0.5), 45);
  assert.equal(G.yToMin(45, 0.5), 90);
  assert.equal(G.yToMin(-10, 0.5), 0);
  assert.equal(G.yToMin(9999, 0.5), 1440);
  assert.equal(G.hm(0), '00:00');
  assert.equal(G.hm(395), '06:35');
  assert.equal(G.hm(1440), '24:00');
});

test('S3: dragging on empty space makes a slot on that day, either direction, at least one step', () => {
  assert.deepEqual(G.slotFromDrag(2, 8 * 60 + 3, 12 * 60 - 4), { days: ['wed'], start: '08:00', end: '12:00' });
  assert.deepEqual(G.slotFromDrag(0, 600, 480), { days: ['mon'], start: '08:00', end: '10:00' });
  assert.deepEqual(G.slotFromDrag(6, 600, 601), { days: ['sun'], start: '10:00', end: '10:15' });
  assert.deepEqual(G.slotFromDrag(4, 1438, 1440), { days: ['fri'], start: '23:45', end: '24:00' });
});

test('S3: a slot is drawn once on its days; an overnight one is also drawn in the next day', () => {
  assert.deepEqual(G.pieces(slot(['mon', 'wed'], '08:00', '16:00')), [
    { day: 0, from: 480, to: 960, head: true, tail: true },
    { day: 2, from: 480, to: 960, head: true, tail: true },
  ]);
  assert.deepEqual(G.pieces(slot(['sun'], '22:00', '06:00')), [
    { day: 6, from: 1320, to: 1440, head: true, tail: false },
    { day: 0, from: 0, to: 360, head: false, tail: true },
  ]);
  // ends at midnight: nothing spills into the next day, and its bottom edge is the end
  assert.deepEqual(G.pieces(slot(['fri'], '20:00', '00:00')), [
    { day: 4, from: 1200, to: 1440, head: true, tail: true },
  ]);
  assert.deepEqual(G.pieces(slot(['fri'], '20:00', '24:00')), [
    { day: 4, from: 1200, to: 1440, head: true, tail: true },
  ]);
  // invalid slots are not drawn (the dialog lists their errors)
  assert.deepEqual(G.pieces(slot(['mon'], '8am', '16:00')), []);
  assert.deepEqual(G.pieces(slot(['xyz'], '08:00', '16:00')), []);
  assert.deepEqual(G.pieces(slot([], '08:00', '16:00')), []);
});

test('S3: the pieces of one day come with a lane each so overlapping slots sit side by side', () => {
  const slots = [
    slot(['mon'], '08:00', '12:00', 'A'),
    slot(['mon'], '10:00', '14:00', 'B'),
    slot(['mon'], '15:00', '16:00', 'C'),
    slot(['tue'], '22:00', '02:00', 'N'),
  ];
  assert.deepEqual(G.dayPieces(slots, 0), [
    { i: 0, from: 480, to: 720, head: true, tail: true, lane: 0, lanes: 2 },
    { i: 1, from: 600, to: 840, head: true, tail: true, lane: 1, lanes: 2 },
    { i: 2, from: 900, to: 960, head: true, tail: true, lane: 0, lanes: 1 },
  ]);
  assert.deepEqual(G.dayPieces(slots, 2), [{ i: 3, from: 0, to: 120, head: false, tail: true, lane: 0, lanes: 1 }]);
});

test('S3: dragging an edge moves the start or the end, snapped, never past the other edge', () => {
  const day = slot(['mon'], '08:00', '16:00');
  assert.deepEqual(G.resize(day, 'start', 7 * 60 + 5), { start: '07:00' });
  assert.deepEqual(G.resize(day, 'start', 20 * 60), { start: '15:45' });
  assert.deepEqual(G.resize(day, 'start', -30), { start: '00:00' });
  assert.deepEqual(G.resize(day, 'end', 17 * 60 + 8), { end: '17:15' });
  assert.deepEqual(G.resize(day, 'end', 60), { end: '08:15' });
  assert.deepEqual(G.resize(day, 'end', 5000), { end: '24:00' });
  // overnight: the start stays after the end, the end (drawn in the next day) before the start
  const night = slot(['mon'], '22:00', '06:00');
  assert.deepEqual(G.resize(night, 'start', 3 * 60), { start: '06:15' });
  assert.deepEqual(G.resize(night, 'start', 21 * 60), { start: '21:00' });
  assert.deepEqual(G.resize(night, 'end', 8 * 60), { end: '08:00' });
  assert.deepEqual(G.resize(night, 'end', 23 * 60), { end: '21:45' });
  assert.deepEqual(G.resize(night, 'end', 0), { end: '00:15' });
  // an invalid slot has no edges to move
  assert.deepEqual(G.resize(slot(['mon'], 'x', '16:00'), 'end', 600), {});
});

test('S3: overlapping slots are found with the runtime rule, by their index in the list', () => {
  const slots = [
    slot(['mon'], '08:00', '12:00', 'A'),
    slot(['mon'], 'oops', '12:00', 'bad'), // invalid: skipped, but the indexes stay those of the list
    slot(['mon'], '11:00', '13:00', 'B'),
    slot(['tue'], '11:00', '13:00', 'C'),
    slot(['sun'], '23:00', '03:00', 'Night'),
    slot(['mon'], '02:00', '04:00', 'D'), // the night of Sunday runs into Monday
  ];
  assert.deepEqual([...G.clashes(slots)].sort(), [0, 2, 4, 5]);
  assert.deepEqual([...G.clashes([slot(['mon'], '08:00', '12:00'), slot(['mon'], '12:00', '14:00')])], []);
});

test('S4: the week of a date starts on Monday; days of a week are consecutive dates', () => {
  assert.equal(G.weekStart('2026-12-14'), '2026-12-14');
  assert.equal(G.weekStart('2026-12-20'), '2026-12-14');
  assert.equal(G.weekStart('2026-12-21'), '2026-12-21');
  assert.equal(G.weekStart('nope'), null);
  assert.equal(G.addDays('2026-12-28', 7), '2027-01-04');
  assert.equal(G.addDays('2026-03-01', -1), '2026-02-28');
  assert.deepEqual(G.weekDates('2026-12-28'), [
    '2026-12-28',
    '2026-12-29',
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
    '2027-01-02',
    '2027-01-03',
  ]);
});

test('S4: exceptions that fall in the week are drawn on their days; the empty ones are the whole day', () => {
  const ex = [
    { from: '2026-12-16', to: '2026-12-17', start: '', end: '', name: 'Holiday' },
    { from: '2026-12-18', to: '', start: '10:00', end: '12:30', name: 'Stop' },
    { from: '2026-12-20', to: '', start: '22:00', end: '06:00', name: 'Night stop' },
    { from: '2027-01-01', to: '', start: '', end: '', name: 'Next week' },
    { from: '2026-12-10', to: '2026-12-14', start: '', end: '', name: '' }, // reaches into this week
    { from: 'bad', to: '', start: '', end: '', name: 'ignored' },
  ];
  const got = G.exceptionPieces(ex, '2026-12-14').map((p) => [p.i, p.day, p.from, p.to]);
  assert.deepEqual(got, [
    [0, 2, 0, 1440],
    [0, 3, 0, 1440],
    [1, 4, 600, 750],
    [2, 6, 1320, 1440],
    [4, 0, 0, 1440],
  ]);
  // the night of Sunday 20th runs into Monday 21st: seen from the next week
  assert.deepEqual(
    G.exceptionPieces(ex, '2026-12-21').map((p) => [p.i, p.day, p.from, p.to]),
    [[2, 0, 0, 360]],
  );
  assert.equal(G.exceptionPieces(ex, '2026-12-14')[0].name, 'Holiday');
});

test('#361: yearly exceptions are drawn in the week of any year, across the new year too', () => {
  const ex = [{ from: '12-31', to: '01-01', name: 'Closed' }, { from: '12-25' }];
  // 2029-12-31 is a Monday: Dec 31 and Jan 1 fall in this week, in two years
  assert.deepEqual(
    G.exceptionPieces(ex, '2029-12-31').map((p) => [p.i, p.day]),
    [
      [0, 0],
      [0, 1],
    ],
  );
  assert.deepEqual(
    G.exceptionPieces(ex, '2034-12-25').map((p) => [p.i, p.day]),
    [
      [0, 6],
      [1, 0],
    ],
  );
});
