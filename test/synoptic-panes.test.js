'use strict';
// #114 U9: what the editor's two side panes show (Tab, and the small-screen rail and drawer).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/builder/synoptic/panes.js');

test('wide: both panes; narrow: an icon rail and a drawer that is closed until opened; Tab hides every one', async () => {
  const { panes } = await load();
  assert.deepEqual(panes({ narrow: false, hidden: false, drawer: false }), { left: 'pane', right: 'pane' });
  assert.deepEqual(panes({ narrow: false, hidden: false, drawer: true }), { left: 'pane', right: 'pane' }); // no drawer when wide
  assert.deepEqual(panes({ narrow: true, hidden: false, drawer: false }), { left: 'rail', right: 'none' });
  assert.deepEqual(panes({ narrow: true, hidden: false, drawer: true }), { left: 'rail', right: 'drawer' });
  for (const narrow of [false, true])
    assert.deepEqual(panes({ narrow, hidden: true, drawer: true }), { left: 'none', right: 'none' });
});

test('the rail has the three sections of the left pane, each with an icon; the breakpoint is 1280 px', async () => {
  const { RAIL, NARROW } = await load();
  assert.deepEqual(
    RAIL.map((r) => [r.key, r.label]),
    [
      ['symbols', 'Symbols'],
      ['tags', 'Tags'],
      ['layers', 'Layers'],
    ],
  );
  assert.ok(RAIL.every((r) => typeof r.icon === 'string' && r.icon));
  assert.equal(NARROW, '(max-width: 1279.98px)');
});
