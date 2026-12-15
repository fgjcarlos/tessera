'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const historyStore = require('../nodes/lib/history-store.js');
const { migrate } = require('../nodes/lib/history-migrate.js');

let hasSqlite = true;
try {
  require('node:sqlite');
} catch {
  hasSqlite = false;
}
const live = { skip: hasSqlite ? false : 'node:sqlite is not available on this Node.js' };

const BIN = path.join(__dirname, '..', 'nodes', 'bin', 'history-migrate.js');
const DAY = 864e5;
const T0 = Date.UTC(2026, 2, 10, 12, 0, 0);
const dirs = [];
const tmp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-migrate-test-'));
  dirs.push(dir);
  return dir;
};
after(() => {
  try {
    require('../nodes/lib/history-sqlite.js').closeAll();
  } catch {
    // no sqlite
  }
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});
const sample = (tag, ts, value, quality = 'good') => ({ tag, ts, value, quality });
const builtIn = (dir) => historyStore.getHistoryStore('built-in')({ userDir: dir });
// A store in memory: what the migration wrote, and a write that can fail on demand
const memory = (rows = []) => ({
  rows,
  failOn: 0,
  writes: 0,
  async write(samples) {
    if (++this.writes === this.failOn) throw Object.assign(new Error('disk full'), { unwritten: samples });
    this.rows.push(...samples);
  },
  async query(tag, from, to) {
    return this.rows
      .filter((s) => s.tag === tag && s.ts >= from && s.ts <= to)
      .sort((a, b) => a.ts - b.ts)
      .map((s) => [s.ts, s.value, s.quality]);
  },
});
const of = (store, tag) => store.rows.filter((s) => s.tag === tag).sort((a, b) => a.ts - b.ts);

const seed = async (dir) => {
  const src = builtIn(dir);
  const samples = [];
  for (let d = 3; d >= 0; d--)
    for (let i = 0; i < 3; i++) {
      samples.push(sample('Plant/Tank1 Level', T0 - d * DAY + i * 1000, d * 10 + i));
      samples.push(sample('Pump Ñ', T0 - d * DAY + i * 1000, i % 2 === 0, i === 2 ? 'bad' : 'good'));
    }
  await src.write(samples);
  return samples;
};

test('every sample of every tag is copied, with the tag names decoded from the folder names', async () => {
  const dir = tmp();
  const samples = await seed(dir);
  const to = memory();
  const report = await migrate({ userDir: dir, store: to });
  assert.deepEqual(
    of(to, 'Plant/Tank1 Level'),
    samples.filter((s) => s.tag === 'Plant/Tank1 Level').sort((a, b) => a.ts - b.ts),
  );
  assert.deepEqual(
    of(to, 'Pump Ñ'),
    samples.filter((s) => s.tag === 'Pump Ñ').sort((a, b) => a.ts - b.ts),
  );
  assert.deepEqual(report, { tags: 2, copied: 24, skipped: [] });
});

test('only what is older than the first sample the store already has is copied: no gap, no duplicate', async () => {
  const dir = tmp();
  await seed(dir);
  // the node switched store at T0 - DAY + 1000: the store has that sample and later ones of the level
  const to = memory([sample('Plant/Tank1 Level', T0 - DAY + 1000, 11), sample('Plant/Tank1 Level', T0 + 5000, 99)]);
  const report = await migrate({ userDir: dir, store: to });
  const level = of(to, 'Plant/Tank1 Level');
  assert.deepEqual(
    level.map((s) => s.ts),
    [...[3, 2].flatMap((d) => [0, 1, 2].map((i) => T0 - d * DAY + i * 1000)), T0 - DAY, T0 - DAY + 1000, T0 + 5000],
  );
  assert.equal(of(to, 'Pump Ñ').length, 12); // nothing of it in the store: all of it
  assert.equal(report.copied, 7 + 12);
});

test('running it again copies nothing', async () => {
  const dir = tmp();
  await seed(dir);
  const to = memory();
  await migrate({ userDir: dir, store: to });
  const again = await migrate({ userDir: dir, store: to });
  assert.equal(again.copied, 0);
  assert.equal(to.rows.length, 24);
});

test('a failed write stops the run; running it again finishes it without a gap or a duplicate', async () => {
  const dir = tmp();
  const samples = await seed(dir);
  const to = memory();
  to.failOn = 2; // the newest day of the first tag is written, the next day fails
  await assert.rejects(migrate({ userDir: dir, store: to }), /disk full/);
  assert.ok(to.rows.length > 0);
  await migrate({ userDir: dir, store: to });
  for (const tag of ['Plant/Tank1 Level', 'Pump Ñ'])
    assert.deepEqual(
      of(to, tag),
      samples.filter((s) => s.tag === tag).sort((a, b) => a.ts - b.ts),
    );
});

test('a long tag name (hashed folder) is reported, folders and files that are not ours and cut lines are skipped', async () => {
  const dir = tmp();
  const long = 'L'.repeat(300);
  await builtIn(dir).write([sample(long, T0, 1), sample('A', T0, 1), sample('A', T0 + 1000, 2)]);
  const root = path.join(dir, 'tessera-history');
  fs.mkdirSync(path.join(root, 'Not.Ours'));
  fs.writeFileSync(path.join(root, 'Not.Ours', '2026-03-10.jsonl'), '[1,1,"good"]\n');
  fs.writeFileSync(path.join(root, '^a', 'notes.txt'), 'hello');
  fs.appendFileSync(path.join(root, '^a', '2026-03-10.jsonl'), '[177');
  const to = memory();
  const report = await migrate({ userDir: dir, store: to });
  assert.deepEqual(
    to.rows.map((s) => [s.tag, s.ts, s.value]),
    [
      ['A', T0, 1],
      ['A', T0 + 1000, 2],
    ],
  );
  assert.equal(report.tags, 1);
  assert.equal(report.skipped.length, 1);
  assert.match(report.skipped[0], /^(\^l)+~[0-9a-f]{64}$/);
});

test('no history folder: nothing to copy', async () => {
  assert.deepEqual(await migrate({ userDir: tmp(), store: memory() }), { tags: 0, copied: 0, skipped: [] });
});

const run = (...args) => spawnSync(process.execPath, ['--no-warnings', BIN, ...args], { encoding: 'utf8' });

test('CLI: copies into sqlite and prints what it did', live, async () => {
  const dir = tmp();
  await seed(dir);
  const r = run('--user-dir', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  assert.match(r.stdout, /Plant\/Tank1 Level: 12 samples\n/);
  assert.match(r.stdout, /Pump Ñ: 12 samples\n/);
  assert.match(r.stdout, /\nCopied 24 samples of 2 tags into "sqlite"\.\n$/);
  const db = historyStore.getHistoryStore('sqlite')({ userDir: dir });
  assert.equal((await db.query('Pump Ñ', 0, T0 + DAY, 0)).length, 12);
  const again = run('--user-dir', dir);
  assert.match(again.stdout, /\nCopied 0 samples of 2 tags into "sqlite"\.\n$/);
});

test('CLI: --store-module loads a store factory from a file', async () => {
  const dir = tmp();
  await builtIn(dir).write([sample('A', T0, 1)]);
  const file = path.join(dir, 'store.js');
  const out = path.join(dir, 'out.json');
  fs.writeFileSync(
    file,
    `module.exports = (options) => ({
      async write(s) { require('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify({ options, s })); },
      async query() { return []; },
    });`,
  );
  const r = run('--user-dir', dir, '--store-module', file);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Copied 1 samples of 1 tags into ".*store\.js"\./);
  const got = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(got.options.userDir, dir);
  assert.deepEqual(got.s, [sample('A', T0, 1)]);
});

test('CLI: an unknown store, an unknown option or a missing value is an error with the usage, exit 1', () => {
  const dir = tmp();
  for (const [args, message] of [
    [['--user-dir', dir, '--to', 'nope'], /store "nope" is not registered/],
    [['--wat'], /unknown option --wat/],
    [['--user-dir'], /--user-dir needs a value/],
  ]) {
    const r = run(...args);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, message);
    assert.match(r.stderr, /Usage: tessera-history-migrate/);
  }
});

test('CLI: --help prints the usage, exit 0', () => {
  const r = run('--help');
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^Usage: tessera-history-migrate/);
});

test('a history folder that cannot be read is an error, not an empty history', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'tessera-history'), 'not a folder');
  await assert.rejects(migrate({ userDir: dir, store: memory() }), { code: 'ENOTDIR' });
});

test('into the real sqlite store with samples already in it: only what is older is copied', live, async () => {
  const dir = tmp();
  const samples = await seed(dir);
  const db = historyStore.getHistoryStore('sqlite')({ userDir: dir });
  await db.write([sample('Plant/Tank1 Level', T0 - DAY + 1000, 11), sample('Pump Ñ', T0 - 2 * DAY + 2000, true)]);
  await migrate({ userDir: dir, store: db });
  const all = (tag) => db.query(tag, 0, T0 + DAY, 0);
  assert.deepEqual(
    (await all('Plant/Tank1 Level')).map((r) => r[0]),
    samples
      .filter((s) => s.tag === 'Plant/Tank1 Level' && s.ts <= T0 - DAY + 1000)
      .map((s) => s.ts)
      .sort((a, b) => a - b),
  );
  assert.deepEqual(
    (await all('Pump Ñ')).map((r) => r[0]),
    samples
      .filter((s) => s.tag === 'Pump Ñ' && s.ts <= T0 - 2 * DAY + 2000)
      .map((s) => s.ts)
      .sort((a, b) => a - b),
  );
});

test('CLI: --to and --store-module together, or an option named like an Object property, is an error', () => {
  for (const [args, message] of [
    [['--to', 'sqlite', '--store-module', 'x.js'], /--to and --store-module cannot be used together/],
    [['--constructor', 'x'], /unknown option --constructor/],
  ]) {
    const r = run(...args);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, message);
  }
});
