'use strict';
// The diagram schema (#114 U0): one source, ui/src/lib/synoptic-schema.js (the builder imports it), whose generated
// CommonJS copy is what the runtime validates with. Both must give the same answer for the same diagram.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const load = () => import('../ui/src/lib/synoptic-schema.js');

test('the runtime and the ESM module are the same code: same exports, same answers', async () => {
  const esm = await load();
  const cjs = require('../nodes/lib/synoptic');
  assert.deepEqual(Object.keys(cjs).sort(), Object.keys(esm).sort());
  assert.deepEqual(cjs.LIMITS, esm.LIMITS);
  const sym = { id: 'p', type: 'symbol', sym: 'core/pump', x: 0, y: 0, w: 80, h: 90 };
  const pipe = {
    id: 'l',
    type: 'pipe',
    pts: [
      [0, 0],
      [10, 0],
    ],
  };
  const cases = [
    undefined,
    null,
    {},
    'x',
    { v: 2 },
    { v: 1, canvas: { w: 100, h: 50, bg: 'media/pid.svg' } },
    { v: 1, canvas: { bg: 'media/a/b.png' } },
    {
      v: 1,
      items: [
        { ...sym, flip: 'hv' },
        { ...pipe, pin: true },
      ],
    },
    { v: 1, items: [{ ...sym, flip: 'x' }] },
    { v: 1, items: [{ ...pipe, pin: 1 }] },
    { v: 1, items: [{ id: 'i', type: 'image', src: 'media/logo.png', x: 0, y: 0, w: 5, h: 5 }] },
    { v: 1, items: [{ id: 'i', type: 'image', src: 'media/.png', x: 0, y: 0, w: 5, h: 5 }] },
  ];
  for (const c of cases) assert.deepEqual(cjs.cleanDiagram(c), esm.cleanDiagram(c));
});

test('the module is browser-safe: no Node APIs, no DOM, only the shared media name rule is imported', () => {
  const src = fs.readFileSync(path.join(ROOT, 'ui/src/lib/synoptic-schema.js'), 'utf8');
  assert.deepEqual(src.match(/^import .*$/gm), ["import { NAME_RE } from './media-name.js';"]);
  assert.doesNotMatch(src, /\brequire\(|\bprocess\b|\bBuffer\b|\bwindow\b|\bdocument\b|\bglobalThis\b/);
});

test('the media name rule the schema uses is the one of the store', async () => {
  const { cleanDiagram } = await load();
  const { NAME_RE } = require('../nodes/lib/media');
  for (const name of [
    'logo.png',
    'a.b.png',
    '.png',
    'a/b.png',
    'a'.repeat(64) + '.png',
    'a'.repeat(65) + '.png',
    'x.toolong',
  ]) {
    const ok = cleanDiagram({ v: 1, canvas: { bg: `media/${name}` } }).error === undefined;
    assert.equal(ok, NAME_RE.test(name), name);
  }
});
