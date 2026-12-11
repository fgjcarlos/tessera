'use strict';
// Lock (#107): `locked` is editor-only node config (default false) on every grid widget; the pure rules are in
// placement.js: the members of a locked section are locked, locked items are fixed obstacles for resolve()
// and a moved item can't land on one.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
let P;
test.before(async () => {
  P = await import('../ui/src/lib/placement.js');
});

const sec = (id, col, row, w, h, locked) => ({ id, section: true, col, row, w, h, ...(locked ? { locked } : {}) });
const wd = (id, col, row, w, h, locked) => ({ id, col, row, w, h, ...(locked ? { locked } : {}) });
const at = (items) => Object.fromEntries(items.map((it) => [it.id, [it.col, it.row]]));

test('withLocks: the members of a locked section are locked, nothing else changes', () => {
  const items = [sec('s', 0, 0, 6, 2, true), wd('in', 1, 0, 2, 1), wd('out', 7, 0, 2, 1), sec('free', 0, 4, 6, 2)];
  items.push(wd('inFree', 1, 4, 2, 1));
  const out = P.withLocks(items);
  assert.deepEqual(
    out.filter((it) => it.locked).map((it) => it.id),
    ['s', 'in'],
  );
  assert.equal(out.length, items.length);
  assert.deepEqual(
    P.withLocks([sec('s', 0, 0, 6, 2), wd('in', 1, 0, 2, 1)]).filter((it) => it.locked),
    [],
  );
});

test('resolve: a locked widget is never pushed, the others yield around it', () => {
  // `a` is above the locked `l` and overlaps it: unlocked, `l` (the later one) would be pushed down
  const items = [wd('l', 0, 1, 3, 2, true), wd('a', 0, 0, 3, 2)];
  assert.deepEqual(at(P.resolve(items, [])), { l: [0, 1], a: [0, 3] });
  // the item just resized or moved keeps its cell, what it covers yields, a locked one stays
  const grown = [wd('m', 0, 0, 3, 3), wd('x', 0, 1, 3, 1), wd('l', 0, 3, 3, 1, true)];
  assert.deepEqual(at(P.resolve(grown, ['m'])), { m: [0, 0], x: [0, 4], l: [0, 3] });
});

test('resolve: a locked section keeps its members, an unlocked one that overlaps it goes below, with its own', () => {
  const items = [
    sec('s1', 0, 1, 6, 2, true),
    wd('m1', 1, 2, 2, 1, true), // member of s1 (locked with it, see withLocks)
    sec('s2', 0, 0, 6, 2),
    wd('m2', 1, 0, 2, 1),
  ];
  const out = P.resolve(items, []);
  assert.deepEqual(at(out), { s1: [0, 1], m1: [1, 2], s2: [0, 3], m2: [1, 3] });
});

test('hitsLocked: a moved item on a locked one, or wholly inside a locked section, is refused', () => {
  const items = [wd('l', 4, 0, 2, 2, true), sec('s', 0, 4, 6, 3, true), wd('a', 0, 0, 2, 2), wd('b', 3, 1, 2, 1)];
  assert.equal(P.hitsLocked(items, ['a']), false);
  assert.equal(P.hitsLocked(items, ['b']), true); // overlaps l
  assert.equal(P.hitsLocked(items, ['l']), false); // the locked one itself is not the mover's problem
  items[2] = { ...items[2], row: 5, col: 1 }; // wholly inside the locked section: it would become a member
  assert.equal(P.hitsLocked(items, ['a']), true);
  items[2] = { ...items[2], row: 3, col: 1 }; // straddles its edge: not a member
  assert.equal(P.hitsLocked(items, ['a']), false);
});

test('every grid widget node defines `locked: false` inline, notifications and config nodes do not', async () => {
  const { editorHtml, nodeSets } = await import('../ui/scripts/build-catalog.mjs');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(Object.keys(nodeSets(pkg)).length);
  const blocks = editorHtml(pkg)
    .split(/RED\.nodes\.registerType\(/)
    .slice(1)
    .map((b) => b.slice(0, b.indexOf('oneditprepare') > 0 ? b.indexOf('oneditprepare') : 4000));
  const grid = blocks.filter((b) => /^'tessera-[\w-]+'/.test(b) && /\bhideOn: \{ value: \[\] \}/.test(b));
  // #324: every catalog widget placed on the grid (it has hideOn), section included; the notification is not on it
  const { buildCatalog } = await import('../ui/scripts/build-catalog.mjs');
  const onGrid = (await buildCatalog()).widgets.filter((w) => 'hideOn' in w.config).map((w) => w.node);
  assert.deepEqual(grid.map((b) => b.match(/^'([\w-]+)'/)[1]).sort(), onGrid.sort());
  assert.ok(onGrid.includes('tessera-section') && !onGrid.includes('tessera-notification'));
  for (const b of grid) assert.match(b, /\blocked: \{ value: false \}/, b.slice(0, 30));
  for (const b of blocks.filter((b) => !grid.includes(b))) assert.doesNotMatch(b, /\blocked:/);
});

test('catalog.json lists `locked` in each grid widget config (additive) but not among the shared geometry keys', async () => {
  const { buildCatalog } = await import('../ui/scripts/build-catalog.mjs');
  const c = await buildCatalog();
  for (const w of c.widgets.filter((w) => w.placement === 'grid'))
    assert.equal(w.config.locked?.default, false, `${w.type}: locked`);
  for (const w of c.widgets.filter((w) => w.placement !== 'grid')) assert.ok(!('locked' in w.config), w.type);
  assert.ok(!('locked' in c.grid.widgetConfig));
  assert.equal(c.schemaVersion, 1);
});

test('`locked` stays editor-only: not a bridge geometry key, always in the editor config, never in the runtime', () => {
  const layout = fs.readFileSync(path.join(ROOT, 'ui/src/lib/layout.svelte.js'), 'utf8');
  assert.ok(!/KEYS = \[[^\]]*locked/.test(layout), 'geometry keys');
  const editor = fs.readFileSync(path.join(ROOT, 'nodes/tessera.html'), 'utf8');
  assert.match(editor, /cfg\.locked = /); // previewConfig always tells the builder, also for flows made before #107
  const hub = fs.readFileSync(path.join(ROOT, 'nodes/lib/hub.js'), 'utf8');
  assert.ok(!/locked/.test(hub), 'the runtime never sees it');
});

test('Phone preview (movePhone): a widget dropped in a locked section lands before or after its block, its members keep their phoneOrder', async () => {
  const { movePhone } = await import('../ui/src/lib/device-edit.js');
  const item = (id, col, row, w, h, extra) => ({ id, col, row, w, h, phoneOrder: null, ...extra });
  const items = [
    item('x', 0, 0, 3, 1),
    item('s', 0, 2, 6, 2, { section: true, locked: true }),
    item('m1', 0, 2, 3, 1, { locked: true }),
    item('m2', 3, 3, 3, 1, { locked: true }),
    item('y', 0, 5, 3, 1),
  ];
  // phone order: x, s, m1, m2, y. Dropping x after m1 (position 2 of the rest) or after the section: outside the block
  for (const to of [1, 2, 3]) {
    const out = movePhone(items, 'x', to);
    assert.ok(!('m1' in out) && !('m2' in out), `to ${to}: members are not renumbered`);
  }
  const after = movePhone(items, 'x', 2); // between s's members: goes after the block
  assert.deepEqual(after, { s: 0, y: null, x: 1 });
});
