'use strict';
// #114 U3: the symbol palette's pure logic (index, search, groups, ids, the new item).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/builder/synoptic/palette.js');
const index = {
  symbols: [
    { id: 'core/tank', label: 'Tank', category: 'equipment', tags: ['vessel', 'level'], size: [80, 120] },
    { id: 'core/pump', label: 'Centrifugal pump', category: 'equipment', tags: ['motor'], size: [80, 90] },
    { id: 'core/valve', label: 'Válvula de control', category: 'equipment', tags: ['control'], size: [60, 70] },
    { id: 'core/led', label: 'LED', category: 'states', tags: [], size: [40, 40] },
    { id: 'acme/pump-vfd', label: 'VFD pump', category: 'equipment', tags: ['drive'], size: [90, 100] },
    { id: 'bad id', label: 'x' },
    { id: 'core/nosize', label: 'No size', category: 'zeta' },
    null,
  ],
};

test('parseIndex keeps the entries that fit, with pack, name and a size (60 × 60 when the manifest has none)', async () => {
  const { parseIndex } = await load();
  const e = parseIndex(index);
  assert.deepEqual(
    e.map((x) => x.id),
    ['core/tank', 'core/pump', 'core/valve', 'core/led', 'acme/pump-vfd', 'core/nosize'],
  );
  assert.deepEqual(e[0], {
    id: 'core/tank',
    pack: 'core',
    name: 'tank',
    label: 'Tank',
    category: 'equipment',
    tags: ['vessel', 'level'],
    size: [80, 120],
  });
  assert.equal(e[4].pack, 'acme');
  assert.deepEqual(e[5].size, [60, 60]);
  assert.deepEqual(parseIndex(undefined), []);
  assert.deepEqual(parseIndex({ symbols: 'x' }), []);
});

test('search matches label, id and tags, every word, ignoring case and accents', async () => {
  const { parseIndex, search } = await load();
  const e = parseIndex(index);
  const ids = (q) => search(e, q).map((x) => x.id);
  assert.deepEqual(ids('pump'), ['core/pump', 'acme/pump-vfd']);
  assert.deepEqual(ids('PUMP vfd'), ['acme/pump-vfd']);
  assert.deepEqual(ids('valvula'), ['core/valve']); // accent-insensitive both ways
  assert.deepEqual(ids('VÁLVULA'), ['core/valve']);
  assert.deepEqual(ids('vessel'), ['core/tank']); // a tag
  assert.deepEqual(ids('core/led'), ['core/led']); // the id
  assert.deepEqual(search(e, '  '), e);
  assert.deepEqual(ids('nothing like it'), []);
});

test('groups: known categories first in their order, the rest by name, entries by label', async () => {
  const { parseIndex, groups } = await load();
  const g = groups(parseIndex(index));
  assert.deepEqual(
    g.map((x) => x.category),
    ['equipment', 'states', 'zeta'],
  );
  assert.deepEqual(
    g[0].entries.map((x) => x.label),
    ['Centrifugal pump', 'Tank', 'Válvula de control', 'VFD pump'],
  );
  assert.deepEqual(groups([]), []);
});

test('uniqueId: the name, then -2, -3…; existing ids are never renumbered; at most 32 characters', async () => {
  const { uniqueId } = await load();
  assert.equal(uniqueId([], 'pump'), 'pump');
  assert.equal(uniqueId([{ id: 'pump' }], 'pump'), 'pump-2');
  assert.equal(uniqueId([{ id: 'pump' }, { id: 'pump-3' }], 'pump'), 'pump-2'); // the first gap
  assert.equal(uniqueId([{ id: 'pump' }, { id: 'pump-2' }, { id: 'pump-3' }], 'pump'), 'pump-4');
  const long = 'a'.repeat(40);
  const id = uniqueId([{ id: 'a'.repeat(26) }], long);
  assert.equal(id, `${'a'.repeat(26)}-2`);
  assert.ok(id.length <= 32);
});

test('newItem: manifest size, centred on the point, top-left on the grid, inside the canvas, unique id', async () => {
  const { parseIndex, newItem } = await load();
  const [tank, pump] = parseIndex(index);
  const canvas = { w: 400, h: 240, grid: 10 };
  const items = [{ id: 'tank' }];
  assert.deepEqual(newItem(tank, [], 200, 120, canvas), {
    id: 'tank',
    type: 'symbol',
    sym: 'core/tank',
    x: 160,
    y: 60,
    w: 80,
    h: 120,
  });
  assert.equal(newItem(tank, items, 200, 120, canvas).id, 'tank-2');
  assert.equal(items.length, 1, 'the list is not changed');
  assert.deepEqual(
    [newItem(pump, [], 3, 5, canvas).x, newItem(pump, [], 3, 5, canvas).y],
    [0, 0],
    'never above or left of the canvas',
  );
  assert.deepEqual(
    [newItem(pump, [], 999, 999, canvas).x, newItem(pump, [], 999, 999, canvas).y],
    [320, 150],
    'nor past the far edge',
  );
  assert.equal(newItem(pump, [], 123, 77, { w: 400, h: 240, grid: 0 }).x, 83, 'without a grid, whole units');
  assert.equal(newItem(pump, [], 100, 100).x, 60, 'a canvas without data');
});

test('freeSpot steps off an item that sits exactly there; isFull at the 500-item limit', async () => {
  const { freeSpot, isFull } = await load();
  assert.deepEqual(freeSpot([], 10, 20), [10, 20]);
  assert.deepEqual(
    freeSpot(
      [
        { x: 10, y: 20 },
        { x: 20, y: 30 },
      ],
      10,
      20,
    ),
    [30, 40],
  );
  assert.equal(isFull(new Array(499).fill({})), false);
  assert.equal(isFull(new Array(500).fill({})), true);
});
