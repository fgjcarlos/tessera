// The app's files travel gzipped and hashed names are cached for good (nodes/lib/static.js).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const express = require('express');
const { serveFiles, distCache } = require('../nodes/lib/static');

const JS = 'export const a = 1;\n'.repeat(500);
let dir, server, port;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-static-'));
  const root = path.join(dir, 'dist');
  for (const d of ['assets', 'icons', '.hidden']) fs.mkdirSync(path.join(root, d), { recursive: true });
  fs.writeFileSync(path.join(root, 'assets', 'index-abc.js'), JS);
  fs.writeFileSync(path.join(root, 'assets', 'font.woff2'), Buffer.alloc(4000));
  fs.writeFileSync(path.join(root, 'icons', 'x.svg'), '<svg/>');
  fs.writeFileSync(path.join(root, 'catalog.json'), JSON.stringify({ a: JS }));
  fs.writeFileSync(path.join(root, '.hidden', 'a.js'), JS);
  fs.writeFileSync(path.join(dir, 'secret.js'), JS);
  const app = express();
  app.use('/tessera', serveFiles(root, { index: false, cache: distCache }));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
after(() => {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// node:http and not fetch: it neither unzips the body nor cleans `..` from the path
const get = (p, headers = { 'accept-encoding': 'gzip, br' }, method = 'GET') =>
  new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: `/tessera/${p}`, headers, method, agent: false },
      (res) => {
        const parts = [];
        res.on('data', (d) => parts.push(d));
        res.on('end', () => resolve({ status: res.statusCode, h: res.headers, body: Buffer.concat(parts) }));
      },
    );
    req.on('error', reject);
    req.end();
  });

test('a text file is gzipped, with its type, and cached for good when its name has a hash', async () => {
  const r = await get('assets/index-abc.js');
  assert.equal(r.status, 200);
  assert.equal(r.h['content-encoding'], 'gzip');
  assert.match(r.h['content-type'], /javascript/);
  assert.match(r.h.vary, /Accept-Encoding/i);
  assert.equal(r.h['cache-control'], 'public, max-age=31536000, immutable');
  assert.ok(r.body.length < JS.length / 5);
  assert.equal(zlib.gunzipSync(r.body).toString(), JS);
});

test('a client without gzip gets the file as it is, with the same cache rules', async () => {
  const r = await get('assets/index-abc.js', {});
  assert.equal(r.h['content-encoding'], undefined);
  assert.match(r.h.vary, /Accept-Encoding/i);
  assert.equal(r.h['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(r.body.toString(), JS);
});

test('revalidation answers 304, and a file that changed is sent again', async () => {
  const a = await get('catalog.json');
  assert.equal(a.h['cache-control'], 'public, max-age=0');
  const again = { 'accept-encoding': 'gzip', 'if-none-match': a.h.etag };
  const same = await get('catalog.json', again);
  assert.equal(same.status, 304);
  assert.equal(same.body.length, 0);
  fs.writeFileSync(path.join(dir, 'dist', 'catalog.json'), JSON.stringify({ b: JS }));
  const b = await get('catalog.json', again);
  assert.equal(b.status, 200);
  assert.equal(JSON.parse(zlib.gunzipSync(b.body)).b, JS);
});

test('binary and tiny files are not gzipped; HEAD has no body; a range is a plain one', async () => {
  assert.equal((await get('assets/font.woff2')).h['content-encoding'], undefined);
  const icon = await get('icons/x.svg');
  assert.equal(icon.h['content-encoding'], undefined);
  assert.equal(icon.h['cache-control'], 'public, max-age=86400');
  const head = await get('assets/index-abc.js', undefined, 'HEAD');
  assert.equal(head.h['content-encoding'], 'gzip');
  assert.equal(head.body.length, 0);
  const range = await get('assets/index-abc.js', { 'accept-encoding': 'gzip', range: 'bytes=0-9' });
  assert.equal(range.status, 206);
  assert.equal(range.body.toString(), JS.slice(0, 10));
});

test('nothing outside the folder, no dotfiles, and a missing file is a 404', async () => {
  for (const p of [
    '../secret.js',
    '%2e%2e/secret.js',
    '..%2fsecret.js',
    '.hidden/a.js',
    'assets/none.js',
    '%E0%A4%A.js',
  ])
    assert.ok((await get(p)).status >= 400, p);
});
