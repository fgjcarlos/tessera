'use strict';
// The official SQLite history store (#297, on the adapter API of #266): <userDir>/tessera-history.db on node:sqlite.
const { test, mock, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const historyStore = require('../nodes/lib/history-store.js');
const sqlite = require('../nodes/lib/history-sqlite.js');

// node:sqlite needs Node 22.13 or later: the rest of the suite runs everywhere
let hasSqlite = true;
try {
  require('node:sqlite');
} catch {
  hasSqlite = false;
}
const live = { skip: hasSqlite ? false : 'node:sqlite is not available on this Node.js' };

const DAY = 864e5;
const T0 = Date.UTC(2026, 2, 10, 12, 0, 0); // 2026-03-10T12:00:00Z
const dirs = [];
const tmp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-sqlite-test-'));
  dirs.push(dir);
  return dir;
};
after(() => {
  sqlite.closeAll();
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});
const open = (dir, maxMB = 500) => historyStore.getHistoryStore('sqlite')({ userDir: dir, maxMB });
const sample = (tag, ts, value, quality = 'good') => ({ tag, ts, value, quality });
const numbers = (n, f, tag = 'T', start = T0 - n * 1000) =>
  Array.from({ length: n }, (_, i) => sample(tag, start + i * 1000, f(i)));
/** The rows of the database as another tool would read them */
const raw = (dir, sql, ...args) => {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(dir, 'tessera-history.db'), { readOnly: true });
  try {
    return db
      .prepare(sql)
      .all(...args)
      .map((r) => ({ ...r }));
  } finally {
    db.close();
  }
};

test('the sqlite store is registered by the package and its name is reserved like built-in', () => {
  assert.equal(typeof historyStore.getHistoryStore('sqlite'), 'function');
  assert.throws(() => historyStore.registerHistoryStore('sqlite', () => ({})), /"sqlite" is reserved/);
});

test('without node:sqlite the factory throws a clear error naming the Node.js versions', () => {
  const missing = () => {
    throw Object.assign(new Error('No such built-in module: node:sqlite'), { code: 'ERR_UNKNOWN_BUILTIN_MODULE' });
  };
  assert.throws(
    () => sqlite.createSqlite({ userDir: os.tmpdir() }, missing),
    (err) =>
      err.message === `the sqlite store needs Node.js 22.13 or later (this is ${process.version})` &&
      !/node:sqlite/.test(err.message),
  );
});

test('a userDir is required', live, () => {
  assert.throws(() => sqlite.createSqlite({}), /userDir/);
});

test('the database is <userDir>/tessera-history.db, WAL, with the documented table and indexes', live, async () => {
  const dir = tmp();
  const s = open(dir);
  await s.write([sample('A', T0, 1)]);
  assert.ok(fs.existsSync(path.join(dir, 'tessera-history.db')));
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(dir, 'tessera-history.db'), { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    assert.equal(db.prepare('PRAGMA auto_vacuum').get().auto_vacuum, 2); // incremental: pruning gives space back
    assert.deepEqual(
      db
        .prepare("SELECT name, type FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name")
        .all()
        .map((r) => `${r.type}:${r.name}`),
      ['table:samples', 'index:samples_tag_ts', 'index:samples_ts'],
    );
    assert.deepEqual(
      db
        .prepare('PRAGMA table_info(samples)')
        .all()
        .map((c) => `${c.name} ${c.type}`),
      ['tag TEXT', 'ts INTEGER', 'value ', 'quality TEXT'],
    );
  } finally {
    db.close();
  }
});

test('two factory calls for one userDir share one connection; another userDir gets its own', live, () => {
  const dir = tmp();
  const base = sqlite.connections();
  open(dir);
  open(dir);
  assert.equal(sqlite.connections(), base + 1);
  open(tmp());
  assert.equal(sqlite.connections(), base + 2);
});

test('numbers are stored as numbers, anything else as JSON text (what other tools read)', live, async () => {
  const dir = tmp();
  const s = open(dir);
  const obj = { a: [1, 2], b: 'x' };
  await s.write([
    sample('n', T0, 1.5),
    sample('n', T0 + 1, 7),
    sample('s', T0, 'run'),
    sample('b', T0, true),
    sample('o', T0, obj, 'uncertain'),
    sample('z', T0, null, 'bad'),
    sample('nan', T0, NaN),
  ]);
  const by = (tagName) => raw(dir, 'SELECT ts, value, quality FROM samples WHERE tag = ? ORDER BY ts', tagName);
  assert.deepEqual(by('n'), [
    { ts: T0, value: 1.5, quality: 'good' },
    { ts: T0 + 1, value: 7, quality: 'good' },
  ]);
  assert.deepEqual(by('s'), [{ ts: T0, value: '"run"', quality: 'good' }]);
  assert.deepEqual(by('b'), [{ ts: T0, value: 'true', quality: 'good' }]);
  assert.deepEqual(by('o'), [{ ts: T0, value: JSON.stringify(obj), quality: 'uncertain' }]);
  assert.deepEqual(by('z'), [{ ts: T0, value: 'null', quality: 'bad' }]);
  assert.deepEqual(by('nan'), [{ ts: T0, value: 'null', quality: 'good' }]); // JSON has no NaN, as in the built-in store
});

test(
  'query round trip: numbers, strings, booleans, objects, null and qualities come back as written',
  live,
  async () => {
    const s = open(tmp());
    const obj = { a: [1, 2], b: 'x' };
    const rows = [
      [T0, 'run', 'good'],
      [T0 + 1000, 'stop', 'good'],
      [T0 + 2000, true, 'good'],
      [T0 + 3000, obj, 'uncertain'],
      [T0 + 4000, null, 'bad'],
      [T0 + 5000, 'idle', 'stale'],
    ];
    await s.write(rows.map(([ts, value, quality]) => sample('S', ts, value, quality)));
    assert.deepEqual(await s.query('S', T0, T0 + 9000, 1000), rows);
    await s.write([sample('N', T0, 0), sample('N', T0 + 1, -2.25), sample('N', T0 + 2, 1e21, 'uncertain')]);
    assert.deepEqual(await s.query('N', T0, T0 + 9000, 1000), [
      [T0, 0, 'good'],
      [T0 + 1, -2.25, 'good'],
      [T0 + 2, 1e21, 'uncertain'],
    ]);
  },
);

test(
  'query: oldest first whatever the write order, ties in write order, [from, to] inclusive, only that tag',
  live,
  async () => {
    const s = open(tmp());
    await s.write([
      sample('A', T0 + 3000, 3),
      sample('A', T0 + 1000, 1),
      sample('B', T0 + 1000, 99),
      sample('A', T0 + 1000, 2), // same ts: after the first one written
      sample('A', T0, 0),
      sample('A', T0 + 4000, 4),
    ]);
    assert.deepEqual(await s.query('A', T0 + 1000, T0 + 3000, 1000), [
      [T0 + 1000, 1, 'good'],
      [T0 + 1000, 2, 'good'],
      [T0 + 3000, 3, 'good'],
    ]);
    assert.deepEqual(await s.query('nope', T0, T0 + 9000, 1000), []);
    await assert.rejects(s.query('A', NaN, T0, 10), /from and to are numbers/);
    await assert.rejects(s.query('A', T0, undefined, 10), /from and to are numbers/);
  },
);

test(
  'query reduces a numeric tag like the built-in store: at most `points` rows, min and max kept, gaps kept',
  live,
  async () => {
    const dir = tmp();
    const s = open(dir);
    const samples = numbers(1000, (i) => (i === 500 ? 1000 : i % 10));
    samples[700].quality = 'bad';
    await s.write(samples);
    const from = T0 - 1000e3;
    const out = await s.query('T', from, T0, 30);
    assert.ok(out.length > 3 && out.length <= 30, `rows: ${out.length}`);
    assert.ok(out.some((r) => r[1] === 1000));
    assert.ok(out.some((r) => r[2] === 'bad'));
    const builtIn = historyStore.getHistoryStore('built-in')({ userDir: tmp(), maxMB: 500 });
    await builtIn.write(samples);
    assert.deepEqual(out, await builtIn.query('T', from, T0, 30));
    assert.equal((await s.query('T', from, T0, 100000)).length, 1000); // fewer rows than points: all of them
  },
);

test('query returns the changes of a state tag only, at most 10 000, and says when it cut', live, async () => {
  const s = open(tmp());
  await s.write([
    sample('P', T0, 'run'),
    sample('P', T0 + 1, 'run'),
    sample('P', T0 + 2, 'stop'),
    sample('P', T0 + 3, 'stop'),
    sample('P', T0 + 4, 'run'),
  ]);
  const out = await s.query('P', T0, T0 + 10, 1000);
  assert.deepEqual(out, [
    [T0, 'run', 'good'],
    [T0 + 2, 'stop', 'good'],
    [T0 + 4, 'run', 'good'],
  ]);
  assert.equal(out.truncated, undefined);
  await s.write(Array.from({ length: 10010 }, (_, i) => sample('Q', T0 + i, i % 2 ? 'a' : 'b')));
  const big = await s.query('Q', T0, T0 + 20000, 1000);
  assert.equal(big.length, 10000);
  assert.equal(big.truncated, true);
  assert.equal(big[0][0], T0); // the oldest are kept
});

test('write: a failure rolls the whole batch back and throws with every sample as `unwritten`', live, async () => {
  const dir = tmp();
  const s = open(dir);
  await s.write([sample('A', T0, 1)]);
  const batch = [sample('A', T0 + 1, 2), sample('A', T0 + 2, 3), sample({ not: 'a tag' }, T0 + 3, 4)];
  await assert.rejects(
    async () => s.write(batch),
    (err) =>
      Array.isArray(err.unwritten) && err.unwritten.length === 3 && err.unwritten.every((u, i) => u === batch[i]),
  );
  assert.deepEqual(await s.query('A', T0, T0 + 9, 100), [[T0, 1, 'good']]); // nothing of the batch
  const circular = {};
  circular.self = circular;
  await assert.rejects(
    async () => s.write([sample('A', T0 + 5, 1), sample('A', T0 + 6, circular)]),
    (e) => e.unwritten.length === 2,
  );
  await s.write([sample('A', T0 + 7, 7)]); // the store still works
  assert.equal((await s.query('A', T0, T0 + 9, 100)).length, 2);
});

test(
  'prune(before): deletes the whole UTC days that end before it, keeps the day of `before` and what is newer',
  live,
  async () => {
    const dir = tmp();
    const s = open(dir);
    const day = (n) => Math.floor(T0 / DAY) * DAY + n * DAY; // UTC midnight, n days from the day of T0
    await s.write([
      sample('A', day(-3) + 5, 1),
      sample('A', day(-2) + 5, 2),
      sample('B', day(-2) + 7, 3),
      sample('A', day(-1) + 100, 4), // the day of `before`: kept whole, also its first rows
      sample('A', day(-1) + DAY - 1, 5),
      sample('A', day(0) + 5, 6),
    ]);
    mock.timers.enable({ apis: ['Date'], now: T0 });
    try {
      await s.prune(day(-1) + DAY / 2);
    } finally {
      mock.timers.reset();
    }
    assert.deepEqual(
      raw(dir, 'SELECT tag, value FROM samples ORDER BY ts').map((r) => `${r.tag}${r.value}`),
      ['A4', 'A5', 'A6'],
    );
  },
);

test(
  'prune: the size cap deletes the oldest days across tags, never the current UTC day, and gives the space back',
  live,
  async () => {
    const dir = tmp();
    const s = open(dir, 1);
    const today = Math.floor(T0 / DAY) * DAY;
    const pad = 'x'.repeat(400);
    const many = (tagName, ts) => Array.from({ length: 3000 }, (_, i) => sample(tagName, ts + i, pad + i)); // ~1.3 MB a day
    const days = (n) => Array.from({ length: n }, (_, i) => today - (n - i) * DAY); // the n days before today
    for (const d of days(4)) await s.write(many('A', d + 10).concat(many('B', d + 20)));
    await s.write(many('A', today + 10).concat(many('B', today + 20))); // today alone is over the cap
    const size = () => {
      const [{ pages, free, size: bytes }] = raw(
        dir,
        'SELECT (SELECT page_count FROM pragma_page_count) pages, (SELECT freelist_count FROM pragma_freelist_count) free, (SELECT page_size FROM pragma_page_size) size',
      );
      return (pages - free) * bytes;
    };
    assert.ok(size() > 5 * 1024 * 1024, `fixture: ${size()}`);
    mock.timers.enable({ apis: ['Date'], now: T0 });
    try {
      await s.prune(0);
    } finally {
      mock.timers.reset();
    }
    const left = raw(dir, 'SELECT DISTINCT CAST(ts / ? AS INTEGER) * ? AS day FROM samples ORDER BY day', DAY, DAY);
    assert.deepEqual(
      left.map((r) => r.day),
      [today], // every older day went, today stayed over the cap
    );
    assert.equal(raw(dir, 'SELECT COUNT(*) n FROM samples WHERE ts >= ?', today)[0].n, 6000);
    assert.ok(
      fs.statSync(path.join(dir, 'tessera-history.db')).size < 4 * 1024 * 1024,
      'incremental_vacuum shrank the file',
    );
  },
);

test('prune: the size cap stops as soon as the database fits', live, async () => {
  const dir = tmp();
  const s = open(dir, 2);
  const today = Math.floor(T0 / DAY) * DAY;
  const pad = 'x'.repeat(400);
  for (let n = 4; n >= 1; n--)
    await s.write(Array.from({ length: 3000 }, (_, i) => sample('A', today - n * DAY + i, pad + i))); // ~1.3 MB a day
  mock.timers.enable({ apis: ['Date'], now: T0 });
  try {
    await s.prune(0);
  } finally {
    mock.timers.reset();
  }
  const days = raw(dir, 'SELECT COUNT(DISTINCT CAST(ts / ? AS INTEGER)) n FROM samples', DAY)[0].n;
  assert.ok(days >= 1 && days < 4, `days left: ${days}`); // some went, the newest stayed
  assert.equal(raw(dir, 'SELECT MAX(ts) m FROM samples')[0].m, today - DAY + 2999);
});

test('text another tool wrote that is not JSON comes back as the text, the query does not fail', live, async () => {
  const dir = tmp();
  const store = open(dir);
  await store.write([sample('X', T0, 'ok')]);
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(dir, 'tessera-history.db'));
  db.prepare('INSERT INTO samples (tag, ts, value, quality) VALUES (?, ?, ?, ?)').run('X', T0 + 1, 'running', 'good');
  db.close();
  assert.deepEqual(await store.query('X', T0 - 1, T0 + 10), [
    [T0, 'ok', 'good'],
    [T0 + 1, 'running', 'good'],
  ]);
});

test('prune: a non-numeric ts written by another tool does not hang the size-cap loop', live, () => {
  const { spawnSync } = require('node:child_process');
  // a subprocess with a timeout: a regression fails instead of hanging the runner
  const code = `
    const path = require('node:path');
    const { createSqlite } = require(${JSON.stringify(require.resolve('../nodes/lib/history-sqlite'))});
    const { DatabaseSync } = require('node:sqlite');
    const d = require('node:fs').mkdtempSync(path.join(require('node:os').tmpdir(), 'tessera-sqlite-hang-'));
    const s = createSqlite({ userDir: d, maxMB: 1e-9 });
    const x = new DatabaseSync(path.join(d, 'tessera-history.db'));
    x.prepare("INSERT INTO samples VALUES ('a', 'not-a-number', 1, NULL)").run();
    x.prepare('INSERT INTO samples VALUES (?, ?, ?, NULL)').run('a', Date.now() - 3 * 864e5, 1);
    s.prune(Date.now());
    const left = x.prepare('SELECT COUNT(*) n FROM samples').get().n;
    require('node:fs').rmSync(d, { recursive: true, force: true });
    console.log('done', left);`;
  const r = spawnSync(process.execPath, ['--no-warnings', '-e', code], { timeout: 5000, encoding: 'utf8' });
  assert.equal(r.status, 0, r.error ? String(r.error) : r.stderr);
  assert.match(r.stdout, /done 1/); // the old numeric day is gone, the foreign row is left alone
});

test('prune: NaN or undefined before deletes nothing', live, async () => {
  const dir = tmp();
  const store = open(dir);
  await store.write([sample('T', Date.now() - 5 * DAY, 1), sample('T', Date.now(), 2)]);
  store.prune(NaN);
  store.prune(undefined);
  assert.equal(raw(dir, 'SELECT COUNT(*) n FROM samples')[0].n, 2);
});
