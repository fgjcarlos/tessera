'use strict';
// #114 U7: live editing of the synoptic editor (pure part: tag values from the dashboard socket and the editor's tag list,
// pinned preview values, what each item shows, the Live pill). The canvas draws what evalItem says about the DRAFT.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/builder/synoptic/live.js');
const level = (rules) => ({
  id: 'tank',
  type: 'symbol',
  sym: 'core/tank',
  x: 0,
  y: 0,
  w: 80,
  h: 120,
  bind: { level: { tag: 'P/Level', span: [0, 100], ...(rules ? { rules } : {}) } },
});
const high = (v) => [{ op: 'ge', v, set: { color: 'alarm-3' } }];
const pump = {
  id: 'p',
  type: 'symbol',
  sym: 'core/pump',
  bind: { running: { tag: 'R' }, speed: { tag: 'S', span: [0, 50] } },
};

test('fromList: rows of GET tessera/tags → { name: { v, q } }; only bad and stale are a quality', async () => {
  const { fromList } = await load();
  const tags = fromList([
    { name: 'a', quality: 'good', type: 'number', value: 1 },
    { name: 'b', quality: 'bad', type: 'number', value: 2 },
    { name: 'c', quality: 'stale', value: 3 },
    { name: 'd', quality: 'uncertain', type: 'number' }, // listed, never received
  ]);
  assert.deepEqual(tags.a, { v: 1, q: undefined });
  assert.deepEqual(tags.b, { v: 2, q: 'bad' });
  assert.deepEqual(tags.c, { v: 3, q: 'stale' });
  assert.deepEqual(Object.keys(tags), ['a', 'b', 'c', 'd']);
  assert.equal(tags.d.v, undefined);
});

test('hasData: a value, or a bad quality; null, undefined and unknown tags have none', async () => {
  const { hasData } = await load();
  assert.equal(hasData({ v: 0 }), true);
  assert.equal(hasData({ v: false }), true);
  assert.equal(hasData({ v: 1, q: 'stale' }), true);
  assert.equal(hasData({ v: undefined, q: 'bad' }), true);
  assert.equal(hasData({ v: undefined }), false);
  assert.equal(hasData({ v: null }), false);
  assert.equal(hasData(undefined), false);
});

test('boundTags: every tag the draft binds, once, in order; commands and malformed bindings are not read', async () => {
  const { boundTags } = await load();
  const items = [
    level(),
    { id: 'p', type: 'symbol', sym: 'core/pump', bind: { running: { tag: 'P/Run' }, fault: { tag: 'P/Level' } } },
    { id: 'b', type: 'command', cmd: { action: 'toggle', tag: 'P/Cmd' } },
    { id: 'x', type: 'text', bind: { text: null, other: {} } },
  ];
  assert.deepEqual(boundTags(items), ['P/Level', 'P/Run']);
  assert.deepEqual(boundTags([]), []);
});

test('merge: the editor list < the dashboard socket < pinned values (a pin is a good, current value)', async () => {
  const { merge } = await load();
  const polled = { a: { v: 1 }, b: { v: 2, q: 'stale' }, c: { v: 3 } };
  const socket = { b: { v: 20 }, d: { v: 4 } };
  assert.deepEqual(merge(polled, socket, { c: 95, e: false }), {
    a: { v: 1 },
    b: { v: 20 },
    c: { v: 95 },
    d: { v: 4 },
    e: { v: false },
  });
  assert.deepEqual(merge(undefined, undefined, undefined), {});
  assert.deepEqual(polled.c, { v: 3 }); // the inputs are not touched
});

test('evalLive evaluates the DRAFT: a new threshold changes the colour at once; no data = no entry (design-time look)', async () => {
  const { evalLive } = await load();
  const tags = { 'P/Level': { v: 62 } };
  assert.equal(evalLive([level(high(75))], tags).tank.color, undefined);
  assert.equal(evalLive([level(high(60))], tags).tank.color, 'alarm-3');
  assert.equal(evalLive([level(high(60))], tags).tank.props.level.n, 0.62);
  // no tag, no value, an unbound item: nothing to draw live
  const bare = { id: 't', type: 'text', text: 'x' };
  assert.deepEqual(evalLive([level(high(60)), bare], {}), {});
  assert.deepEqual(evalLive([level(high(60))], { 'P/Level': { v: undefined } }), {});
});

test('evalLive: bad quality and stale show like the viewer (bad: no rules, text —; stale keeps the value and rules)', async () => {
  const { evalLive } = await load();
  const bad = evalLive([level(high(60))], { 'P/Level': { v: 80, q: 'bad' } }).tank;
  assert.equal(bad.bad, true);
  assert.equal(bad.props.level.text, '—');
  assert.equal(bad.color, undefined);
  const stale = evalLive([level(high(60))], { 'P/Level': { v: 80, q: 'stale' } }).tank;
  assert.equal(stale.stale, true);
  assert.equal(stale.bad, false);
  assert.equal(stale.color, 'alarm-3');
  // a bad tag that never had a value is still "bad", not a design-time placeholder
  assert.equal(evalLive([level()], { 'P/Level': { v: undefined, q: 'bad' } }).tank.bad, true);
});

test('evalLive with pinned values: the pin wins over the live value and brings data to an item that had none', async () => {
  const { evalLive, merge } = await load();
  const items = [level(high(90))];
  const live = { 'P/Level': { v: 20 } };
  assert.equal(evalLive(items, merge(live, {}, {})).tank.color, undefined);
  assert.equal(evalLive(items, merge(live, {}, { 'P/Level': 95 })).tank.color, 'alarm-3');
  assert.equal(evalLive(items, merge({}, {}, { 'P/Level': 95 })).tank.color, 'alarm-3'); // idle plant, no tag at all
  assert.equal(evalLive(items, merge({}, {}, { 'P/Level': 95 })).tank.stale, false); // a pin is never stale
  // a pin over a bad tag is a good value (that is what it is for)
  assert.equal(evalLive(items, merge({ 'P/Level': { v: 1, q: 'bad' } }, {}, { 'P/Level': 95 })).tank.bad, false);
});

test('valuesOf: the raw value of each bound property for the binding panel; properties without data are left out', async () => {
  const { valuesOf } = await load();
  const it = { ...level(), bind: { level: { tag: 'P/Level' }, value: { tag: 'P/Level' }, fault: { tag: 'P/F' } } };
  assert.deepEqual(valuesOf(it, { 'P/Level': { v: 62 }, 'P/F': { v: undefined } }), { level: 62, value: 62 });
  assert.deepEqual(valuesOf({ id: 'x', type: 'text' }, {}), {});
  assert.deepEqual(valuesOf(it, { 'P/F': { v: false } }), { fault: false });
});

test('missing: bound tags that neither the socket nor the editor list gave, to ask the editor for one by one', async () => {
  const { missing } = await load();
  const items = [level(), { id: 'p', type: 'symbol', sym: 'core/pump', bind: { running: { tag: 'P/Run' } } }];
  assert.deepEqual(missing(items, {}), ['P/Level', 'P/Run']);
  assert.deepEqual(missing(items, { 'P/Run': { v: true } }), ['P/Level']);
  assert.deepEqual(missing(items, { 'P/Run': {}, 'P/Level': {} }), []);
});

test('parsePin: a field → true, false, a number or text; empty is "no pin"', async () => {
  const { parsePin } = await load();
  assert.equal(parsePin(' 95 '), 95);
  assert.equal(parsePin('-0.5'), -0.5);
  assert.equal(parsePin('0'), 0);
  assert.equal(parsePin('true'), true);
  assert.equal(parsePin('false'), false);
  assert.equal(parsePin('auto'), 'auto');
  assert.equal(parsePin('1e999'), '1e999'); // not a finite number: text
  assert.equal(parsePin(''), undefined);
  assert.equal(parsePin('   '), undefined);
});

test('itemClass and itemStyle: the viewer’s state classes and CSS variables (stale, bad, blink, off, hide, running)', async () => {
  const { itemClass, itemStyle, evalLive } = await load();
  const run = evalLive([pump], { R: { v: true }, S: { v: 25 } }).p;
  assert.equal(itemClass(run), 'is-running is-speed');
  assert.equal(itemStyle(run), '--sym-running:1;--sym-speed:0.5;');
  const off = evalLive([pump], { R: { v: false }, S: { v: 25, q: 'stale' } }).p;
  assert.equal(itemClass(off), 'is-speed is-off is-stale');
  const bad = evalLive([level(high(60))], { 'P/Level': { v: 80, q: 'bad' } }).tank;
  assert.equal(itemClass(bad), 'is-bad');
  assert.equal(itemStyle(bad), ''); // a bad item has no state colour and no level
  const rules = [{ op: 'ge', v: 1, set: { color: 'alarm-2', blink: true, hide: true } }];
  const alarm = evalLive([{ ...level(), bind: { level: { tag: 'L', rules } } }], { L: { v: 5 } }).tank;
  assert.equal(itemClass(alarm), 'is-level is-blink is-hide');
  assert.equal(itemStyle(alarm), '--sym-state:var(--hmi-alarm-2);--sym-level:1;');
  // a `value` binding is text, not a lamp or a level
  const val = evalLive([{ id: 'v', type: 'value', bind: { value: { tag: 'L' } } }], { L: { v: 5 } }).v;
  assert.equal(itemClass(val), '');
  assert.equal(itemStyle(val), '');
});

test('status: bound tags that are good, stale, bad or without data, for the Live pill', async () => {
  const { status } = await load();
  const items = [
    level(),
    { id: 'p', type: 'symbol', sym: 'core/pump', bind: { running: { tag: 'P/Run' }, fault: { tag: 'P/F' } } },
  ];
  const tags = { 'P/Level': { v: 1 }, 'P/Run': { v: true, q: 'stale' }, 'P/F': { v: 0, q: 'bad' } };
  assert.deepEqual(status(items, tags), { tags: 3, good: 1, stale: 1, bad: 1, none: 0 });
  assert.deepEqual(status(items, {}), { tags: 3, good: 0, stale: 0, bad: 0, none: 3 });
  assert.deepEqual(status([], {}), { tags: 0, good: 0, stale: 0, bad: 0, none: 0 });
});
