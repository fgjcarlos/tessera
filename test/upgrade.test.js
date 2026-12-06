'use strict';
// #235: the decision to reload when the server serves another build than the one this page runs.
// ui/src/lib/upgrade.js is plain JS: a Map-backed storage and an injected clock are enough.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let upgradeDue;
test.before(async () => {
  ({ upgradeDue } = await import('../ui/src/lib/upgrade.js'));
});

const OWN = 'https://plant.example/tessera/assets/index-OLD.js';
const KEY = 'tessera-reload';
const WINDOW = 10 * 60 * 1000;
const mem = () => {
  const m = new Map();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
};
const due = (o) => upgradeDue({ entry: 'assets/index-NEW.js', own: OWN, edit: false, now: 1_000_000, ...o });

test('same entry: no reload, nothing written', () => {
  const storage = mem();
  assert.equal(due({ entry: 'assets/index-OLD.js', storage }), false);
  assert.equal(storage.m.size, 0);
});

test('no entry from the server, or no own url (Vite dev): no reload, nothing written', () => {
  const storage = mem();
  assert.equal(due({ entry: undefined, storage }), false);
  assert.equal(due({ own: null, storage }), false);
  assert.equal(storage.m.size, 0);
});

test('a different entry reloads once and records the time before the caller reloads', () => {
  const storage = mem();
  assert.equal(due({ storage }), true);
  assert.equal(storage.m.get(KEY), '1000000');
});

test('the 10 minute window: blocked inside, allowed from its end', () => {
  const storage = mem();
  assert.equal(due({ storage, now: 5_000 }), true);
  assert.equal(due({ storage, now: 5_000 + WINDOW - 1 }), false);
  assert.equal(storage.m.get(KEY), '5000', 'a blocked call does not move the record');
  assert.equal(due({ storage, now: 5_000 + WINDOW }), true);
  assert.equal(storage.m.get(KEY), String(5_000 + WINDOW));
});

test('edit mode never reloads and writes nothing', () => {
  const storage = mem();
  assert.equal(due({ storage, edit: true }), false);
  assert.equal(storage.m.size, 0);
});

test('a clock that went backwards counts as no record: reloads and overwrites it', () => {
  const storage = mem();
  storage.setItem(KEY, 9_000_000);
  assert.equal(due({ storage, now: 1_000 }), true);
  assert.equal(storage.m.get(KEY), '1000');
});

test('an unreadable or garbage record: reads fail-closed, garbage is no record', () => {
  const noRead = {
    getItem: () => {
      throw new Error('denied');
    },
    setItem() {},
  };
  assert.equal(due({ storage: noRead }), false);
  const noWrite = {
    getItem: () => null,
    setItem: () => {
      throw new Error('quota');
    },
  };
  assert.equal(due({ storage: noWrite }), false);
  assert.equal(due({ storage: undefined }), false, 'no storage at all');
  const junk = mem();
  junk.setItem(KEY, 'abc');
  assert.equal(due({ storage: junk }), true);
});

test('a reconnect storm with a changed identity reloads exactly once', () => {
  const storage = mem();
  let reloads = 0;
  for (let i = 0; i < 50; i++) if (due({ storage, now: 1_000 + i * 5_000 })) reloads++; // 50 inits, 5 s apart
  assert.equal(reloads, 1);
});

test('alternating entries (a proxy mixing two versions) reload once per window', () => {
  const storage = mem();
  let reloads = 0;
  for (let i = 0; i < 40; i++) {
    const now = 1_000 + i * 60_000; // one init a minute, 40 min
    const entry = i % 2 ? 'assets/index-X.js' : 'assets/index-Y.js';
    if (due({ storage, now, entry })) reloads++;
  }
  assert.equal(reloads, 4);
});
