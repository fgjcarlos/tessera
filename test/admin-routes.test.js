// With the default roots the admin API and the dashboard share the address space ("/"), and Node-RED asks the admin API
// first: a route of it at the address of a dashboard file hides that file, and with a password on the editor
// (`adminAuth`) the browser gets a 401 instead (#468).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const DIST = path.join(__dirname, '..', 'dist');
const built = fs.existsSync(path.join(DIST, 'index.html'));

/** Node-RED with a password on the editor and nobody signed in, both parts at "/" as red.js mounts them. */
function start() {
  const types = {};
  const RED = {
    settings: { httpNodeRoot: '/', httpAdminRoot: '/' },
    httpAdmin: express(),
    httpNode: express(),
    auth: { needsPermission: () => (_req, res) => res.sendStatus(401) },
    log: { info() {}, warn() {}, error() {} },
    nodes: {
      registerType: (name, make) => (types[name] = make),
      createNode(node, config) {
        EventEmitter.call(node);
        node.on = () => {};
        node.id = config.id;
      },
    },
  };
  require('../nodes/tessera.js')(RED);
  new types['tessera-base']({ id: 'b1', path: 'tessera', title: 'T' });
  const app = express();
  app.use('/', RED.httpAdmin);
  app.use('/', RED.httpNode);
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () =>
      resolve({
        get: (url) => fetch(`http://127.0.0.1:${server.address().port}${url}`),
        close: () => (server.closeAllConnections(), server.close()),
      }),
    );
  });
}

// one for the file: the hub is one per process and its admin routes live on the first Node-RED
let server;
before(async () => (server = await start()));
after(() => server.close());

test('a password on the editor hides no file of the dashboard', { skip: !built && 'dist/ is not built' }, async () => {
  const { get } = server;
  assert.equal((await get('/tessera/tags')).status, 401, 'the admin API does ask for the session');
  // one file of each folder and kind is enough: a route covers a folder
  const files = new Map();
  for (const f of fs.readdirSync(DIST, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue;
    const rel = path.relative(DIST, path.join(f.parentPath, f.name)).split(path.sep).join('/');
    files.set(`${path.posix.dirname(rel)} ${path.posix.extname(rel)}`, rel);
  }
  assert.ok(files.has('icons .svg') && files.has('icons .json'));
  for (const rel of files.values()) assert.equal((await get(`/tessera/${rel}`)).status, 200, rel);
  // the dashboard serves its icons itself, so a browser keeps them for a day
  assert.equal((await get('/tessera/icons/play.svg')).headers.get('cache-control'), 'public, max-age=86400');
});

test('the icons of the Node-RED dialogs need no session', { skip: !built && 'dist/ is not built' }, async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'nodes', 'tessera.html'), 'utf8');
  const dirs = new Set([...html.matchAll(/'(tessera\/[a-z-]*icons\/)/g)].map((m) => m[1]));
  assert.equal(dirs.size, 1, 'the picker uses one address');
  const [dir] = dirs;
  const { get } = server;
  // an <img> cannot send the token of the editor
  const svg = await get(`/${dir}play.svg`);
  assert.equal(svg.status, 200);
  assert.match(svg.headers.get('content-type'), /^image\/svg/);
  assert.ok((await (await get(`/${dir}index.json`)).json()).includes('play'));
  for (const bad of ['nope.svg', '..%2Findex.html', 'play.txt'])
    assert.equal((await get(`/${dir}${bad}`)).status, 404, bad);
});
