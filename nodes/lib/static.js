'use strict';
// Static files of the app and of the extension packages. `serve-static` sends them as they are on disk and Node-RED
// compresses nothing, so the texts (JS, CSS, SVG, JSON) are gzipped here: once per file, on the first request, kept in memory.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const serveStatic = require('serve-static');

const gzip = promisify(zlib.gzip); // off the main thread: a first load never stalls the flows
const TEXT = /\.(js|css|svg|json)$/;
const MIN_BYTES = 1024; // below it the headers eat the gain

/**
 * A middleware like `serveStatic(dir, options)`, with gzip for the browsers that take it. `cache(rel)` gives the
 * Cache-Control of a file (its path inside `dir`, with `/`), or undefined to leave serve-static's.
 * Whatever is not a plain GET/HEAD of a text file of `dir` is left to serve-static (ranges, dotfiles, redirects, 404).
 */
function serveFiles(dir, { cache = () => undefined, ...options } = {}) {
  const root = path.resolve(dir);
  const headers = (res, file) => {
    const control = cache(path.relative(root, file).split(path.sep).join('/'));
    if (control) res.setHeader('Cache-Control', control);
    if (!TEXT.test(file)) return;
    const vary = res.getHeader('Vary'); // Node-RED's CORS may have set its own
    res.setHeader('Vary', vary ? `${vary}, Accept-Encoding` : 'Accept-Encoding');
  };
  const plain = serveStatic(root, { ...options, setHeaders: headers });
  const zipped = new Map(); // file -> { key, body: Promise<Buffer> }; at most one entry per text file of `dir`

  /** The file a request names, or null when it is not for us. */
  const fileOf = (req) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || req.headers.range || !TEXT.test(req.path)) return null;
    let rel;
    try {
      rel = decodeURIComponent(req.path);
    } catch {
      return null;
    }
    if (rel.includes('\0') || /(^|[\\/])\./.test(rel)) return null; // dotfiles and `..`
    const file = path.join(root, rel);
    return file.startsWith(root + path.sep) && req.acceptsEncodings('gzip') ? file : null;
  };

  return async (req, res, next) => {
    const file = fileOf(req);
    if (!file) return plain(req, res, next);
    let stat, key, body;
    try {
      stat = await fs.promises.stat(file);
      if (!stat.isFile() || stat.size < MIN_BYTES) return plain(req, res, next);
      key = `${stat.size.toString(16)}-${Math.round(stat.mtimeMs).toString(16)}`;
      let hit = zipped.get(file);
      if (hit?.key !== key) {
        hit = { key, body: fs.promises.readFile(file).then((data) => gzip(data, { level: 9 })) };
        zipped.set(file, hit); // set before it is ready: browsers opening at once share the work
      }
      body = await hit.body;
    } catch {
      zipped.delete(file);
      return plain(req, res, next);
    }
    res.type(path.extname(file));
    res.set({
      'Cache-Control': 'public, max-age=0',
      'Content-Encoding': 'gzip',
      ETag: `W/"${key}-gz"`,
      'Last-Modified': stat.mtime.toUTCString(),
    });
    headers(res, file);
    res.send(body); // answers 304 and HEAD by itself
  };
}

/** Cache-Control of dist/: Vite puts a hash of the content in every name under assets/, so those never change;
 * an icon keeps its name between versions, so it is asked for again after a day. */
const distCache = (rel) =>
  rel.startsWith('assets/')
    ? 'public, max-age=31536000, immutable'
    : rel.startsWith('icons/')
      ? 'public, max-age=86400'
      : undefined;

module.exports = { serveFiles, distCache };
