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

test('#478: the roles of a command never get lost: what names nobody stays, for nobody', async () => {
  const { cleanDiagram } = await load();
  const roles = (r) => {
    const cmd = { action: 'set', value: 1, ...(r !== undefined && { roles: r }) };
    const d = { v: 1, canvas: { w: 100, h: 100 }, items: [{ id: 'a', type: 'command', x: 0, y: 0, cmd }] };
    return cleanDiagram(d).diagram.items[0].cmd.roles;
  };
  for (const none of [undefined, null, '', []]) assert.equal(roles(none), undefined);
  assert.deepEqual(roles([' ops ', 'admin', 'ops', 5]), ['ops', 'admin']);
  assert.deepEqual(roles('ops, admin'), ['ops', 'admin']);
  for (const bad of [', ,', [' '], [5], 5, {}, true, ['x'.repeat(51)]]) assert.deepEqual(roles(bad), ['']);
  assert.equal(roles(Array.from({ length: 20 }, (_, i) => `r${i}`)).length, 16);
});

const cmdOf = (cleanDiagram, cmd) => {
  const d = { v: 1, items: [{ id: 'a', type: 'command', x: 0, y: 0, cmd }] };
  return cleanDiagram(d);
};

test('#479: stateTag and tolerance are kept for set and toggle only', async () => {
  const { cleanDiagram } = await load();
  const extra = { stateTag: ' T/state ', tolerance: 0.5 };
  const kept = { stateTag: 'T/state', tolerance: 0.5 };
  for (const cmd of [
    { action: 'toggle', tag: 'T/a' },
    { action: 'set', value: 1 },
  ])
    assert.deepEqual(cmdOf(cleanDiagram, { ...cmd, ...extra }).diagram.items[0].cmd, { ...cmd, ...kept });
  for (const cmd of [
    { action: 'pulse', value: true, ms: 100 },
    { action: 'goto', page: 'p' },
  ]) {
    const r = cmdOf(cleanDiagram, { ...cmd, ...extra });
    assert.deepEqual(r.diagram.items[0].cmd, cmd);
    assert.equal(r.stateTags, undefined);
  }
});

test('#479: a bad stateTag or tolerance refuses the diagram, as the other keys of a command do', async () => {
  const { cleanDiagram } = await load();
  const error = (extra) => cmdOf(cleanDiagram, { action: 'set', value: 1, ...extra }).error;
  assert.match(error({ stateTag: '' }), /item a cmd\.stateTag must not be empty/);
  assert.match(error({ stateTag: 5 }), /item a cmd\.stateTag must be text/);
  assert.match(error({ stateTag: 'x'.repeat(201) }), /text too long in item a cmd\.stateTag/);
  assert.match(error({ tolerance: '1' }), /item a cmd\.tolerance must be a number/);
  assert.match(error({ tolerance: -1 }), /item a cmd\.tolerance must be 0 or more/);
  assert.equal(error({ tolerance: 0 }), undefined);
});

test('#479: a state tag counts as a tag, apart from the ones the diagram shows', async () => {
  const { cleanDiagram, LIMITS } = await load();
  const items = [
    { id: 'a', type: 'command', x: 0, y: 0, cmd: { action: 'toggle', tag: 'T/a', stateTag: 'T/s' } },
    { id: 'b', type: 'command', x: 0, y: 0, cmd: { action: 'set', value: 1, stateTag: 'T/a' } },
    {
      id: 'i',
      type: 'image',
      src: 'media/pid.svg',
      x: 0,
      y: 0,
      w: 5,
      h: 5,
      parts: { v: { cmd: { action: 'set', value: 1, stateTag: 'T/p' } } },
    },
  ];
  const r = cleanDiagram({ v: 1, items });
  assert.deepEqual([r.tags, r.stateTags], [['T/a'], ['T/s', 'T/p']]);
  assert.equal(cleanDiagram({ v: 1, items }, { partIds: () => new Set() }).stateTags.length, 1);
  const many = Array.from({ length: LIMITS.tags / 2 + 1 }, (_, i) => ({
    id: `c${i}`,
    type: 'command',
    x: 0,
    y: 0,
    cmd: { action: 'toggle', tag: `T/${i}`, stateTag: `S/${i}` },
  }));
  assert.match(cleanDiagram({ v: 1, items: many }).error, /too many tags: 502, limit 500/);
});
