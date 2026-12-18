'use strict';
// File input (#288): the server side of `tessera-file-input`. An operator's browser asks for a one-time token through the
// widget's `event` (`ticket`, answered per client), then streams the raw file to POST /<path>/upload with that token.
// The bytes never go through the flow: the file is saved in a folder of the node under `settings.userDir` and the flow gets
// { path, size, type, name }. This is untrusted input from the plant network, so nothing is taken from the request but the
// token and the body: the name, the size, the widget and the browser are what the token was issued for.
//
// Checked here, in this order: the token (unguessable, 60 s, once, bound to a widget, a browser, a name and a size),
// that browser still seeing the page and having `uploadRoles`, the folder (relative, inside userDir, no symlinks), the size
// while streaming (never more than was announced), the extension and the content (media.js `sniff` for the images, the
// magic bytes of pdf and zip, valid UTF-8 without NUL for text), then the completed file (upload-check.js, #345: JSON parses,
// no markup in csv/tsv, the end marker of png, jpeg, gif, webp and pdf, `[Content_Types].xml` in office files). A refused or
// broken upload leaves no file.
//
// Limits (#345): on the node, an optional folder quota (MB and files, checked at the ticket and again before the file is
// placed) and a rate of tickets per user per minute; in this module, a cap on uploads running in all and on tickets waiting
// per IP. Empty or 0 on the node is no limit.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const access = require('./access');
const { sniff, httpError, NAME_RE } = require('./media'); // the media library's name whitelist and image signatures
const { valid } = require('./upload-check');

const TTL_MS = 60000;
const MAX_TICKETS_CLIENT = 4; // tickets waiting to be used, per browser
const MAX_TICKETS = 500; // all browsers
const MAX_ACTIVE_CLIENT = 2; // uploads running at once, per browser
const MAX_RUNNING = 16; // uploads running at once, all browsers (an fd and a temp file each)
const MAX_TICKETS_IP = 16; // tickets waiting to be used, per IP address (all its browsers)
const RATE_WINDOW_MS = 60000;
const BUSY = 'Too many uploads at once: try again';
const DEFAULT_EXTENSIONS = '.csv,.txt,.json,.pdf,.png,.jpg';
const DEFAULT_MAX_MB = 10;
const MAX_MB = 1024;
const STALE_TMP_MS = 3600e3; // a temp file this old belongs to a crash, not to an upload
const NO_LINK = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'ENOSYS']); // file systems without hard links (FAT, some network mounts)
const BODY_READ =
  'The upload was already read by another middleware (a body parser in httpNodeMiddleware?): the upload route needs the raw request';
const BASE_MAX = 48; // of the stored name; + "-" + 8 hex + "." + extension stays inside the media NAME_RE (64 + 5)

const TEXT = {
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  txt: 'text/plain',
  log: 'text/plain',
  json: 'application/json',
};
const OFFICE = 'application/vnd.openxmlformats-officedocument.';
// extension -> { kind: what the content must be, mime }. The only extensions a node can allow: one this table does not
// know has no content check, so it is refused (a configured extension outside it is ignored).
const TYPES = {
  ...Object.fromEntries(Object.entries(TEXT).map(([ext, mime]) => [ext, { kind: 'text', mime }])),
  png: { kind: 'png', mime: 'image/png' },
  jpg: { kind: 'jpeg', mime: 'image/jpeg' },
  jpeg: { kind: 'jpeg', mime: 'image/jpeg' },
  gif: { kind: 'gif', mime: 'image/gif' },
  webp: { kind: 'webp', mime: 'image/webp' },
  pdf: { kind: 'pdf', mime: 'application/pdf' },
  zip: { kind: 'zip', mime: 'application/zip' },
  xlsx: { kind: 'zip', mime: `${OFFICE}spreadsheetml.sheet` },
  docx: { kind: 'zip', mime: `${OFFICE}wordprocessingml.document` },
};

// The magic bytes of the binary kinds: the media library's images plus pdf and zip.
function kindOf(head) {
  if (head.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (head[0] === 0x50 && head[1] === 0x4b && [0x0304, 0x0506].includes((head[2] << 8) | head[3])) return 'zip';
  return sniff(head);
}

const hash = (token) => crypto.createHash('sha256').update(token).digest('base64url');
const extOf = (name) => {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(name);
  return m ? m[1].toLowerCase() : '';
};

/** The name the flow gets: what the browser sent, as one line of text (no path, no control or bidi characters). */
const shownName = (raw) =>
  raw
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim()
    .slice(0, 255);

/** The name on the disk: a strict whitelist like the media library's, plus 8 random hex so it is unique and unguessable. */
function storedBase(raw) {
  const base = raw
    .split(/[\\/]/)
    .pop()
    .replace(/\.[^.]*$/, '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, BASE_MAX);
  return base || 'file';
}

/** The folder of a node, as segments under userDir: relative, no `..`, no drive or device characters. */
function folderOf(raw, id) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  const rel = text || `tessera-uploads/${String(id).replace(/[^A-Za-z0-9_-]/g, '_')}`;
  const bad = 'The upload folder must be a path inside the Node-RED user directory';
  if (/[\u0000-\u001f:*?"<>|]/.test(rel) || /^[\\/]/.test(rel)) return { error: bad };
  const segs = rel.split(/[\\/]+/).filter((s) => s && s !== '.');
  return !segs.length || segs.includes('..') ? { error: bad } : { segs };
}

/** What a node's config says: { exts, max (bytes), segs } or { error }. */
function configOf(c, id) {
  const asked = String(c.extensions ?? '').trim() ? String(c.extensions) : DEFAULT_EXTENSIONS;
  const exts = [
    ...new Set(
      asked
        .split(/[\s,;]+/)
        .map((e) => e.replace(/^\./, '').toLowerCase())
        .filter((e) => TYPES[e]),
    ),
  ];
  const mb = Number(c.maxSize);
  const max = Math.floor((Number.isFinite(mb) && mb > 0 ? Math.min(mb, MAX_MB) : DEFAULT_MAX_MB) * 1024 * 1024);
  if (!exts.length) return { error: `No allowed extension: use ${Object.keys(TYPES).join(', ')}`, exts, max };
  // optional limits: empty, 0 or anything that is not a positive number is no limit
  const positive = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
  const quotaBytes = Math.floor(positive(c.quotaSize) * 1048576);
  const quotaFiles = Math.floor(positive(c.quotaFiles));
  const ratePerMin = Math.floor(positive(c.ratePerMin));
  return { ...folderOf(c.folder, id), exts, max, quotaBytes, quotaFiles, ratePerMin };
}

const mb = (bytes) => `${+(bytes / 1048576).toFixed(2)} MB`;

module.exports = function uploads(RED, hub, isOn) {
  const tickets = new Map(); // hash(token) -> { w, client, req, name, size, expires }
  const active = new Map(); // client id -> uploads running
  const running = { n: 0 }; // uploads running, all browsers
  const locks = new Map(); // folder -> the last quota check + placement in it
  const api = { ttl: TTL_MS, configOf, limits: { running: MAX_RUNNING, ipTickets: MAX_TICKETS_IP } }; // limits: tests change them

  const sweep = () => {
    const now = Date.now();
    for (const [k, t] of tickets) if (t.expires <= now) tickets.delete(k);
  };

  /** Read the node's config once and show a bad one on the node; closing the node drops its tickets. */
  api.configure = (w) => {
    w.upload = configOf(w.config, w.node.id);
    w.upload.hits = new Map(); // user -> the times of the tickets granted in the last minute
    if (w.upload.error) w.node.status({ fill: 'red', shape: 'ring', text: w.upload.error });
    else sweepTmp(w.upload.segs);
    w.node.on('close', () => {
      for (const [k, t] of tickets) if (t.w === w) tickets.delete(k);
    });
  };

  /** A browser went away: its tickets (and only its own) are of no use any more. Running uploads go on. */
  api.release = (clientId) => {
    for (const [k, t] of tickets) if (t.client === clientId) tickets.delete(k);
  };

  /** The `cancel` event { req }: the browser gave up before using that ticket. */
  api.cancel = (w, clientId, value) => {
    const req = value && value.req;
    if (!Number.isSafeInteger(req)) return;
    for (const [k, t] of tickets) if (t.client === clientId && t.w === w && t.req === req) tickets.delete(k);
  };

  // Why this browser may not upload to this widget now, or null: the page (checked by the hub already for an event, again
  // for the upload) and the widget's uploadRoles, like the table's editRoles.
  function denied(w, clientId) {
    const ws = hub.clients.get(clientId);
    if (!ws || ws.readyState !== 1 || hub.dashOfWidget(w) !== hub.dashOfClient(ws) || !hub.seesPage(ws, w.def.page))
      return ['This browser cannot use this page'];
    const roles = access.pageRoles(w.config.uploadRoles);
    if (!access.canSee(ws.user, roles)) return [`You need the role ${roles.join(', ')}`, true];
    return null;
  }

  // Where a browser comes from, for the per-IP cap and as the "user" of the rate when nobody is logged in. The address of the
  // socket, never X-Forwarded-For (anyone can send it): behind a reverse proxy every browser shares the proxy's address.
  const ipOf = (ws) => (ws._socket && ws._socket.remoteAddress) || '';

  // What the folder holds now: { files, bytes } of its plain files (the temp files of uploads under way do not count).
  async function usage(segs) {
    const dir = await folder(segs, false);
    const used = { files: 0, bytes: 0 };
    if (!dir) return used;
    for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
      if (!e.isFile() || e.name.startsWith('.tmp-')) continue;
      const st = await fs.promises.lstat(path.join(dir, e.name)).catch(() => null); // gone meanwhile: not there
      if (!st) continue;
      used.files++;
      used.bytes += st.size;
    }
    return used;
  }

  // Ticket requests that arrive together share one read of a folder (each read is a readdir plus a stat per file).
  const scans = new Map(); // folder key -> the read under way
  function scan(segs) {
    const key = segs.join('/');
    if (!scans.has(key))
      scans.set(
        key,
        usage(segs).finally(() => scans.delete(key)),
      );
    return scans.get(key);
  }

  // The quota reason for adding one file of `size` bytes to a folder that holds `used`, or ''.
  function overQuota(cfg, used, size) {
    if (cfg.quotaFiles && used.files + 1 > cfg.quotaFiles)
      return `The upload folder is full (${cfg.quotaFiles} ${cfg.quotaFiles === 1 ? 'file' : 'files'} at most)`;
    if (cfg.quotaBytes && used.bytes + size > cfg.quotaBytes)
      return `The upload folder is full (${mb(cfg.quotaBytes)} at most)`;
    return '';
  }

  // One at a time per folder: two uploads must not both see room for the last file.
  async function exclusive(key, fn) {
    const run = (locks.get(key) || Promise.resolve()).then(fn);
    const tail = run.catch(() => {});
    locks.set(key, tail);
    try {
      return await run;
    } finally {
      if (locks.get(key) === tail) locks.delete(key);
    }
  }

  /** The `ticket` event: { req, name, size } -> a per-client props answer { req, token } or { req, reason, role? }. */
  api.ticket = async (w, clientId, value) => {
    const v = value && typeof value === 'object' ? value : {};
    const req = Number.isSafeInteger(v.req) ? v.req : 0; // a request number that is no integer is refused, answered as 0
    const answer = (r) =>
      hub.deliver({ _client: { id: clientId } }, { t: 'props', id: w.node.id, props: { ticket: r } });
    const refuse = (reason, role) => answer({ req, reason, ...(role && { role: true }) });
    const why = denied(w, clientId);
    if (why) return refuse(...why);
    if (!Number.isSafeInteger(v.req)) return refuse('The request is not valid');
    const cfg = w.upload;
    if (cfg.error) return refuse(cfg.error);
    const { name, size } = v;
    if (typeof name !== 'string' || !name) return refuse('Choose a file');
    if (name.length > 255) return refuse('The file name is too long (255 characters at most)');
    if (!Number.isSafeInteger(size) || size < 1) return refuse('Choose a file that is not empty');
    if (!cfg.exts.includes(extOf(name))) return refuse(`Only ${cfg.exts.map((e) => `.${e}`).join(', ')} files`);
    if (size > cfg.max) return refuse(`The file is over ${mb(cfg.max)}`);
    // the caps and the rate: { ws, ip, now } or a refusal. Checked before the folder is read (cheap first: a refused
    // ticket costs no scan) and again, then recorded, after it
    const limits = (record) => {
      sweep();
      const ws = hub.clients.get(clientId);
      const ip = ipOf(ws);
      let mine = 0;
      let fromIp = 0;
      for (const t of tickets.values()) {
        if (t.client === clientId) mine++;
        if (t.ip === ip) fromIp++;
      }
      if (mine >= MAX_TICKETS_CLIENT || tickets.size >= MAX_TICKETS || fromIp >= api.limits.ipTickets)
        return { reason: BUSY };
      const now = Date.now();
      if (cfg.ratePerMin) {
        const who = ws.user ? `user:${ws.user.name}` : `ip:${ip}`;
        for (const [k, list] of cfg.hits) {
          const recent = list.filter((ts) => ts > now - RATE_WINDOW_MS);
          if (recent.length) cfg.hits.set(k, recent);
          else cfg.hits.delete(k);
        }
        const recent = cfg.hits.get(who) || [];
        if (recent.length >= cfg.ratePerMin)
          return { reason: `Too many uploads: ${cfg.ratePerMin} a minute at most, try again later` };
        if (record) cfg.hits.set(who, [...recent, now]);
      }
      return { ip, now };
    };
    let ok = limits(false);
    if (ok.reason) return refuse(ok.reason);
    if (cfg.quotaBytes || cfg.quotaFiles) {
      let why;
      try {
        why = overQuota(cfg, await scan(cfg.segs), size);
      } catch (err) {
        return refuse(err.status ? err.message : 'The upload folder is not usable');
      }
      if (why) return refuse(why);
      const gone = denied(w, clientId); // the browser may have left while the folder was read
      if (gone) return refuse(...gone);
    }
    // from here on without waiting: the caps and the rate are checked again and the ticket is stored in one step
    ok = limits(true);
    if (ok.reason) return refuse(ok.reason);
    const { ip, now } = ok;
    const token = crypto.randomBytes(32).toString('base64url');
    tickets.set(hash(token), { w, client: clientId, ip, req, name, size, expires: now + api.ttl });
    answer({ req, token });
  };

  // The folder under userDir, created on demand. A symlink anywhere on the way down is refused: the folder must be where it
  // says it is (a mount point is a symlink: point the folder at it with a real directory, see the docs).
  async function folder(segs, create = true) {
    const userDir = RED.settings && RED.settings.userDir;
    if (!userDir) throw httpError(500, 'settings.userDir is not set: no place for the files');
    let dir = path.resolve(userDir);
    for (const seg of segs) {
      dir = path.join(dir, seg);
      const st = await fs.promises.lstat(dir).catch((err) => (err.code === 'ENOENT' ? null : Promise.reject(err)));
      if (!st && !create) return null;
      if (!st) await fs.promises.mkdir(dir).catch((err) => (err.code === 'EEXIST' ? null : Promise.reject(err)));
      if (st && (st.isSymbolicLink() || !st.isDirectory())) throw httpError(500, 'The upload folder is not usable');
    }
    return dir;
  }

  // At start: the temp files an earlier crash left in this node's folder (exact name, a plain file, older than an hour).
  // A folder that does not exist is not created, a link on its way is not followed, and every error is ignored.
  async function sweepTmp(segs) {
    try {
      const dir = await folder(segs, false);
      if (!dir) return;
      for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
        if (!e.isFile() || !/^\.tmp-[0-9a-f]{16}$/.test(e.name)) continue;
        const file = path.join(dir, e.name);
        const st = await fs.promises.lstat(file);
        if (st.isFile() && Date.now() - st.mtimeMs > STALE_TMP_MS) await fs.promises.unlink(file);
      }
    } catch {
      // nothing to sweep, or not ours to touch
    }
  }

  // Stream the body into `fh`: at most `size` bytes, the content checked as it arrives, and a request that stops
  // early is an error too. Resolves the byte count; backpressure: the request is paused while a chunk is written.
  // the OS may write less than asked (a disk filling up): finish the chunk, and no progress at all is a full disk
  async function writeAll(fh, buf) {
    for (let off = 0; off < buf.length;) {
      const { bytesWritten } = await fh.write(buf, off, buf.length - off);
      if (!bytesWritten) throw Object.assign(new Error('no progress writing'), { code: 'ENOSPC' });
      off += bytesWritten;
    }
  }

  function receive(req, fh, size, ext) {
    const { kind } = TYPES[ext];
    const refuseContent = () => httpError(415, `The content of the file is not a valid .${ext}`);
    const interrupted = () => httpError(400, 'The upload was interrupted');
    // The request may have been read or dropped while the folder and the file were being opened: its events are gone then,
    // and waiting for them would never end.
    if (req.readableEnded || req.readableDidRead) return Promise.reject(httpError(500, BODY_READ));
    if (req.destroyed) return Promise.reject(interrupted());
    return new Promise((resolve, reject) => {
      let got = 0;
      let head = Buffer.alloc(0);
      let checked = false;
      let over = false;
      let writing = Promise.resolve(); // 'end' can come while the last chunk is still being written
      const text = kind === 'text' ? new TextDecoder('utf-8', { fatal: true }) : null;
      const finish = (err, n) => {
        if (over) return;
        over = true;
        err ? reject(err) : resolve(n);
      };
      const verifyHead = () => {
        checked = true;
        if (kindOf(head) !== kind) throw refuseContent();
      };
      req.on('data', (chunk) => {
        if (over) return;
        got += chunk.length;
        try {
          if (got > size) throw httpError(413, 'The file is bigger than announced');
          if (text) {
            if (chunk.includes(0)) throw refuseContent();
            text.decode(chunk, { stream: true });
          } else if (!checked) {
            head = Buffer.concat([head, chunk.subarray(0, 16 - head.length)]);
            if (head.length >= 16) verifyHead();
          }
        } catch (err) {
          return finish(err instanceof TypeError ? refuseContent() : err); // the decoder throws a TypeError
        }
        req.pause();
        writing = writeAll(fh, chunk);
        writing.then(
          () => over || req.resume(),
          (err) => finish(err),
        );
      });
      req.on('end', () =>
        writing.then(() => {
          try {
            if (text) text.decode();
            else if (!checked) verifyHead();
          } catch (err) {
            return finish(err instanceof TypeError ? refuseContent() : err);
          }
          finish(got === size ? null : httpError(400, 'The file is smaller than announced'), got);
        }, finish),
      );
      req.on('error', () => finish(interrupted())); // ECONNRESET: the browser went away, not a fault of the node
      req.on('close', () => req.readableEnded || finish(interrupted()));
    });
  }

  // The final name: a hard link is atomic and exclusive, like the media library's save, so an existing name is never
  // overwritten. Where links are not possible (FAT, some network mounts) the same with an exclusive copy.
  async function place(tmp, dir, original, ext) {
    let copy = false;
    for (let i = 0; i < 8; i++) {
      const name = `${storedBase(original)}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
      if (!NAME_RE.test(name)) throw httpError(500, 'The file could not be saved');
      const dest = path.join(dir, name);
      try {
        if (copy) await fs.promises.copyFile(tmp, dest, fs.constants.COPYFILE_EXCL);
        else await fs.promises.link(tmp, dest);
        return dest;
      } catch (err) {
        if (err.code === 'EEXIST') continue; // not ours: never touched
        if (!copy && NO_LINK.has(err.code)) {
          copy = true;
          continue;
        }
        if (copy) await fs.promises.unlink(dest).catch(() => {}); // a copy that stopped half way is ours
        throw err;
      }
    }
    throw httpError(500, 'The file could not be saved');
  }

  /** POST /<path>/upload, mounted by the hub for every dashboard path. `entry` is the dashboard that owns the path. */
  api.handle = async (req, res, next, entry) => {
    if (!isOn() || req.method !== 'POST' || req.url.split('?')[0] !== '/') return next();
    // Whatever goes wrong before the body is read: close the connection after the answer, so a body that was not consumed
    // cannot keep it busy.
    const send = (status, error, body) => {
      if (!req.readableEnded) res.set('Connection', 'close').on('finish', () => req.destroy());
      res.status(status).json(error ? { error } : body);
    };
    req.on('error', () => {}); // a browser that goes away is seen by receive(); this only keeps the event from being thrown
    const token = req.get('x-tessera-token');
    sweep();
    const key = typeof token === 'string' && token.length <= 128 ? hash(token) : '';
    const t = tickets.get(key);
    if (!t) return send(403, 'The upload link is not valid or has expired: choose the file again');
    if ((active.get(t.client) || 0) >= MAX_ACTIVE_CLIENT)
      return send(429, 'Too many uploads at once: wait for one to finish');
    if (running.n >= api.limits.running) return send(429, BUSY); // the token is kept, like above
    tickets.delete(key); // one use, whatever happens next
    const { w } = t;
    const cfg = w.upload;
    if (hub.widgets.get(w.node.id) !== w || hub.dashOfWidget(w) !== entry.app.path || denied(w, t.client))
      return send(403, 'The upload link is not valid or has expired: choose the file again');
    if (cfg.error) return send(500, cfg.error);
    const length = req.headers['content-length'];
    if (length !== undefined && Number(length) !== t.size) return send(400, 'The size of the file changed');
    if (req.readableEnded || req.readableDidRead) return send(500, BODY_READ);

    active.set(t.client, (active.get(t.client) || 0) + 1);
    running.n++;
    let tmp;
    let fh;
    let reply;
    try {
      const dir = await folder(cfg.segs);
      const ext = extOf(t.name);
      tmp = path.join(dir, `.tmp-${crypto.randomBytes(8).toString('hex')}`);
      fh = await fs.promises.open(tmp, 'wx', 0o600); // exclusive: never an existing file or a symlink
      const size = await receive(req, fh, t.size, ext);
      await fh.close();
      fh = null;
      // what needs the whole file or its end (JSON parses, no markup in CSV, the end of images and pdf, the zip directory of
      // office files), before anything is placed: a refused file is the temp file, deleted below
      if (!(await valid(tmp, ext, size))) throw httpError(415, `The content of the file is not a valid .${ext}`);
      // the quota again, now that the size is real and other uploads may have finished: the check and the placement go
      // together, so the folder never goes over (a refused file is the temp file, deleted below)
      const file = await exclusive(dir, async () => {
        const why = cfg.quotaBytes || cfg.quotaFiles ? overQuota(cfg, await usage(cfg.segs), size) : '';
        if (why) throw httpError(507, why);
        return place(tmp, dir, t.name, ext);
      });
      const out = { path: file, size, type: TYPES[ext].mime, name: shownName(t.name) };
      try {
        w.emit(out, t.client);
      } catch (err) {
        w.node.error(err); // the file is saved: the browser is told so
      }
      reply = [201, undefined, { name: out.name, size, type: out.type }];
    } catch (err) {
      const status = Number(err.status) || (err.code === 'ENOSPC' || err.code === 'EDQUOT' ? 507 : 500);
      if (!err.status) RED.log.error(`[tessera] file-input: upload failed (${err.code || 'error'})`); // never the name or the content
      reply = [status, err.status ? err.message : status === 507 ? 'The disk is full' : 'The file could not be saved'];
    } finally {
      running.n--;
      if (active.get(t.client) > 1) active.set(t.client, active.get(t.client) - 1);
      else active.delete(t.client);
      // before the answer: whoever got it finds the folder as it will stay (the partial file, or the temp name of the link, is gone)
      if (fh) await fh.close().catch(() => {});
      if (tmp) await fs.promises.unlink(tmp).catch(() => {});
    }
    send(...reply);
  };

  return api;
};
module.exports.configOf = configOf;
