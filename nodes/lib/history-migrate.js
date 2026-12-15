'use strict';

// Copies the tag history of the built-in store (<userDir>/tessera-history) into another store (#300). For a gap-free
// move the node is switched to the new store first; then, per tag, only what is older than the first sample the new
// store already has is copied, newest day first and one write a day. A run that stops halfway (a failed write) is
// finished by running it again: the new store's first sample is then the oldest day copied, so nothing is copied twice.

const fs = require('node:fs');
const path = require('node:path');
const { tagId } = require('./history-store');

const DAY = 864e5;
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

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

const dayOf = (file) => {
  const m = DAY_FILE.exec(file);
  const t = m ? Date.parse(m[1]) : NaN;
  return Number.isFinite(t) && `${new Date(t).toISOString().slice(0, 10)}.jsonl` === file ? t : NaN;
};
// only a missing folder is empty: one that cannot be read fails the run (a "0 copied" would invite deleting it)
const ls = (dir) =>
  fs.promises.readdir(dir, { withFileTypes: true }).catch((err) => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });

/**
 * `store`: what a store factory returns (`write`, `query`). `onTag(name, copied)` is called after each tag.
 * Resolves to `{ tags, copied, skipped }`: `skipped` are folders of long names the built-in store keeps as a hash.
 */
async function migrate({ userDir, store, onTag = () => {} }) {
  const root = path.join(userDir, 'tessera-history');
  const report = { tags: 0, copied: 0, skipped: [] };
  const folders = (await ls(root)).filter((e) => e.isDirectory()).map((e) => e.name);
  for (const id of folders.sort()) {
    const tag = tagName(id);
    if (!tag) {
      if (/^[a-z0-9_%^-]*~[0-9a-f]{64}$/.test(id)) report.skipped.push(id);
      continue; // a folder that is not ours is left alone
    }
    const days = (await ls(path.join(root, id)))
      .filter((e) => e.isFile() && Number.isFinite(dayOf(e.name)))
      .map((e) => dayOf(e.name))
      .sort((a, b) => a - b);
    if (!days.length) continue;
    report.tags++;

    // the first sample the store has, looked for day by day over the days the built-in store holds (one query of the
    // whole span could be large); points 0 = the rows as stored, so rows[0] is the earliest
    let cutoff = Infinity;
    for (let day = days[0]; day <= days[days.length - 1]; day += DAY) {
      const rows = await store.query(tag, day, day + DAY - 1, 0);
      if (rows.length) {
        cutoff = rows[0][0];
        break;
      }
    }

    let copied = 0;
    for (const day of days.reverse()) {
      if (day >= cutoff) continue;
      const file = path.join(root, id, `${new Date(day).toISOString().slice(0, 10)}.jsonl`);
      const samples = [];
      for (const line of (await fs.promises.readFile(file, 'utf8')).split('\n')) {
        try {
          const r = JSON.parse(line);
          if (Array.isArray(r) && Number.isFinite(r[0]) && r[0] < cutoff)
            samples.push({ tag, ts: r[0], value: r[1], quality: r[2] });
        } catch {
          // an empty line, or one cut by a crash: skipped
        }
      }
      if (!samples.length) continue;
      await store.write(samples);
      copied += samples.length;
    }
    report.copied += copied;
    onTag(tag, copied);
  }
  return report;
}

module.exports = { migrate, tagName };
