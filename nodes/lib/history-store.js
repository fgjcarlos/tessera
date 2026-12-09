'use strict';
// History stores (#266, part 1 of #160): the registry behind `registerHistoryStore(name, factory)` of the public API
// and the built-in store, a folder of JSON-lines files. The built-in goes through the same registry as an extension's.
//
// A store is what `factory(options)` returns, `options` being { userDir, retentionDays, maxMB }:
//   write(samples)               [{ tag, ts, value, quality }], batched; may return a promise. If it throws, the node shows
//                                the error on its status and keeps the samples in a bounded buffer to try again.
//   query(tag, from, to, points) -> Promise<[ts, value, quality][]> within [from, to] (ms), oldest first, at most `points`
//                                rows for a numeric tag (see downsample); a non-numeric tag returns its changes unreduced.
//   prune(before)                optional: delete what is older than `before` (ms). Called when the node starts and every
//                                hour; a store with its own retention can leave it out.

const fs = require('node:fs');
const path = require('node:path');

const DAY = 864e5;
const NAME = /^[a-z][a-z0-9-]*$/;
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

// A registry on `globalThis` (a second copy of the package shares it, like the hub). The built-in is `built-in`.
const stores = (globalThis[Symbol.for('@fgjcarlos/node-red-tessera/history-stores')] ||= new Map());

function registerHistoryStore(name, factory, internal = false) {
  if (typeof name !== 'string' || !NAME.test(name))
    throw new Error(
      `[tessera] history store "${name}": start with a lowercase letter, then use lowercase letters, digits and dashes`,
    );
  if (name === 'built-in' && !internal) throw new Error('[tessera] history store "built-in" is reserved');
  if (typeof factory !== 'function') throw new Error(`[tessera] history store ${name}: a factory function is required`);
  stores.set(name, factory); // registering a name again replaces it
}
const getHistoryStore = (name) => stores.get(name);

/**
 * The folder name of a tag: lowercase letters, digits, `_` and `-` as they are, a capital as `^` + its lowercase letter
 * (two tags never differ only by case: some disks do not tell them apart), anything else as `%xx` per UTF-8 byte (so
 * no dot, slash or star). Different names always give different ids.
 */
function tagId(name) {
  if (typeof name !== 'string' || !name) throw new TypeError('history: a tag name is required');
  let id = '';
  for (const ch of name) {
    if (/[a-z0-9_-]/.test(ch)) id += ch;
    else if (/[A-Z]/.test(ch)) id += `^${ch.toLowerCase()}`;
    else for (const b of Buffer.from(ch)) id += `%${b.toString(16).padStart(2, '0')}`;
  }
  return id;
}

const dayName = (ts) => `${new Date(ts).toISOString().slice(0, 10)}.jsonl`;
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

/** The built-in store: <userDir>/tessera-history/<tag-id>/<YYYY-MM-DD>.jsonl (UTC days), one [ts, value, quality] a line. */
function createBuiltIn({ userDir, maxMB }) {
  if (typeof userDir !== 'string' || !userDir) throw new Error('the Node-RED userDir is not known');
  const root = path.join(userDir, 'tessera-history');
  const maxBytes = Number(maxMB) > 0 ? Number(maxMB) * 1024 * 1024 : Infinity;
  const ls = (dir) => fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);

  return {
    // Append only: a day file is never rewritten.
    async write(samples) {
      const groups = new Map(); // file -> text to append
      for (const s of samples) {
        const file = path.join(root, tagId(s.tag), dayName(s.ts));
        groups.set(file, (groups.get(file) || '') + JSON.stringify([s.ts, s.value, s.quality]) + '\n');
      }
      for (const [file, text] of groups) {
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        await fs.promises.appendFile(file, text);
      }
    },

    async query(tag, from, to, points) {
      if (!Number.isFinite(from) || !Number.isFinite(to)) throw new TypeError('history: from and to are numbers (ms)');
      const dir = path.join(root, tagId(tag));
      const rows = [];
      const days = (await ls(dir))
        .map((e) => [e, DAY_FILE.exec(e.name)])
        .filter(([e, m]) => m && e.isFile() && Date.parse(m[1]) + DAY > from && Date.parse(m[1]) <= to)
        .map(([e]) => e.name)
        .sort();
      for (const name of days) {
        for (const line of (await fs.promises.readFile(path.join(dir, name), 'utf8')).split('\n')) {
          try {
            const r = JSON.parse(line);
            if (Array.isArray(r) && r[0] >= from && r[0] <= to) rows.push(r);
          } catch {
            // a line cut by a crash: skipped
          }
        }
      }
      return downsample(rows, from, to, points);
    },

    // Retention (whole days that ended before `before`), then the size cap (the oldest days first, across every tag).
    // Only `<tag-id>/<YYYY-MM-DD>.jsonl` files are touched.
    async prune(before) {
      const files = [];
      for (const d of await ls(root)) {
        if (!d.isDirectory()) continue;
        for (const f of await ls(path.join(root, d.name))) {
          const m = DAY_FILE.exec(f.name);
          const day = m && Date.parse(m[1]);
          if (!f.isFile() || !Number.isFinite(day)) continue;
          const file = path.join(root, d.name, f.name);
          files.push({ file, day, size: (await fs.promises.stat(file)).size });
        }
      }
      files.sort((a, b) => a.day - b.day || (a.file < b.file ? -1 : 1));
      let total = files.reduce((n, f) => n + f.size, 0);
      const dirs = new Set();
      for (const f of files) {
        if (f.day + DAY > before && total <= maxBytes) break;
        await fs.promises.unlink(f.file);
        total -= f.size;
        dirs.add(path.dirname(f.file));
      }
      // (the loop stops at the first file that is recent and fits the cap: the later ones are newer still)
      // a folder left empty is removed; rmdir fails on one that is not
      for (const d of dirs) await fs.promises.rmdir(d).catch(() => {});
    },
  };
}
registerHistoryStore('built-in', createBuiltIn, true);

module.exports = { registerHistoryStore, getHistoryStore, tagId, downsample };
