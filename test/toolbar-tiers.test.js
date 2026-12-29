'use strict';
// #196: the builder toolbar's rung ladder. The rung decides which controls the bar shows and what
// the More menu holds, so these are the two rules a rendering bug would come from: the bar never
// gets wider than the room it has, and nothing that leaves the bar can leave the menu too.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let T;
test.before(async () => {
  T = await import('../ui/src/shell/toolbar-tiers.js');
});

// Chunk widths measured on the demo flow at 1600 px (browser, 12 x 104 grid, Inter).
const M = {
  page: 162,
  'page-narrow': 128,
  pages: 34,
  settings: 117,
  'settings-icon': 59,
  versions: 138,
  'versions-icon': 34,
  device: 240,
  'device-compact': 240,
  data: 114,
  sep: 9,
  'sel-info': 69,
  'sel-dup': 34,
  'sel-move': 130,
  'sel-del': 34,
  undo: 34,
  redo: 34,
  count: 87,
  apply: 60,
  andeploy: 139,
  view: 76,
  'view-icon': 34,
  help: 34,
  more: 34,
  align: 467,
};

const chunksAt = (rung, state) => T.barChunks(rung, state);
const widthAt = (rung, state, measured = M) => T.barWidth(chunksAt(rung, state), measured);

test('every rung only ever drops chunks: the bar gets narrower as the ladder goes down', () => {
  for (const selection of [0, 1, 3]) {
    const state = { selection, pages: 8 };
    for (let r = 1; r <= 10; r++) {
      const prev = widthAt(`R${r - 1}`, state);
      const cur = widthAt(`R${r}`, state);
      assert.ok(cur <= prev, `R${r} (${cur}) must not be wider than R${r - 1} (${prev}), selection ${selection}`);
    }
  }
});

test('R0 is the whole bar: page, panels, device, preview data, history, count, apply, view, help, More', () => {
  assert.deepEqual(chunksAt('R0', { pages: 8 }), [
    'page',
    'pages',
    'settings',
    'versions',
    'device',
    'data',
    'sep',
    'undo',
    'redo',
    'count',
    'apply',
    'andeploy',
    'view',
    'help',
    'more',
  ]);
});

test('Revert is never in the bar: it lives in the menu at every width', () => {
  for (let r = 0; r <= 10; r++) {
    assert.ok(!chunksAt(`R${r}`, { selection: 2, pages: 8 }).includes('revert'), `R${r}`);
  }
});

test('R10 is the phone bar: Undo, Redo, Apply & deploy and More, and it fits a 360 px screen', () => {
  const bar = chunksAt('R10', { selection: 3, pages: 8 });
  assert.deepEqual(
    bar.filter((c) => c !== 'sep'),
    ['undo', 'redo', 'andeploy', 'more'],
  );
  assert.equal(widthAt('R10', { selection: 3, pages: 8 }), 267);
  // The selector's own floor: 360 - 24 px of margin.
  assert.ok(widthAt('R10', { selection: 3, pages: 8 }) <= 336);
  assert.equal(T.pickProfile(0, M, { selection: 3, pages: 8 }), 'R10');
});

test('the rungs drop exactly the documented control: icons at R1, view/help/count at R2, move-to at R3…', () => {
  const state = { selection: 1, pages: 8 };
  assert.ok(chunksAt('R1', state).includes('settings-icon'));
  assert.ok(chunksAt('R0', state).includes('settings'));
  assert.ok(chunksAt('R0', state).includes('versions'));
  assert.ok(chunksAt('R1', state).includes('versions-icon'));
  assert.ok(chunksAt('R9', state).includes('versions-icon'));
  assert.ok(!chunksAt('R10', state).includes('versions-icon'));
  assert.ok(chunksAt('R1', state).includes('view-icon'));
  assert.ok(!chunksAt('R2', state).includes('view-icon'));
  assert.ok(!chunksAt('R2', state).includes('help'));
  assert.ok(!chunksAt('R2', state).includes('count'));
  assert.ok(chunksAt('R2', state).includes('sel-move'));
  assert.ok(!chunksAt('R3', state).includes('sel-move'));
  assert.ok(chunksAt('R3', state).includes('device'));
  assert.ok(chunksAt('R4', state).includes('device-compact'));
  assert.ok(!chunksAt('R4', state).includes('device'));
  assert.ok(!chunksAt('R5', state).includes('data'));
  assert.ok(chunksAt('R5', state).includes('page'));
  assert.ok(chunksAt('R6', state).includes('page-narrow'));
  assert.ok(!chunksAt('R6', state).includes('data'));
  assert.ok(!chunksAt('R7', state).includes('device-compact'));
  assert.ok(!chunksAt('R8', state).includes('pages'));
  assert.ok(!chunksAt('R8', state).includes('settings-icon'));
  assert.ok(chunksAt('R8', state).includes('sel-info'));
  assert.ok(!chunksAt('R9', state).includes('sel-info'));
  assert.ok(!chunksAt('R10', state).includes('page-narrow'));
  assert.ok(!chunksAt('R10', state).includes('apply'));
  for (let r = 0; r <= 10; r++) assert.ok(chunksAt(`R${r}`, state).includes('andeploy'), `R${r} keeps Apply & deploy`);
});

test('a bar with nothing on its left has no leading divider', () => {
  assert.deepEqual(chunksAt('R10', { selection: 0 }), ['undo', 'redo', 'andeploy', 'more']);
  assert.equal(chunksAt('R0', { selection: 0 })[6], 'sep');
});

test('selection chunks appear only with a selection, and the divider is counted once', () => {
  assert.deepEqual(
    chunksAt('R0', { selection: 0, pages: 8 }).filter((c) => c.startsWith('sel')),
    [],
  );
  assert.deepEqual(
    chunksAt('R0', { selection: 2, pages: 8 }).filter((c) => c.startsWith('sel')),
    ['sel-info', 'sel-dup', 'sel-move', 'sel-del'],
  );
  // "Move to…" only exists as a select when there is another page to move to
  assert.deepEqual(
    chunksAt('R0', { selection: 1, pages: 1 }).filter((c) => c.startsWith('sel')),
    ['sel-info', 'sel-dup', 'sel-del'],
  );
});

test('pickProfile picks the shallowest rung that fits: 1 px narrower always goes a rung deeper', () => {
  for (let r = 0; r <= 10; r++) {
    const state = { selection: 1, pages: 8 };
    const rung = `R${r}`;
    const w = widthAt(rung, state);
    // R3 and R4 are equally wide while the device is the desktop (the compact group hides nothing):
    // the rung that fits is then the shallowest of the two.
    const first = ['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10'].find(
      (k) => widthAt(k, state) === w,
    );
    assert.equal(T.pickProfile(w, M, state), first, `${w} px fits ${rung}`);
    // One pixel less than `w` cannot fit any rung of that width: the ladder goes to the next narrower one.
    const narrower = [];
    for (let k = r + 1; k <= 10; k++) if (widthAt(`R${k}`, state) < w) narrower.push(`R${k}`);
    assert.equal(T.pickProfile(w - 1, M, state), narrower[0] ?? 'R10', `${w - 1} px is past ${rung}`);
  }
});

test('pickProfile: an unmeasured chunk is "does not fit" (never a false shallow rung)', () => {
  const partial = { ...M };
  delete partial.andeploy;
  assert.equal(T.pickProfile(4000, partial, { pages: 8 }), 'R10');
});

test('pickProfile at the anchors the browser shows (panels open: the bar gets vw - 604 px)', () => {
  const noSel = { selection: 0, pages: 8 };
  assert.equal(T.pickProfile(1920 - 604, M, noSel), 'R1');
  assert.equal(T.pickProfile(1600 - 604, M, noSel), 'R5');
  assert.equal(T.pickProfile(1440 - 604, M, noSel), 'R7');
  assert.equal(T.pickProfile(1280 - 604, M, noSel), 'R7');
  assert.equal(T.pickProfile(390 - 24, M, noSel), 'R10');
  assert.equal(T.pickProfile(360 - 24, M, { selection: 2, pages: 8 }), 'R10');
});

test('the menu is composed from the rung: residents first, then what the bar dropped', () => {
  const state = {
    count: 2,
    summary: '2 changes',
    canApply: true,
    selection: 1,
    pages: [
      { id: 'p1', path: 'overview', title: 'Overview' },
      { id: 'p2', path: 'control', title: 'Control' },
    ],
    page: { id: 'p1' },
    device: 'phone',
    devices: [
      { id: 'desktop', label: 'Desktop', quick: true },
      { id: 'phone', label: 'Phone', quick: true },
      { id: 'iphone-se', label: 'iPhone SE', kind: 'phone' },
    ],
    sample: false,
    canSettings: true,
    align: [],
  };
  const ids = (sections) => sections.map((s) => s.id);
  const items = (sections, id) => sections.find((s) => s.id === id).items;

  // The menu is a superset of the bar: its residents (Revert, pages, previews) are always there, so a
  // spec or a user has one stable place for them whatever the rung ends up being.
  const r0 = T.overflowSections('R0', state);
  assert.deepEqual(ids(r0), ['changes', 'pages', 'preview']);
  assert.equal(items(r0, 'changes')[0].id, 'revert');
  assert.equal(items(r0, 'changes')[0].label, 'Revert unapplied changes');

  // R2: the count, the live link and the shortcut list join it.
  const r2 = T.overflowSections('R2', state);
  assert.deepEqual(ids(r2), ['changes', 'pages', 'preview', 'dashboard', 'help']);
  assert.equal(items(r2, 'changes')[0].type, 'info');
  assert.equal(items(r2, 'changes')[0].text, '2 changes');

  // Preview: quick radios, the device list, rotate, Live / Sample — at every rung.
  for (const rung of ['R0', 'R5', 'R7', 'R10']) {
    assert.deepEqual(
      items(T.overflowSections(rung, state), 'preview').map((it) => it.id),
      ['set-device', 'set-device', 'devices', 'rotate', 'set-sample', 'set-sample'],
      rung,
    );
  }
  assert.equal(items(r0, 'preview')[1].checked, true); // the active device is a radio, not a command
  assert.deepEqual(
    items(r0, 'preview')[2].sub.map((it) => it.label),
    ['iPhone SE'],
  );
  assert.equal(items(r0, 'preview')[3].label, 'Rotate to landscape');
  assert.deepEqual(
    items(T.overflowSections('R3', { ...state, landscape: true }), 'preview')[3].label,
    'Rotate to portrait',
  );
  assert.equal(items(T.overflowSections('R3', { ...state, device: 'desktop' }), 'preview')[3].disabled, true);

  // R3 moves Move-to into the menu before the rest of the selection group leaves the bar (R9).
  assert.deepEqual(
    items(T.overflowSections('R3', state), 'selection').map((it) => it.id),
    ['move'],
  );
  assert.equal(
    T.overflowSections('R2', state).find((s) => s.id === 'selection'),
    undefined, // still in the bar at R2
  );

  // R8: the settings entry; R9: the whole selection group; R10: the page radios and Apply.
  assert.deepEqual(items(T.overflowSections('R8', state), 'panels')[0].label, 'Dashboard settings…');
  const r9 = T.overflowSections('R9', state);
  assert.deepEqual(
    items(r9, 'selection').map((it) => it.id),
    ['selection', 'duplicate', 'move', 'delete'],
  );
  assert.equal(items(r9, 'selection')[3].danger, true);
  assert.equal(items(r9, 'selection')[2].sub[0].label, 'Control'); // the other page, not this one
  const r10 = T.overflowSections('R10', state);
  assert.deepEqual(
    items(r10, 'page').map((it) => [it.label, it.checked]),
    [
      ['Overview', true],
      ['Control', false],
    ],
  );
  assert.equal(items(r10, 'changes')[2].id, 'apply');

  // The align row's items are the menu's last section, only when the row is collapsed.
  const withAlign = T.overflowSections('R10', {
    ...state,
    align: [{ group: 0, index: 0, label: 'Align left edges', disabled: false }],
  });
  assert.equal(ids(withAlign).at(-1), 'align');
  assert.equal(items(withAlign, 'align')[0].id, 'arrange');
  assert.ok(!ids(T.overflowSections('R10', state)).includes('align'));
});

test('the menu reports what cannot run instead of hiding it', () => {
  const state = {
    count: 0,
    summary: 'No changes',
    canApply: false,
    selection: 1,
    pages: [],
    page: { id: 'p1' },
    canSettings: false,
  };
  const changes = T.overflowSections('R10', state).find((s) => s.id === 'changes').items;
  assert.equal(changes[1].disabled, true); // Revert with nothing to revert
  assert.equal(changes[2].disabled, true); // Apply with nothing to apply
  const panels = T.overflowSections('R8', state).find((s) => s.id === 'panels').items;
  assert.equal(panels[0].disabled, true); // no page geometry: no dashboard settings
});

test('the instance select leaves the bar with the page select, for the menu, on a page with instances (#461)', () => {
  const page = {
    id: 'p',
    title: 'Tanks',
    instances: [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
    ],
  };
  const section = (rung, p) =>
    T.overflowSections(rung, { pages: [p], page: p, instance: 'b' }).find((s) => s.id === 'instance');
  assert.deepEqual(
    section('R10', page).items.map((i) => [i.id, i.instance, i.label, i.checked]),
    [
      ['pick-instance', 'a', 'A', false],
      ['pick-instance', 'b', 'B', true],
    ],
  );
  assert.equal(section('R9', page), undefined);
  assert.equal(section('R10', { id: 'q', title: 'Q' }), undefined);
});
