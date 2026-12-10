'use strict';
// Media store (#108, S1/S2/S3/S5): the admin endpoints, the dashboard route, the permission guard and the
// file rules, exercised over HTTP against a minimal fake of RED.httpAdmin / RED.httpNode (like runtime.test.js).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

const routes = []; // { method, path, handlers }: everything the hub mounts
const RED = fakeRED();

function fakeRED() {
  const app = (admin) => {
    const a = { use() {} };
    for (const m of ['get', 'post', 'put', 'delete'])
      a[m] = (p, ...handlers) => routes.push({ method: m.toUpperCase(), path: p, handlers, admin });
    return a;
  };
  return {
    settings: { httpNodeRoot: '/', userDir: '', tessera: {} },
    httpNode: app(false),
    httpAdmin: app(true),
    auth: {
      needsPermission(permission) {
        const mw = (_req, _res, next) => next();
        mw.permission = permission;
        return mw;
      },
    },
    log: { warn() {}, error() {} },
    nodes: { registerType() {} },
  };
}

let userDir;
let mediaDir;

before(async () => {
  userDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'tessera-media-'));
  RED.settings.userDir = userDir;
  mediaDir = path.join(userDir, 'tessera-media');
  const t = require('../nodes/lib/hub')(RED);
  t.hub.addApp({ id: 'b1', status() {} }, { title: 'T', path: 'tessera' }, ''); // a dashboard owns the path (#186)
  t.mountStatic('tessera');
});

after(async () => {
  await fsp.rm(userDir, { recursive: true, force: true });
});

/** One request through the mounted handlers; a path no route matches is the 404 express would send. */
async function http(method, url, body) {
  const pathname = url.split('?')[0];
  for (const route of routes) {
    if (route.method !== method) continue;
    const keys = [...route.path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => m[1]);
    const m = new RegExp('^' + route.path.replace(/:[A-Za-z0-9_]+/g, '([^/]+)') + '$').exec(pathname);
    if (!m) continue;
    const req = Readable.from(body === undefined ? [] : [Buffer.from(body)]);
    req.method = method;
    req.url = url;
    req.params = Object.fromEntries(keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    const res = {
      statusCode: 200,
      headers: {},
      set(k, v) {
        if (typeof k === 'object') Object.assign(this.headers, k);
        else this.headers[k] = v;
        return this;
      },
      status(c) {
        this.statusCode = c;
        return this;
      },
      json(o) {
        this.body = o;
        return this;
      },
      send(b) {
        this.body = b;
        return this;
      },
      sendStatus(c) {
        this.statusCode = c;
        return this;
      },
      on() {
        return this;
      },
    };
    for (const h of route.handlers) {
      // a handler either calls next or answers (the dashboard routes are wrapped by the hub, so their arity says nothing)
      await new Promise((resolve, reject) => Promise.resolve(h(req, res, resolve)).then(resolve, reject));
    }
    return res;
  }
  return { statusCode: 404, headers: {}, body: undefined };
}

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const JPG = Buffer.from('ffd8ffe000104a464946', 'hex');
const GIF = Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1');
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.from('x')]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>');
const EVIL = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script>' +
    '<image href="https://evil.example/x.png"/><rect width="5" height="5" onclick="x()"/></svg>',
);

const upload = (name, body) => http('POST', `/tessera/media/${name}`, body);
const remove = (name) => http('POST', `/tessera/media/${name}/delete`);
const list = () => http('GET', '/tessera/media');
const names = (res) => res.body.map((m) => m.name).sort();

test('upload: each allowed type is stored in tessera-media/ and served with its type', async () => {
  for (const [name, body, type] of [
    ['plant.png', PNG, 'image/png'],
    ['tank.jpg', JPG, 'image/jpeg'],
    ['line.jpeg', JPG, 'image/jpeg'],
    ['pump.gif', GIF, 'image/gif'],
    ['plan.webp', WEBP, 'image/webp'],
    ['logo.svg', SVG, 'image/svg+xml'],
  ]) {
    const res = await upload(name, body);
    assert.equal(res.statusCode, 201, `${name}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.name, name);
    assert.equal(res.body.type, type);
    assert.equal(res.body.url, `media/${name}`);
    const onDisk = await fsp.stat(path.join(mediaDir, name)); // an SVG is stored sanitised: its size can differ
    assert.equal(res.body.size, onDisk.size);
    assert.equal(res.body.modified, res.body.modified && new Date(res.body.modified).toISOString());
  }
  assert.deepEqual(await fsp.readdir(mediaDir), [
    'line.jpeg',
    'logo.svg',
    'plan.webp',
    'plant.png',
    'pump.gif',
    'tank.jpg',
  ]);

  const all = await list();
  assert.equal(all.statusCode, 200);
  assert.deepEqual(names(all), ['line.jpeg', 'logo.svg', 'plan.webp', 'plant.png', 'pump.gif', 'tank.jpg']);
  assert.equal(all.body.find((m) => m.name === 'tank.jpg').type, 'image/jpeg');

  const served = await http('GET', '/tessera/media/plant.png');
  assert.equal(served.statusCode, 200);
  assert.ok(served.body.equals(PNG));
  assert.equal(served.headers['Content-Type'], 'image/png');
  assert.equal(served.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(served.headers['Cache-Control'], 'no-cache');
  assert.ok(served.headers.ETag, 'an ETag, so a rename or a delete is seen');
  assert.ok(served.headers['Last-Modified']);
  assert.match(served.headers['Content-Security-Policy'], /script-src 'none'/);
  assert.match((await http('GET', '/tessera/media/logo.svg')).headers['Content-Type'], /^image\/svg\+xml/);
});

test('upload: content that is not one of the allowed types is 415 and nothing is stored', async () => {
  for (const [name, body] of [
    ['text.png', 'not an image'],
    ['png-as.jpg', PNG],
    ['png-as.svg', PNG],
    ['unknown.bmp', PNG], // allowed magic, unknown extension
    ['empty.png', ''],
  ]) {
    const res = await upload(name, body);
    assert.equal(res.statusCode, 415, `${name}: ${JSON.stringify(res.body)}`);
    assert.match(res.body.error, /png|jpg|svg|image/, name);
    assert.equal(fs.existsSync(path.join(mediaDir, name)), false, `${name} must not be stored`);
  }
});

test('upload: a body over the settings.js limit is 413 and nothing is stored', async () => {
  RED.settings.tessera.mediaMaxSize = 40;
  try {
    const big = Buffer.concat([PNG, Buffer.alloc(64)]);
    const res = await upload('big.png', big);
    assert.equal(res.statusCode, 413);
    assert.match(res.body.error, /40/);
    assert.equal(fs.existsSync(path.join(mediaDir, 'big.png')), false);
    assert.equal(fs.existsSync(path.join(mediaDir, 'small.png')), false);
    const ok = await upload('small.png', PNG);
    assert.equal(ok.statusCode, 201, `under the limit: ${JSON.stringify(ok.body)}`);
  } finally {
    RED.settings.tessera.mediaMaxSize = 0; // back to the default
  }
});

test('upload: an SVG is stored sanitised, and served sanitised', async () => {
  const res = await upload('evil.svg', EVIL);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  const disk = await fsp.readFile(path.join(mediaDir, 'evil.svg'), 'utf8');
  const served = (await http('GET', '/tessera/media/evil.svg')).body.toString('utf8');
  for (const s of [disk, served]) {
    assert.doesNotMatch(s, /<script/i);
    assert.doesNotMatch(s, /onload|onclick/i);
    assert.doesNotMatch(s, /evil\.example/);
    assert.match(s, /<rect/);
  }
  const bad = await upload('broken.svg', '<svg><rect></svg>');
  assert.equal(bad.statusCode, 415);
  assert.equal(fs.existsSync(path.join(mediaDir, 'broken.svg')), false);
});

test('upload: unsafe names are rejected and nothing is written outside the folder', async () => {
  for (const [name, status] of [
    ['%2e%2e%2fx.png', 400],
    ['a%2Fb.png', 400],
    ['.htaccess', 400],
    ['x.txt', 415],
    ['a.png.bak', 400],
    ['%2e%2e%2f%2e%2e%2fx.png', 400],
    ['hidden..png', 400],
  ]) {
    const res = await upload(name, PNG);
    assert.equal(res.statusCode, status, `${name}: ${JSON.stringify(res.body)}`);
  }
  assert.equal((await http('POST', '/tessera/media/a/b.png', PNG)).statusCode, 404); // express never matches it
  assert.equal(fs.existsSync(path.join(userDir, 'x.png')), false);
  assert.equal(fs.existsSync(path.join(path.dirname(userDir), 'x.png')), false);
  assert.deepEqual(
    (await fsp.readdir(mediaDir)).filter((f) => f.startsWith('.')),
    [],
  );
});

test('rename: keeps the type, refuses a conflict or a new extension, 404 for the missing', async () => {
  assert.equal((await upload('rename-me.png', PNG)).statusCode, 201);
  const ok = await http('POST', '/tessera/media/rename-me.png/rename?to=tank-red.png');
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.name, 'tank-red.png');
  assert.equal(ok.body.url, 'media/tank-red.png');
  assert.equal(fs.existsSync(path.join(mediaDir, 'rename-me.png')), false);

  assert.equal((await http('POST', '/tessera/media/tank-red.png/rename?to=plant.png')).statusCode, 409);
  assert.equal((await http('POST', '/tessera/media/tank-red.png/rename?to=tank-red.gif')).statusCode, 415);
  assert.equal((await http('POST', '/tessera/media/tank-red.png/rename?to=..%2Fx.png')).statusCode, 400);
  assert.equal((await http('POST', '/tessera/media/missing.png/rename?to=other.png')).statusCode, 404);
  assert.equal((await http('POST', '/tessera/media/tank-red.png/rename')).statusCode, 400);
  const same = await http('POST', '/tessera/media/tank.jpg/rename?to=tank.jpeg');
  assert.equal(same.statusCode, 200, 'jpg and jpeg are the same type');
  assert.ok(fs.existsSync(path.join(mediaDir, 'tank.jpeg')));
  assert.equal(fs.existsSync(path.join(mediaDir, 'tank.jpg')), false);
});

test('rename: a failure after the new link is rolled back, so the library keeps one name (#108 R3)', async () => {
  assert.equal((await upload('keep.png', PNG)).statusCode, 201);
  const unlink = fsp.unlink;
  fsp.unlink = async (file) => {
    if (path.basename(file) === 'keep.png') {
      const err = new Error('EACCES: simulated');
      err.code = 'EACCES';
      throw err;
    }
    return unlink(file);
  };
  try {
    const res = await http('POST', '/tessera/media/keep.png/rename?to=kept.png');
    assert.equal(res.statusCode, 500, JSON.stringify(res.body));
  } finally {
    fsp.unlink = unlink;
  }
  // the rename did not happen: the link to the new name is gone too, so no name is a copy of the other
  assert.equal(fs.existsSync(path.join(mediaDir, 'keep.png')), true, 'the file is still there under its name');
  assert.equal(fs.existsSync(path.join(mediaDir, 'kept.png')), false, 'the new name was rolled back');
  assert.deepEqual(
    names(await list()).filter((n) => n.startsWith('keep')),
    ['keep.png'],
  );
  assert.equal((await http('GET', '/tessera/media/keep.png')).statusCode, 200, 'and it is still served, whole');
  // the store still works after the failure
  assert.equal((await http('POST', '/tessera/media/keep.png/rename?to=kept.png')).statusCode, 200);
});

test('delete: removes the file, 404 when it is not there', async () => {
  assert.equal((await upload('gone.png', PNG)).statusCode, 201);
  assert.equal((await remove('gone.png')).statusCode, 204);
  assert.equal(fs.existsSync(path.join(mediaDir, 'gone.png')), false);
  assert.equal((await remove('gone.png')).statusCode, 404);
  assert.equal((await remove('.htaccess')).statusCode, 404);
});

test('serving: a symlink planted in the folder is 404 and never listed (#108 R3)', async (t) => {
  const secret = path.join(userDir, 'secret.png');
  await fsp.writeFile(secret, PNG);
  try {
    await fsp.symlink(secret, path.join(mediaDir, 'planted.png'));
  } catch (err) {
    if (err.code === 'EPERM') return t.skip('symlinks need a privilege this platform does not grant');
    throw err;
  }
  assert.equal((await http('GET', '/tessera/media/planted.png')).statusCode, 404, 'nothing outside is served');
  assert.equal(
    (await list()).body.some((e) => e.name === 'planted.png'),
    false,
    'and it is not offered in the library',
  );
  assert.equal((await remove('planted.png')).statusCode, 204, 'a delete removes the link');
  assert.equal(fs.existsSync(secret), true, 'never the file it points at');
  assert.equal(fs.existsSync(path.join(mediaDir, 'planted.png')), false);
});

test('serving (#115 B1): an SVG put in the folder by hand is served sanitised, as the ids of its parts are counted', async () => {
  await fsp.mkdir(mediaDir, { recursive: true });
  const hand = '<svg xmlns="http://www.w3.org/2000/svg"><rect id="a" onclick="x()"/><script>1</script></svg>';
  await fsp.writeFile(path.join(mediaDir, 'h.svg'), hand);
  const served = await http('GET', '/tessera/media/h.svg');
  assert.equal(served.statusCode, 200);
  const body = served.body.toString('utf8');
  assert.doesNotMatch(body, /onclick|<script|x\(\)/);
  assert.match(body, /<rect id="a">/);
  assert.equal(Number(served.headers['Content-Length']), served.body.length, 'the length is the one sent');
  // an SVG the sanitiser refuses is not served at all
  await fsp.writeFile(path.join(mediaDir, 'bad.svg'), '<svg><g></svg>');
  assert.equal((await http('GET', '/tessera/media/bad.svg')).statusCode, 404);
  // preserve: a raster is still sent byte for byte
  await fsp.writeFile(path.join(mediaDir, 'h.png'), PNG);
  assert.ok((await http('GET', '/tessera/media/h.png')).body.equals(PNG));
});

test('serving: 404 outside the folder, for a dotfile or an unknown name', async () => {
  await fsp.writeFile(path.join(userDir, 'outside.png'), PNG);
  await fsp.writeFile(path.join(mediaDir, '.tmp-1'), PNG);
  assert.equal((await http('GET', '/tessera/media/outside.png')).statusCode, 404);
  assert.equal((await http('GET', '/tessera/media/.tmp-1')).statusCode, 404);
  assert.equal((await http('GET', '/tessera/media/%2e%2e%2foutside.png')).statusCode, 404);
  assert.equal((await http('GET', '/tessera/media/nothing.png')).statusCode, 404);
  assert.equal((await http('GET', '/tessera/media/../outside.png')).statusCode, 404);
  assert.equal((await http('GET', '/tessera/media/plant.png')).statusCode, 200);
});

test('permissions: every admin route is guarded by flows.write, the dashboard one is not', () => {
  const admin = routes.filter((r) => r.admin && r.path.startsWith('/tessera/media'));
  assert.deepEqual(admin.map((r) => `${r.method} ${r.path}`).sort(), [
    'GET /tessera/media',
    'POST /tessera/media/:name',
    'POST /tessera/media/:name/delete',
    'POST /tessera/media/:name/rename',
  ]);
  for (const r of admin) assert.equal(r.handlers[0].permission, 'flows.write', r.path);
  const dashboard = routes.filter((r) => !r.admin && r.path === '/tessera/media/:name');
  assert.equal(dashboard.length, 1);
  assert.equal(dashboard[0].handlers.length, 1);
  assert.equal(dashboard[0].handlers[0].permission, undefined);
});
