// Template packs (#312): `defineTemplatePack` (what is not valid is skipped with a warning), the routes the builder
// reads, and the example package.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const EXAMPLE = path.join(__dirname, '..', 'extensions', 'example-templates');
const warnings = [];
let server, base, tmp, hub, defineTemplatePack;

const DOC = {
  schema: 'tessera-user-template',
  version: 1,
  kind: 'page',
  layout: 'grid',
  grid: { cols: 12, rowHeight: 104 },
  items: [{ id: 'i0', type: 'stat' }],
};
const write = (dir, file, v) =>
  fs.writeFileSync(path.join(dir, file), typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v));
const put = (dir, name, manifest, doc = DOC) => {
  if (manifest) write(dir, `${name}.json`, manifest);
  write(dir, `${name}.template.json`, doc);
};
const folder = () => fs.mkdtempSync(path.join(tmp, 'pack-'));
const index = async () => (await (await fetch(`${base}/tessera/templates/index.json`)).json()).templates;

before(async () => {
  const app = express();
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const RED = {
    settings: { httpNodeRoot: '/' },
    server,
    httpNode: app,
    httpAdmin: { get() {}, post() {} },
    auth: { needsPermission: () => (_req, _res, next) => next() },
    log: { warn: (m) => warnings.push(String(m)) },
    nodes: { registerType() {} },
  };
  defineTemplatePack = require('../nodes/lib/api')(RED).defineTemplatePack;
  const t = require('../nodes/lib/hub')(RED);
  hub = t.hub;
  hub.addApp({ id: 'b1', status() {} }, { title: 'T', path: 'tessera' }, '');
  t.mountStatic('tessera');
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-templates-'));
});

after(async () => {
  await new Promise((r) => server.close(r));
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('defineTemplatePack refuses bad ids and a missing folder; without packs the index is empty', async () => {
  for (const id of ['Acme', '1acme', 'ac_me', '', 'a/b', undefined, 5])
    assert.throws(() => defineTemplatePack(id, { dir: tmp }), /template pack/, String(id));
  assert.throws(() => defineTemplatePack('acme', {}), /dir/);
  assert.throws(() => defineTemplatePack('acme', { dir: path.join(tmp, 'nope') }), /dir/);
  assert.deepEqual(await index(), []);
});

test('a pack: what is not valid is skipped with a warning, the rest is served from memory', async () => {
  const dir = folder();
  const picture = Buffer.from('RIFF....WEBP');
  write(dir, 'good.webp', picture);
  put(dir, 'good', {
    name: ' Good ',
    description: 'D',
    screenshot: 'good.webp',
    requires: { 'acme-dial': '@acme/node-red-dial' },
    other: 'dropped',
  });
  put(dir, 'plain', { name: 'Plain' });
  write(dir, 'readme.json', { name: 'not a template' }); // no .template.json: ignored, no warning
  const bad = {
    'no-manifest': [null],
    'no-name': [{}],
    'long-name': [{ name: 'x'.repeat(81) }],
    'svg-shot': [{ name: 'A', screenshot: 'a.svg' }],
    'path-shot': [{ name: 'A', screenshot: '../good.webp' }],
    'lost-shot': [{ name: 'A', screenshot: 'lost.png' }],
    'big-shot': [{ name: 'A', screenshot: 'big.png' }],
    'bad-requires': [{ name: 'A', requires: ['node-red-x'] }],
    'bad-module': [{ name: 'A', requires: { 'acme-dial': 'npm i <b>x</b>' } }],
    'bad-json': [{ name: 'A' }, '{ nope'],
    'other-json': [{ name: 'A' }, { hello: 1 }],
    'next-version': [{ name: 'A' }, { ...DOC, version: 2 }],
    'no-widgets': [{ name: 'A' }, { ...DOC, items: [] }],
    Bad_Name: [{ name: 'A' }],
  };
  write(dir, 'big.png', Buffer.alloc(512 * 1024 + 1));
  for (const [name, [manifest, doc]] of Object.entries(bad)) put(dir, name, manifest, doc);

  warnings.length = 0;
  defineTemplatePack('acme', { dir });
  for (const name of Object.keys(bad))
    assert.ok(
      warnings.some((w) => w.startsWith(`[tessera] template acme/${name} skipped: `)),
      name,
    );
  assert.equal(warnings.length, Object.keys(bad).length);

  assert.deepEqual(await index(), [
    {
      id: 'acme/good',
      name: 'Good',
      description: 'D',
      screenshot: 'templates/acme/good/screenshot',
      requires: { 'acme-dial': '@acme/node-red-dial' },
      template: DOC,
    },
    { id: 'acme/plain', name: 'Plain', description: '', screenshot: '', requires: {}, template: DOC },
  ]);

  fs.rmSync(path.join(dir, 'good.webp'));
  const shot = await fetch(`${base}/tessera/templates/acme/good/screenshot`);
  assert.equal(shot.headers.get('content-type'), 'image/webp');
  assert.equal(shot.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await shot.arrayBuffer()), picture);
  for (const p of ['acme/plain/screenshot', 'acme/lost-shot/screenshot', 'other/good/screenshot'])
    assert.equal((await fetch(`${base}/tessera/templates/${p}`)).status, 404, p);
});

test('the example package: a plugin whose templates the builder accepts', async () => {
  const pkg = require(path.join(EXAMPLE, 'package.json'));
  assert.ok(fs.existsSync(path.join(EXAMPLE, pkg['node-red'].plugins['example-templates'])));
  warnings.length = 0;
  defineTemplatePack('example-templates', { dir: path.join(EXAMPLE, 'templates') });
  assert.deepEqual(warnings, []);
  const mine = (await index()).filter((t) => t.id.startsWith('example-templates/'));
  assert.deepEqual(
    mine.map((t) => t.name),
    ['Pump station', 'Speed setpoint'],
  );
  const { validateTemplate } = await import('../ui/src/lib/user-templates.js');
  const { CATALOG } = await import('../ui/src/lib/catalog.js');
  for (const t of mine) {
    const foreign = t.template.items.map((i) => i.type).filter((type) => !Object.hasOwn(CATALOG, type));
    assert.deepEqual([...new Set(foreign)], Object.keys(t.requires), `${t.name}: requires lists its extension widgets`);
    validateTemplate(t.template, foreign.length > 0); // the knob's props are checked in the e2e, with the knob installed
  }
});
