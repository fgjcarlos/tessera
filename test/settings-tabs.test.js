'use strict';
// The dashboard settings dialog (#166): which tab each field is in, and the changed fields / per-tab counts it derives
// from `changes()` of lib/layout.svelte.js (the draft against the applied baseline: the source of the toolbar's "N changes").
const { test } = require('node:test');
const assert = require('node:assert/strict');

let S;
test.before(async () => {
  S = await import('../ui/src/lib/settings-tabs.js');
});

// the shape of changes(): per-id diffs of the keys that differ from the baseline
const none = { widgets: {}, pages: {}, apps: {}, config: {} };

test('four tabs, in the order of the issue', () => {
  assert.deepEqual(
    S.TABS.map((t) => t.id),
    ['layout', 'navigation', 'appearance', 'advanced'],
  );
  assert.deepEqual(
    S.TABS.map((t) => t.label),
    ['Layout', 'Navigation', 'Appearance', 'Advanced'],
  );
});

test('every field the dialog edits belongs to exactly one known tab', () => {
  const ids = new Set(S.TABS.map((t) => t.id));
  for (const f of S.FIELDS) assert.ok(ids.has(S.tabOf(f)), f);
  assert.equal(S.tabOf('grid'), 'layout');
  assert.equal(S.tabOf('nav'), 'navigation');
  assert.equal(S.tabOf('kioskDefault'), 'navigation');
  assert.equal(S.tabOf('theme'), 'appearance');
  assert.equal(S.tabOf('logoDark'), 'appearance');
  assert.equal(S.tabOf('css'), 'advanced');
  for (const f of ['font', 'fontFamily', 'fontUrl', 'density', 'radius', 'card', 'gap', 'lang'])
    assert.equal(S.tabOf(f), 'appearance', f);
});

test('no draft: nothing is changed, every count is 0', () => {
  const ch = S.settingsChanges(none, 'base', 'p1');
  assert.equal(ch.size, 0);
  assert.deepEqual(S.tabCounts(ch), { layout: 0, navigation: 0, appearance: 0, advanced: 0 });
});

test('app keys map to their field; the grid preset and its two numbers are one field', () => {
  const c = { ...none, apps: { base: { gridCols: 24, rowHeight: 44, nav: 'sidebar', accent: 'blue', css: 'a{}' } } };
  const ch = S.settingsChanges(c, 'base', 'p1');
  assert.deepEqual([...ch].sort(), ['accent', 'css', 'grid', 'nav']);
  assert.deepEqual(S.tabCounts(ch), { layout: 1, navigation: 1, appearance: 1, advanced: 1 });
});

test('the style keys (#165) count in Appearance, one per control; undeclared keys stay out', () => {
  const c = {
    ...none,
    apps: { base: { font: 'serif', density: 'compact', radius: 'none', fontUrl: '/a.woff2', bogus: 1 } },
  };
  const ch = S.settingsChanges(c, 'base', 'p1');
  assert.deepEqual([...ch].sort(), ['density', 'font', 'fontUrl', 'radius']);
  assert.deepEqual(S.tabCounts(ch), { layout: 0, navigation: 0, appearance: 4, advanced: 0 });
});

test('page keys count for the page being edited only, and only the ones the dialog shows', () => {
  const c = {
    ...none,
    pages: {
      p1: { layout: 'band', fit: true, title: 'Renamed', order: 3 },
      p2: { fullWidth: true },
      p3: { startHidden: true },
    },
  };
  assert.deepEqual([...S.settingsChanges(c, 'base', 'p1')].sort(), ['fit', 'pageLayout']);
  assert.deepEqual([...S.settingsChanges(c, 'base', 'p2')], ['fullWidth']);
  assert.deepEqual([...S.settingsChanges(c, 'base', 'p3')], ['startHidden']);
  assert.equal(S.tabOf('startHidden'), 'layout');
});

test('changes of another dashboard or of keys outside the dialog are ignored', () => {
  const c = { ...none, apps: { other: { nav: 'sidebar' } }, widgets: { w1: { width: 4 } }, config: { w1: { a: 1 } } };
  assert.equal(S.settingsChanges(c, 'base', 'p1').size, 0);
});

test('counts add up per tab', () => {
  const ch = new Set(['title', 'shortName', 'theme', 'fit', 'tabletCols']);
  assert.deepEqual(S.tabCounts(ch), { layout: 2, navigation: 0, appearance: 3, advanced: 0 });
});

test('a changed field is referred to by its "changed" cue, next to its own descriptions, until it is back to the baseline', () => {
  const changed = new Set(['title']);
  assert.equal(S.changedId('title'), 'changed-title');
  assert.equal(S.describedBy(changed, 'title'), 'changed-title');
  assert.equal(S.describedBy(changed, 'title', 'brand-hint-title'), 'brand-hint-title changed-title');
  assert.equal(S.describedBy(changed, 'logo', 'brand-hint-logo'), 'brand-hint-logo');
  assert.equal(S.describedBy(changed, 'logo'), undefined);
});
