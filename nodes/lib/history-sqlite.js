'use strict';
// The official SQLite history store (#297, on the adapter API of #266, registered as `sqlite` by history-store.js):
// every tag in one table of <userDir>/tessera-history.db, on Node's own node:sqlite (Node.js 22.13 or later, no
// dependency). Other tools read the same file; the schema is in the guide (Guides → Tag history → SQLite store).
//
// The database is opened by the factory, and kept open (one connection per file, shared by every history node and by a
// redeploy). WAL: a reader (another tool, a backup) does not block the writes.

const fs = require('node:fs');
const path = require('node:path');

const DAY = 864e5;
const FILE = 'tessera-history.db';
const connections_ = new Map(); // resolved file → { db, insert, select }

const needs = () => new Error(`the sqlite store needs Node.js 22.13 or later (this is ${process.version})`);
// lazy: nothing loads (and Node prints no experimental warning) until a node picks this store
const load = () => require('node:sqlite');

function connect(file, loadSqlite) {
  const known = connections_.get(file);
  if (known) return known;
  let DatabaseSync;
  try {
    ({ DatabaseSync } = loadSqlite()); // fails on Node < 22.5, and on 22.5–22.12 without --experimental-sqlite
  } catch {
    throw needs();
  }
  if (typeof DatabaseSync !== 'function' || typeof DatabaseSync.prototype.prepare !== 'function') throw needs();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA auto_vacuum = INCREMENTAL; -- before the first table: a file made earlier keeps its mode
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS samples (tag TEXT NOT NULL, ts INTEGER NOT NULL, value, quality TEXT);
      CREATE INDEX IF NOT EXISTS samples_tag_ts ON samples (tag, ts);
      CREATE INDEX IF NOT EXISTS samples_ts ON samples (ts);
    `);
    const entry = {
      db,
      insert: db.prepare('INSERT INTO samples (tag, ts, value, quality) VALUES (?, ?, ?, ?)'),
      // rowid last: samples of one ts come back in the order they were written
      select: db.prepare(
        'SELECT ts, value, quality FROM samples WHERE tag = ? AND ts BETWEEN ? AND ? ORDER BY ts, rowid',
      ),
      last: db.prepare(
        'SELECT ts, value, quality FROM samples WHERE tag = ? AND ts < ? ORDER BY ts DESC, rowid DESC LIMIT 1',
      ),
    };
    connections_.set(file, entry);
    return entry;
  } catch (err) {
    db.close();
    throw err;
  }
}

// A finite number stays a number (other tools can query a numeric tag as it is); anything else is JSON text, so a text
// value is always JSON. NaN and Infinity become null, as in the built-in store (JSON has no such numbers).
const encode = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : (JSON.stringify(v) ?? 'null'));
// text that is not JSON (written by another tool) is the text itself, not a failed query
const decode = (v) => {
  if (typeof v !== 'string') return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};

/** `loadSqlite` is a seam for the tests: what `require('node:sqlite')` is. */
function createSqlite({ userDir, maxMB } = {}, loadSqlite = load) {
  if (typeof userDir !== 'string' || !userDir) throw new Error('the Node-RED userDir is not known');
  const { createReducer } = require('./history-store'); // here, not on top: history-store registers this module lazily
  const { db, insert, select, last } = connect(path.resolve(userDir, FILE), loadSqlite);
  const maxBytes = Number(maxMB) > 0 ? Number(maxMB) * 1024 * 1024 : Infinity;
  const pragma = (name) => Object.values(db.prepare(`PRAGMA ${name}`).get())[0];
  // the data in the file: the free pages that deleting made are not counted, so the cap sees a delete at once
  const used = () => (pragma('page_count') - pragma('freelist_count')) * pragma('page_size');

  return {
    // One transaction: the batch is written whole or not at all, so a failure reports every sample as `unwritten`.
    write(samples) {
      try {
        db.exec('BEGIN');
        for (const s of samples) insert.run(s.tag, s.ts, encode(s.value), s.quality ?? null);
        db.exec('COMMIT');
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // no transaction left to roll back
        }
        throw Object.assign(err, { unwritten: samples });
      }
    },

    // The rows go through the reducer as they are read (iterate), so memory is O(points) however long the range.
    // shortcut: the read is synchronous (DatabaseSync): a very long range of a dense tag holds the event loop for as
    // long as the query takes; upgrade to a worker thread when that shows.
    async query(tag, from, to, points, agg) {
      if (!Number.isFinite(from) || !Number.isFinite(to)) throw new TypeError('history: from and to are numbers (ms)');
      const reducer = createReducer(from, to, points, agg);
      for (const r of select.iterate(tag, from, to)) reducer.add([r.ts, decode(r.value), r.quality]);
      return reducer.result();
    },

    // The newest sample older than `before` (#306): one step in the index
    async last(tag, before) {
      if (!Number.isFinite(before)) throw new TypeError('history: before is a number (ms)');
      const r = last.get(tag, before);
      return r ? [r.ts, decode(r.value), r.quality] : null;
    },

    // Retention in whole UTC days, like the built-in store (the day of `before` stays whole), then the size cap: the
    // oldest day of any tag goes first, never the current UTC day. Freed pages go back to the disk at the end.
    // #299: with beforeOf, each tag by its own cutoff.
    prune(before, beforeOf) {
      const today = Math.floor(Date.now() / DAY) * DAY;
      const day = (ts) => Math.min(today, Math.floor(ts / DAY) * DAY);
      const cut = (ts) => db.prepare('DELETE FROM samples WHERE ts < ?').run(ts).changes;
      let deleted = 0;
      if (typeof beforeOf !== 'function') deleted = cut(day(before));
      else {
        const cutTag = db.prepare('DELETE FROM samples WHERE tag = ? AND ts < ?');
        for (const { tag } of db.prepare('SELECT DISTINCT tag FROM samples').all()) {
          const own = beforeOf(tag);
          const ts = day(Number.isFinite(own) ? own : before);
          if (Number.isFinite(ts)) deleted += cutTag.run(tag, ts).changes;
        }
      }
      while (used() > maxBytes) {
        // numeric ts only: a text ts another tool wrote would give NaN and never be cut (an endless loop)
        const oldest = db.prepare("SELECT MIN(ts) ts FROM samples WHERE typeof(ts) IN ('integer', 'real')").get().ts;
        const first = Number.isFinite(oldest) ? Math.floor(oldest / DAY) * DAY : today;
        if (!(first < today)) break;
        deleted += cut(first + DAY);
      }
      if (deleted) db.exec('PRAGMA incremental_vacuum');
    },
  };
}

module.exports = {
  createSqlite,
  // for the tests: the open connections, and closing them (a store has no close: a connection lives as long as Node-RED)
  connections: () => connections_.size,
  closeAll() {
    for (const { db } of connections_.values()) db.close();
    connections_.clear();
  },
};
