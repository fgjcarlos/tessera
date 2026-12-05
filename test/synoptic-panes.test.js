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

// S1 (synoptic-ux): the inspector drawer opens by itself with the selection.
test('drawerStep: a selection opens the drawer, emptying it closes the drawer it opened, not one opened by hand', async () => {
  const { drawerStep } = await load();
  const shut = { open: false, auto: false, dismissed: false };
  const auto = drawerStep(shut, 'select');
  assert.deepEqual(auto, { open: true, auto: true, dismissed: false });
  assert.deepEqual(drawerStep(auto, 'select'), auto); // another item: nothing changes
  assert.deepEqual(drawerStep(auto, 'clear'), shut);
  const hand = drawerStep(shut, 'toggle');
  assert.deepEqual(hand, { open: true, auto: false, dismissed: false });
  assert.deepEqual(drawerStep(hand, 'select'), hand);
  assert.deepEqual(drawerStep(hand, 'clear'), hand); // opened by hand: stays
  assert.deepEqual(drawerStep(shut, 'clear'), shut);
});

test('drawerStep: closed by hand it stays closed on a plain selection until the selection empties; a tag drop opens it anyway; the button takes over an auto drawer', async () => {
  const { drawerStep } = await load();
  const auto = drawerStep({ open: false, auto: false, dismissed: false }, 'select');
  const dismissed = drawerStep(auto, 'toggle'); // the user closes it
  assert.deepEqual(dismissed, { open: false, auto: false, dismissed: true });
  assert.deepEqual(drawerStep(dismissed, 'select'), dismissed);
  assert.deepEqual(drawerStep(dismissed, 'reveal'), { open: true, auto: true, dismissed: false });
  assert.deepEqual(drawerStep(dismissed, 'clear'), { open: false, auto: false, dismissed: false }); // next selection opens again
  // open by hand + reveal: stays by hand
  const hand = { open: true, auto: false, dismissed: false };
  assert.deepEqual(drawerStep(hand, 'reveal'), hand);
  // an auto drawer the user keeps (pressed twice = closed, then open by hand) no longer closes with the selection
  assert.deepEqual(drawerStep(dismissed, 'toggle'), { open: true, auto: false, dismissed: false });
});
