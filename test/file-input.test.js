'use strict';
// File input (#288, odd/tasks/file-input.md S1-S6), through the public interface: the widget's `ticket` event over a real
// WebSocket (the browser's user comes from the settings.tessera.auth hook), real HTTP requests to POST /<path>/upload on a
// real express app, a temp userDir (removed at the end) and the node's output. Untrusted input: most tests are refusals,
// and each one also checks that nothing was left on the disk.
const { test, before, beforeEach, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const express = require('express');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');
const { NAME_RE } = require('../nodes/lib/media');

const types = {};
const sockets = new Set();
const logs = [];
let nodeSeq = 0;
let server;
let port;
let hub;
let registered;
let userDir;
let outside; // a folder next to userDir: nothing may ever be written there
const settings = {
  httpNodeRoot: '/',
  tessera: { auth: (req) => (req.headers['x-test-user'] ? JSON.parse(req.headers['x-test-user']) : null) },
};

function fakeRED() {
  const app = express(); // no body parser and no static server: what the hub mounts is all there is
  // ...but a body parser that someone put in front (httpNodeMiddleware): only a request that asks for it, so the others are raw
  app.use((req, res, next) => (req.headers['x-consume'] ? express.json()(req, res, next) : next()));
  server = http.createServer(app);
  const log =
    (kind) =>
    (...a) =>
      logs.push([kind, ...a]);
  return {
    settings,
    server,
    httpNode: app,
    httpAdmin: { get() {}, post() {} },
    auth: { needsPermission: () => (_req, _res, next) => next() },
    log: { warn: log('warn'), error: log('error'), info: log('info') },
    util: { cloneMessage: (m) => structuredClone(m) },
    nodes: {
      registerType: (name, ctor) => (types[name] = ctor),
      getNode: () => undefined,
      createNode(node, config) {
        EventEmitter.call(node);
        for (const k of ['on', 'emit', 'once', 'removeAllListeners', 'listeners']) node[k] = EventEmitter.prototype[k];
        node.id = config.id;
        node.sent = [];
        node.send = (m) => node.sent.push(m);
        node.status = (s) => (node.lastStatus = s);
        node.warn = () => {};
        node.error = (e) => {
          throw e;
        };
      },
    },
  };
}

const create = (type, config) => new types[type]({ id: `fi${++nodeSeq}`, ...config });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (cond, ms = 3000) => {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('timeout waiting for a condition');
    await sleep(10);
  }
};

function connect(user) {
  return new Promise((resolve) => {
    const headers = user ? { 'x-test-user': JSON.stringify(user) } : {};
    const ws = new WebSocket(`ws://127.0.0.1:${port}/tessera/ws?v=2`, { headers });
    sockets.add(ws);
    ws.on('error', () => {});
    ws.inbox = [];
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      ws.inbox.push(m);
      if (m.t === 'init' && m.clientId && !ws.clientId) {
        ws.clientId = m.clientId;
        ws.first = m;
        resolve(ws);
      }
    });
    ws.next = (match) => waitFor(() => ws.inbox.some(match)).then(() => ws.inbox.find(match));
  });
}

let reqSeq = 0;
/** The `ticket` event and the browser's answer ({ req, token } or { req, reason, role? }). */
async function ticket(ws, node, name, size) {
  const req = ++reqSeq;
  ws.send(JSON.stringify({ t: 'event', id: node.id, event: 'ticket', value: { req, name, size } }));
  return (await ws.next((m) => m.t === 'props' && m.id === node.id && m.props.ticket?.req === req)).props.ticket;
}

/**
 * POST /tessera/upload. `body`: a Buffer (sent with its Content-Length) or an array of Buffers (chunked, no length);
 * `headers` override. Resolves { status, json, connection }; an answer that arrives before the client stopped writing counts.
 */
function post(token, body, { headers = {}, url = '/tessera/upload' } = {}) {
  const chunks = Array.isArray(body) ? body : [body];
  const h = { ...(token === undefined ? {} : { 'x-tessera-token': token }), ...headers };
  if (!Array.isArray(body) && !('content-length' in h)) h['content-length'] = String(body.length);
  return new Promise((resolve, reject) => {
    let res;
    const req = http.request({ host: '127.0.0.1', port, path: url, method: 'POST', headers: h }, (r) => {
      res = r;
      let text = '';
      r.on('data', (c) => (text += c));
      r.on('end', () => resolve({ status: r.statusCode, json: json(text), text }));
    });
    req.on('error', (err) => (res ? resolve({ status: res.statusCode }) : reject(err)));
    for (const c of chunks) req.write(c);
    req.end();
  });
}

const json = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null; // an HTML 404
  }
};

/** An upload left open after the first `part` bytes: `finish(rest)` sends the rest, `abort()` drops the connection. */
function slowPost(token, whole, part) {
  let req;
  const done = new Promise((resolve, reject) => {
    req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: '/tessera/upload',
        method: 'POST',
        headers: { 'x-tessera-token': token, 'content-length': String(whole.length) },
      },
      (r) => {
        let text = '';
        r.on('data', (c) => (text += c));
        r.on('end', () => resolve({ status: r.statusCode, json: json(text) }));
      },
    );
    req.on('error', reject);
    req.write(whole.subarray(0, part));
  });
  return {
    done,
    finish: () => req.end(whole.subarray(part)),
    abort: () => {
      req.destroy();
      done.catch(() => {});
    },
  };
}

/** Every file under `dir` (relative paths), [] when it does not exist. */
async function walk(dir, base = dir) {
  const out = [];
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p, base)));
    else out.push(path.relative(base, p));
  }
  return out.sort();
}
const everything = () => walk(userDir);
let baseline = []; // what the earlier tests left: a refusal must not add to it
beforeEach(async () => (baseline = await everything()));
const nothingWritten = async () => assert.deepEqual(await everything(), baseline);

// Minimal valid files (#345): each ends the way its format says (the checks look at the end of the file)
const PNG = Buffer.concat([
  Buffer.from('89504e470d0a1a0a', 'hex'),
  Buffer.alloc(40, 7),
  Buffer.from('0000000049454e44ae426082', 'hex'),
]);
const JPG = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(40, 7), Buffer.from('ffd9', 'hex')]);
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(20, 7), Buffer.from([0x3b])]);
const WEBP = (() => {
  const b = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 '), Buffer.alloc(24, 7)]);
  b.writeUInt32LE(b.length - 8, 4);
  return b;
})();
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
// A zip with the given entry names (stored, empty): local headers, central directory, end record. Hand made on purpose.
const zipOf = (names, comment = '') => {
  const local = [];
  const central = [];
  let off = 0;
  for (const n of names) {
    const name = Buffer.from(n);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(off, 42);
    local.push(lh, name);
    central.push(ch, name);
    off += lh.length + name.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(off, 16);
  end.writeUInt16LE(Buffer.byteLength(comment), 20);
  return Buffer.concat([...local, cd, end, Buffer.from(comment)]);
};
const XLSX = zipOf(['xl/workbook.xml', '[Content_Types].xml']);
const ZIP = zipOf(['[Content_Types].xml', 'word/document.xml']);
const CSV = Buffer.from('a,b\n1,2\n');

const alice = { name: 'alice', roles: ['ops'] };
const bob = { name: 'bob', roles: ['guest'] };
let page, opsPage;

before(async () => {
  const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'tessera-file-input-'));
  userDir = path.join(base, 'user');
  outside = path.join(base, 'outside');
  await fsp.mkdir(userDir);
  await fsp.mkdir(outside);
  settings.userDir = userDir;
  const RED = fakeRED();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  for (const file of Object.values(require('../package.json')['node-red'].nodes)) require(`../${file}`)(RED);
  ({ hub, registered } = require('../nodes/lib/hub')(RED));
  create('tessera-base', { title: 'Test', path: 'tessera' });
  page = create('tessera-page', { title: 'Public', path: 'pub', order: 0 });
  opsPage = create('tessera-page', { title: 'Ops', path: 'ops', order: 1, roles: 'ops' });
});

after(async () => {
  for (const ws of sockets) ws.terminate();
  server.closeAllConnections(); // a request a test left hanging must not keep the suite open
  await new Promise((r) => server.close(r));
  await fsp.rm(path.dirname(userDir), { recursive: true, force: true });
});

/** A file input on the public page; `config` overrides. */
const fileInput = (config = {}) => create('tessera-file-input', { page: page.id, topic: 'up', ...config });
const dirOf = (node) => path.join(userDir, 'tessera-uploads', node.id);

test('S1 S3 S6: a ticket, then the file: saved in the node folder under userDir, the flow gets { path, size, type, name } and _client', async () => {
  const fi = fileInput({ label: 'Recipe' });
  const ws = await connect(alice);
  const t = await ticket(ws, fi, 'recipe.csv', CSV.length);
  assert.equal(typeof t.token, 'string');
  assert.ok(t.token.length >= 40, 'unguessable');
  assert.deepEqual(Object.keys(t).sort(), ['req', 'token']);
  const r = await post(t.token, CSV);
  assert.equal(r.status, 201);
  assert.deepEqual(r.json, { name: 'recipe.csv', size: CSV.length, type: 'text/csv' });
  assert.equal(JSON.stringify(r.json).includes(userDir), false, 'the browser is not told where the file is');
  const files = await walk(dirOf(fi));
  assert.equal(files.length, 1);
  assert.deepEqual(await fsp.readFile(path.join(dirOf(fi), files[0])), CSV);
  assert.equal(fi.sent.length, 1);
  const [m] = fi.sent;
  assert.deepEqual(Object.keys(m.payload).sort(), ['name', 'path', 'size', 'type']);
  assert.equal(m.payload.path, path.join(dirOf(fi), files[0]));
  assert.ok(path.isAbsolute(m.payload.path));
  assert.deepEqual(
    [m.payload.size, m.payload.type, m.payload.name, m.topic],
    [CSV.length, 'text/csv', 'recipe.csv', 'up'],
  );
  assert.deepEqual(m._client, { id: ws.clientId, user: { name: 'alice', roles: ['ops'] } });
});

test('S1: the folder is configurable, relative and inside userDir: an absolute path, "..", a drive or NUL is refused', async () => {
  const ok = fileInput({ folder: 'incoming/recipes' });
  const ws = await connect();
  const t = await ticket(ws, ok, 'a.csv', CSV.length);
  assert.equal((await post(t.token, CSV)).status, 201);
  assert.equal((await walk(path.join(userDir, 'incoming', 'recipes'))).length, 1);
  assert.deepEqual(await walk(path.join(userDir, 'tessera-uploads', ok.id)), []);
  for (const folder of [
    '/etc',
    '/tmp/x',
    '../outside',
    'a/../../outside',
    'a\\..\\..\\outside',
    '..',
    'C:\\x',
    'a\0b',
    '\\\\host\\share',
    outside,
  ]) {
    const bad = fileInput({ folder });
    assert.match(bad.lastStatus.text, /user directory/, folder);
    const r = await ticket(ws, bad, 'a.csv', CSV.length);
    assert.equal(r.token, undefined, folder);
    assert.match(r.reason, /user directory/, folder);
  }
  assert.deepEqual(await walk(outside), []);
});

test('S1: the size limit (config, MB; 10 by default) is announced props, refused at the ticket and enforced on the stream', async () => {
  const fi = fileInput({ maxSize: 0.001 }); // 1048 bytes
  assert.equal(hub.widgets.get(fi.id).def.props.maxSize, 1048);
  assert.equal(hub.widgets.get(fileInput().id).def.props.maxSize, 10 * 1024 * 1024);
  const ws = await connect();
  const big = Buffer.alloc(1049, 0x61);
  const r = await ticket(ws, fi, 'big.txt', big.length);
  assert.equal(r.token, undefined);
  assert.match(r.reason, /^The file is over /);
  // a flow cannot raise it for the server with msg.ui: that only changes what the browser is told
  hub.widgets.get(fi.id).receive({ ui: { maxSize: 1e12 } });
  assert.equal((await ticket(ws, fi, 'big.txt', big.length)).token, undefined);
  await nothingWritten();
  assert.equal(fi.sent.length, 0);
});

test('S1 S6: a body longer than announced is cut off with a 413 (chunked, no Content-Length) and leaves no file', async () => {
  const fi = fileInput({ maxSize: 0.01 });
  const ws = await connect();
  const t = await ticket(ws, fi, 'log.txt', 100);
  const chunks = Array.from({ length: 50 }, () => Buffer.alloc(8192, 0x61)); // 400 KB for 100 announced
  const r = await post(t.token, chunks);
  assert.equal(r.status, 413);
  assert.match(r.json?.error ?? '', /bigger than announced/);
  await nothingWritten();
  assert.equal(fi.sent.length, 0);
});

test('S6: a Content-Length that is not the announced size is refused before the disk is touched; a short body is refused too', async () => {
  const fi = fileInput();
  const ws = await connect();
  const a = await ticket(ws, fi, 'a.csv', 100);
  const r1 = await post(a.token, CSV, { headers: { 'content-length': String(CSV.length) } }); // announced 100, sent 8
  assert.equal(r1.status, 400);
  await nothingWritten();
  const b = await ticket(ws, fi, 'b.csv', 100);
  const r2 = await post(b.token, [CSV]); // chunked: no length to check, the count at the end says it
  assert.equal(r2.status, 400);
  assert.match(r2.json.error, /smaller than announced/);
  await nothingWritten();
  assert.equal(fi.sent.length, 0);
});

test('S2: only the allow-list of the node (default .csv,.txt,.json,.pdf,.png,.jpg), and only extensions the server can check', async () => {
  const dflt = fileInput();
  assert.deepEqual(hub.widgets.get(dflt.id).def.props.accept, ['.csv', '.txt', '.json', '.pdf', '.png', '.jpg']);
  const ws = await connect();
  for (const name of ['run.exe', 'page.html', 'a.svg', 'a.csv.exe', 'noext', 'a.gif']) {
    const r = await ticket(ws, dflt, name, 10);
    assert.equal(r.token, undefined, name);
    assert.match(r.reason, /Only \.csv, \.txt, \.json, \.pdf, \.png, \.jpg files/, name);
  }
  assert.equal((await ticket(ws, dflt, 'UPPER.CSV', 10)).token !== undefined, true, 'case does not matter');
  // `.exe` has no content check on the server: configuring it changes nothing; a node with nothing valid says so
  const custom = fileInput({ extensions: 'gif, .CSV exe;xlsx' });
  assert.deepEqual(hub.widgets.get(custom.id).def.props.accept, ['.gif', '.csv', '.xlsx']);
  assert.equal((await ticket(ws, custom, 'a.exe', 10)).token, undefined);
  const none = fileInput({ extensions: '.exe,.sh' });
  assert.match(none.lastStatus.text, /No allowed extension/);
  assert.match((await ticket(ws, none, 'a.exe', 10)).reason, /No allowed extension/);
});

test('S2: the content must match the extension: magic bytes for images, pdf and zip-like, UTF-8 without NUL for text', async () => {
  const fi = fileInput({ extensions: 'png,jpg,pdf,xlsx,csv,json,txt,gif' });
  const ws = await connect();
  const refused = [
    ['image.png', JPG], // an image of another kind
    ['image.jpg', PNG],
    ['doc.pdf', Buffer.from('<html><script>alert(1)</script></html>')],
    ['book.xlsx', PDF],
    ['anim.gif', Buffer.from('<?php echo 1;')],
    ['short.png', PNG.subarray(0, 4)], // shorter than its signature
    ['data.csv', Buffer.from('a,b\0c\n')], // NUL
    ['data.json', Buffer.from([0x7b, 0xff, 0xfe, 0x7d])], // not UTF-8
    ['data.txt', Buffer.from([0xe2, 0x82])], // UTF-8 cut in the middle of a character
    ['data.txt', PNG], // a binary file with a text extension
  ];
  for (const [name, body] of refused) {
    const t = await ticket(ws, fi, name, body.length);
    const r = await post(t.token, body);
    assert.equal(r.status, 415, name);
    assert.match(r.json.error, /not a valid \./, name);
  }
  await nothingWritten();
  assert.equal(fi.sent.length, 0);
  const accepted = [
    ['image.png', PNG, 'image/png'],
    ['image.jpg', JPG, 'image/jpeg'],
    ['doc.pdf', PDF, 'application/pdf'],
    ['book.xlsx', XLSX, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['data.json', Buffer.from('{"a":"ñ€"}'), 'application/json'],
  ];
  for (const [name, body, type] of accepted) {
    const t = await ticket(ws, fi, name, body.length);
    const r = await post(t.token, body);
    assert.equal(r.status, 201, name);
    assert.equal(r.json.type, type, name);
  }
  // multi-byte characters split across chunks are fine (the decoder streams)
  const euro = Buffer.from('€€€€', 'utf8');
  const t = await ticket(ws, fi, 'euros.txt', euro.length);
  assert.equal((await post(t.token, [euro.subarray(0, 2), euro.subarray(2, 7), euro.subarray(7)])).status, 201);
  assert.equal(fi.sent.length, accepted.length + 1);
});

test('S2: content checks on the whole file (#345): the attack examples are refused with a 415, leave nothing on the disk and reach no flow', async () => {
  const fi = fileInput({ extensions: 'json,csv,tsv,txt,png,jpg,gif,webp,pdf,xlsx,docx,zip' });
  const ws = await connect();
  const refused = [
    ['page.json', Buffer.from('<html><script>alert(1)</script></html>')], // HTML text as .json
    ['cut.json', Buffer.from('{"a":1')], // not complete JSON
    ['empty.json', Buffer.from(' ')],
    ['markup.csv', Buffer.from('a,b\n<script>alert(1)</script>,2\n')], // markup in .csv
    ['markup.csv', Buffer.from('a,b\n<!--x-->,2\n')],
    ['markup.csv', Buffer.from('a,b\n</td>,2\n')],
    ['markup.csv', Buffer.from('<?xml version="1.0"?>\n')],
    ['markup.tsv', Buffer.from('a\tb\n<svg onload=1>\t2\n')],
    ['evil.png', Buffer.concat([PNG.subarray(0, 48), Buffer.from('<script>alert(1)</script>')])], // PNG header + script
    ['noend.png', PNG.subarray(0, 48)], // no IEND
    ['trail.png', Buffer.concat([PNG, Buffer.from('x')])], // data after IEND
    ['evil.jpg', Buffer.concat([JPG.subarray(0, 44), Buffer.from('<script>alert(1)</script>')])],
    ['noend.jpg', JPG.subarray(0, 44)],
    ['zeros.jpg', Buffer.concat([JPG.subarray(0, 44), Buffer.alloc(2000)])], // padding is only allowed after FFD9, and a little
    ['evil.gif', Buffer.concat([GIF.subarray(0, 26), Buffer.from('<script>alert(1)</script>')])],
    ['noend.gif', GIF.subarray(0, 26)],
    ['long.webp', Buffer.concat([WEBP, Buffer.from('<script>alert(1)</script>')])], // RIFF size does not match
    ['short.webp', WEBP.subarray(0, WEBP.length - 4)],
    ['zip.pdf', Buffer.concat([Buffer.from('%PDF-1.4\n'), XLSX])], // PDF header + zip body, no %%EOF
    ['noeof.pdf', Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n')],
    ['old.pdf', Buffer.concat([Buffer.from('%PDF-1.4\n%%EOF\n'), Buffer.alloc(1100, 0x20)])], // %%EOF out of the last 1024 bytes
    ['junk.xlsx', Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.from('junk junk junk')])], // PK\x03\x04 + junk
    ['junk.docx', Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.from('junk junk junk')])],
    ['nomime.xlsx', zipOf(['xl/workbook.xml'])], // a zip, but no [Content_Types].xml
    ['nomime.docx', zipOf(['word/document.xml', 'content_types.xml'])],
    ['junk.zip', Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.from('junk junk junk')])],
    ['cut.xlsx', XLSX.subarray(0, XLSX.length - 10)], // end record cut off
  ];
  for (const [name, body] of refused) {
    const t = await ticket(ws, fi, name, body.length);
    const r = await post(t.token, body);
    assert.equal(r.status, 415, name);
    assert.deepEqual(r.json, { error: `The content of the file is not a valid .${name.split('.').pop()}` }, name);
  }
  await nothingWritten();
  assert.equal(fi.sent.length, 0);
});

test('S2: valid files of every type (#345) still pass the content checks and arrive with their type', async () => {
  const fi = fileInput({ extensions: 'json,csv,tsv,txt,log,png,jpg,jpeg,gif,webp,pdf,xlsx,docx,zip' });
  const ws = await connect();
  const OFFICE = 'application/vnd.openxmlformats-officedocument.';
  const accepted = [
    ['a.json', Buffer.from('﻿{"a":[1,2,{"b":null}],"c":"ñ<b>"}'), 'application/json'], // BOM and markup inside a string are fine in JSON
    ['b.json', Buffer.from('[1, 2]\n'), 'application/json'],
    ['a.csv', Buffer.from('a,b\n1,2\n3 < 4,a<=b\n"x < y",5 <5\n'), 'text/csv'], // `<` that does not open a tag
    ['a.tsv', Buffer.from('a\tb\n1 <2\t3>\n'), 'text/tab-separated-values'],
    ['a.txt', Buffer.from('<html> is fine in a text file'), 'text/plain'],
    ['a.log', Buffer.from('2024 <warn> x\n'), 'text/plain'],
    ['a.png', PNG, 'image/png'],
    ['a.jpg', JPG, 'image/jpeg'],
    ['b.jpeg', Buffer.concat([JPG, Buffer.alloc(100)]), 'image/jpeg'], // zero padding after FFD9
    ['a.gif', GIF, 'image/gif'],
    ['a.webp', WEBP, 'image/webp'],
    ['a.pdf', PDF, 'application/pdf'],
    [
      'b.pdf',
      Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(3000, 0x20), Buffer.from('trailer\n%%EOF')]),
      'application/pdf',
    ],
    ['a.xlsx', XLSX, `${OFFICE}spreadsheetml.sheet`],
    ['a.docx', ZIP, `${OFFICE}wordprocessingml.document`],
    ['b.docx', zipOf(['[Content_Types].xml'], 'a comment'), `${OFFICE}wordprocessingml.document`], // end record before a comment
    ['a.zip', zipOf(['x.txt']), 'application/zip'],
  ];
  for (const [name, body, type] of accepted) {
    const t = await ticket(ws, fi, name, body.length);
    const r = await post(t.token, body);
    assert.equal(r.status, 201, name);
    assert.equal(r.json.type, type, name);
  }
  assert.equal(fi.sent.length, accepted.length);
  // a CSV whose `<` falls at the end of one chunk and whose letter at the start of the next is still markup
  const split = [Buffer.from('a,b\n1,<'), Buffer.from('script>\n')];
  const t = await ticket(ws, fi, 'split.csv', 15);
  assert.equal((await post(t.token, split)).status, 415);
  assert.equal(fi.sent.length, accepted.length);
});

test('S2: the stored name is sanitised (unicode, path, NUL, reserved and long names) and unique; the flow gets the cleaned original', async () => {
  const fi = fileInput();
  const ws = await connect();
  const names = [
    '../../etc/passwd.csv',
    'a\\b\\c.csv',
    'ünïcode ñame.csv',
    'CON.txt',
    'a\u0000b.csv',
    `${'x'.repeat(250)}.csv`,
    '.hidden.csv',
    '日本語.csv',
    'evil.php.csv',
    'sp ace; rm -rf *.csv',
    'x\u202egnp.csv',
    'same.csv',
    'same.csv',
  ];
  for (const name of names) {
    const t = await ticket(ws, fi, name, CSV.length);
    assert.equal((await post(t.token, CSV)).status, 201, JSON.stringify(name));
  }
  const files = await walk(dirOf(fi));
  assert.equal(files.length, names.length, 'every name got its own file');
  for (const f of files) {
    assert.equal(path.basename(f), f, 'directly in the folder');
    assert.match(f, NAME_RE, `${f}: the media library's name whitelist`);
    assert.match(f, /-[0-9a-f]{8}\.csv$|-[0-9a-f]{8}\.txt$/);
  }
  assert.deepEqual(
    await fsp.readdir(dirOf(fi)).then((l) => l.filter((n) => n.startsWith('.'))),
    [],
    'no temp file left',
  );
  for (const m of fi.sent) {
    assert.doesNotMatch(m.payload.name, /[/\\\u0000-\u001f\u202e]/);
    assert.ok(m.payload.name.length <= 255);
    assert.equal(path.dirname(m.payload.path), dirOf(fi));
  }
  assert.equal(fi.sent[0].payload.name, 'passwd.csv');
  assert.equal(fi.sent[3].payload.name, 'CON.txt');
  assert.equal(await ticket(ws, fi, 'x'.repeat(256), 5).then((r) => r.token), undefined, 'a name over 255 characters');
});

test('S2: a symlink in the folder path is refused: nothing is written through it', async () => {
  const ws = await connect();
  // the whole folder is a link
  await fsp.mkdir(path.join(userDir, 'linked'));
  await fsp.symlink(outside, path.join(userDir, 'linked', 'target'));
  const a = fileInput({ folder: 'linked/target' });
  const ta = await ticket(ws, a, 'a.csv', CSV.length);
  assert.equal((await post(ta.token, CSV)).status, 500);
  // a link on the way down (the default tessera-uploads/ is the link)
  await fsp.mkdir(path.join(userDir, 'real'));
  await fsp.symlink(outside, path.join(userDir, 'real', 'link'));
  const b = fileInput({ folder: 'real/link/deeper' });
  const tb = await ticket(ws, b, 'a.csv', CSV.length);
  const r = await post(tb.token, CSV);
  assert.equal(r.status, 500);
  assert.equal(r.json.error, 'The upload folder is not usable');
  assert.deepEqual(await fsp.readdir(outside), []);
  // a regular file where the folder should be
  await fsp.writeFile(path.join(userDir, 'afile'), 'x');
  const c = fileInput({ folder: 'afile' });
  assert.equal((await post((await ticket(ws, c, 'a.csv', CSV.length)).token, CSV)).status, 500);
  assert.equal(a.sent.length + b.sent.length + c.sent.length, 0);
});

test('S3: a short write is completed, never a truncated file reported as saved; a write that makes no progress is a full disk', async () => {
  const fi = fileInput();
  const ws = await connect();
  const orig = fsp.open;
  let stuck = false;
  mock.method(fsp, 'open', async (...a) => {
    const fh = await orig.apply(fsp, a);
    const write = fh.write.bind(fh);
    // the OS may write less than asked (a disk filling up): at most 3 bytes a call, none once stuck
    fh.write = async (buf, off = 0, len = buf.length - off) =>
      stuck ? { bytesWritten: 0, buffer: buf } : write(buf, off, Math.min(3, len));
    return fh;
  });
  try {
    const t = await ticket(ws, fi, 'short.csv', CSV.length);
    const r = await post(t.token, CSV);
    assert.equal(r.status, 201);
    assert.deepEqual(await fsp.readFile(fi.sent.at(-1).payload.path), CSV);
    stuck = true;
    const t2 = await ticket(ws, fi, 'stuck.csv', CSV.length);
    const r2 = await post(t2.token, CSV);
    assert.equal(r2.status, 507);
    assert.equal(fi.sent.length, 1);
  } finally {
    mock.restoreAll();
  }
  assert.deepEqual(
    (await walk(dirOf(fi))).filter((f) => !f.includes('short')),
    [],
    'no partial file',
  );
});

test('S3: a disk that is full or a write that fails deletes the partial file and answers with the reason; the content is never logged', async () => {
  const fi = fileInput();
  const ws = await connect();
  const secret = Buffer.from('TOP-SECRET-CONTENT-1234,5678\n');
  const orig = fsp.open;
  const open = mock.method(fsp, 'open', async (...a) => {
    const fh = await orig.apply(fsp, a);
    fh.write = async () => {
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    };
    return fh;
  });
  const t = await ticket(ws, fi, 'secret-name.csv', secret.length);
  const r = await post(t.token, secret);
  assert.equal(r.status, 507);
  assert.equal(r.json.error, 'The disk is full');
  open.mock.restore();
  assert.deepEqual(await walk(dirOf(fi)), [], 'the partial file is gone');
  assert.equal(fi.sent.length, 0);
  const logged = JSON.stringify(logs);
  assert.equal(logged.includes('TOP-SECRET'), false);
  assert.equal(logged.includes('secret-name'), false);
  // any other error: a generic reason (no path, no system message)
  mock.method(fsp, 'open', async () => {
    throw Object.assign(new Error(`EACCES: permission denied, open '${userDir}/x'`), { code: 'EACCES' });
  });
  const t2 = await ticket(ws, fi, 'a.csv', CSV.length);
  const r2 = await post(t2.token, CSV);
  mock.restoreAll();
  assert.equal(r2.status, 500);
  assert.equal(r2.json.error, 'The file could not be saved');
  assert.equal(JSON.stringify(r2).includes(userDir), false);
});

test('S3: an upload the browser drops half way leaves no file and the flow is told nothing', async () => {
  const fi = fileInput();
  const ws = await connect();
  const body = Buffer.concat([CSV, Buffer.alloc(5000, 0x61)]);
  const t = await ticket(ws, fi, 'half.csv', body.length);
  const up = slowPost(t.token, body, 3000);
  await waitFor(async () => (await walk(dirOf(fi))).some((f) => f.startsWith('.tmp-')));
  up.abort();
  await waitFor(async () => (await walk(dirOf(fi))).length === 0);
  assert.equal(fi.sent.length, 0);
  // and the slot of that browser is free again
  const t2 = await ticket(ws, fi, 'ok.csv', CSV.length);
  assert.equal((await post(t2.token, CSV)).status, 201);
});

test('S4: a page the user may not see gives no ticket (the event is dropped) and no upload', async () => {
  const hidden = create('tessera-file-input', { page: opsPage.id });
  const shown = fileInput();
  const ws = await connect(bob);
  assert.equal(
    ws.first.widgets.some((w) => w.id === hidden.id),
    false,
    'not even in the init',
  );
  ws.send(JSON.stringify({ t: 'event', id: hidden.id, event: 'ticket', value: { req: 999, name: 'a.csv', size: 8 } }));
  assert.ok((await ticket(ws, shown, 'a.csv', 8)).token, 'the next event on the same socket is handled');
  assert.equal(
    ws.inbox.some((m) => m.id === hidden.id),
    false,
    'the hidden widget never answered',
  );
  const anon = await connect();
  anon.send(
    JSON.stringify({ t: 'event', id: hidden.id, event: 'ticket', value: { req: 998, name: 'a.csv', size: 8 } }),
  );
  assert.ok((await ticket(anon, shown, 'a.csv', 8)).token);
  assert.equal(
    anon.inbox.some((m) => m.id === hidden.id),
    false,
  );
  await nothingWritten();
  // a user who may see it
  const ok = await connect(alice);
  assert.ok((await ticket(ok, hidden, 'a.csv', CSV.length)).token);
});

test('S4: uploadRoles: without the role no ticket (and the reason says which role); empty means everyone who sees the page', async () => {
  const fi = fileInput({ uploadRoles: ' ops , admin ' });
  const open = fileInput({ uploadRoles: '' });
  const nobody = fileInput({ uploadRoles: ', ,' }); // set, naming no role: for nobody
  const ws = {
    alice: await connect(alice),
    bob: await connect(bob),
    anon: await connect(),
  };
  assert.ok((await ticket(ws.alice, fi, 'a.csv', 8)).token);
  for (const who of ['bob', 'anon']) {
    const r = await ticket(ws[who], fi, 'a.csv', 8);
    assert.deepEqual(r, { req: r.req, reason: 'You need the role ops, admin', role: true }, who);
    assert.ok((await ticket(ws[who], open, 'a.csv', 8)).token, `${who}: empty uploadRoles`);
  }
  assert.ok((await ticket(ws.alice, open, 'a.csv', 8)).token);
  assert.equal((await ticket(ws.alice, nobody, 'a.csv', 8)).token, undefined);
  await nothingWritten();
  // the roles are not sent to the browser (nor the folder)
  const props = ws.bob.first.widgets.find((w) => w.id === fi.id).props;
  assert.deepEqual(Object.keys(props).sort(), ['accept', 'icon', 'label', 'maxSize']);
});

test('S6: a request without a valid token gets 403 and the disk is not touched', async () => {
  const fi = fileInput();
  const ws = await connect();
  const t = await ticket(ws, fi, 'a.csv', CSV.length);
  const attempts = [
    [undefined, {}], // no token
    ['', {}],
    ['x', {}],
    ['x'.repeat(5000), {}], // absurd
    [t.token.slice(0, -1) + (t.token.endsWith('A') ? 'B' : 'A'), {}], // almost
    [undefined, { url: `/tessera/upload?token=${t.token}` }], // a token in the URL is not a token
    [undefined, { headers: { authorization: `Bearer ${t.token}`, cookie: `token=${t.token}` } }],
  ];
  for (const [token, opts] of attempts) {
    const r = await post(token, CSV, opts);
    assert.equal(r.status, 403, String(token).slice(0, 20));
    assert.match(r.json.error, /not valid or has expired/);
  }
  await nothingWritten();
  assert.equal(fi.sent.length, 0);
  assert.equal((await post(t.token, CSV)).status, 201, 'the real token was not spent by the guesses');
});

test('S6: a token works once: a replay is refused and the file is not stored twice', async () => {
  const fi = fileInput();
  const ws = await connect();
  const t = await ticket(ws, fi, 'a.csv', CSV.length);
  assert.equal((await post(t.token, CSV)).status, 201);
  assert.equal((await post(t.token, CSV)).status, 403);
  assert.equal((await walk(dirOf(fi))).length, 1);
  // a token spent on a refused upload is spent too
  const bad = await ticket(ws, fi, 'b.png', 8);
  assert.equal((await post(bad.token, Buffer.from('not a png'))).status, 400);
  assert.equal((await post(bad.token, PNG)).status, 403);
});

test('S6: a token expires (60 s by default)', async () => {
  assert.equal(hub.uploads.ttl, 60000);
  const fi = fileInput();
  const ws = await connect();
  hub.uploads.ttl = 40;
  const t = await ticket(ws, fi, 'a.csv', CSV.length);
  hub.uploads.ttl = 60000;
  await sleep(80);
  const r = await post(t.token, CSV);
  assert.equal(r.status, 403);
  await nothingWritten();
  const fresh = await ticket(ws, fi, 'a.csv', CSV.length); // a new ticket is as good as ever
  assert.equal((await post(fresh.token, CSV)).status, 201);
});

test('S6: a token is bound to its browser: when that browser is gone, or loses the page, the upload is refused', async () => {
  const fi = fileInput();
  const ws = await connect();
  const t = await ticket(ws, fi, 'a.csv', CSV.length);
  ws.close();
  await waitFor(() => !hub.clients.has(ws.clientId));
  assert.equal((await post(t.token, CSV)).status, 403);
  await nothingWritten();
  // the roles are checked again when the file arrives, not only when the token was issued
  const roled = fileInput({ uploadRoles: 'ops' });
  const ok = await connect(alice);
  const t2 = await ticket(ok, roled, 'a.csv', CSV.length);
  hub.widgets.get(roled.id).config.uploadRoles = 'admin'; // a redeploy that changed the roles keeps the old node: simulate the new rule
  assert.equal((await post(t2.token, CSV)).status, 403);
  await nothingWritten();
});

test('S6: a token is bound to its widget: closing or replacing the node kills its tickets; the announced name and size are what is stored', async () => {
  const fi = fileInput();
  const other = fileInput({ folder: 'other-folder', extensions: 'csv' });
  const ws = await connect();
  const t = await ticket(ws, fi, 'a.csv', CSV.length);
  // the token of `fi` never writes in the folder of `other`
  assert.equal((await post(t.token, CSV)).status, 201);
  assert.equal((await walk(path.join(userDir, 'other-folder'))).length, 0);
  assert.equal((await walk(dirOf(fi))).length, 1);
  const t2 = await ticket(ws, other, 'a.csv', CSV.length);
  other.emit('close', false, () => {}); // the node is deployed away
  assert.equal((await post(t2.token, CSV)).status, 403);
  assert.equal((await walk(path.join(userDir, 'other-folder'))).length, 0);
  // the extension announced is the one checked: a csv token does not take a png
  const t3 = await ticket(ws, fi, 'b.csv', PNG.length);
  const r = await post(t3.token, PNG);
  assert.equal(r.status, 415);
});

test('S6: uploads at once per browser are capped (2 running, 4 waiting tokens) and a refused one keeps its token', async () => {
  const fi = fileInput();
  const ws = await connect();
  const body = Buffer.concat([CSV, Buffer.alloc(3000, 0x61)]);
  const tokens = [];
  for (let i = 0; i < 4; i++) tokens.push((await ticket(ws, fi, `f${i}.csv`, body.length)).token);
  const fifth = await ticket(ws, fi, 'f5.csv', body.length);
  assert.equal(fifth.token, undefined);
  assert.match(fifth.reason, /Too many uploads/);
  const a = slowPost(tokens[0], body, 1000);
  const b = slowPost(tokens[1], body, 1000);
  await waitFor(async () => (await walk(dirOf(fi))).filter((f) => f.startsWith('.tmp-')).length === 2);
  const c = await post(tokens[2], body);
  assert.equal(c.status, 429);
  a.finish();
  b.finish();
  assert.equal((await a.done).status, 201);
  assert.equal((await b.done).status, 201);
  assert.equal((await post(tokens[2], body)).status, 201, 'the 429 did not spend the token');
  // another browser has its own allowance
  const other = await connect();
  assert.ok((await ticket(other, fi, 'x.csv', 8)).token);
});

test('S5 S6: no listing, no download, no other method: the only route is POST <path>/upload', async () => {
  const fi = fileInput();
  const ws = await connect();
  const t = await ticket(ws, fi, 'a.csv', CSV.length);
  assert.equal((await post(t.token, CSV)).status, 201);
  const [name] = await walk(dirOf(fi));
  const get = (url, method = 'GET') =>
    new Promise((resolve) =>
      http.request({ host: '127.0.0.1', port, path: url, method }, (r) => (r.resume(), resolve(r.statusCode))).end(),
    );
  for (const url of [
    '/tessera/upload',
    '/tessera/upload/',
    `/tessera/upload/${name}`,
    `/tessera/tessera-uploads/${fi.id}`,
    `/tessera/tessera-uploads/${fi.id}/${name}`,
    `/tessera-uploads/${fi.id}/${name}`,
    '/tessera/uploads',
  ]) {
    for (const method of ['GET', 'PUT', 'DELETE', 'HEAD'])
      assert.equal(await get(url, method), 404, `${method} ${url}`);
  }
  assert.equal((await post(t.token, CSV, { url: '/tessera/upload/extra' })).status, 404);
  assert.equal((await post(t.token, CSV, { url: '/other/upload' })).status, 404);
});

test('S5: the route answers only while the file input is registered (its node set is enabled)', async () => {
  const fi = fileInput();
  const ws = await connect();
  const t = await ticket(ws, fi, 'a.csv', CSV.length);
  registered.delete('tessera-file-input');
  try {
    assert.equal((await post(t.token, CSV)).status, 404);
    await nothingWritten();
  } finally {
    registered.add('tessera-file-input');
  }
  assert.equal((await post(t.token, CSV)).status, 201, 'and the token was not spent');
});

test('preservation: init carries the widget as a stateless def with only hints, and other widgets are untouched', async () => {
  const fi = fileInput({
    label: 'Upload',
    folder: 'secret/place',
    uploadRoles: 'ops',
    extensions: 'csv',
    maxSize: 2,
    uiIcon: 'upload',
  });
  const input = create('tessera-input', { page: page.id, label: 'Setpoint', mode: 'number', topic: 'sp' });
  const ws = await connect();
  const w = ws.first.widgets.find((x) => x.id === fi.id);
  assert.equal(w.type, 'file-input');
  assert.deepEqual(w.props, { label: 'Upload', icon: 'upload', accept: ['.csv'], maxSize: 2 * 1024 * 1024 });
  assert.equal(w.state === null || w.state === undefined, true);
  assert.equal(JSON.stringify(ws.first).includes('secret/place'), false, 'the folder stays on the server');
  // a neighbour still works: input event -> output
  ws.send(JSON.stringify({ t: 'event', id: input.id, event: 'change', value: 42 }));
  await waitFor(() => input.sent.length === 1);
  assert.equal(input.sent[0].payload, 42);
  // an event that is not `ticket` does nothing, and a ticket of the wrong shape is refused without a token
  ws.send(JSON.stringify({ t: 'event', id: fi.id, event: 'click', value: {} }));
  for (const value of [
    null,
    5,
    'a.csv',
    {},
    { name: 'a.csv' },
    { name: 'a.csv', size: -1 },
    { name: 'a.csv', size: 1.5 },
    { name: 'a.csv', size: 0 },
    { name: 5, size: 3 },
  ]) {
    const req = ++reqSeq;
    ws.send(
      JSON.stringify({
        t: 'event',
        id: fi.id,
        event: 'ticket',
        value: value && typeof value === 'object' ? { req, ...value } : value,
      }),
    );
    if (value && typeof value === 'object') {
      const m = await ws.next((x) => x.props?.ticket?.req === req);
      assert.equal(m.props.ticket.token, undefined, JSON.stringify(value));
    }
  }
  await nothingWritten();
});

// ---------------------------------------------------------------------------------------------------------------- fix round
/** Send the headers of an upload (a valid token, the announced length) and drop the connection before any body. */
function rawAbort(token, size) {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1', () =>
      s.write(
        `POST /tessera/upload HTTP/1.1\r\nHost: x\r\nx-tessera-token: ${token}\r\ncontent-length: ${size}\r\n\r\n`,
        () => (s.destroy(), resolve()),
      ),
    );
    s.on('error', () => {});
  });
}
const fds = () => {
  try {
    return fs.readdirSync('/proc/self/fd').length;
  } catch {
    return null; // not Linux: the file checks still run
  }
};
const temps = async (node) => (await walk(dirOf(node))).filter((f) => f.startsWith('.tmp-'));
const errorsLogged = () => logs.filter((l) => l[0] === 'error').length;

test('S3: browsers that drop right after the headers leave no temp file, no open file and no stuck slot', async () => {
  const fi = fileInput();
  const errors = errorsLogged();
  const browsers = await Promise.all(Array.from({ length: 30 }, () => connect()));
  const tokens = await Promise.all(browsers.map((ws) => ticket(ws, fi, 'a.csv', 1000)));
  const open = fds();
  await Promise.all(tokens.map((t) => rawAbort(t.token, 1000)));
  await sleep(500);
  assert.deepEqual(await temps(fi), [], 'no .tmp file');
  if (open !== null) assert.ok(fds() <= open + 2, `file descriptors: ${open} before, ${fds()} after`);
  assert.equal(errorsLogged(), errors, 'a client that goes away is not an error of the node');
  assert.equal(fi.sent.length, 0);
});

test('S3 S6: aborts before the body do not use up the slots of a browser: the next upload is accepted', async () => {
  const fi = fileInput();
  const ws = await connect();
  for (let i = 0; i < 10; i++) await rawAbort((await ticket(ws, fi, 'a.csv', 1000)).token, 1000);
  await sleep(300);
  const t = await ticket(ws, fi, 'ok.csv', CSV.length);
  assert.equal((await post(t.token, CSV)).status, 201);
  assert.deepEqual(await temps(fi), []);
});

test('S6: a body that something upstream already read is an error answer, not a hang; the slot is free and nothing is left', async () => {
  const fi = fileInput();
  const ws = await connect();
  const json = Buffer.from('{"a":1}');
  for (let i = 0; i < 3; i++) {
    // 3 > the 2 uploads at once: a slot that stayed taken would answer 429
    const t = await ticket(ws, fi, 'a.json', json.length);
    const r = await Promise.race([
      post(t.token, json, { headers: { 'x-consume': '1', 'content-type': 'application/json' } }),
      sleep(2000).then(() => 'hang'),
    ]);
    assert.notEqual(r, 'hang');
    assert.equal(r.status, 500);
    assert.match(r.json.error, /body parser|already read/);
  }
  assert.deepEqual(await temps(fi), []);
  assert.equal(fi.sent.length, 0);
  const t = await ticket(ws, fi, 'ok.json', json.length);
  assert.equal((await post(t.token, json)).status, 201);
});

test('S6: the tickets of a browser that goes away are released at once, and only its own', async () => {
  const fi = fileInput();
  const mine = await connect();
  const kept = await ticket(mine, fi, 'keep.csv', CSV.length);
  hub.uploads.limits.ipTickets = Infinity; // every test browser is 127.0.0.1: this test is about the shared pool
  // use up the pool of tickets (500) with browsers that ask for 4 each
  const gone = [];
  for (;;) {
    const ws = await connect();
    const answers = await Promise.all([1, 2, 3, 4].map((i) => ticket(ws, fi, `f${i}.csv`, 8)));
    if (!answers[0].token) {
      ws.terminate();
      break;
    }
    gone.push(ws);
  }
  const late = await connect();
  assert.equal((await ticket(late, fi, 'a.csv', 8)).token, undefined, 'the pool is used up');
  for (const ws of gone) ws.terminate();
  await waitFor(() => gone.every((ws) => !hub.clients.has(ws.clientId)));
  hub.uploads.limits.ipTickets = 16;
  assert.ok((await ticket(late, fi, 'a.csv', 8)).token, 'a new browser gets a ticket the moment the others are gone');
  assert.equal((await post(kept.token, CSV)).status, 201, 'the ticket of a browser that stayed is untouched');
});

test('S6: a cancel with the req of a ticket releases that ticket (and only for the browser that asked for it)', async () => {
  const fi = fileInput();
  const ws = await connect();
  const other = await connect();
  const first = await ticket(ws, fi, 'a.csv', 8);
  for (let i = 0; i < 3; i++) await ticket(ws, fi, 'a.csv', 8);
  assert.equal((await ticket(ws, fi, 'a.csv', 8)).token, undefined, '4 tickets are the most');
  other.send(JSON.stringify({ t: 'event', id: fi.id, event: 'cancel', value: { req: first.req } }));
  ws.send(JSON.stringify({ t: 'event', id: fi.id, event: 'cancel', value: { req: 'x' } })); // not a ticket
  assert.equal(
    (await ticket(ws, fi, 'a.csv', 8)).token,
    undefined,
    'the cancel of another browser or a bad one does nothing',
  );
  ws.send(JSON.stringify({ t: 'event', id: fi.id, event: 'cancel', value: { req: first.req } }));
  const again = await ticket(ws, fi, 'a.csv', 8);
  assert.ok(again.token, 'now there is room');
  assert.equal((await post(first.token, CSV)).status, 403, 'and the cancelled token is dead');
});

test('S6: a name over 255 characters says so, and a request number that is not an integer is refused', async () => {
  const fi = fileInput();
  const ws = await connect();
  const r = await ticket(ws, fi, `${'x'.repeat(256)}.csv`, 8);
  assert.equal(r.token, undefined);
  assert.match(r.reason, /name is too long/);
  assert.match((await ticket(ws, fi, '', 8)).reason, /Choose a file/);
  for (const req of [1.5, '7', null, -0.5, 2 ** 60]) {
    const before = ws.inbox.length;
    ws.send(JSON.stringify({ t: 'event', id: fi.id, event: 'ticket', value: { req, name: 'a.csv', size: 8 } }));
    await waitFor(() => ws.inbox.length > before);
    const m = ws.inbox.slice(before).find((x) => x.props?.ticket);
    assert.equal(m.props.ticket.token, undefined, String(req));
    assert.match(m.props.ticket.reason, /request/i, String(req));
  }
  await nothingWritten();
});

test('S3: at start a node removes the temp files of a crash (older than an hour, exact name, not a link) in its own folder', async (t) => {
  const old = new Date(Date.now() - 2 * 3600e3);
  const hex = (c) => `.tmp-${c.repeat(16)}`;
  const zone = path.join(userDir, 'sweep', 'zone');
  await fsp.mkdir(zone, { recursive: true });
  const victim = path.join(outside, 'victim');
  await fsp.writeFile(victim, 'x');
  await fsp.utimes(victim, old, old);
  const write = async (name, date) => {
    await fsp.writeFile(path.join(zone, name), 'x');
    await fsp.utimes(path.join(zone, name), date, date);
  };
  await write(hex('a'), old); // stale: goes
  await write(hex('b'), new Date()); // fresh: an upload may be writing it
  await write('.tmp-notmine', old); // not the pattern
  await write('keep.csv', old); // not a temp file
  await fsp.symlink(victim, path.join(zone, hex('c'))); // a link with the name: never followed, never touched
  await fsp.lutimes(path.join(zone, hex('c')), old, old);
  // a folder that is a link is not swept either: the stale file behind it is somebody else's
  await fsp.mkdir(path.join(userDir, 'sweep', 'real'));
  await fsp.writeFile(path.join(userDir, 'sweep', 'real', hex('d')), 'x');
  await fsp.utimes(path.join(userDir, 'sweep', 'real', hex('d')), old, old);
  await fsp.symlink(path.join(userDir, 'sweep', 'real'), path.join(userDir, 'sweep', 'link'));
  fileInput({ folder: 'sweep/zone' });
  fileInput({ folder: 'sweep/link' });
  const missing = fileInput(); // no folder yet: starting must not create one
  await waitFor(async () => !(await walk(zone)).includes(hex('a')));
  await sleep(100);
  assert.deepEqual(await walk(zone), [hex('b'), hex('c'), 'keep.csv', '.tmp-notmine'].sort());
  assert.equal(await fsp.readFile(victim, 'utf8'), 'x');
  assert.deepEqual(await walk(path.join(userDir, 'sweep', 'real')), [hex('d')]);
  assert.equal(fs.existsSync(dirOf(missing)), false);
});

test('S3: a file system without hard links (FAT, some network mounts) falls back to an exclusive copy and never overwrites', async () => {
  const fi = fileInput();
  const ws = await connect();
  const realCopy = fsp.copyFile;
  const calls = [];
  mock.method(fsp, 'link', async () => {
    throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
  });
  mock.method(fsp, 'copyFile', async (...a) => {
    calls.push(a);
    if (calls.length === 1) throw Object.assign(new Error('exists'), { code: 'EEXIST' }); // a name taken: another one is tried
    return realCopy.apply(fsp, a);
  });
  try {
    const t = await ticket(ws, fi, 'a.csv', CSV.length);
    const r = await post(t.token, CSV);
    assert.equal(r.status, 201);
    assert.equal(calls.length, 2);
    assert.ok(
      calls.every((c) => c[2] === fs.constants.COPYFILE_EXCL),
      'exclusive: never over an existing file',
    );
    assert.notEqual(calls[0][1], calls[1][1]);
  } finally {
    mock.restoreAll();
  }
  const files = await walk(dirOf(fi));
  assert.equal(files.length, 1, 'the temp name is gone');
  assert.deepEqual(await fsp.readFile(path.join(dirOf(fi), files[0])), CSV);
  assert.equal(fi.sent[0].payload.path, path.join(dirOf(fi), files[0]));
});

// ---- #345: quota, rate and global caps (odd/tasks/upload-limits-checks.md S1 S3 S4) ----

/** Drop every browser and wait until the hub has forgotten them: their tickets (and the IP's count) are gone with them. */
async function dropAll() {
  for (const ws of sockets) ws.terminate();
  await waitFor(() => hub.clients.size === 0);
}
const txt = (n) => Buffer.alloc(n, 0x61);

test('S1: a folder quota in MB: refused at the ticket counting the announced size, with the reason; nothing is written', async () => {
  await dropAll(); // the tickets that earlier tests left count for this IP
  const fi = fileInput({ quotaSize: 1 }); // 1048576 bytes
  const ws = await connect();
  const part = txt(400000);
  for (const name of ['a.txt', 'b.txt'])
    assert.equal((await post((await ticket(ws, fi, name, part.length)).token, part)).status, 201);
  const before = await walk(dirOf(fi));
  const r = await ticket(ws, fi, 'c.txt', part.length); // 800000 stored + 400000 announced > 1 MB
  assert.deepEqual(r, { req: r.req, reason: 'The upload folder is full (1 MB at most)' });
  assert.ok((await ticket(ws, fi, 'small.txt', 200000)).token, 'what still fits is accepted');
  assert.deepEqual(await walk(dirOf(fi)), before);
  assert.equal(fi.sent.length, 2);
});

test('S1 S3: with a quota, the cheap caps come before the folder is read: a browser over its tickets is refused without a scan', async (t) => {
  await dropAll(); // the tickets that earlier tests left count for this IP
  const fi = fileInput({ quotaFiles: 100 });
  const ws = await connect();
  for (const name of ['a.txt', 'b.txt', 'c.txt', 'd.txt']) assert.ok((await ticket(ws, fi, name, 4)).token);
  await fsp.mkdir(dirOf(fi), { recursive: true });
  await fsp.chmod(dirOf(fi), 0); // a scan now fails: a refusal that names the caps proves none ran
  t.after(() => fsp.chmod(dirOf(fi), 0o755));
  const r = await ticket(ws, fi, 'e.txt', 4);
  assert.deepEqual(r, { req: r.req, reason: 'Too many uploads at once: try again' });
});

test('S1: a folder quota in files counts what is in the folder (also files the node did not save), per node', async () => {
  await dropAll(); // the tickets that earlier tests left count for this IP
  const fi = fileInput({ quotaFiles: 2 });
  await fsp.mkdir(dirOf(fi), { recursive: true });
  await fsp.writeFile(path.join(dirOf(fi), 'old.txt'), 'x');
  const other = fileInput({ quotaFiles: 2 });
  const ws = await connect();
  assert.equal((await post((await ticket(ws, fi, 'a.txt', 4)).token, txt(4))).status, 201);
  const r = await ticket(ws, fi, 'b.txt', 4);
  assert.deepEqual(r, { req: r.req, reason: 'The upload folder is full (2 files at most)' });
  assert.ok((await ticket(ws, other, 'a.txt', 4)).token, 'another node has its own folder');
  assert.equal((await walk(dirOf(fi))).length, 2);
  assert.equal(fi.sent.length, 1);
});

test('S1: the quota is checked again before the file is placed: a refused file is deleted and the flow is told nothing', async () => {
  await dropAll(); // the tickets that earlier tests left count for this IP
  const fi = fileInput({ quotaFiles: 1 });
  const ws = await connect();
  const a = await ticket(ws, fi, 'a.txt', 4);
  const b = await ticket(ws, fi, 'b.txt', 4); // both fit when asked: the folder is empty
  assert.equal((await post(a.token, txt(4))).status, 201);
  const r = await post(b.token, txt(4));
  assert.equal(r.status, 507);
  assert.deepEqual(r.json, { error: 'The upload folder is full (1 file at most)' });
  assert.equal((await walk(dirOf(fi))).length, 1, 'no temp file and no second file');
  assert.equal(fi.sent.length, 1);
  // two uploads at once for the last place: only one gets it
  const racing = fileInput({ quotaSize: 1 });
  const part = txt(600000);
  const tokens = [
    (await ticket(ws, racing, 'a.txt', part.length)).token,
    (await ticket(ws, racing, 'b.txt', part.length)).token,
  ];
  const res = await Promise.all(tokens.map((t) => post(t, part)));
  assert.deepEqual(res.map((x) => x.status).sort(), [201, 507]);
  assert.equal((await walk(dirOf(racing))).length, 1);
  assert.equal(racing.sent.length, 1);
});

test('S1: a rate of uploads per minute per user (the authenticated user, else the IP), refused with a reason; a minute later it is free', async (t) => {
  await dropAll();
  const fi = fileInput({ ratePerMin: 2 });
  const a1 = await connect(alice);
  const bobWs = await connect(bob);
  const anon1 = await connect();
  const anon2 = await connect();
  const limit = { reason: 'Too many uploads: 2 a minute at most, try again later' };
  assert.ok((await ticket(a1, fi, 'a.txt', 4)).token);
  assert.ok((await ticket(a1, fi, 'b.txt', 4)).token);
  const r = await ticket(a1, fi, 'c.txt', 4);
  assert.deepEqual(r, { req: r.req, ...limit });
  const a2 = await connect(alice); // the same user in another browser: the same allowance
  assert.equal((await ticket(a2, fi, 'c.txt', 4)).reason, limit.reason);
  assert.ok((await ticket(bobWs, fi, 'a.txt', 4)).token, 'another user has its own');
  assert.ok((await ticket(anon1, fi, 'a.txt', 4)).token);
  assert.ok((await ticket(anon2, fi, 'b.txt', 4)).token);
  assert.equal((await ticket(anon1, fi, 'c.txt', 4)).reason, limit.reason, 'without a user the IP is the user');
  assert.equal(
    (await ticket(a1, fi, 'bad.exe', 4)).reason !== limit.reason,
    true,
    'a refused ticket is not counted twice',
  );
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 61000);
  assert.ok((await ticket(a1, fi, 'd.txt', 4)).token, 'the minute is rolling');
  await nothingWritten();
  assert.equal(fi.sent.length, 0);
});

test('S4: at most 16 uploads run at once in all (any browser): the next is refused with a reason and keeps its token', async () => {
  await dropAll();
  const fi = fileInput();
  const body = Buffer.concat([CSV, txt(3000)]);
  const running = [];
  for (let i = 0; i < 8; i++) {
    const ws = await connect(); // 2 running per browser: 16 need 8 browsers
    for (let j = 0; j < 2; j++)
      running.push(slowPost((await ticket(ws, fi, `f${j}.csv`, body.length)).token, body, 1000));
  }
  await waitFor(async () => (await walk(dirOf(fi))).filter((f) => f.startsWith('.tmp-')).length === 16);
  const extra = await connect();
  const t = (await ticket(extra, fi, 'x.csv', body.length)).token;
  const r = await post(t, body);
  assert.equal(r.status, 429);
  assert.deepEqual(r.json, { error: 'Too many uploads at once: try again' });
  assert.equal((await walk(dirOf(fi))).length, 16, 'only the 16 temp files');
  for (const u of running) u.finish();
  for (const u of running) assert.equal((await u.done).status, 201);
  assert.equal((await post(t, body)).status, 201, 'the 429 did not spend the token');
  assert.equal(fi.sent.length, 17);
});

test('S3: at most 16 tickets waiting per IP (all its browsers): refused with a reason, freed when a browser leaves', async () => {
  await dropAll();
  const fi = fileInput();
  const first = [];
  for (let i = 0; i < 4; i++) {
    const ws = await connect();
    first.push(ws);
    for (let j = 0; j < 4; j++) assert.ok((await ticket(ws, fi, `f${j}.csv`, 8)).token, `browser ${i} ticket ${j}`);
  }
  const late = await connect(); // a fifth browser of the same IP
  const r = await ticket(late, fi, 'a.csv', 8);
  assert.deepEqual(r, { req: r.req, reason: 'Too many uploads at once: try again' });
  first[0].terminate();
  await waitFor(() => !hub.clients.has(first[0].clientId));
  assert.ok((await ticket(late, fi, 'a.csv', 8)).token, 'the tickets of a browser that left are free');
  await nothingWritten();
  assert.equal(fi.sent.length, 0);
});

test('preservation: no quota and no rate configured (empty or 0) behaves as before, and the limits are not props', async () => {
  await dropAll();
  for (const config of [
    {},
    { quotaSize: '', quotaFiles: '', ratePerMin: '' },
    { quotaSize: 0, quotaFiles: 0, ratePerMin: 0 },
  ]) {
    const fi = fileInput(config);
    assert.deepEqual(Object.keys(hub.widgets.get(fi.id).def.props).sort(), ['accept', 'icon', 'label', 'maxSize']);
    const ws = await connect(alice);
    for (let i = 0; i < 5; i++)
      assert.equal((await post((await ticket(ws, fi, `f${i}.txt`, 4)).token, txt(4))).status, 201);
    assert.equal((await walk(dirOf(fi))).length, 5);
    assert.equal(fi.sent.length, 5);
    ws.terminate();
    await waitFor(() => hub.clients.size === 0);
  }
});
