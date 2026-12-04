'use strict';
// Synoptic symbols (#112, DESIGN.md "HMI: sinópticos" §1 and §6): the core symbols in ui/symbols/core, the manifest
// validation, `defineSymbolPack` (sanitised at registration) and the runtime routes symbols/index.json and symbols/<pack>/.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const express = require('express');

const { sanitizeSvg } = require('../nodes/lib/svg-sanitize');
const { validateManifest } = require('../nodes/lib/symbols');

const CORE = path.join(__dirname, '..', 'ui', 'symbols', 'core');
const PARTS = ['body', 'fill', 'level', 'rotor', 'flow', 'value'];
const read = (name, ext) => fs.readFileSync(path.join(CORE, `${name}.${ext}`), 'utf8');

test('core symbols: manifest valid, ≤ 4 KB, unchanged by the sanitiser, only the part vocabulary and token colours', () => {
  const ids = fs
    .readdirSync(CORE)
    .filter((f) => f.endsWith('.svg'))
    .map((f) => f.slice(0, -4))
    .sort();
  assert.deepEqual(ids, ['pump', 'tank', 'valve']);
  const props = { tank: ['level', 'value', 'fault'], pump: ['running', 'fault'], valve: ['open', 'fault'] };
  const part = { tank: ['body', 'level', 'value'], pump: ['body', 'rotor'], valve: ['body', 'flow'] };
  for (const id of ids) {
    const m = validateManifest(JSON.parse(read(id, 'json')), id);
    assert.equal(m.id, id);
    assert.deepEqual(
      m.props.map((p) => p.name),
      props[id],
      id,
    );
    const svg = read(id, 'svg');
    assert.ok(Buffer.byteLength(svg) <= 4096, `${id}: ${Buffer.byteLength(svg)} bytes`);
    assert.equal(sanitizeSvg(svg), svg.trim(), `${id}: the sanitiser changes it`);
    assert.match(svg, /^<svg [^>]*viewBox="/);
    assert.doesNotMatch(svg, /<style|<script|<animate|<set\b|#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i, id);
    const used = [...svg.matchAll(/data-part="([^"]+)"/g)].map((x) => x[1]);
    assert.deepEqual([...new Set(used)].sort(), part[id].sort(), id);
    assert.ok(used.every((p) => PARTS.includes(p)));
    // the state colour only through the token chain, strokes in currentColor
    assert.ok(svg.includes('var(--sym-state, var(--hmi-normal))'), id);
    assert.match(svg, /stroke="currentColor"/);
  }
});

test('validateManifest: the format of §1, and why a manifest is refused', () => {
  const ok = JSON.parse(read('tank', 'json'));
  assert.deepEqual(validateManifest(ok, 'tank'), ok);
  assert.deepEqual(validateManifest({ ...ok, extra: 1 }, 'tank'), ok, 'unknown keys are dropped');
  const bad = (patch, re, name = 'tank') => assert.throws(() => validateManifest({ ...ok, ...patch }, name), re);
  assert.throws(() => validateManifest(null, 'tank'), /manifest/);
  bad({}, /id/, 'pump');
  bad({ id: 'Tank' }, /id/, 'Tank');
  bad({ label: '' }, /label/);
  bad({ category: 'misc' }, /category/);
  bad({ tags: 'a' }, /tags/);
  bad({ tags: [1] }, /tags/);
  bad({ size: [0, 10] }, /size/);
  bad({ size: [10] }, /size/);
  bad({ ports: [{ id: 'in', x: 2, y: 0, dir: 'n' }] }, /port/);
  bad({ ports: [{ id: 'in', x: 0, y: 0, dir: 'up' }] }, /port/);
  bad(
    {
      ports: [
        { id: 'in', x: 0, y: 0, dir: 'n' },
        { id: 'in', x: 1, y: 1, dir: 's' },
      ],
    },
    /port/,
  );
  bad({ props: [{ name: 'a', type: 'color' }] }, /prop/);
  bad(
    {
      props: [
        { name: 'a', type: 'text' },
        { name: 'a', type: 'text' },
      ],
    },
    /prop/,
  );
});

// ------------------------------------------------------------------ the runtime
const warnings = [];
let server, base, tmp, hub, defineSymbolPack;

const SVG = (inner = '<path data-part="body" d="M0 0H10"></path>') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${inner}</svg>`;
const manifest = (id, extra = {}) => ({
  id,
  label: id,
  category: 'equipment',
  tags: [],
  size: [10, 10],
  ports: [],
  props: [],
  ...extra,
});

function put(dir, name, svg, json) {
  if (svg !== null) fs.writeFileSync(path.join(dir, `${name}.svg`), svg);
  if (json !== null)
    fs.writeFileSync(path.join(dir, `${name}.json`), typeof json === 'string' ? json : JSON.stringify(json));
}

const get = (p) =>
  fetch(base + p).then(async (r) => ({
    status: r.status,
    type: r.headers.get('content-type'),
    body: await r.text(),
    headers: r.headers,
  }));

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
  const api = require('../nodes/lib/api')(RED);
  defineSymbolPack = api.defineSymbolPack;
  const t = require('../nodes/lib/hub')(RED);
  hub = t.hub;
  hub.symbolsCore = CORE; // the build copy (dist/symbols/core) may not exist when the tests run
  t.mountStatic('tessera');
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-symbols-'));
});

after(async () => {
  await new Promise((r) => server.close(r));
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('defineSymbolPack is in the public API and refuses bad ids, core and a missing folder', () => {
  assert.equal(typeof defineSymbolPack, 'function');
  const dir = fs.mkdtempSync(path.join(tmp, 'ids-'));
  for (const id of ['core', 'Acme', '1acme', 'ac_me', '', 'a/b', undefined, 5]) {
    assert.throws(() => defineSymbolPack(id, { dir }), /symbol pack/, String(id));
  }
  assert.throws(() => defineSymbolPack('acme', {}), /dir/);
  assert.throws(() => defineSymbolPack('acme', { dir: path.join(tmp, 'nope') }), /dir/);
  assert.equal(hub.symbolPacks.size, 0, 'nothing was registered');
});

test('defineSymbolPack: invalid manifests and unsanitisable SVGs are skipped with a warning, the rest served sanitised', async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'pack-'));
  put(dir, 'good', SVG(), manifest('good', { label: 'Good one', props: [{ name: 'on', type: 'boolean' }] }));
  const dirty = SVG('<script>alert(1)</script><path data-part="body" onclick="x()" d="M0 0H10"></path>');
  put(dir, 'dirty', dirty, manifest('dirty'));
  put(dir, 'badjson', SVG(), '{ not json');
  put(dir, 'badmanifest', SVG(), manifest('badmanifest', { category: 'nope' }));
  put(dir, 'wrongid', SVG(), manifest('other'));
  put(dir, 'nosvg', null, manifest('nosvg'));
  put(dir, 'nojson', SVG(), null);
  put(dir, 'broken', '<svg><g></svg>', manifest('broken'));
  put(dir, 'doctype', '<!DOCTYPE svg [<!ENTITY a "b">]>' + SVG(), manifest('doctype'));
  put(dir, 'notsvg', '<html></html>', manifest('notsvg'));
  put(dir, 'noviewbox', '<svg xmlns="http://www.w3.org/2000/svg"></svg>', manifest('noviewbox'));
  put(dir, 'huge', SVG(`<text>${'x'.repeat(5000)}</text>`), manifest('huge'));
  put(dir, 'Bad_Name', SVG(), manifest('Bad_Name'));

  warnings.length = 0;
  defineSymbolPack('acme', { dir });
  for (const n of [
    'badjson',
    'badmanifest',
    'wrongid',
    'nosvg',
    'nojson',
    'broken',
    'doctype',
    'notsvg',
    'noviewbox',
    'huge',
    'Bad_Name',
  ]) {
    assert.ok(
      warnings.some((w) => w.includes('[tessera]') && w.includes(`acme/${n}`)),
      `warning for ${n}: ${warnings.join(' | ')}`,
    );
  }
  assert.ok(!warnings.some((w) => /acme\/(good|dirty)\b/.test(w)), 'good and sanitisable ones are silent');

  const svg = await get('/tessera/symbols/acme/good.svg');
  assert.equal(svg.status, 200);
  assert.match(svg.type, /^image\/svg\+xml/);
  assert.equal(svg.body, sanitizeSvg(SVG()));
  assert.equal(svg.headers.get('x-content-type-options'), 'nosniff');
  assert.match(svg.headers.get('content-security-policy'), /script-src 'none'/);
  const manifestRes = await get('/tessera/symbols/acme/good.json');
  assert.equal(manifestRes.status, 200);
  assert.match(manifestRes.type, /^application\/json/);
  assert.equal(JSON.parse(manifestRes.body).label, 'Good one');

  const sanitised = (await get('/tessera/symbols/acme/dirty.svg')).body;
  assert.equal(sanitised, sanitizeSvg(dirty));
  assert.doesNotMatch(sanitised, /script|onclick/);

  // served from memory: editing the file after registration changes nothing
  put(dir, 'good', '<svg onload="x()"><script>1</script></svg>', null);
  assert.equal((await get('/tessera/symbols/acme/good.svg')).body, sanitizeSvg(SVG()));

  for (const p of [
    'badjson.svg',
    'broken.svg',
    'huge.svg',
    'nosvg.json',
    'Bad_Name.svg',
    'nope.svg',
    'good.txt',
    '..%2fgood.svg',
  ]) {
    assert.equal((await get(`/tessera/symbols/acme/${p}`)).status, 404, p);
  }
  assert.equal((await get('/tessera/symbols/other/good.svg')).status, 404);
});

test('symbols/index.json lists the core symbols and the registered packs with qualified ids', async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'index-'));
  put(dir, 'gauge', SVG(), manifest('gauge', { category: 'instruments', size: [20, 20] }));
  defineSymbolPack('plant-x', { dir });
  const res = await get('/tessera/symbols/index.json');
  assert.equal(res.status, 200);
  assert.match(res.type, /^application\/json/);
  const ids = JSON.parse(res.body).symbols.map((s) => s.id);
  assert.deepEqual(ids.filter((i) => i.startsWith('core/')).sort(), ['core/pump', 'core/tank', 'core/valve']);
  assert.ok(ids.includes('plant-x/gauge') && ids.includes('acme/good'));
  assert.deepEqual(
    ids.filter((i) => i.startsWith('acme/')).sort(),
    ['acme/dirty', 'acme/good'],
    'skipped ones are not listed',
  );
  const tank = JSON.parse(res.body).symbols.find((s) => s.id === 'core/tank');
  assert.deepEqual(tank, { ...JSON.parse(read('tank', 'json')), id: 'core/tank' });
});
