'use strict';
// Builder undo/redo stacks (#99): plain functions over { history, future }.
// From "tag history" on (#266, part 1 of #160): tessera-history, its store and the adapter registry, in a temp userDir.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');

let H;
test.before(async () => {
  H = await import('../ui/src/lib/history.js');
});

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fresh = () => ({ history: [], future: [] });
/** A gesture: snapshot before, then the state changes to `after`. */
const gesture = (h, before, after) => {
  H.begin(h, before);
  H.end(h, after, same);
};

test('undo → redo restores the state', () => {
  const h = fresh();
  gesture(h, { n: 0 }, { n: 1 });
  assert.deepEqual(H.undo(h, { n: 1 }), { n: 0 });
  assert.deepEqual(H.redo(h, { n: 0 }), { n: 1 });
  assert.deepEqual(h.history, [{ n: 0 }]);
  assert.deepEqual(h.future, []);
});

test('several undo/redo steps walk the stack in order', () => {
  const h = fresh();
  gesture(h, { n: 0 }, { n: 1 });
  gesture(h, { n: 1 }, { n: 2 });
  gesture(h, { n: 2 }, { n: 3 });
  assert.deepEqual(H.undo(h, { n: 3 }), { n: 2 });
  assert.deepEqual(H.undo(h, { n: 2 }), { n: 1 });
  assert.deepEqual(H.redo(h, { n: 1 }), { n: 2 });
  assert.deepEqual(H.redo(h, { n: 2 }), { n: 3 });
  assert.equal(H.redo(h, { n: 3 }), null);
  assert.deepEqual(H.undo(h, { n: 3 }), { n: 2 });
});

test('redo with nothing to redo is a no-op', () => {
  const h = fresh();
  assert.equal(H.redo(h, { n: 0 }), null);
  gesture(h, { n: 0 }, { n: 1 });
  assert.equal(H.redo(h, { n: 1 }), null);
  assert.deepEqual(h, { history: [{ n: 0 }], future: [] });
});

test('undo with nothing to undo is a no-op', () => {
  const h = fresh();
  assert.equal(H.undo(h, { n: 0 }), null);
  assert.deepEqual(h, fresh());
});

test('a new gesture after undo clears the redo stack', () => {
  const h = fresh();
  gesture(h, { n: 0 }, { n: 1 });
  H.undo(h, { n: 1 });
  assert.equal(h.future.length, 1);
  gesture(h, { n: 0 }, { n: 5 });
  assert.deepEqual(h.future, []);
  assert.equal(H.redo(h, { n: 5 }), null);
});

test('a gesture that changed nothing keeps the redo stack and adds no step', () => {
  const h = fresh();
  gesture(h, { n: 0 }, { n: 1 });
  H.undo(h, { n: 1 });
  gesture(h, { n: 0 }, { n: 0 }); // e.g. a click on a widget, no movement
  assert.deepEqual(h.history, []);
  assert.deepEqual(H.redo(h, { n: 0 }), { n: 1 });
});

test('history is capped at 100 steps, also when redo refills it', () => {
  const h = fresh();
  for (let i = 0; i < 120; i++) gesture(h, { n: i }, { n: i + 1 });
  assert.equal(h.history.length, 100);
  assert.deepEqual(h.history[0], { n: 20 });
  H.undo(h, { n: 120 });
  assert.equal(H.redo(h, { n: 119 }) !== null, true);
  assert.equal(h.history.length, 100);
});

test('reset clears both stacks', () => {
  const h = fresh();
  gesture(h, { n: 0 }, { n: 1 });
  gesture(h, { n: 1 }, { n: 2 });
  H.undo(h, { n: 2 });
  H.reset(h);
  assert.deepEqual(h, fresh());
});

test('snapshots are stored as given (not copied or mutated)', () => {
  const h = fresh();
  const cur = { n: 1 };
  gesture(h, { n: 0 }, cur);
  H.undo(h, cur);
  assert.equal(h.future[0], cur);
});

test('abort drops the open step and gives back the oldest entry begin evicted at the cap', () => {
  const h = fresh();
  for (let n = 0; n < 100; n++) gesture(h, { n }, { n: n + 1 });
  assert.equal(h.history.length, 100);
  const first = h.history[0];
  const evicted = H.begin(h, { n: 100 });
  assert.equal(h.history.length, 100); // the oldest step was shifted out
  assert.notEqual(h.history[0], first);
  assert.deepEqual(H.abort(h, evicted), { n: 100 });
  assert.equal(h.history.length, 100);
  assert.equal(h.history[0], first);
  assert.deepEqual(h.history.at(-1), { n: 99 });
});

test('abort below the cap just drops the open step and keeps redo', () => {
  const h = fresh();
  gesture(h, { n: 0 }, { n: 1 });
  H.undo(h, { n: 1 });
  assert.deepEqual(h.future, [{ n: 1 }]);
  const evicted = H.begin(h, { n: 0 });
  assert.equal(evicted, undefined);
  assert.deepEqual(H.abort(h, evicted), { n: 0 });
  assert.deepEqual(h, { history: [], future: [{ n: 1 }] });
});

// ================================================================== tag history (#266)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const { cleanRows } = require('../nodes/data.js').history;
const store = require('../nodes/lib/history-store.js');

const DAY = 864e5;
const T0 = Date.UTC(2026, 2, 10, 12, 0, 0); // 2026-03-10T12:00:00Z

// ------------------------------------------------------------------ harness (as alarm-rules.test.js)
const types = {};
let server;
let hub;
let seq = 0;
let userDir = null; // read by the node when it starts
const app = require('express')(); // the real httpNode: the routes are reached over HTTP (#267)
const logged = []; // RED.log.warn
function fakeRED() {
  return {
    settings: {
      httpNodeRoot: '/',
      get userDir() {
        return userDir;
      },
    },
    server,
    httpNode: app,
    httpAdmin: { get() {}, post() {} },
    auth: { needsPermission: () => (_q, _s, n) => n() },
    log: { warn: (m) => logged.push(String(m)) },
    util: { cloneMessage: (m) => structuredClone(m) },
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
        node.warn = (w) => (node.warnings ||= []).push(String(w));
        node.error = (e) => (node.errors ||= []).push(String(e));
      },
    },
  };
}
before(async () => {
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(fakeRED());
  hub = globalThis[Symbol.for('@fgjcarlos/node-red-tessera/hub')].hub;
  new types['tessera-base']({ id: 'base', title: 'Test', path: 'tessera', nav: 'sidebar' });
});
after(() => new Promise((r) => server.close(r)));

/** Runs `fn(dir)` with a fresh temp userDir and a fake clock at `now`; both are gone afterwards. */
async function scene(fn, now = T0) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-history-test-'));
  userDir = dir;
  mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now });
  try {
    await fn(dir);
  } finally {
    mock.timers.reset();
    userDir = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
function history(config) {
  const id = config.id || `h${++seq}`;
  const node = Object.create(types['tessera-history'].prototype);
  types['tessera-history'].call(node, { id, ...config });
  node.entry = hub.history.get(id);
  return node;
}
const close = (node, removed = false) => new Promise((r) => node.emit('close', removed, r));
const tag = (name, value, quality = 'good') => hub.setTag(name, value, quality, 0, 'test');
const tagDir = (dir, name) => path.join(dir, 'tessera-history', store.tagId(name));
const lines = (file) =>
  fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
const dayName = (ts) => `${new Date(ts).toISOString().slice(0, 10)}.jsonl`;
const dayFile = (dir, name, ts) => path.join(tagDir(dir, name), dayName(ts));

// ------------------------------------------------------------------ rows
test('cleanRows: tag or prefix/*, mode, deadband, interval with defaults', () => {
  const { rows, rejected } = cleanRows([
    { tag: ' PLC1/Level ', mode: 'change', deadband: '0.5', interval: '' },
    { tag: 'PLC2/*', mode: '', deadband: '', interval: '' },
    { tag: 'PLC1/Temp', mode: 'periodic', deadband: '', interval: '30' },
    { tag: 'PLC1/Flow', mode: 'periodic', deadband: '', interval: '' },
  ]);
  assert.deepEqual(rejected, []);
  assert.deepEqual(rows, [
    { tag: 'PLC1/Level', prefix: false, mode: 'change', deadband: 0.5, interval: 10, keep: null, agg: 'minmax' },
    { tag: 'PLC2/', prefix: true, mode: 'change', deadband: 0, interval: 10, keep: null, agg: 'minmax' },
    { tag: 'PLC1/Temp', prefix: false, mode: 'periodic', deadband: 0, interval: 30, keep: null, agg: 'minmax' },
    { tag: 'PLC1/Flow', prefix: false, mode: 'periodic', deadband: 0, interval: 10, keep: null, agg: 'minmax' },
  ]);
});

test('cleanRows: a bad row is rejected with its number and a reason; the first row of a tag wins', () => {
  const { rows, rejected } = cleanRows([
    { tag: 'a', mode: 'change' },
    { tag: '', mode: 'change' }, // no tag
    { tag: 'b', mode: 'sometimes' }, // unknown mode
    { tag: 'c', deadband: -1 },
    { tag: 'd', deadband: 'x' },
    { tag: 'e', mode: 'periodic', interval: 0.5 }, // minimum 1 s
    { tag: 'f*', mode: 'change' }, // * only as /*
    { tag: '/*', mode: 'change' }, // empty prefix
    { tag: 'a', mode: 'periodic', interval: 5 }, // second row of a
    null,
  ]);
  assert.deepEqual(
    rows.map((r) => r.tag),
    ['a'],
  );
  assert.equal(rows[0].mode, 'change');
  assert.deepEqual(
    rejected.map((r) => r.row),
    [2, 3, 4, 5, 6, 7, 8, 9, 10],
  );
  for (const r of rejected) assert.equal(typeof r.reason, 'string');
});

// ------------------------------------------------------------------ tag-id
test('tagId: file-name safe, readable, and different for different names (also on a case-insensitive disk)', () => {
  assert.equal(store.tagId('PLC1/Level'), '^p^l^c1%2f^level');
  const names = ['a', 'A', 'a/b', 'a%2fb', 'a b', 'a^b', 'a.b', 'a_b', 'a-b', 'á', '..', '.', 'ab', 'a/', '/a', 'ñ/ü'];
  const ids = names.map(store.tagId);
  for (const id of ids) assert.match(id, /^[a-z0-9_%^-]+$/); // no dot, slash, star or capital
  assert.equal(new Set(ids).size, names.length);
  assert.equal(store.tagId('..'), '%2e%2e');
  assert.throws(() => store.tagId(''), /tag/);
});

// ------------------------------------------------------------------ change mode
test('change mode: a sample per change with its quality; deadband against the last recorded value', () =>
  scene(async (dir) => {
    const n = history({ rows: [{ tag: 'H1/Level', mode: 'change', deadband: 2 }] });
    tag('H1/Level', 10);
    tag('H1/Level', 11); // moved 1 from the recorded 10: inside the deadband
    tag('H1/Level', 11.5); // 1.5 from 10: still inside (a ramp is compared with the recorded value, not the last seen)
    tag('H1/Level', 12.5); // 2.5 from 10: recorded
    tag('H1/Level', 12.5, 'bad'); // same value, other quality: recorded
    tag('H1/Level', 12.5, 'good'); // back to good: recorded
    await n.entry.flush();
    assert.deepEqual(lines(dayFile(dir, 'H1/Level', T0)), [
      [T0, 10, 'good'],
      [T0, 12.5, 'good'],
      [T0, 12.5, 'bad'],
      [T0, 12.5, 'good'],
    ]);
    await close(n);
  }));

test('change mode: no deadband records every change; a non-number records every change whatever the deadband', () =>
  scene(async (dir) => {
    const n = history({
      rows: [
        { tag: 'H2/Run', mode: 'change', deadband: 5 },
        { tag: 'H2/Mode', mode: 'change' },
      ],
    });
    tag('H2/Run', true);
    tag('H2/Run', false);
    tag('H2/Run', false); // unchanged: the hub does not call the hook
    tag('H2/Mode', 1);
    tag('H2/Mode', 1.001);
    await n.entry.flush();
    assert.deepEqual(
      lines(dayFile(dir, 'H2/Run', T0)).map((s) => s[1]),
      [true, false],
    );
    assert.deepEqual(
      lines(dayFile(dir, 'H2/Mode', T0)).map((s) => s[1]),
      [1, 1.001],
    );
    await close(n);
  }));

test('change mode: a stale period is a sample with quality stale; the value coming back is a sample too', () =>
  scene(async (dir) => {
    const n = history({ rows: [{ tag: 'H3/Temp', mode: 'change' }] });
    tag('H3/Temp', 20);
    hub.markStale('H3/Temp', hub.tags.get('H3/Temp'));
    tag('H3/Temp', 20); // same value, back from stale
    await n.entry.flush();
    assert.deepEqual(
      lines(dayFile(dir, 'H3/Temp', T0)).map((s) => [s[1], s[2]]),
      [
        [20, 'good'],
        [20, 'stale'],
        [20, 'good'],
      ],
    );
    await close(n);
  }));

test('a tag that has a value when the node starts is recorded at once (a redeploy keeps the line going)', () =>
  scene(async (dir) => {
    tag('H4/Pre', 7);
    const n = history({ rows: [{ tag: 'H4/Pre', mode: 'change' }] });
    await n.entry.flush();
    assert.deepEqual(lines(dayFile(dir, 'H4/Pre', T0)), [[T0, 7, 'good']]);
    await close(n);
  }));

// ------------------------------------------------------------------ periodic
test('periodic mode: one sample per interval with the current value and quality, even with no change', () =>
  scene(async (dir) => {
    tag('H5/Temp', 21);
    const n = history({ rows: [{ tag: 'H5/Temp', mode: 'periodic', interval: 2 }] });
    assert.equal(n.entry.buffered(), 0); // a periodic row records nothing at the start
    mock.timers.tick(2000);
    tag('H5/Temp', 22);
    mock.timers.tick(2000);
    tag('H5/Temp', 22, 'bad');
    mock.timers.tick(2000);
    await n.entry.flush();
    assert.deepEqual(lines(dayFile(dir, 'H5/Temp', T0)), [
      [T0 + 2000, 21, 'good'],
      [T0 + 4000, 22, 'good'],
      [T0 + 6000, 22, 'bad'],
    ]);
    await close(n);
    mock.timers.tick(10000);
    assert.equal(n.entry.buffered(), 0); // the timer is gone with the node
  }));

test('periodic prefix row: every tag under the prefix, those created later too', () =>
  scene(async (dir) => {
    tag('H6/a', 1);
    const n = history({ rows: [{ tag: 'H6/*', mode: 'periodic', interval: 1 }] });
    mock.timers.tick(1000);
    tag('H6/b', 2);
    mock.timers.tick(1000);
    await n.entry.flush();
    assert.deepEqual(
      lines(dayFile(dir, 'H6/a', T0)).map((s) => s[1]),
      [1, 1],
    );
    assert.deepEqual(
      lines(dayFile(dir, 'H6/b', T0)).map((s) => s[1]),
      [2],
    );
    await close(n);
  }));

// ------------------------------------------------------------------ prefix/*
test('prefix/*: every tag that starts with the prefix, including tags created after the deploy; no other', () =>
  scene(async (dir) => {
    const n = history({ rows: [{ tag: 'H7/*', mode: 'change' }] });
    tag('H7/a', 1);
    tag('H7/sub/b', 2);
    tag('H7x/c', 3); // another prefix
    tag('H70', 4);
    await n.entry.flush();
    assert.deepEqual(lines(dayFile(dir, 'H7/a', T0)), [[T0, 1, 'good']]);
    assert.deepEqual(lines(dayFile(dir, 'H7/sub/b', T0)), [[T0, 2, 'good']]);
    assert.deepEqual(
      fs.readdirSync(path.join(dir, 'tessera-history')).sort(),
      [store.tagId('H7/a'), store.tagId('H7/sub/b')].sort(),
    );
    assert.equal(n.entry.has('H7/zzz'), true);
    assert.equal(n.entry.has('H7x/c'), false);
    await close(n);
  }));

test('rows overlap: an exact tag row beats a prefix, the longest prefix wins, and a change is recorded once', () =>
  scene(async (dir) => {
    const n = history({
      rows: [
        { tag: 'H8/*', mode: 'change' },
        { tag: 'H8/x/*', mode: 'change', deadband: 10 },
        { tag: 'H8/p', mode: 'change', deadband: 5 },
      ],
    });
    tag('H8/q', 1);
    tag('H8/p', 1);
    tag('H8/p', 3); // exact row, deadband 5: not recorded
    tag('H8/x/1', 1);
    tag('H8/x/1', 5); // x/* row, deadband 10: not recorded
    await n.entry.flush();
    assert.equal(lines(dayFile(dir, 'H8/q', T0)).length, 1);
    assert.equal(lines(dayFile(dir, 'H8/p', T0)).length, 1);
    assert.equal(lines(dayFile(dir, 'H8/x/1', T0)).length, 1);
    await close(n);
  }));

test('close removes the hub subscriptions, flushes, calls done once and forgets the node', () =>
  scene(async (dir) => {
    const n = history({
      rows: [
        { tag: 'Z9/a', mode: 'change' },
        { tag: 'H9/*', mode: 'change' },
      ],
    });
    assert.ok(hub.tagWatchers.has('Z9/a'));
    assert.ok(hub.prefixWatchers.has('H9/'));
    tag('H9/b', 1);
    let done = 0;
    await new Promise((r) =>
      n.emit('close', false, () => {
        done++;
        r();
      }),
    );
    assert.equal(done, 1);
    assert.deepEqual(lines(dayFile(dir, 'H9/b', T0)), [[T0, 1, 'good']]); // the buffer was flushed
    assert.equal(hub.history.has(n.id), false);
    assert.equal(hub.tagWatchers.has('Z9/a'), false);
    assert.equal(hub.prefixWatchers.has('H9/'), false);
    tag('H9/b', 2);
    assert.equal(lines(dayFile(dir, 'H9/b', T0)).length, 1);
  }));

// ------------------------------------------------------------------ the hub hook (PRESERVE)
test('hub.watchTag: exact and prefix watchers are called once per change; a throwing one stops no other', () => {
  const calls = [];
  const exact = (n) => calls.push(['exact', n]);
  const prefix = (n) => calls.push(['prefix', n]);
  const bad = () => {
    throw new Error('boom');
  };
  hub.tagWatchers.set('W1/a', new Set([bad, exact]));
  hub.prefixWatchers.set('W1/', new Set([bad, prefix]));
  tag('W1/a', 1);
  tag('W1/b', 1);
  tag('W2/a', 1);
  assert.deepEqual(calls, [
    ['exact', 'W1/a'],
    ['prefix', 'W1/a'],
    ['prefix', 'W1/b'],
  ]);
  hub.tagWatchers.delete('W1/a');
  hub.prefixWatchers.delete('W1/');
});

// ------------------------------------------------------------------ buffer and file layout
test('file layout: <userDir>/tessera-history/<tag-id>/<YYYY-MM-DD>.jsonl, UTC days, one [ts, value, quality] per line', () =>
  scene(async (dir) => {
    const n = history({ rows: [{ tag: 'PLC1/Level', mode: 'change' }] });
    const last = Date.UTC(2026, 2, 10, 23, 59, 59);
    mock.timers.tick(last - T0);
    tag('PLC1/Level', 1);
    mock.timers.tick(1000); // 2026-03-11T00:00:00Z
    tag('PLC1/Level', { a: [1, 2] });
    await n.entry.flush();
    const base = path.join(dir, 'tessera-history', '^p^l^c1%2f^level');
    assert.deepEqual(fs.readdirSync(base).sort(), ['2026-03-10.jsonl', '2026-03-11.jsonl']);
    assert.equal(fs.readFileSync(path.join(base, '2026-03-10.jsonl'), 'utf8'), `[${last},1,"good"]\n`);
    assert.equal(fs.readFileSync(path.join(base, '2026-03-11.jsonl'), 'utf8'), `[${last + 1000},{"a":[1,2]},"good"]\n`);
    await close(n);
  }));

test('buffer: nothing is written before 5 s, then one append; a second batch appends, never rewrites', () =>
  scene(async (dir) => {
    const n = history({ rows: [{ tag: 'B1/a', mode: 'change' }] });
    tag('B1/a', 1);
    mock.timers.tick(4999);
    await new Promise((r) => setImmediate(r));
    assert.equal(fs.existsSync(dayFile(dir, 'B1/a', T0)), false);
    mock.timers.tick(1);
    await n.entry.flush();
    assert.equal(lines(dayFile(dir, 'B1/a', T0)).length, 1);
    tag('B1/a', 2);
    mock.timers.tick(5000);
    await n.entry.flush();
    assert.deepEqual(
      lines(dayFile(dir, 'B1/a', T0)).map((s) => s[1]),
      [1, 2],
    );
    await close(n);
  }));

test('buffer: the 500th sample flushes without waiting for the timer', () =>
  scene(async (dir) => {
    const n = history({ rows: [{ tag: 'B2/*', mode: 'change' }] });
    for (let i = 0; i < 499; i++) tag(`B2/t${i}`, i);
    assert.equal(n.entry.buffered(), 499);
    tag('B2/t499', 499);
    await n.entry.flush();
    assert.equal(n.entry.buffered(), 0);
    assert.equal(fs.readdirSync(path.join(dir, 'tessera-history')).length, 500);
    await close(n);
  }));

// ------------------------------------------------------------------ retention and size cap
function seedDay(dir, name, day, bytes) {
  const d = path.join(dir, 'tessera-history', store.tagId(name));
  fs.mkdirSync(d, { recursive: true });
  const file = path.join(d, dayName(day));
  fs.writeFileSync(file, 'x'.repeat(bytes));
  return file;
}
const listing = (dir) =>
  fs
    .readdirSync(path.join(dir, 'tessera-history'), { recursive: true })
    .filter((f) => f.endsWith('.jsonl') && f.includes(path.sep))
    .sort();

test('built-in prune(before): deletes whole day files that end before the cutoff, nothing else', () =>
  scene(async (dir) => {
    const s = store.getHistoryStore('built-in')({ userDir: dir, maxMB: 500 });
    const root = path.join(dir, 'tessera-history');
    seedDay(dir, 'P1/a', T0 - 40 * DAY, 10);
    seedDay(dir, 'P1/a', T0 - 31 * DAY, 10); // ends before the cutoff (T0 - 30 days)
    const keep = seedDay(dir, 'P1/a', T0 - 29 * DAY, 10);
    seedDay(dir, 'P1/b', T0 - 45 * DAY, 10); // its folder is empty afterwards: removed
    fs.writeFileSync(path.join(root, store.tagId('P1/a'), 'notes.txt'), 'mine'); // not a day file: untouched
    fs.writeFileSync(path.join(root, 'loose.jsonl'), 'mine');
    await s.prune(T0 - 30 * DAY);
    assert.deepEqual(listing(dir), [path.join(store.tagId('P1/a'), path.basename(keep))]);
    assert.equal(fs.existsSync(path.join(root, store.tagId('P1/b'))), false);
    assert.equal(fs.readFileSync(path.join(root, store.tagId('P1/a'), 'notes.txt'), 'utf8'), 'mine');
    assert.equal(fs.existsSync(path.join(root, 'loose.jsonl')), true);
    // a file is never cut: the day that holds the cutoff stays whole
    const holds = seedDay(dir, 'P1/a', T0 - 30 * DAY, 10);
    await s.prune(T0 - 30 * DAY);
    assert.equal(fs.existsSync(holds), true);
  }));

test('built-in prune: the size cap deletes the oldest day files (across tags) until it fits', () =>
  scene(async (dir) => {
    const MB = 1024 * 1024;
    const s = store.getHistoryStore('built-in')({ userDir: dir, maxMB: 3 });
    seedDay(dir, 'P2/a', T0 - 3 * DAY, MB);
    seedDay(dir, 'P2/b', T0 - 4 * DAY, MB);
    seedDay(dir, 'P2/a', T0 - 2 * DAY, MB);
    seedDay(dir, 'P2/b', T0 - 1 * DAY, MB);
    await s.prune(0); // retention off: only the cap acts. 4 MB over 3 MB: the oldest file goes
    const a = store.tagId('P2/a');
    const b = store.tagId('P2/b');
    assert.deepEqual(
      listing(dir),
      [path.join(a, '2026-03-07.jsonl'), path.join(a, '2026-03-08.jsonl'), path.join(b, '2026-03-09.jsonl')].sort(),
    );
    await store.getHistoryStore('built-in')({ userDir: dir, maxMB: 1 }).prune(0); // a lower cap: two more
    assert.deepEqual(listing(dir), [path.join(b, '2026-03-09.jsonl')]);
  }));

test('node: retention (days) runs when it starts and every hour', () =>
  scene(
    async (dir) => {
      const old = seedDay(dir, 'P3/a', Date.UTC(2026, 2, 1), 10);
      const recent = seedDay(dir, 'P3/a', Date.UTC(2026, 2, 5), 10); // ends 03-06T00:00: past 5 days at 03-11T00:00
      const n = history({ rows: [{ tag: 'P3/a', mode: 'change' }], retention: 5, maxSize: 500 });
      await n.entry.lastPrune; // at start
      assert.equal(fs.existsSync(old), false);
      assert.equal(fs.existsSync(recent), true);
      mock.timers.tick(3600e3); // 00:30: the hourly run
      await n.entry.lastPrune;
      assert.equal(fs.existsSync(recent), false);
      await close(n);
      const last = n.entry.lastPrune;
      mock.timers.tick(3600e3);
      assert.equal(n.entry.lastPrune, last); // no timer after close
    },
    Date.UTC(2026, 2, 10, 23, 30),
  ));

test('node: the size cap (MB) is passed to the store, which applies it at the start', () =>
  scene(async (dir) => {
    const MB = 1024 * 1024;
    const a = seedDay(dir, 'P4/a', T0 - 2 * DAY, MB);
    const b = seedDay(dir, 'P4/a', T0 - 1 * DAY, MB);
    const n = history({ rows: [{ tag: 'P4/a', mode: 'change' }], retention: 30, maxSize: 1 });
    await n.entry.lastPrune;
    assert.equal(fs.existsSync(a), false);
    assert.equal(fs.existsSync(b), true);
    await close(n);
  }));

// ------------------------------------------------------------------ adapters
test('registerHistoryStore: a name and a factory are required; built-in is taken; the api exposes it', () => {
  const api = require('../nodes/lib/api.js')(fakeRED());
  assert.equal(typeof api.registerHistoryStore, 'function');
  for (const name of ['', 'My Store', 'Upper', '1x', undefined, 5, 'built-in', 'sqlite'])
    assert.throws(() => store.registerHistoryStore(name, () => ({})), /history store/, String(name));
  assert.throws(() => api.registerHistoryStore('ok-name', 'nope'), /factory/);
  assert.throws(() => api.registerHistoryStore('ok-name'), /factory/);
  assert.equal(store.getHistoryStore('ok-name'), undefined);
  const factory = () => ({ write() {}, query: async () => [] });
  api.registerHistoryStore('my-store', factory);
  assert.equal(store.getHistoryStore('my-store'), factory);
  assert.equal(typeof store.getHistoryStore('built-in'), 'function'); // the built-in goes through the same registry
});

test('a registered store gets the batch [{ tag, ts, value, quality }], its options, and its own prune', () =>
  scene(async () => {
    const got = { batches: [], pruned: [], options: null };
    store.registerHistoryStore('my-store', (options) => {
      got.options = options;
      return {
        write: (samples) => got.batches.push(samples),
        query: async () => [],
        prune: (before) => got.pruned.push(before),
      };
    });
    const n = history({ rows: [{ tag: 'A1/x', mode: 'change' }], store: 'my-store', retention: 2, maxSize: 7 });
    assert.equal(got.options.userDir, userDir);
    assert.equal(got.options.maxMB, 7);
    tag('A1/x', 5);
    await n.entry.flush();
    assert.deepEqual(got.batches, [[{ tag: 'A1/x', ts: T0, value: 5, quality: 'good' }]]);
    await n.entry.lastPrune;
    assert.deepEqual(got.pruned, [T0 - 2 * DAY]);
    assert.equal(n.lastStatus.fill, 'green');
    await close(n);
  }));

test('a store without prune is fine; an unknown store, or a factory that throws, shows on the status and records nothing', () =>
  scene(async () => {
    store.registerHistoryStore('no-prune', () => ({ write() {}, query: async () => [] }));
    const a = history({ rows: [{ tag: 'A2/x', mode: 'change' }], store: 'no-prune' });
    await a.entry.lastPrune;
    assert.equal(a.lastStatus.fill, 'green');
    await close(a);
    const b = history({ rows: [{ tag: 'A2/x', mode: 'change' }], store: 'never-registered' });
    assert.equal(b.lastStatus.fill, 'red');
    assert.match(b.lastStatus.text, /never-registered/);
    assert.equal(hub.history.has(b.id), false);
    assert.equal(hub.tagWatchers.has('A2/x'), false); // nothing started: no close handler either
    store.registerHistoryStore('throws', () => {
      throw new Error('no disk');
    });
    const c = history({ rows: [{ tag: 'A2/x', mode: 'change' }], store: 'throws' });
    assert.equal(c.lastStatus.fill, 'red');
    assert.match(c.lastStatus.text, /no disk/);
  }));

test('a failing adapter shows on the node status; the samples wait in a bounded buffer and are written when it recovers', () =>
  scene(async () => {
    let failing = true;
    const written = [];
    store.registerHistoryStore('flaky', () => ({
      write: async (samples) => {
        if (failing) throw new Error('connection refused');
        written.push(...samples);
      },
      query: async () => [],
    }));
    const n = history({ rows: [{ tag: 'F1/*', mode: 'change' }], store: 'flaky' });
    tag('F1/a', 1);
    tag('F1/a', 2);
    await n.entry.flush();
    assert.equal(n.lastStatus.fill, 'red');
    assert.match(n.lastStatus.text, /connection refused/);
    assert.match(n.lastStatus.text, /2 buffered/);
    assert.equal(n.entry.buffered(), 2);
    // a long outage: memory stays bounded, the oldest samples go first, and it is not retried on every sample
    for (let i = 0; i < 12000; i++) tag(`F1/t${i}`, i);
    assert.equal(n.entry.buffered(), 10000);
    await n.entry.flush();
    assert.equal(n.entry.buffered(), 10000);
    failing = false;
    mock.timers.tick(5000); // the timer retries
    await n.entry.flush();
    assert.equal(n.entry.buffered(), 0);
    assert.equal(n.lastStatus.fill, 'green');
    assert.equal(written.at(-1).tag, 'F1/t11999'); // the newest survived
    assert.equal(
      written.some((s) => s.tag === 'F1/a'),
      false, // the oldest were dropped
    );
    await close(n);
  }));

test('close with a store that fails: done is still called', () =>
  scene(async () => {
    store.registerHistoryStore('down', () => ({
      write: async () => {
        throw new Error('down');
      },
      query: async () => [],
    }));
    const n = history({ rows: [{ tag: 'F2/a', mode: 'change' }], store: 'down' });
    tag('F2/a', 1);
    await close(n); // resolves: done was called
  }));

// ------------------------------------------------------------------ read side
const sample = (ts, value, quality = 'good') => ({ tag: 'Q/a', ts, value, quality });

test('built-in query(tag, from, to, points): rows in the range from the day files of that tag, as [ts, value, quality]', () =>
  scene(async (dir) => {
    const s = store.getHistoryStore('built-in')({ userDir: dir, maxMB: 500 });
    await s.write([
      sample(T0 - 2 * DAY, 1),
      sample(T0 - DAY, 2),
      sample(T0, 3),
      sample(T0 + 1000, 4, 'bad'),
      { tag: 'Q/other', ts: T0, value: 99, quality: 'good' },
    ]);
    assert.deepEqual(await s.query('Q/a', T0 - DAY, T0 + 1000, 100), [
      [T0 - DAY, 2, 'good'],
      [T0, 3, 'good'],
      [T0 + 1000, 4, 'bad'],
    ]);
    assert.deepEqual(await s.query('Q/a', T0 + 1, T0 + 2, 100), []);
    assert.deepEqual(await s.query('Q/a', T0 + 1, T0 + 1000, 100), [[T0 + 1000, 4, 'bad']]);
    assert.deepEqual(await s.query('Q/unknown', 0, T0 * 2, 100), []);
    await assert.rejects(() => s.query('Q/a', 'x', 1, 1), /from/);
    // a line cut by a crash is skipped, the rest is read
    fs.appendFileSync(dayFile(dir, 'Q/a', T0), '[123,');
    assert.equal((await s.query('Q/a', T0, T0 + 1000, 100)).length, 2);
  }));

test('query downsamples numbers to the min and max of each interval, keeps a bad period, at most `points` rows', () => {
  const rows = [];
  for (let i = 0; i < 1000; i++) rows.push([i * 1000, i === 500 ? 1000 : i % 10, 'good']); // a spike at 500
  rows[300] = [300000, 5, 'stale'];
  const out = store.downsample(rows, 0, 999000, 30);
  assert.ok(out.length <= 30);
  assert.ok(
    out.some((r) => r[1] === 1000),
    'the spike survives',
  );
  assert.ok(
    out.some((r) => r[2] === 'stale'),
    'the gap survives',
  );
  assert.deepEqual(
    out,
    [...out].sort((a, b) => a[0] - b[0]),
  );
  assert.equal(store.downsample(rows, 0, 999000, 5000), rows); // fewer rows than points: as stored
  assert.equal(store.downsample(rows, 0, 999000, undefined), rows);
});

test('query returns the changes of a non-numeric tag unreduced', () => {
  const rows = Array.from({ length: 100 }, (_, i) => [i, i % 2 ? 'run' : 'stop', 'good']);
  assert.equal(store.downsample(rows, 0, 99, 10), rows);
});

test('hub.history: has(tag) says what a node records, query flushes the buffer first', () =>
  scene(async () => {
    const n = history({
      rows: [
        { tag: 'R1/a', mode: 'change' },
        { tag: 'R2/*', mode: 'periodic', interval: 5 },
      ],
    });
    assert.equal(n.entry.has('R1/a'), true);
    assert.equal(n.entry.has('R2/deep/b'), true);
    assert.equal(n.entry.has('R3/a'), false);
    tag('R1/a', 42); // still in the buffer
    assert.deepEqual(await n.entry.query('R1/a', T0 - 1, T0 + 1, 10), [[T0, 42, 'good']]);
    await close(n);
  }));

// ------------------------------------------------------------------ review fixes (L3/L4)
test('the "Write a store" snippet of the guide runs against the package main and registers its store', () => {
  const mdx = fs.readFileSync(path.join(__dirname, '..', 'docs/src/content/docs/guides/tag-history.mdx'), 'utf8');
  const section = mdx.slice(mdx.indexOf('## Write a store'));
  const code = /```js\n([\s\S]*?)```/.exec(section)[1];
  const mod = { exports: {} };
  // the package name resolves to its own main (the "exports" of package.json)
  new Function('module', 'require', code)(mod, require);
  assert.equal(typeof mod.exports, 'function', 'a Node-RED node file: module.exports = function (RED)');
  store.registerHistoryStore('my-store', () => null); // the snippet must replace it
  mod.exports(fakeRED());
  const made = store.getHistoryStore('my-store')({ userDir: '/x' });
  assert.equal(typeof made.write, 'function');
  assert.equal(typeof made.query, 'function');
});

test('tagId: at most 200 bytes, a readable start and a hash of the whole name; deterministic and different', () => {
  const cjk = '設備'.repeat(15) + '/温度'; // 30+ CJK characters: 3 bytes each, 9 chars per character once encoded
  const long = (tail) => `PLC1/${'Area/'.repeat(80)}${tail}`;
  const ids = [cjk, long('a'), long('b'), 'x'.repeat(400), 'x'.repeat(401), 'X'.repeat(300)].map(store.tagId);
  for (const id of ids) {
    assert.ok(id.length <= 200, `${id.length}`);
    assert.match(id, /^[a-z0-9_%^-]*(~[0-9a-f]{64})?$/);
  }
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(store.tagId(long('a')), store.tagId(long('a')));
  assert.ok(store.tagId(long('a')).startsWith('^p^l^c1%2f^area%2f^area'), 'readable start');
  assert.equal(store.tagId('PLC1/Level'), '^p^l^c1%2f^level'); // a short name is as before
});

// a regular file where a tag's folder should be: writing that tag fails, the others do not
function block(dir, name) {
  fs.mkdirSync(path.join(dir, 'tessera-history'), { recursive: true });
  fs.writeFileSync(path.join(tagDir(dir, name)), 'in the way');
}

test('built-in write: each tag/day group on its own; a failure reports only the unwritten samples', () =>
  scene(async (dir) => {
    const s = store.getHistoryStore('built-in')({ userDir: dir, maxMB: 500 });
    const cjk = '設備'.repeat(15);
    block(dir, 'G1/bad');
    const good = (t, v) => ({ tag: t, ts: T0, value: v, quality: 'good' });
    const bad = { tag: 'G1/bad', ts: T0, value: 2, quality: 'good' };
    await assert.rejects(
      () => s.write([good('G1/a', 1), bad, good(cjk, 3), good('G1/c', 4)]),
      (err) => {
        assert.deepEqual(err.unwritten, [bad]);
        return true;
      },
    );
    for (const t of ['G1/a', cjk, 'G1/c']) assert.equal(lines(dayFile(dir, t, T0)).length, 1, t);
  }));

test('node: one tag that cannot be written never blocks the others, and a retry never duplicates a line', () =>
  scene(async (dir) => {
    block(dir, 'G2/bad');
    const n = history({ rows: [{ tag: 'G2/*', mode: 'change' }] });
    tag('G2/a', 1);
    tag('G2/bad', 2);
    tag('G2/b', 3);
    await n.entry.flush();
    assert.equal(n.lastStatus.fill, 'red');
    assert.equal(n.entry.buffered(), 1); // only the unwritten one waits
    for (let i = 0; i < 3; i++) {
      mock.timers.tick(5000);
      await n.entry.flush();
    }
    assert.equal(n.entry.buffered(), 1);
    assert.equal(lines(dayFile(dir, 'G2/a', T0)).length, 1);
    assert.equal(lines(dayFile(dir, 'G2/b', T0)).length, 1);
    await close(n);
  }));

test('a closed node never arms its timer or writes again, even with a store that fails', () =>
  scene(async () => {
    let writes = 0;
    store.registerHistoryStore('failing-after', () => ({
      write: async () => {
        writes++;
        throw new Error('down');
      },
      query: async () => [],
    }));
    const n = history({ rows: [{ tag: 'C1/a', mode: 'change' }], store: 'failing-after' });
    tag('C1/a', 1);
    await close(n);
    const after = writes;
    assert.ok(after >= 1);
    for (let i = 0; i < 4; i++) {
      mock.timers.tick(5000);
      await new Promise((r) => setImmediate(r));
    }
    assert.equal(writes, after);
  }));

test('the size cap never deletes a file of the current UTC day', () =>
  scene(async (dir) => {
    const MB = 1024 * 1024;
    const s = store.getHistoryStore('built-in')({ userDir: dir, maxMB: 1 });
    const t1 = seedDay(dir, 'D1/a', T0, 2 * MB);
    const t2 = seedDay(dir, 'D1/b', T0 + 1000, MB);
    const old = seedDay(dir, 'D1/a', T0 - DAY, MB);
    await s.prune(0);
    assert.equal(fs.existsSync(old), false); // yesterday's goes
    assert.equal(fs.existsSync(t1), true);
    assert.equal(fs.existsSync(t2), true);
  }));

test('prune only touches folders named like a tag id and files named like a real UTC date', () =>
  scene(async (dir) => {
    const s = store.getHistoryStore('built-in')({ userDir: dir, maxMB: 500 });
    const root = path.join(dir, 'tessera-history');
    const mine = (folder, file) => {
      fs.mkdirSync(path.join(root, folder), { recursive: true });
      fs.writeFileSync(path.join(root, folder, file), 'keep');
      return path.join(root, folder, file);
    };
    const foreign = mine('my notes..', '2001-01-01.jsonl'); // not a tag id
    const upper = mine('Plc1', '2001-01-01.jsonl'); // capitals are never in an id
    const fake = mine(store.tagId('E1/a'), '2001-02-31.jsonl'); // not a date
    const real = mine(store.tagId('E1/a'), '2001-02-01.jsonl');
    const hashed = mine(store.tagId('x'.repeat(400)), '2001-01-01.jsonl'); // the long form is a tag id
    await s.prune(T0);
    for (const f of [foreign, upper, fake]) assert.equal(fs.existsSync(f), true, f);
    assert.equal(fs.existsSync(real), false);
    assert.equal(fs.existsSync(hashed), false);
  }));

test('the guide says what the review found: today is kept by the cap, a tag in two nodes is written twice', () => {
  const mdx = fs.readFileSync(path.join(__dirname, '..', 'docs/src/content/docs/guides/tag-history.mdx'), 'utf8');
  assert.match(mdx, /current UTC day/);
  assert.match(mdx, /two history nodes[^.]*same tag[^.]*duplicate/i);
});

// ================================================================== GET /<path>/history (#267, part 2 of #160)
/** GET `url` on the test server → { status, headers, text, body } (body is the parsed JSON, or null). */
const get = (url) =>
  new Promise((resolve, reject) =>
    http
      .get(`http://127.0.0.1:${server.address().port}${url}`, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => {
          let body = null;
          try {
            body = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, text, body });
        });
      })
      .on('error', reject),
  );
const builtIn = (dir) => store.getHistoryStore('built-in')({ userDir: dir, maxMB: 500 });
const rowsOf = (tagName, n, f) =>
  Array.from({ length: n }, (_, i) => ({ tag: tagName, ts: T0 - (n - i) * 1000, value: f(i), quality: 'good' }));
const range = (extra = '', span = DAY) => `from=${T0 - span}&to=${T0}${extra}`; // the buckets span the range asked

test('history route: a logged numeric tag comes back reduced to min and max per interval, at most `points` rows', () =>
  scene(async (dir) => {
    const n = history({ rows: [{ tag: 'HR1/level', mode: 'change' }] });
    const samples = rowsOf('HR1/level', 1000, (i) => (i === 500 ? 1000 : i % 10));
    await builtIn(dir).write(samples);
    const r = await get(`/tessera/history?tag=HR1/level&${range('&points=30', 1000e3)}`);
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /application\/json/);
    const out = r.body.tags['HR1/level'];
    assert.ok(out.length > 3 && out.length <= 30, `rows: ${out.length}`);
    assert.ok(
      out.some((x) => x[1] === 1000),
      'the spike survives',
    );
    assert.deepEqual(out[0].length, 3);
    assert.deepEqual(
      out,
      [...out].sort((a, b) => a[0] - b[0]),
    );
    // no points: the default is 1000, so 1000 rows come back as stored
    assert.equal(
      (await get(`/tessera/history?tag=HR1/level&${range('', 1000e3)}`)).body.tags['HR1/level'].length,
      1000,
    );
    await close(n);
  }));

// a chart asks the route for its range and the live append goes on: with the SQLite store (#297) the node writes the
// tag, the route reads it back reduced, and what is still in the buffer is in the answer too
let hasSqlite = true;
try {
  require('node:sqlite');
} catch {
  hasSqlite = false;
}
test(
  'history route with store sqlite: a recorded tag comes back over HTTP, reduced, with the buffered samples',
  { skip: !hasSqlite && 'node:sqlite is not available on this Node.js' },
  () =>
    scene(async (dir) => {
      const n = history({ rows: [{ tag: 'HQ1/level', mode: 'change' }], store: 'sqlite' });
      assert.equal(n.lastStatus.fill, 'green');
      for (let i = 0; i < 100; i++) {
        mock.timers.setTime(T0 + i * 1000);
        tag('HQ1/level', i === 50 ? 500 : i);
      }
      await n.entry.flush(); // written to the database, not to a day file
      assert.equal(fs.existsSync(path.join(dir, 'tessera-history')), false);
      assert.ok(fs.existsSync(path.join(dir, 'tessera-history.db')));
      mock.timers.setTime(T0 + 100e3);
      tag('HQ1/level', 7); // still in the buffer
      const r = await get(`/tessera/history?tag=HQ1/level&from=${T0}&to=${T0 + 100e3}&points=30`);
      assert.equal(r.status, 200);
      const out = r.body.tags['HQ1/level'];
      assert.ok(out.length > 3 && out.length <= 31, `rows: ${out.length}`); // 30 from the store, 1 from the buffer
      assert.ok(out.some((x) => x[1] === 500)); // the spike survives
      assert.deepEqual(out.at(-1), [T0 + 100e3, 7, 'good']);
      await close(n);
      require('../nodes/lib/history-sqlite.js').closeAll();
    }),
);

test('history route: points is clamped to 3..1000 (a numeric tag never returns more than asked, nor more than 1000)', () =>
  scene(async (dir) => {
    const n = history({ rows: [{ tag: 'HR2/a', mode: 'change' }] });
    await builtIn(dir).write(rowsOf('HR2/a', 2500, (i) => i));
    const big = await get(`/tessera/history?tag=HR2/a&${range('&points=99999', 2500e3)}`);
    assert.equal(big.status, 200);
    assert.ok(big.body.tags['HR2/a'].length <= 1000 && big.body.tags['HR2/a'].length > 500);
    const small = await get(`/tessera/history?tag=HR2/a&${range('&points=0', 2500e3)}`);
    assert.equal(small.status, 200);
    assert.ok(small.body.tags['HR2/a'].length <= 3);
    await close(n);
  }));

test('history route: a non-numeric tag returns its changes, not reduced', () =>
  scene(async (dir) => {
    const n = history({ rows: [{ tag: 'HR3/state', mode: 'change' }] });
    await builtIn(dir).write(rowsOf('HR3/state', 50, (i) => (i % 2 ? 'run' : 'stop')));
    const r = await get(`/tessera/history?tag=HR3/state&${range('&points=10')}`);
    assert.equal(r.body.tags['HR3/state'].length, 50);
    assert.deepEqual(r.body.tags['HR3/state'][1].slice(1), ['run', 'good']);
    await close(n);
  }));

test('history route: several `tag` params answer one entry each, whichever node records them; `to` defaults to now', () =>
  scene(async (dir) => {
    const a = history({ rows: [{ tag: 'HR4/a', mode: 'change' }] });
    const b = history({ rows: [{ tag: 'HR4/*', mode: 'change' }] });
    await builtIn(dir).write([...rowsOf('HR4/a', 3, (i) => i), ...rowsOf('HR4/b', 2, (i) => 10 + i)]);
    const r = await get(`/tessera/history?tag=HR4/a&tag=HR4/b&tag=HR4/a&from=${T0 - DAY}`);
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body.tags).sort(), ['HR4/a', 'HR4/b']);
    assert.equal(r.body.tags['HR4/a'].length, 3);
    assert.deepEqual(
      r.body.tags['HR4/b'].map((x) => x[1]),
      [10, 11],
    );
    await close(a);
    await close(b);
  }));

test('history route: samples still in the buffer (not flushed yet) are in the answer', () =>
  scene(async (dir) => {
    const n = history({ rows: [{ tag: 'HR5/a', mode: 'change' }] });
    tag('HR5/a', 42);
    assert.equal(n.entry.buffered(), 1);
    assert.equal(fs.existsSync(tagDir(dir, 'HR5/a')), false); // nothing on disk yet
    const r = await get(`/tessera/history?tag=HR5/a&from=${T0 - 1000}&to=${T0 + 1000}`);
    assert.deepEqual(r.body.tags['HR5/a'], [[T0, 42, 'good']]);
    await close(n);
  }));

test('history route: a bad range, points or tag list is a 400 with a JSON error, never a stack', () =>
  scene(async () => {
    const n = history({ rows: [{ tag: 'HR6/a', mode: 'change' }] });
    const many = Array.from({ length: 51 }, (_, i) => `tag=HR6/a${i}`).join('&');
    const bad = [
      ['', /tag/], // no tag at all
      ['tag=', /tag/],
      ['tag=HR6/a', /from/], // from is required
      ['tag=HR6/a&from=abc&to=5', /from/],
      ['tag=HR6/a&from=-5&to=5', /from/],
      ['tag=HR6/a&from=1.5&to=5', /from/],
      ['tag=HR6/a&from=1&from=2&to=5', /from/], // a repeated number
      ['tag=HR6/a&from=1&to=abc', /to/],
      ['tag=HR6/a&from=10&to=5', /from.*to|to.*from/],
      [`tag=HR6/a&from=0&to=${367 * DAY}`, /366/], // span over the cap
      ['tag=HR6/a&from=1&to=5&points=abc', /points/],
      ['tag=HR6/a&from=1&to=5&points=-1', /points/],
      ['tag=HR6/a&from=1&to=5&points=1&points=2', /points/],
      [`${many}&from=1&to=5`, /50/],
      ['tag[x]=1&from=1&to=5', /tag/], // express turns this into an object
    ];
    for (const [q, why] of bad) {
      const r = await get(`/tessera/history?${q}`);
      assert.equal(r.status, 400, q);
      assert.equal(r.headers['cache-control'], 'no-store', q);
      assert.match(r.body.error, why, q);
      assert.doesNotMatch(r.text, /\bat .*\.js|node_modules/, q);
    }
    // the edge of the span cap is fine
    assert.equal((await get(`/tessera/history?tag=HR6/a&from=0&to=${366 * DAY}`)).status, 200);
    await close(n);
  }));

test('history route: a tag no node records is a 404 and no file is read: not even a planted day file, nor a path as a tag', () =>
  scene(async (dir) => {
    const n = history({ rows: [{ tag: 'HR7/logged', mode: 'change' }] });
    const s = builtIn(dir);
    await s.write([
      { tag: 'HR7/secret', ts: T0 - 1000, value: 'TOPSECRET', quality: 'good' },
      { tag: 'HR7/logged', ts: T0 - 1000, value: 1, quality: 'good' },
    ]);
    fs.mkdirSync(path.join(dir, 'outside'));
    fs.writeFileSync(path.join(dir, 'outside', '2026-03-10.jsonl'), '[1,"TOPSECRET","good"]\n');
    const read = mock.method(fs.promises, 'readFile');
    const readdir = mock.method(fs.promises, 'readdir');
    try {
      for (const q of [
        'tag=HR7/secret',
        'tag=HR7/logged&tag=HR7/secret', // one unlogged tag fails the request: nothing of the logged one either
        'tag=../outside',
        'tag=..%2Foutside',
        'tag=HR7/',
        'tag=HR7/*',
      ]) {
        const r = await get(`/tessera/history?${q}&${range()}`);
        assert.equal(r.status, 404, q);
        assert.equal(r.headers['cache-control'], 'no-store', q);
        assert.doesNotMatch(r.text, /TOPSECRET|"HR7\/logged":/, q);
        assert.match(r.body.error, /not recorded/, q);
        assert.ok(Array.isArray(r.body.unknown) && r.body.unknown.length >= 1, q);
      }
      assert.equal(read.mock.callCount(), 0, 'no day file was opened');
      assert.equal(readdir.mock.callCount(), 0, 'no folder was listed');
    } finally {
      read.mock.restore();
      readdir.mock.restore();
    }
    await close(n);
  }));

test('history route: a store that fails is a 500 with a short message, no stack, no path, and it is logged', () =>
  scene(async () => {
    store.registerHistoryStore('hr-boom', () => ({
      write() {},
      query: () => Promise.reject(new Error('disk exploded at /secret/path/file.jsonl')),
    }));
    const n = history({ rows: [{ tag: 'HR8/a', mode: 'change' }], store: 'hr-boom' });
    const r = await get(`/tessera/history?tag=HR8/a&${range()}`);
    assert.equal(r.status, 500);
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.deepEqual(r.body, { error: 'the history could not be read' });
    assert.doesNotMatch(r.text, /disk exploded|secret|\bat /);
    assert.ok(
      logged.some((m) => /disk exploded/.test(m)),
      'the cause is in the Node-RED log',
    );
    await close(n);
  }));

test('history route: Cache-Control is no-store on a good answer too; other dashboard routes are unchanged', () =>
  scene(async (dir) => {
    const n = history({ rows: [{ tag: 'HR9/a', mode: 'change' }] });
    await builtIn(dir).write(rowsOf('HR9/a', 2, (i) => i));
    const r = await get(`/tessera/history?tag=HR9/a&${range()}`);
    assert.equal(r.status, 200);
    assert.equal(r.headers['cache-control'], 'no-store');
    const css = await get('/tessera/brand.css'); // a neighbour route still answers
    assert.equal(css.status, 200);
    assert.match(css.headers['content-type'], /text\/css/);
    await close(n);
  }));

// ------------------------------------------------------------------ review of #267 (L3/L4)
const tick = () => new Promise((r) => setImmediate(r)); // setImmediate is not mocked by scene()
const numeric = (n) => Array.from({ length: n }, (_, i) => [i * 1000, i === 500 ? 1000 : i % 10, 'good']);

test('reduce (the streaming bucketing): the same rows as downsample, a spike and a gap survive, small data is as stored', () => {
  const rows = numeric(1000);
  rows[300] = [300000, 5, 'stale'];
  for (const points of [3, 30, 999, 1000, 5000]) {
    assert.deepEqual(
      store.reduce(rows, 0, 999000, points),
      store.downsample(rows, 0, 999000, points),
      `points ${points}`,
    );
  }
  const out = store.reduce(rows, 0, 999000, 30);
  assert.ok(out.length <= 30);
  assert.ok(out.some((r) => r[1] === 1000));
  assert.ok(out.some((r) => r[2] === 'stale'));
  assert.deepEqual(store.reduce(rows, 0, 999000, 5000), rows);
  assert.deepEqual(store.reduce([], 0, 10, 30), []);
  assert.throws(() => store.reduce('abc', 0, 10, 30), /array/);
  assert.throws(() => store.reduce({}, 0, 10, 30), /array/);
});

test('reduce: a state tag keeps its changes only, at most 10 000, and says when it dropped some', () => {
  const same = [
    [1, 'run', 'good'],
    [2, 'run', 'good'],
    [3, 'stop', 'good'],
    [4, 'stop', 'bad'],
    [5, 'stop', 'good'],
    [6, 'run', 'good'],
  ];
  assert.deepEqual(store.reduce(same, 0, 10, 100), [same[0], same[2], same[3], same[4], same[5]]);
  const many = Array.from({ length: 12000 }, (_, i) => [i, i % 2 ? 'a' : 'b', 'good']);
  const out = store.reduce(many, 0, 12000, 10);
  assert.equal(out.length, 10000);
  assert.equal(out.truncated, true);
  assert.equal(store.reduce(same, 0, 10, 100).truncated, undefined);
  // numbers and states of one tag come back together, by time
  const mixed = [
    [1, 1, 'good'],
    [2, 'x', 'good'],
    [3, 2, 'good'],
    [4, 'y', 'good'],
    [5, 3, 'good'],
  ];
  assert.deepEqual(store.reduce(mixed, 0, 10, 3), [
    [1, 1, 'good'],
    [2, 'x', 'good'],
    [3, 2, 'good'],
    [4, 'y', 'good'],
    [5, 3, 'good'],
  ]);
  const big = [...numeric(100), [50500, 'x', 'good']];
  const o = store.reduce(big, 0, 99000, 6);
  assert.ok(o.some((r) => r[1] === 'x'));
  assert.deepEqual(
    o,
    [...o].sort((a, b) => a[0] - b[0]),
  );
});

test('built-in query streams: the same rows as downsample over what was written, states as changes, truncated flag', () =>
  scene(async (dir) => {
    const s = builtIn(dir);
    const rows = numeric(3000).map((r) => ({ tag: 'ST/a', ts: T0 - 3000e3 + r[0], value: r[1], quality: r[2] }));
    await s.write(rows);
    const all = rows.map((r) => [r.ts, r.value, r.quality]);
    assert.deepEqual(await s.query('ST/a', T0 - 3000e3, T0, 90), store.downsample(all, T0 - 3000e3, T0, 90));
    assert.deepEqual(await s.query('ST/a', T0 - 3000e3, T0, 5000), all);
    await s.write(
      Array.from({ length: 10500 }, (_, i) => ({
        tag: 'ST/s',
        ts: T0 - 20000e3 + i * 1000,
        value: i,
        quality: 'good',
      })),
    ); // numbers
    await s.write(
      Array.from({ length: 10500 }, (_, i) => ({
        tag: 'ST/t',
        ts: T0 - 20000e3 + i * 1000,
        value: `v${i}`,
        quality: 'good',
      })),
    );
    const t = await s.query('ST/t', T0 - 20000e3, T0, 1000);
    assert.equal(t.length, 10000);
    assert.equal(t.truncated, true);
    assert.equal((await s.query('ST/s', T0 - 20000e3, T0, 1000)).truncated, undefined);
  }));

test('built-in query: a 13-day 1 Hz tag is read with a 96 MB heap (the old code read every row into memory first)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-history-mem-'));
  try {
    const first = Date.UTC(2026, 0, 1);
    const days = 13;
    fs.mkdirSync(path.join(dir, 'tessera-history', store.tagId('MEM/a')), { recursive: true });
    for (let d = 0; d < days; d++) {
      const ts = first + d * DAY;
      const text = Array.from({ length: 86400 }, (_, i) => `[${ts + i * 1000},${i % 97},"good"]`).join('\n') + '\n';
      fs.writeFileSync(path.join(dir, 'tessera-history', store.tagId('MEM/a'), dayName(ts)), text);
    }
    const code = `
      const store = require(process.argv[1]);
      const s = store.getHistoryStore('built-in')({ userDir: process.argv[2], maxMB: 500 });
      const from = Number(process.argv[3]);
      s.query('MEM/a', from, from + ${days} * 864e5, 1000).then((rows) => {
        console.log(JSON.stringify({ n: rows.length, maxRSS: process.resourceUsage().maxRSS }));
      });`;
    const r = require('node:child_process').spawnSync(
      process.execPath,
      ['--max-old-space-size=96', '-e', code, require.resolve('../nodes/lib/history-store.js'), dir, String(first)],
      { encoding: 'utf8', timeout: 120000 },
    );
    assert.equal(r.status, 0, r.stderr.slice(0, 400));
    const out = JSON.parse(r.stdout);
    assert.ok(out.n > 100 && out.n <= 1000, `rows: ${out.n}`);
    console.log(
      `# memory test: ${days * 86400} rows read, ${out.n} returned, max RSS ${(out.maxRSS / 1024).toFixed(0)} MB`,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('history route: a state tag over the cap is answered with its first 10 000 changes and listed in `truncated`', () =>
  scene(async (dir) => {
    const n = history({
      rows: [
        { tag: 'HT1/state', mode: 'change' },
        { tag: 'HT1/num', mode: 'change' },
      ],
    });
    await builtIn(dir).write([
      ...Array.from({ length: 10500 }, (_, i) => ({
        tag: 'HT1/state',
        ts: T0 - 20000e3 + i * 1000,
        value: `s${i}`,
        quality: 'good',
      })),
      ...rowsOf('HT1/num', 5, (i) => i),
    ]);
    const r = await get(`/tessera/history?tag=HT1/state&tag=HT1/num&${range('', 20000e3)}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.tags['HT1/state'].length, 10000);
    assert.equal(r.body.tags['HT1/num'].length, 5);
    assert.deepEqual(r.body.truncated, ['HT1/state']);
    assert.equal((await get(`/tessera/history?tag=HT1/num&${range()}`)).body.truncated, undefined); // not listed when nothing was dropped
    await close(n);
  }));

test('history route: a store that returns more rows than asked (an adapter) is reduced the same way', () =>
  scene(async () => {
    store.registerHistoryStore('hr-wide', () => ({
      write() {},
      query: async () => numeric(2000).map((r) => [T0 - 2000e3 + r[0], r[1], r[2]]),
    }));
    const n = history({ rows: [{ tag: 'HW/a', mode: 'change' }], store: 'hr-wide' });
    const r = await get(`/tessera/history?tag=HW/a&${range('&points=60', 2000e3)}`);
    assert.equal(r.status, 200);
    assert.ok(r.body.tags['HW/a'].length <= 60 && r.body.tags['HW/a'].length > 3);
    assert.ok(r.body.tags['HW/a'].some((x) => x[1] === 1000)); // the spike
    await close(n);
  }));

test('history route: the tags are queried one after another', () =>
  scene(async () => {
    let active = 0;
    let max = 0;
    let calls = 0;
    store.registerHistoryStore('hr-seq', () => ({
      write() {},
      async query() {
        calls++;
        max = Math.max(max, ++active);
        for (let i = 0; i < 5; i++) await tick();
        active--;
        return [];
      },
    }));
    const n = history({ rows: [{ tag: 'HQ/*', mode: 'change' }], store: 'hr-seq' });
    const r = await get(`/tessera/history?tag=HQ/a&tag=HQ/b&tag=HQ/c&tag=HQ/d&${range()}`);
    assert.equal(r.status, 200);
    assert.equal(calls, 4);
    assert.equal(max, 1);
    await close(n);
  }));

test('history route: a node whose has() throws is a 500, not a crash', () =>
  scene(async () => {
    hub.history.set('hr-throws', {
      has() {
        throw new Error('boom has');
      },
    });
    try {
      const r = await get(`/tessera/history?tag=HX/a&${range()}`);
      assert.equal(r.status, 500);
      assert.deepEqual(r.body, { error: 'the history could not be read' });
      assert.equal(r.headers['cache-control'], 'no-store');
    } finally {
      hub.history.delete('hr-throws');
    }
  }));

test('history route: a store whose query returns something that is not an array is a 500', () =>
  scene(async () => {
    for (const bad of [{}, 'abc', null, 5]) {
      store.registerHistoryStore('hr-nonarray', () => ({ write() {}, query: async () => bad }));
      const n = history({ rows: [{ tag: 'HN/a', mode: 'change' }], store: 'hr-nonarray' });
      const r = await get(`/tessera/history?tag=HN/a&${range()}`);
      assert.equal(r.status, 500, JSON.stringify(bad));
      assert.deepEqual(r.body, { error: 'the history could not be read' });
      await close(n);
    }
  }));

/** An in-memory store whose write can be held (gate) or made to fail. */
function memStore(name) {
  const m = { rows: [], order: [], fail: false, gate: null };
  store.registerHistoryStore(name, () => ({
    async write(samples) {
      if (m.gate) await m.gate;
      if (m.fail) throw new Error('store down');
      m.rows.push(...samples.map((s) => [s.ts, s.value, s.quality]));
      m.order.push('written');
    },
    async query(_tag, from, to) {
      m.order.push('query');
      return m.rows.filter((r) => r[0] >= from && r[0] <= to);
    },
  }));
  return m;
}

test('history route: the answer waits for a write in flight and includes a sample pushed while it ran', () =>
  scene(async () => {
    const m = memStore('hr-mem1');
    const n = history({ rows: [{ tag: 'HF/a', mode: 'change' }], store: 'hr-mem1' });
    tag('HF/a', 1);
    let release;
    m.gate = new Promise((r) => (release = r));
    const flushing = n.entry.flush(); // the write is in flight, held
    mock.timers.tick(1000);
    tag('HF/a', 2); // pushed meanwhile: in the buffer
    let called;
    const reached = new Promise((r) => (called = r));
    const query = n.entry.query;
    n.entry.query = (...a) => (called(), query(...a)); // the route reached the node
    const p = get(`/tessera/history?tag=HF/a&from=${T0 - 1000}&to=${T0 + 5000}`);
    await reached;
    for (let i = 0; i < 5; i++) await tick();
    assert.deepEqual(m.order, [], 'the query has not read the store yet');
    release();
    await flushing;
    const r = await p;
    assert.deepEqual(m.order.slice(0, 2), ['written', 'query']);
    assert.deepEqual(r.body.tags['HF/a'], [
      [T0, 1, 'good'],
      [T0 + 1000, 2, 'good'],
    ]);
    await close(n);
  }));

test('history route: with a failing store the buffered samples are in the answer, and nothing is repeated after it recovers', () =>
  scene(async () => {
    const m = memStore('hr-mem2');
    const n = history({ rows: [{ tag: 'HG/a', mode: 'change' }], store: 'hr-mem2' });
    m.fail = true;
    tag('HG/a', 1);
    mock.timers.tick(1000);
    tag('HG/a', 2);
    await n.entry.flush(); // fails: both stay in the buffer
    assert.equal(n.entry.buffered(), 2);
    const url = `/tessera/history?tag=HG/a&from=${T0 - 1000}&to=${T0 + 5000}`;
    const want = [
      [T0, 1, 'good'],
      [T0 + 1000, 2, 'good'],
    ];
    assert.deepEqual((await get(url)).body.tags['HG/a'], want);
    m.fail = false;
    await n.entry.flush();
    assert.equal(n.entry.buffered(), 0);
    assert.deepEqual((await get(url)).body.tags['HG/a'], want); // written once: no duplicate
    // a sample both in the store and still in the buffer (a write that started during the read) is not repeated
    tag('HG/a', 3);
    m.rows.push([T0 + 1000, 3, 'good']);
    assert.equal((await get(url)).body.tags['HG/a'].filter((r) => r[1] === 3).length, 1);
    await close(n);
  }));

test('history route: odd query shapes: only whole decimal ms are numbers; tag[]= lists are fine, tag[a]= is not', () =>
  scene(async () => {
    const n = history({ rows: [{ tag: 'HV/*', mode: 'change' }] });
    for (const q of [
      'tag=HV/A&from=1e3&to=5000',
      'tag=HV/A&from=0x10&to=5000',
      'tag=HV/A&from=%2B5&to=5000',
      'tag=HV/A&from=+5&to=5000',
      'tag=HV/A&from=1&to=5&points=1000.0',
      'tag=HV/A&from=1&to=5&points=',
      'tag[a]=x&from=1&to=5',
      'tag[a][b]=x&from=1&to=5',
      'tag=HV/A&from=&to=5',
    ]) {
      const r = await get(`/tessera/history?${q}`);
      assert.equal(r.status, 400, q);
      assert.equal(typeof r.body.error, 'string', q);
    }
    for (const q of [
      'tag[]=HV/A&tag[]=HV/B&from=1&to=5',
      'tag=HV/A&from=00000001&to=00000005',
      'tag=HV/A&from=1&to=5&points=0003',
    ]) {
      assert.equal((await get(`/tessera/history?${q}`)).status, 200, q);
    }
    assert.deepEqual(Object.keys((await get('/tessera/history?tag[]=HV/A&tag[]=HV/B&from=1&to=5')).body.tags), [
      'HV/A',
      'HV/B',
    ]);
    await close(n);
  }));

test('history route: every path read for a logged prefix tag stays under <root>/<tag-id>, whatever the name', () =>
  scene(async (dir) => {
    const n = history({ rows: [{ tag: 'HS/*', mode: 'change' }] });
    await n.entry.lastPrune;
    const root = path.join(dir, 'tessera-history');
    const touched = [];
    const spy = (obj, name) => {
      const orig = obj[name];
      mock.method(obj, name, (...a) => (touched.push(String(a[0])), orig.apply(obj, a)));
    };
    spy(fs, 'createReadStream');
    for (const k of ['readdir', 'readFile', 'stat', 'open', 'opendir']) spy(fs.promises, k);
    spy(fs, 'readFileSync');
    spy(fs, 'readdirSync');
    try {
      for (const name of [
        'HS/../../etc/passwd',
        'HS/..',
        'HS/a/../../b',
        'HS/%00x',
        'HS/' + 'x'.repeat(400),
        'HS/é.\\x',
      ]) {
        mkdirp(path.join(root, store.tagId(name)));
        fs.writeFileSync(dayFile(dir, name, T0), '[' + T0 + ',1,"good"]\n');
        const r = await get(`/tessera/history?tag=${encodeURIComponent(name)}&${range()}`);
        assert.equal(r.status, 200, name);
        assert.deepEqual(r.body.tags[name], [[T0, 1, 'good']], name);
      }
    } finally {
      mock.restoreAll?.();
    }
    const asked = new Set(touched.filter((p) => p.startsWith(root)));
    assert.ok(touched.length >= 6, 'something was read');
    for (const p of touched) {
      const rel = path.relative(root, p);
      assert.ok(rel && !rel.startsWith('..') && !path.isAbsolute(rel), `outside the root: ${p}`);
      assert.ok(rel.split(path.sep).length >= 1 && /^[a-z0-9_%^~-]+(\/|$)/.test(rel), `not a tag id: ${p}`);
    }
    assert.ok(asked.size >= 1);
    await close(n);
  }));
const mkdirp = (d) => fs.mkdirSync(d, { recursive: true });

test('the guide and the catalog say: `truncated`, the 10 000 state rows, a tag in two nodes is answered by the first', () => {
  const mdx = fs.readFileSync(path.join(__dirname, '..', 'docs/src/content/docs/guides/tag-history.mdx'), 'utf8');
  const cat = fs.readFileSync(path.join(__dirname, '..', 'ui/scripts/build-catalog.mjs'), 'utf8');
  for (const text of [
    mdx.slice(mdx.indexOf('## HTTP endpoint'), mdx.indexOf('## Write a store')),
    cat.slice(cat.indexOf('endpoint:')),
  ]) {
    assert.match(text, /truncated/);
    assert.match(text, /10[ ,\u202f]?000/);
    assert.match(text, /first (history )?node/i);
  }
});

const DAY_MS = 86400000;
// review of #267 (R3/R4-stream-error): a day file that cannot be read rejects the query (→ 500), it never hangs or
// crashes; one pruned between the listing and the read is simply not there
test('built-in query: an unreadable day file rejects; a file pruned meanwhile is skipped', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'th-err-'));
  try {
    const s = builtIn(dir);
    await s.write([
      { tag: 'ER/a', ts: T0, value: 1, quality: 'good' },
      { tag: 'ER/a', ts: T0 + DAY_MS, value: 2, quality: 'good' },
    ]);
    const first = dayFile(dir, 'ER/a', T0);
    fs.chmodSync(first, 0o000);
    const within = (p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('hung')), 2000))]);
    if (process.getuid && process.getuid() !== 0)
      await assert.rejects(within(s.query('ER/a', T0 - 1, T0 + 2 * DAY_MS, 100)), (e) => e.code === 'EACCES');
    fs.chmodSync(first, 0o644);
    const readdir = fs.promises.readdir;
    fs.promises.readdir = async (d, o) => {
      const list = await readdir(d, o);
      if (d === path.dirname(first)) fs.unlinkSync(first); // pruned after the listing, before the read
      return list;
    };
    try {
      assert.deepEqual(
        (await within(s.query('ER/a', T0 - 1, T0 + 2 * DAY_MS, 100))).map((r) => r[1]),
        [2],
      );
    } finally {
      fs.promises.readdir = readdir;
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ================================================================== per tag: Keep and aggregation (#299)
test('cleanRows: keep (days, blank = the node Keep) and agg (minmax by default, avg, min, max) per row', () => {
  const { rows, rejected } = cleanRows([
    { tag: 'K/a', keep: '7', agg: 'avg' },
    { tag: 'K/b', keep: ' ', agg: '' },
    { tag: 'K/c', keep: 365, agg: 'max' },
    { tag: 'K/d', agg: 'min' },
    { tag: 'K/e', keep: '0' },
    { tag: 'K/f', keep: 'x' },
    { tag: 'K/g', agg: 'median' },
  ]);
  assert.deepEqual(
    rows.map((r) => [r.tag, r.keep, r.agg]),
    [
      ['K/a', 7, 'avg'],
      ['K/b', null, 'minmax'],
      ['K/c', 365, 'max'],
      ['K/d', null, 'min'],
    ],
  );
  assert.deepEqual(
    rejected.map((r) => [r.row, r.reason]),
    [
      [5, 'keep is not a number of days > 0'],
      [6, 'keep is not a number of days > 0'],
      [7, 'unknown aggregation "median"'],
    ],
  );
});

test('reduce with agg: avg, min or max give one row per interval (a gap still survives); minmax is the default', () => {
  const rows = Array.from({ length: 1000 }, (_, i) => [i * 1000, i, 'good']);
  rows[150] = [150000, 0, 'bad'];
  const reduce = (agg) => store.reduce(rows, 0, 999000, 10, agg);
  // 10 points: 5 intervals of 199.8 s, one value row each (and the first bad row of its interval)
  const avg = reduce('avg');
  assert.equal(avg.length, 6);
  const first = rows.slice(0, 200).filter((r) => r[2] !== 'bad');
  const mean = (k) => first.reduce((n, r) => n + r[k], 0) / first.length;
  assert.deepEqual(avg[0], [Math.round(mean(0)), mean(1), 'good']);
  assert.deepEqual(avg[1], [150000, 0, 'bad']);
  assert.deepEqual(reduce('min')[0], [0, 0, 'good']);
  assert.deepEqual(reduce('max').slice(0, 2), [
    [150000, 0, 'bad'],
    [199000, 199, 'good'],
  ]);
  assert.equal(reduce('min').length, 6);
  assert.deepEqual(reduce('minmax'), store.reduce(rows, 0, 999000, 10));
  // an uncertain sample in an interval makes its average uncertain; fewer rows than points stay as stored
  const some = rows.map((r, i) => (i === 3 ? [r[0], r[1], 'uncertain'] : r));
  assert.equal(store.reduce(some, 0, 999000, 10, 'avg')[0][2], 'uncertain');
  assert.equal(store.reduce(rows, 0, 999000, 5000, 'avg').length, 1000);
});

test('history route: agg comes from the row, ?agg= overrides it, a bad one is a 400; the store is asked with it', () =>
  scene(async (dir) => {
    const asked = [];
    store.registerHistoryStore('agg-store', (o) => {
      const s = store.getHistoryStore('built-in')(o);
      return { write: s.write, query: (...a) => (asked.push(a[4]), s.query(...a)) };
    });
    const n = history({
      rows: [
        { tag: 'AG/avg', agg: 'avg' },
        { tag: 'AG/*', mode: 'change' },
      ],
      store: 'agg-store',
    });
    await builtIn(dir).write([...rowsOf('AG/avg', 1000, (i) => i), ...rowsOf('AG/env', 1000, (i) => i)]);
    const q = (t, extra = '') => get(`/tessera/history?tag=${t}&${range('&points=10' + extra, 1000e3)}`);
    assert.equal((await q('AG/avg')).body.tags['AG/avg'].length, 5); // one row per interval
    assert.equal((await q('AG/env')).body.tags['AG/env'].length, 6); // min and max of 3 intervals
    assert.equal((await q('AG/env', '&agg=max')).body.tags['AG/env'].length, 5);
    assert.deepEqual(asked, ['avg', 'minmax', 'max']);
    const bad = await q('AG/env', '&agg=median');
    assert.equal(bad.status, 400);
    assert.deepEqual(bad.body, { error: 'agg: minmax, avg, min or max' });
    await close(n);
  }));

test('built-in prune(before, beforeOf): each tag by its own cutoff; a hashed name or no beforeOf uses before', () =>
  scene(async (dir) => {
    const s = builtIn(dir);
    const long = 'L/'.padEnd(300, 'x');
    const a10 = seedDay(dir, 'KP/a', T0 - 10 * DAY, 10);
    const a3 = seedDay(dir, 'KP/a', T0 - 3 * DAY, 10);
    const b40 = seedDay(dir, 'KP/b', T0 - 40 * DAY, 10);
    const l40 = seedDay(dir, long, T0 - 40 * DAY, 10);
    const cut = { 'KP/a': T0 - 5 * DAY, 'KP/b': T0 - 60 * DAY };
    await s.prune(T0 - 60 * DAY, (t) => cut[t]);
    assert.deepEqual(
      [a10, a3, b40, l40].map((f) => fs.existsSync(f)),
      [false, true, true, true],
    );
    await s.prune(T0 - 30 * DAY); // no beforeOf: every tag by before
    assert.deepEqual(
      [a3, b40, l40].map((f) => fs.existsSync(f)),
      [true, false, false],
    );
  }));

test('node: a row Keep prunes its tags by it; before is the earliest cutoff, so a store without beforeOf keeps them', () =>
  scene(async () => {
    const pruned = [];
    store.registerHistoryStore('keep-store', () => ({
      write() {},
      query: async () => [],
      prune: (before, beforeOf) => pruned.push([before, beforeOf]),
    }));
    const a = history({
      rows: [
        { tag: 'KN/short', keep: 2 },
        { tag: 'KN/*', mode: 'change' },
      ],
      store: 'keep-store',
      retention: 30,
    });
    await a.entry.lastPrune;
    const [[before, beforeOf]] = pruned;
    assert.equal(before, T0 - 30 * DAY);
    assert.deepEqual(['KN/short', 'KN/other', 'Elsewhere'].map(beforeOf), [T0 - 2 * DAY, T0 - 30 * DAY, T0 - 30 * DAY]);
    await close(a);
    const b = history({ rows: [{ tag: 'KN/long', keep: 400 }], store: 'keep-store', retention: 30 });
    await b.entry.lastPrune;
    assert.equal(pruned[1][0], T0 - 400 * DAY);
    await close(b);
  }));

test('sqlite prune(before, beforeOf): each tag by its own cutoff, whole UTC days', { skip: !hasSqlite }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-keep-sqlite-'));
  try {
    const db = store.getHistoryStore('sqlite')({ userDir: dir, maxMB: 500 });
    const s = (t, ts) => ({ tag: t, ts, value: 1, quality: 'good' });
    const now = Date.now();
    await db.write([s('a', now - 10 * DAY), s('a', now - 3 * DAY), s('b', now - 40 * DAY)]);
    const cut = { a: now - 5 * DAY, b: now - 60 * DAY };
    await db.prune(now - 60 * DAY, (t) => cut[t]);
    const ts = async (t) => (await db.query(t, 0, now, 0)).map((r) => r[0]);
    assert.deepEqual(await ts('a'), [now - 3 * DAY]);
    assert.deepEqual(await ts('b'), [now - 40 * DAY]);
    await db.prune(now - 30 * DAY);
    assert.deepEqual(await ts('b'), []);
  } finally {
    require('../nodes/lib/history-sqlite.js').closeAll();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('node: a tag is kept for the longest Keep of the nodes that record it, so another node never cuts it shorter', () =>
  scene(async () => {
    const pruned = [];
    store.registerHistoryStore('shared-store', () => ({
      write() {},
      query: async () => [],
      prune: (before, beforeOf) => pruned.push([before, beforeOf]),
    }));
    const a = history({ rows: [{ tag: 'KS/long', keep: 400 }], store: 'shared-store', retention: 30 });
    await a.entry.lastPrune;
    const b = history({ rows: [{ tag: 'KS/other' }], store: 'shared-store', retention: 10 });
    await b.entry.lastPrune;
    const [before, beforeOf] = pruned.at(-1); // b's prune
    assert.equal(before, T0 - 400 * DAY);
    assert.deepEqual(['KS/long', 'KS/other', 'KS/nobody'].map(beforeOf), [
      T0 - 400 * DAY,
      T0 - 10 * DAY,
      T0 - 10 * DAY,
    ]);
    await close(a);
    await close(b);
  }));

test('built-in prune: a NaN or missing before deletes nothing (only the size cap acts)', () =>
  scene(async (dir) => {
    const old = seedDay(dir, 'KN2/a', T0 - 50 * DAY, 10);
    await builtIn(dir).prune(NaN);
    await builtIn(dir).prune(undefined, () => NaN);
    assert.equal(fs.existsSync(old), true);
  }));

// ================================================================== the value before a range (#306, for the replay)
const stores = [
  ['built-in', (dir) => builtIn(dir)],
  ...(hasSqlite ? [['sqlite', (dir) => store.getHistoryStore('sqlite')({ userDir: dir, maxMB: 500 })]] : []),
];
for (const [name, open] of stores)
  test(`${name} last(): the newest sample older than a time, however long ago, else null`, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'th-last-'));
    try {
      const s = open(dir);
      const q = (value, ts, quality = 'good') => ({ tag: 'LA/pump', ts, value, quality });
      await s.write([
        q(true, T0 - 20 * DAY),
        q('a', T0 - 1000),
        q('b', T0 - 1000), // the same ms: the one written last
        q(false, T0, 'stale'),
        { tag: 'LA/other', ts: T0 - 1, value: 9, quality: 'good' },
      ]);
      assert.deepEqual(await s.last('LA/pump', T0 - DAY), [T0 - 20 * DAY, true, 'good']);
      assert.deepEqual(await s.last('LA/pump', T0), [T0 - 1000, 'b', 'good']); // strictly before
      assert.deepEqual(await s.last('LA/pump', T0 + 1), [T0, false, 'stale']);
      assert.equal(await s.last('LA/pump', T0 - 20 * DAY), null);
      assert.equal(await s.last('LA/none', T0), null);
      await assert.rejects(s.last('LA/pump', NaN), TypeError);
    } finally {
      if (name === 'sqlite') require('../nodes/lib/history-sqlite.js').closeAll();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

test('built-in last(): a day cut by a crash falls back to the day before', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'th-last-'));
  try {
    const s = builtIn(dir);
    await s.write([{ tag: 'LC/a', ts: T0 - DAY, value: 7, quality: 'good' }]);
    fs.writeFileSync(dayFile(dir, 'LC/a', T0), '[17728');
    assert.deepEqual(await s.last('LC/a', T0 + 1), [T0 - DAY, 7, 'good']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('history route: before=1 adds the sample before the range, only for the tags that have one', () =>
  scene(async (dir) => {
    const n = history({ rows: [{ tag: 'HB/*', mode: 'change' }] });
    await builtIn(dir).write([
      { tag: 'HB/pump', ts: T0 - 3 * DAY, value: true, quality: 'good' },
      { tag: 'HB/pump', ts: T0 - 60e3, value: false, quality: 'good' },
      { tag: 'HB/new', ts: T0 - 30e3, value: 1, quality: 'good' },
    ]);
    const url = `/tessera/history?tag=HB/pump&tag=HB/new&tag=HB/never&${range('', 3600e3)}`;
    const r = await get(`${url}&before=1`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.before, { 'HB/pump': [T0 - 3 * DAY, true, 'good'] });
    assert.deepEqual(r.body.tags['HB/pump'], [[T0 - 60e3, false, 'good']]); // the rows do not change
    assert.equal('before' in (await get(url)).body, false);
    for (const bad of ['0', 'x', '']) assert.equal((await get(`${url}&before=${bad}`)).status, 400, bad);
    await close(n);
  }));

test('history route: before=1 sees the buffer, and a store without last() still answers', () =>
  scene(async () => {
    store.registerHistoryStore('hb-old', () => ({ write() {}, query: async () => [] }));
    const n = history({ rows: [{ tag: 'HC/a', mode: 'change' }], store: 'hb-old' });
    const ask = (from) => get(`/tessera/history?tag=HC/a&from=${from}&to=${from + 10}&before=1`);
    assert.deepEqual((await ask(T0)).body, { tags: { 'HC/a': [] }, before: {} });
    tag('HC/a', 5); // at T0, waiting for a write
    assert.deepEqual((await ask(T0 + 1)).body.before, { 'HC/a': [T0, 5, 'good'] });
    assert.deepEqual((await ask(T0)).body.before, {});
    await close(n);
  }));

test('shifts route: the schedules of the flow, newest first, with the clock of the server', () =>
  scene(async () => {
    const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    const slots = [
      { name: 'Day', days, start: '06:00', end: '18:00' },
      { name: 'Night', days, start: '18:00', end: '06:00' },
    ];
    const n = Object.create(types['tessera-schedule'].prototype);
    types['tessera-schedule'].call(n, { id: 'hs1', name: 'Line 1', tz: 'UTC', slots });
    const h = 3600e3;
    const r = await get('/tessera/shifts');
    assert.equal(r.status, 200);
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.equal(r.body.now, T0);
    const { id, name, shifts } = r.body.schedules[0];
    assert.deepEqual([r.body.schedules.length, id, name, shifts.length], [1, 'hs1', 'Line 1', 12]);
    assert.deepEqual(shifts.slice(0, 2), [
      { slot: 'Day', from: T0 - 6 * h, to: T0 + 6 * h },
      { slot: 'Night', from: T0 - 18 * h, to: T0 - 6 * h },
    ]);
    mock.timers.tick(6 * h + 2); // the shift changes: the list follows
    assert.equal((await get('/tessera/shifts')).body.schedules[0].shifts[0].slot, 'Night');
    await close(n, true);
    assert.deepEqual((await get('/tessera/shifts')).body.schedules, []);
  }));

// ------------------------------------------------------------------ the public API (#315)
test('readHistory: the rows, the value before and what is not recorded; wrong arguments throw', () =>
  scene(async (dir) => {
    const api = require('../nodes/lib/api.js')(fakeRED());
    const file = dayFile(dir, 'API/a', T0);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const rows = Array.from({ length: 50 }, (_, i) => [T0 - 60e3 + i * 1000, i, 'good']);
    fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const n = history({ rows: [{ tag: 'API/*', mode: 'change' }] });
    const [from, to] = [T0 - 50e3, T0];
    const r = await api.readHistory({ tags: ['API/a', 'API/a', 'other'], from, to, before: true });
    assert.deepEqual(r.tags['API/a'], rows.slice(10));
    assert.deepEqual({ ...r.before }, { 'API/a': rows[9] });
    assert.deepEqual([r.unknown, r.reduced, r.truncated], [['other'], [], []]);
    const few = await api.readHistory({ tags: ['API/a'], from, to, points: 5 });
    assert.ok(few.tags['API/a'].length < 40);
    assert.deepEqual([few.reduced, few.before], [['API/a'], {}]);
    for (const bad of [
      { tags: 'API/a', from, to },
      { tags: [''], from, to },
      { tags: [], from: to, to: from },
      { tags: [], from },
      { tags: [], from, to, agg: 'sum' },
    ])
      await assert.rejects(api.readHistory(bad), TypeError);
    await close(n);
  }));

test('dashboard: the title, language, accent and logo of a base; null when there is none', () => {
  const api = require('../nodes/lib/api.js')(fakeRED());
  const plain = { title: 'Test', path: 'tessera', lang: '', accent: '#0a6e66', logo: '' };
  assert.deepEqual(api.dashboard('base'), plain);
  assert.deepEqual(api.dashboard(), plain); // the first one
  assert.equal(api.dashboard('nope'), null);
});
