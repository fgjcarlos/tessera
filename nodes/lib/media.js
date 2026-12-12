'use strict';
// Media store (#108, S1/S2/S3/S5): images uploaded from the builder live in <userDir>/tessera-media/,
// one folder for every dashboard, and are served from /<path>/media/<name>. The content decides the type
// (S2), SVGs are sanitised before they reach the disk (S3) and nothing leaves the machine (S5).
// Writes are atomic (temp file + hard link, which also refuses an existing name) and names are a strict
// whitelist, never a path.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { sanitizeSvg, svgIds } = require('./svg-sanitize');

const FOLDER = 'tessera-media';
const DEFAULT_MAX = 5 * 1024 * 1024;

// A type of S2, by MIME; EXT_TYPE maps the extension to it and EXT_OF back to the extension a name gets.
const TYPES = {
  png: { mime: 'image/png' },
  jpeg: { mime: 'image/jpeg' },
  webp: { mime: 'image/webp' },
  gif: { mime: 'image/gif' },
  svg: { mime: 'image/svg+xml' },
};
const EXT_TYPE = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', gif: 'gif', svg: 'svg' };
const EXT_OF = { png: 'png', jpeg: 'jpg', webp: 'webp', gif: 'gif', svg: 'svg' };

// One extension, no dot in the base (so no hidden file, no second extension) and no / or \.
const NAME_RE = /^([A-Za-z0-9][A-Za-z0-9_-]{0,63})\.([A-Za-z0-9]{1,5})$/;
const CSP = "default-src 'none'; script-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox";

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** The media folder of this Node-RED (`settings.userDir`), created on demand. */
function mediaDir(settings) {
  if (!settings || !settings.userDir) throw httpError(500, 'settings.userDir is not set: no place for the media');
  return path.join(settings.userDir, FOLDER);
}

/** The upload limit: `tessera: { mediaMaxSize: <bytes> }` in settings.js, 5 MB otherwise (S2). */
function maxSize(settings) {
  const v = settings && settings.tessera && Number(settings.tessera.mediaMaxSize);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : DEFAULT_MAX;
}

async function ensureDir(settings) {
  const dir = mediaDir(settings);
  await fs.promises.mkdir(dir, { recursive: true });
  return dir;
}

/** `{ name, ext, type }` for a safe name (extension lowercased), or null. */
function matchName(raw) {
  const m = NAME_RE.exec(String(raw === undefined || raw === null ? '' : raw));
  if (!m) return null;
  const ext = m[2].toLowerCase();
  return { name: `${m[1]}.${ext}`, ext, type: EXT_TYPE[ext] || null };
}

function checkName(raw) {
  const n = matchName(raw);
  if (!n) throw httpError(400, `invalid media name "${raw}": letters, digits, - and _ plus one extension`);
  return n;
}

function sniff(body) {
  if (body.length >= 8 && body.subarray(0, 8).equals(PNG)) return 'png';
  if (body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) return 'jpeg';
  const head = body.subarray(0, 6).toString('latin1');
  if (head === 'GIF87a' || head === 'GIF89a') return 'gif';
  if (
    body.length >= 12 &&
    body.subarray(0, 4).toString('latin1') === 'RIFF' &&
    body.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return 'webp';
  return null; // SVG needs the parser, see save()
}

const entryOf = (name, type, stat) => ({
  name,
  size: stat.size,
  type: TYPES[type].mime,
  modified: stat.mtime.toISOString(),
  url: `media/${encodeURIComponent(name)}`, // relative to the dashboard path, so it survives a rename of it
});

async function entry(settings, name) {
  const st = await fs.promises.lstat(path.join(mediaDir(settings), name));
  return entryOf(name, matchName(name).type, st);
}

/** Every stored media file, by name. */
async function entries(settings) {
  const dir = mediaDir(settings);
  let files;
  try {
    files = await fs.promises.readdir(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const out = [];
  for (const file of files) {
    const n = matchName(file);
    if (!n || !n.type) continue;
    const st = await fs.promises.lstat(path.join(dir, n.name)).catch(() => null);
    if (st && st.isFile()) out.push(entryOf(n.name, n.type, st));
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Validate and store one upload. `body` is the whole file (already size limited): a wrong type is 415,
 * an existing name 409, and a refused file never reaches the disk.
 */
async function save(settings, rawName, body) {
  const n = checkName(rawName);
  if (!n.type) throw httpError(415, `unsupported media type .${n.ext}: png, jpg, jpeg, webp, gif or svg`);
  const type = sniff(body) || (/^\s*</.test(body.subarray(0, 64).toString('utf8')) ? 'svg' : null);
  if (!type) throw httpError(415, 'unsupported media type: png, jpg, jpeg, webp, gif or svg only');
  if (type !== n.type)
    throw httpError(415, `${n.name} is not ${TYPES[type].mime} (the extension must match the content)`);

  // S3: only the sanitised document is ever written.
  let data = body;
  if (type === 'svg') {
    try {
      data = Buffer.from(sanitizeSvg(body), 'utf8');
    } catch (err) {
      throw httpError(415, `invalid SVG: ${err.message}`);
    }
  }

  const dir = await ensureDir(settings);
  const target = path.join(dir, n.name);
  const tmp = path.join(dir, `.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
  await fs.promises.writeFile(tmp, data, { flag: 'wx' });
  try {
    // A hard link is atomic and exclusive: an existing name is never overwritten (no partial file either).
    await fs.promises.link(tmp, target);
  } catch (err) {
    if (err.code === 'EEXIST') throw httpError(409, `"${n.name}" already exists`);
    throw err;
  } finally {
    await fs.promises.unlink(tmp).catch(() => {});
  }
  return entry(settings, n.name);
}

async function move(settings, rawFrom, rawTo) {
  const from = checkName(rawFrom);
  if (!from.type) throw httpError(404, `no such media "${from.name}"`);
  const to = checkName(rawTo);
  if (to.type !== from.type) throw httpError(415, `the extension must stay ${EXT_OF[from.type]}: ${to.name}`);
  const dir = mediaDir(settings);
  const src = path.join(dir, from.name);
  if (!fs.existsSync(src)) throw httpError(404, `no such media "${from.name}"`);
  try {
    await fs.promises.link(src, path.join(dir, to.name));
  } catch (err) {
    if (err.code === 'EEXIST') throw httpError(409, `"${to.name}" already exists`);
    throw err;
  }
  try {
    await fs.promises.unlink(src);
  } catch (err) {
    // The rename did not happen: drop the new link too, so no name is a copy of the other (a failed rollback
    // leaves both, and the 500 says so).
    await fs.promises.unlink(path.join(dir, to.name)).catch(() => {});
    throw err;
  }
  return entry(settings, to.name);
}

async function remove(settings, rawName) {
  const n = matchName(rawName);
  if (!n || !n.type) throw httpError(404, 'not found');
  try {
    await fs.promises.unlink(path.join(mediaDir(settings), n.name));
  } catch (err) {
    if (err.code === 'ENOENT') throw httpError(404, `no such media "${n.name}"`);
    throw err;
  }
}

/** A stored file, ready to send; anything that is not a plain file in the folder is a 404. */
async function read(settings, rawName) {
  const n = matchName(rawName);
  if (!n || !n.type) throw httpError(404, 'not found');
  const file = path.join(mediaDir(settings), n.name);
  // lstat, not stat: a symlink is not a file, so nothing outside the folder is ever served.
  const st = await fs.promises.lstat(file).catch(() => null);
  if (!st || !st.isFile()) throw httpError(404, 'not found');
  const raw = await fs.promises.readFile(file);
  if (n.type !== 'svg') return { body: raw, type: n.type, stat: st };
  // A file put in the folder by hand never went through `save`: what is served (and inlined by a synoptic, #115) is always
  // what the sanitiser makes of it, the same text `idsOf` counts the ids of. One it refuses is not there.
  try {
    return { body: Buffer.from(sanitizeSvg(raw), 'utf8'), type: n.type, stat: st };
  } catch {
    throw httpError(404, 'not found');
  }
}

/**
 * The element ids of a stored SVG (#115), after passing it through the sanitiser again, so a file put in the folder by hand
 * counts only as what would be served inlined. An empty list for anything that is not a plain SVG file of the folder.
 */
function idsOf(settings, rawName) {
  const n = matchName(rawName);
  if (!n || n.type !== 'svg') return [];
  try {
    const file = path.join(mediaDir(settings), n.name);
    return fs.lstatSync(file).isFile() ? svgIds(sanitizeSvg(fs.readFileSync(file))) : [];
  } catch {
    return [];
  }
}

/** The raw request body, refused as soon as it passes `limit` (never buffered past it). */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
        done = true;
        chunks.length = 0;
        reject(httpError(413, `upload too large: the limit is ${limit} bytes (settings.js tessera.mediaMaxSize)`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (done) return;
      done = true;
      reject(err);
    });
  });
}

function fail(RED, res, err) {
  const status = Number(err && err.status) || 500;
  if (status === 500 && RED.log && RED.log.error) RED.log.error(`[tessera] media: ${err.message}`);
  res.status(status).json({ error: err.message });
}

const wrap = (RED, fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => fail(RED, res, err));

// Admin handlers (RED.httpAdmin, flows.write: see hub.js) and the dashboard route. Every successful
// response is a media entry (or the list of them), with `url` relative to the dashboard path.
const list = (RED) => wrap(RED, async (_req, res) => res.json(await entries(RED.settings)));

const upload = (RED) =>
  wrap(RED, async (req, res) => {
    let body;
    try {
      body = await readBody(req, maxSize(RED.settings));
    } catch (err) {
      if (err.status === 413) res.set('Connection', 'close').on('finish', () => req.destroy());
      throw err;
    }
    res.status(201).json(await save(RED.settings, req.params.name, body));
  });

const rename = (RED) =>
  wrap(RED, async (req, res) => {
    const to = new URL(req.url, 'http://localhost').searchParams.get('to') || '';
    res.json(await move(RED.settings, req.params.name, to));
  });

const removeOne = (RED) =>
  wrap(RED, async (req, res) => {
    await remove(RED.settings, req.params.name);
    res.sendStatus(204);
  });

// The dashboard route: caching headers that revalidate (names are not content-hashed), the type of the
// extension and a CSP that keeps a stored SVG inert even when it is opened directly (S3).
const serve = (RED) => async (req, res) => {
  let file;
  try {
    file = await read(RED.settings, req.params.name);
  } catch {
    return res.sendStatus(404);
  }
  res
    .set({
      'Content-Type': TYPES[file.type].mime,
      'Content-Length': file.body.length,
      'Cache-Control': 'no-cache',
      ETag: `"${file.body.length.toString(16)}-${Math.round(file.stat.mtimeMs).toString(16)}"`,
      'Last-Modified': file.stat.mtime.toUTCString(),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': CSP,
    })
    .send(file.body);
};

module.exports = { list, upload, rename, removeOne, serve, idsOf, NAME_RE, sniff, httpError }; // the last two: the file input (#288) reuses them
