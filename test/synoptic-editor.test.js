'use strict';
// #114 U1: the synoptic editor's draft (undo/redo, dirty, apply through the shared schema) and the wiring that keeps
// the editor in its own lazy chunk and the editor bridge in step with the builder.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const load = () => import('../ui/src/builder/synoptic/draft.js');
const tank = (id, x = 0) => ({ id, type: 'symbol', sym: 'core/tank', x, y: 0, w: 80, h: 120 });
const sample = () => ({ v: 1, canvas: { w: 400, h: 240, grid: 10, theme: 'isa101' }, items: [tank('t1')] });

test('the draft is a copy: neither side sees the other, and a new node starts empty and clean', async () => {
  const { createDraft, isDirty } = await load();
  const src = sample();
  const d = createDraft(src);
  d.diagram.items.push(tank('t2'));
  assert.equal(src.items.length, 1, 'the node config is untouched by the draft');
  src.canvas.w = 999;
  assert.equal(d.diagram.canvas.w, 400, 'and the draft by later changes of the source');
  assert.equal(isDirty(createDraft({})), false);
  assert.deepEqual(createDraft(undefined).diagram, {});
});

test('edit is one undo step, undo/redo walk it, and a new edit clears redo', async () => {
  const { createDraft, edit, undo, redo, canUndo, canRedo } = await load();
  const d = createDraft(sample());
  assert.deepEqual([canUndo(d), canRedo(d)], [false, false]);
  edit(d, (x) => (x.items.push(tank('t2')), x.items.push(tank('t3'))));
  assert.equal(d.diagram.items.length, 3, 'two pushes in one edit');
  assert.equal(canUndo(d), true);
  assert.equal(undo(d), true);
  assert.equal(d.diagram.items.length, 1, 'one undo reverts the whole edit');
  assert.deepEqual([canUndo(d), canRedo(d)], [false, true]);
  assert.equal(redo(d), true);
  assert.equal(d.diagram.items.length, 3);
  undo(d);
  edit(d, (x) => (x.canvas.w = 500));
  assert.equal(canRedo(d), false, 'a new edit drops the redo branch');
  assert.equal(redo(d), false);
  assert.equal(d.diagram.items.length, 1);
});

test('undo and redo with nothing to do change nothing', async () => {
  const { createDraft, undo, redo } = await load();
  const d = createDraft(sample());
  assert.equal(undo(d), false);
  assert.equal(redo(d), false);
  assert.deepEqual(d.diagram, sample());
});

test('an edit that changes nothing leaves no step and keeps redo', async () => {
  const { createDraft, edit, undo, canUndo, canRedo } = await load();
  const d = createDraft(sample());
  edit(d, (x) => x.items.push(tank('t2')));
  undo(d);
  edit(d, (x) => (x.canvas.w = 400)); // same value
  assert.equal(canUndo(d), false);
  assert.equal(canRedo(d), true);
});

test('an edit that throws puts the draft back and leaves no step', async () => {
  const { createDraft, edit, canUndo } = await load();
  const d = createDraft(sample());
  assert.throws(
    () =>
      edit(d, (x) => {
        x.items.push(tank('t2'));
        throw new Error('boom');
      }),
    /boom/,
  );
  assert.deepEqual(d.diagram, sample());
  assert.equal(canUndo(d), false);
});

test('dirty means different from what was loaded: undoing back to it is clean again', async () => {
  const { createDraft, edit, undo, redo, isDirty } = await load();
  const d = createDraft(sample());
  assert.equal(isDirty(d), false);
  edit(d, (x) => x.items.push(tank('t2')));
  assert.equal(isDirty(d), true);
  undo(d);
  assert.equal(isDirty(d), false);
  redo(d);
  assert.equal(isDirty(d), true);
});

test('apply returns the clean diagram of the shared schema and leaves the draft as it is', async () => {
  const { createDraft, edit, apply } = await load();
  const d = createDraft({});
  edit(d, (x) => ((x.v = 1), (x.items = [tank('t1')])));
  const before = JSON.stringify(d.diagram);
  const r = apply(d);
  assert.equal(r.error, undefined);
  assert.equal(r.diagram.v, 1);
  assert.deepEqual(r.diagram.canvas, { w: 1200, h: 700, grid: 10, theme: 'classic' }, 'defaults filled in');
  assert.equal(r.diagram.items[0].id, 't1');
  assert.equal(JSON.stringify(d.diagram), before, 'the draft keeps what was typed');
});

test('apply names the limit that is exceeded and returns no diagram', async () => {
  const { createDraft, edit, apply } = await load();
  const { LIMITS } = await import('../ui/src/lib/synoptic-schema.js');
  const d = createDraft(sample());
  edit(d, (x) => (x.items = Array.from({ length: LIMITS.items + 1 }, (_, i) => tank(`t${i}`, i))));
  assert.deepEqual(apply(d), { error: `too many items: ${LIMITS.items + 1}, limit ${LIMITS.items}` });
  edit(d, (x) => ((x.items = [tank('t1')]), (x.canvas.w = LIMITS.canvas + 1)));
  assert.match(apply(d).error, /^canvas too large: 10001 × 240, limit 10000 × 10000$/);
  edit(d, (x) => ((x.canvas.w = 400), x.items.push(tank('t1'))));
  assert.equal(apply(d).error, 'duplicate id t1');
});

test('the editor is its own lazy chunk: the builder entry never imports it, and the size budget watches it', () => {
  const index = read('ui/src/builder/index.js');
  assert.doesNotMatch(index, /synoptic-editor/, 'index.js must not import the editor statically');
  assert.match(read('ui/src/builder/synoptic/Host.svelte'), /import\('\.\.\/synoptic-editor\.js'\)/);
  assert.match(read('ui/src/builder/synoptic-editor.js'), /Editor\.svelte/);
  assert.match(read('ui/scripts/size-budget.mjs'), /\^synoptic-editor-/);
});

test('the editor gets the node diagram from the bridge, so the builder and the editor moved together (BRIDGE 35)', () => {
  const html = read('nodes/tessera.html');
  const layout = read('ui/src/lib/layout.svelte.js');
  assert.match(html, /const BRIDGE = 50;/);
  assert.match(layout, /export const BRIDGE = 50;/);
  // previewConfig skips objects: the diagram is the one the builder needs whole (the editor holds undeployed edits)
  assert.match(html, /k !== 'diagram'/);
});

test('U2: the canvas draws on its own (copied pan/zoom): it imports neither the viewer nor the widget loader; the viewer honours flip', () => {
  const canvas = read('ui/src/builder/synoptic/Canvas.svelte');
  assert.doesNotMatch(canvas, /widgets\//, 'the widget chunk does not know the editor');
  assert.match(canvas, /from '\.\/geometry\.js'/);
  assert.match(read('ui/src/widgets/Synoptic.svelte'), /it\.flip/);
  // the hooks the later units use
  for (const hook of ['onedit', 'ondrop', 'overlay', 'selected = $bindable'])
    assert.ok(canvas.includes(hook), `Canvas exposes ${hook}`);
  assert.match(read('ui/src/builder/synoptic/Editor.svelte'), /<Canvas\s[^>]*onedit=\{change\}[^>]*bind:selected/);
});

test('#479: cmd.stateTag and cmd.tolerance survive Apply, and copy and paste', async () => {
  const { createDraft, apply } = await load();
  const { serialize, parse } = await import('../ui/src/builder/synoptic/clipboard.js');
  const cmd = { action: 'set', tag: 'Sp', value: 40, stateTag: '~/Fb', tolerance: 0.5 };
  const items = [{ id: 'b', type: 'command', x: 0, y: 0, cmd }];
  const applied = apply(createDraft({ v: 1, items })).diagram.items[0].cmd;
  assert.deepEqual(applied, cmd);
  assert.deepEqual(parse(serialize(items, ['b'])).items[0].cmd, cmd);
});
