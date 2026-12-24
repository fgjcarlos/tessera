'use strict';
// History stores (#266, part 1 of #160): the registry behind `registerHistoryStore(name, factory)` of the public API
// and the built-in store, a folder of JSON-lines files. The built-in goes through the same registry as an extension's,
// and so does the SQLite store of history-sqlite.js (#297).
//
// A store is what `factory(options)` returns, `options` being { userDir, retentionDays, maxMB }:
//   write(samples)               [{ tag, ts, value, quality }], batched; may return a promise. If it throws, the node shows
//                                the error on its status and keeps the samples in a bounded buffer to try again.
//   query(tag, from, to, points, agg) -> Promise<[ts, value, quality][]> within [from, to] (ms), oldest first, at most
//                                `points` rows for a numeric tag (see createReducer; `agg` is one of AGGS, #299); a
//                                non-numeric tag returns its changes (at most STATE_MAX; `rows.truncated = true` says there
//                                were more). The route reduces what any store returns the same way.
//   last(tag, before)            optional (#306): -> Promise<[ts, value, quality] | null>, the newest sample older than `before`
//                                (ms): what the tag was worth when a range starts. Without it a replay has no value for a
//                                tag until its first sample in the range.
//   prune(before, beforeOf)      optional: delete what is older than `before` (ms), or, when given, than `beforeOf(tag)`
//                                for each tag (#299: a row's own Keep; `before` is then the earliest cutoff of all). Called
//                                when the node starts and every hour; a store with its own retention can leave it out.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');

const DAY = 864e5;
const NAME = /^[a-z][a-z0-9-]*$/;
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;
const STATE_MAX = 10000; // rows of a state tag one query keeps (changes only); past it the answer is `truncated`
const ID_MAX = 200; // bytes of a tag id: a file name is limited to 255
const HASH = 64; // hex digits of the sha256 that ends a long id
// What tagId makes: the plain form, or (a long name) a readable start, `~` and the hash of the whole name
const TAG_ID = /^(?:[a-z0-9_%^-]+|[a-z0-9_%^-]*~[0-9a-f]{64})$/;
const isTagId = (name) => name.length <= ID_MAX && TAG_ID.test(name);

// A registry on `globalThis` (a second copy of the package shares it, like the hub). The package's own stores are `built-in` and `sqlite`.
const RESERVED = ['built-in', 'sqlite']; // the stores of the package: an extension cannot replace them
const stores = (globalThis[Symbol.for('@fgjcarlos/node-red-tessera/history-stores')] ||= new Map());

function registerHistoryStore(name, factory, internal = false) {
  if (typeof name !== 'string' || !NAME.test(name))
    throw new Error(
      `[tessera] history store "${name}": start with a lowercase letter, then use lowercase letters, digits and dashes`,
    );
  if (RESERVED.includes(name) && !internal) throw new Error(`[tessera] history store "${name}" is reserved`);
  if (typeof factory !== 'function') throw new Error(`[tessera] history store ${name}: a factory function is required`);
  stores.set(name, factory); // registering a name again replaces it
}
const getHistoryStore = (name) => stores.get(name);

/**
 * The folder name of a tag: lowercase letters, digits, `_` and `-` as they are, a capital as `^` + its lowercase letter
 * (two tags never differ only by case: some disks do not tell them apart), anything else as `%xx` per UTF-8 byte (so
 * no dot, slash or star). Different names always give different ids. An id of more than 200 bytes is cut to a readable
 * start, `~` and the sha256 of the whole name (a long start alone would give two names one id).
 */
function tagId(name) {
  if (typeof name !== 'string' || !name) throw new TypeError('history: a tag name is required');
  let id = '';
  for (const ch of name) {
    if (/[a-z0-9_-]/.test(ch)) id += ch;
    else if (/[A-Z]/.test(ch)) id += `^${ch.toLowerCase()}`;
    else for (const b of Buffer.from(ch)) id += `%${b.toString(16).padStart(2, '0')}`;
  }
  if (id.length <= ID_MAX) return id;
  const start = id.slice(0, ID_MAX - HASH - 1).replace(/(%[0-9a-f]?|\^)$/, ''); // not in the middle of an escape
  return `${start}~${crypto.createHash('sha256').update(name).digest('hex')}`;
}

// A folder name back to its tag name (the inverse of tagId), or null: a long name kept only as a hash, or not ours
function tagName(id) {
  if (id.includes('~')) return null;
  const bytes = [];
  for (let i = 0; i < id.length; i++) {
    const ch = id[i];
    if (ch === '^' && /[a-z]/.test(id[i + 1] || '')) bytes.push(...Buffer.from(id[++i].toUpperCase()));
    else if (ch === '%' && /^[0-9a-f]{2}$/.test(id.slice(i + 1, i + 3))) {
      bytes.push(parseInt(id.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(...Buffer.from(ch));
  }
  const name = Buffer.from(bytes).toString('utf8');
  try {
    return tagId(name) === id ? name : null;
  } catch {
    return null;
  }
}

const dayName = (ts) => `${new Date(ts).toISOString().slice(0, 10)}.jsonl`;
// A day file name → the UTC midnight it names, or NaN: 2001-02-31 is not a date (it must round-trip)
const dayOf = (name) => {
  const m = DAY_FILE.exec(name);
  const t = m ? Date.parse(m[1]) : NaN;
  return t === t && dayName(t) === name ? t : NaN;
};
// how a numeric range is reduced (#299): the minimum and maximum of each interval, or one row with its average, minimum or maximum
const AGGS = ['minmax', 'avg', 'min', 'max'];
const isNum = (r) => typeof r[1] === 'number' && Number.isFinite(r[1]);
const isGap = (r) => r[2] === 'bad' || r[2] === 'stale';

/**
 * At most `points` rows (at least 3) from rows [ts, value, quality] ordered by ts, within [from, to]: the minimum and the
 * maximum of each interval (so a spike survives) plus the first bad or stale row of it (so a gap does). Fewer rows than
 * points, no `points`, or a tag whose values are not all numbers (a state): the rows as they are.
 */
function downsample(rows, from, to, points) {
  if (!(points > 0) || rows.length <= points || !rows.every((r) => isGap(r) || isNum(r))) return rows;
  const buckets = Math.floor(Math.max(3, points) / 3);
  const width = Math.max(1, (to - from) / buckets);
  const keep = new Set();
  const state = new Map(); // bucket -> { lo, hi, gap } (indexes into rows)
  rows.forEach((r, i) => {
    const b = Math.min(buckets - 1, Math.max(0, Math.floor((r[0] - from) / width)));
    const s = state.get(b) || state.set(b, {}).get(b);
    if (isGap(r)) return void (s.gap ??= i);
    if (s.lo === undefined || r[1] < rows[s.lo][1]) s.lo = i;
    if (s.hi === undefined || r[1] > rows[s.hi][1]) s.hi = i;
  });
  for (const s of state.values()) for (const i of [s.lo, s.hi, s.gap]) if (i !== undefined) keep.add(i);
  return [...keep].sort((a, b) => a - b).map((i) => rows[i]);
}

/** Says that samples were left out of `rows` (#306: a replay asks again for a shorter range). Not a row, so not enumerable. */
const markReduced = (rows) => Object.defineProperty(rows, 'reduced', { value: true, configurable: true });

/**
 * A one-pass version of downsample (#267) for a store that streams its files: add(row) rows ordered by ts, then result().
 * Memory is O(points) for numeric rows: the first `points` rows are kept as they are, past that the rows go into buckets
 * (the minimum, the maximum and the first bad or stale row of each interval, as downsample does). A row that is not a
 * number and not bad or stale is a state: it is kept only when its value or quality differs from the row before it (the
 * changes), at most STATE_MAX of them; the rest is dropped and `result().truncated` is true. Numeric and state rows of
 * one tag come back merged by ts. No `points`: every numeric row. `agg` (#299) other than minmax gives one row per
 * interval, so twice as many intervals fit: `avg` at the mean time of its samples (uncertain if one of them is), `min`
 * or `max` the sample itself; the first bad or stale row of the interval is kept as well.
 */
function createReducer(from, to, points, agg = 'minmax') {
  const limit = points > 0 ? points : Infinity;
  const count = Math.floor(Math.max(3, points) / (agg === 'minmax' ? 3 : 2));
  const width = Math.max(1, (to - from) / count);
  let raw = [];
  let buckets = null; // bucket -> { lo, hi, gap } (rows), once there are more than `limit` numeric rows
  const states = [];
  let truncated = false;
  let prev = null;
  const put = (r) => {
    const b = Math.min(count - 1, Math.max(0, Math.floor((r[0] - from) / width)));
    const s = buckets.get(b) || buckets.set(b, {}).get(b);
    if (isGap(r)) return void (s.gap ??= r);
    s.n = (s.n || 0) + 1;
    s.ts = (s.ts || 0) + r[0];
    s.sum = (s.sum || 0) + r[1];
    if (r[2] !== 'good') s.uncertain = true;
    if (!s.lo || r[1] < s.lo[1]) s.lo = r;
    if (!s.hi || r[1] > s.hi[1]) s.hi = r;
  };
  return {
    add(r) {
      const before = prev;
      prev = r;
      if (!isGap(r) && !isNum(r)) {
        if (before && before[2] === r[2] && isDeepStrictEqual(before[1], r[1])) return; // not a change
        if (states.length >= STATE_MAX) truncated = true;
        else states.push(r);
      } else if (buckets) put(r);
      else if (raw.push(r) > limit) {
        buckets = new Map();
        raw.forEach(put);
        raw = null;
      }
    },
    result() {
      let rows = raw;
      const pick = {
        minmax: (s) => [s.lo, s.hi],
        min: (s) => [s.lo],
        max: (s) => [s.hi],
        avg: (s) => [s.n && [Math.round(s.ts / s.n), s.sum / s.n, s.uncertain ? 'uncertain' : 'good']],
      }[agg];
      if (buckets) rows = [...new Set([...buckets.values()].flatMap((s) => [...pick(s), s.gap]))].filter(Boolean);
      if (buckets || states.length) rows = rows.concat(states).sort((a, b) => a[0] - b[0]); // stable
      if (truncated) rows.truncated = true;
      if (buckets) markReduced(rows);
      return rows;
    },
  };
}

/** Rows a store returned (any size) through the same reduction and state cap as the built-in store applies while it reads. */
function reduce(rows, from, to, points, agg) {
  if (!Array.isArray(rows)) throw new TypeError('history: query must return an array of rows');
  const r = createReducer(from, to, points, agg);
  for (const row of rows) r.add(row);
  const out = r.result();
  if (rows.truncated) out.truncated = true;
  if (rows.reduced) markReduced(out);
  return out;
}

/** The built-in store: <userDir>/tessera-history/<tag-id>/<YYYY-MM-DD>.jsonl (UTC days), one [ts, value, quality] a line. */
function createBuiltIn({ userDir, maxMB }) {
  if (typeof userDir !== 'string' || !userDir) throw new Error('the Node-RED userDir is not known');
  const root = path.join(userDir, 'tessera-history');
  const maxBytes = Number(maxMB) > 0 ? Number(maxMB) * 1024 * 1024 : Infinity;
  const ls = (dir) => fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  // The day files of a tag, oldest first
  const daysOf = async (dir) =>
    (await ls(dir))
      .map((e) => ({ name: e.name, day: e.isFile() ? dayOf(e.name) : NaN }))
      .filter((f) => f.day === f.day)
      .sort((a, b) => a.day - b.day);
  // `take(row)` for each row of a day file, read line by line; a line cut by a crash is skipped
  async function eachRow(file, take) {
    const line = (text) => {
      let r;
      try {
        r = JSON.parse(text);
      } catch {
        return;
      }
      if (Array.isArray(r)) take(r);
    };
    // opened first: a day pruned since the listing is skipped, any other error rejects (a stream iterator rejects on
    // a read error, where readline's could hang on older Node versions)
    const fh = await fs.promises.open(file).catch((err) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    });
    if (!fh) return;
    const stream = fh.createReadStream({ encoding: 'utf8' });
    try {
      let rest = '';
      for await (const chunk of stream) {
        const lines = (rest + chunk).split('\n');
        rest = lines.pop();
        lines.forEach(line);
      }
      if (rest) line(rest);
    } finally {
      stream.destroy();
    }
  }

  return {
    // Append only: a day file is never rewritten. Each tag/day group is written on its own: when some fail, the error
    // carries `unwritten` (their samples, in order) so the caller keeps only those and nothing is written twice.
    async write(samples) {
      const groups = new Map(); // file -> { text, samples }
      for (const s of samples) {
        const file = path.join(root, tagId(s.tag), dayName(s.ts));
        const g = groups.get(file) || groups.set(file, { text: '', samples: [] }).get(file);
        g.text += JSON.stringify([s.ts, s.value, s.quality]) + '\n';
        g.samples.push(s);
      }
      const failed = new Set();
      let first = null;
      for (const [file, g] of groups) {
        try {
          await fs.promises.mkdir(path.dirname(file), { recursive: true });
          await fs.promises.appendFile(file, g.text);
        } catch (err) {
          first ||= err;
          g.samples.forEach((s) => failed.add(s));
        }
      }
      if (first) throw Object.assign(first, { unwritten: samples.filter((s) => failed.has(s)) });
    },

    async query(tag, from, to, points, agg) {
      if (!Number.isFinite(from) || !Number.isFinite(to)) throw new TypeError('history: from and to are numbers (ms)');
      const dir = path.join(root, tagId(tag));
      const days = (await daysOf(dir)).filter((f) => f.day + DAY > from && f.day <= to);
      // reduced as it is read: memory does not grow with the days asked for (#267)
      const reducer = createReducer(from, to, points, agg);
      for (const { name } of days)
        await eachRow(path.join(dir, name), (row) => row[0] >= from && row[0] <= to && reducer.add(row));
      return reducer.result();
    },

    // The newest sample older than `before` (#306). A day file exists only for a day with samples, so this reads one file,
    // two when `before` is early in its day, however long ago the tag last changed.
    async last(tag, before) {
      if (!Number.isFinite(before)) throw new TypeError('history: before is a number (ms)');
      const dir = path.join(root, tagId(tag));
      let best = null;
      for (const { name, day } of (await daysOf(dir)).reverse()) {
        if (day >= before) continue;
        // >=: of two samples of one ms, the one written last
        await eachRow(path.join(dir, name), (row) => {
          if (row[0] < before && (!best || row[0] >= best[0])) best = row;
        });
        if (best) break;
      }
      return best;
    },

    // Retention (whole days that ended before `before`), then the size cap (the oldest days first, across every tag, but
    // never the current UTC day).
    // Only `<tag-id>/<YYYY-MM-DD>.jsonl` files are touched.
    async prune(before, beforeOf) {
      const files = [];
      for (const d of await ls(root)) {
        if (!d.isDirectory() || !isTagId(d.name)) continue; // a folder that is not ours is left alone
        // #299: the tag's own cutoff; a long name kept as a hash is not known, so it gets `before` (the earliest)
        const name = beforeOf && tagName(d.name);
        const own = name ? beforeOf(name) : before;
        const cutoff = Number.isFinite(own) ? own : before;
        for (const f of await ls(path.join(root, d.name))) {
          const day = dayOf(f.name);
          if (!f.isFile() || !Number.isFinite(day)) continue;
          const file = path.join(root, d.name, f.name);
          files.push({ file, day, cutoff, size: (await fs.promises.stat(file)).size });
        }
      }
      files.sort((a, b) => a.day - b.day || (a.file < b.file ? -1 : 1));
      let total = files.reduce((n, f) => n + f.size, 0);
      const dirs = new Set();
      const today = Math.floor(Date.now() / DAY) * DAY; // the files being written are never deleted, even over the cap
      const gone = async (f) => {
        await fs.promises.unlink(f.file);
        total -= f.size;
        dirs.add(path.dirname(f.file));
      };
      const left = [];
      for (const f of files) {
        if (f.day < today && f.day + DAY <= f.cutoff) await gone(f);
        else left.push(f);
      }
      for (const f of left) {
        if (f.day >= today || total <= maxBytes) break; // the later ones are newer still
        await gone(f);
      }
      // a folder left empty is removed; rmdir fails on one that is not
      for (const d of dirs) await fs.promises.rmdir(d).catch(() => {});
    },
  };
}
registerHistoryStore('built-in', createBuiltIn, true);

// The SQLite store (#297) is loaded when a node picks it: node:sqlite needs Node.js 22.13 or later
registerHistoryStore('sqlite', (options) => require('./history-sqlite').createSqlite(options), true);

module.exports = {
  registerHistoryStore,
  getHistoryStore,
  tagId,
  tagName,
  downsample,
  reduce,
  createReducer,
  markReduced,
  AGGS,
};
