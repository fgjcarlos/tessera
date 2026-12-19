'use strict';
// The synoptic's binding engine (DESIGN.md "HMI: sinópticos" §3): a pure function of a binding and the tag state.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/lib/synoptic.js');
const tags = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'object' ? v : { v }]));

test('no data or bad: is-bad, text "—", no rules, no scale', async () => {
  const { resolve } = await load();
  const b = { tag: 'A', k: 2, rules: [{ set: { color: 'alarm-1', blink: true, hide: true, text: 'x' } }] };
  for (const state of [{}, tags({ A: { q: 'bad' } }), tags({ A: { v: 5, q: 'bad' } })]) {
    const r = resolve(b, state);
    assert.equal(r.bad, true);
    assert.equal(r.stale, undefined);
    assert.equal(r.text, '—');
    assert.equal(r.color, undefined);
    assert.equal(r.blink, undefined);
    assert.equal(r.hide, undefined);
    assert.equal(r.on, false);
  }
  assert.equal(resolve(b, undefined).bad, true);
  assert.equal(resolve(b, tags({ A: { v: null } })).bad, true);
});

test('stale (S11): keeps its last value, scaled, formatted and ruled, flagged stale; it is not bad', async () => {
  const { resolve } = await load();
  const b = {
    tag: 'A',
    k: 2,
    span: [0, 100],
    fmt: { dec: 0, unit: '%' },
    rules: [{ op: 'ge', v: 50, set: { color: 'alarm-3' } }],
  };
  const r = resolve(b, tags({ A: { v: 31, q: 'stale' } }));
  assert.deepEqual([r.bad, r.stale, r.x, r.n, r.on, r.color], [false, true, 62, 0.62, true, 'alarm-3']);
  assert.match(r.text, /^62/);
  assert.equal(r.text.endsWith('%'), true);
  assert.equal(resolve(b, tags({ A: 31 })).stale, false, 'a good tag is not stale');
  // no value at all is still no data, whatever the quality says
  assert.equal(resolve(b, tags({ A: { q: 'stale' } })).bad, true);
  const t = resolve({ tag: 'A' }, tags({ A: { v: 'RUN', q: 'stale' } }));
  assert.deepEqual([t.bad, t.stale, t.text], [false, true, 'RUN']);
});

test('scale: x = raw × k + off, numbers only, defaults 1 and 0', async () => {
  const { resolve } = await load();
  assert.equal(resolve({ tag: 'A', k: 0.1, off: -5 }, tags({ A: 200 })).x, 15);
  assert.equal(resolve({ tag: 'A' }, tags({ A: 7 })).x, 7);
  assert.equal(resolve({ tag: 'A', off: 3 }, tags({ A: 7 })).x, 10);
  assert.equal(resolve({ tag: 'A', k: 2, off: 1 }, tags({ A: true })).x, true);
  assert.equal(resolve({ tag: 'A', k: 2, off: 1 }, tags({ A: 'on' })).x, 'on');
  // rules and span see the scaled value
  const r = resolve(
    { tag: 'A', k: 0.1, span: [0, 100], rules: [{ op: 'ge', v: 15, set: { color: 'warn' } }] },
    tags({ A: 150 }),
  );
  assert.equal(r.color, 'warn');
  assert.equal(r.n, 0.15);
});

test('every op compares the scaled value with the rule value', async () => {
  const { resolve } = await load();
  const hit = (op, v, x) =>
    resolve({ tag: 'A', rules: [{ op, v, set: { color: 'ok' } }] }, tags({ A: x })).color === 'ok';
  assert.deepEqual(
    [hit('eq', 5, 5), hit('eq', 5, 6), hit('eq', true, true), hit('eq', 'a', 'a'), hit('eq', 1, true)],
    [true, false, true, true, false],
  );
  assert.deepEqual([hit('ne', 5, 6), hit('ne', 5, 5)], [true, false]);
  assert.deepEqual([hit('gt', 5, 6), hit('gt', 5, 5)], [true, false]);
  assert.deepEqual([hit('ge', 5, 5), hit('ge', 5, 4)], [true, false]);
  assert.deepEqual([hit('lt', 5, 4), hit('lt', 5, 5)], [true, false]);
  assert.deepEqual([hit('le', 5, 5), hit('le', 5, 6)], [true, false]);
});

test('#381: a rule value saved as numeric text compares as a number with a number tag', async () => {
  const { resolve } = await load();
  const hit = (op, v, x) =>
    resolve({ tag: 'A', rules: [{ op, v, set: { color: 'ok' } }] }, tags({ A: x })).color === 'ok';
  assert.deepEqual(
    [hit('eq', '50', 50), hit('ne', '50', 50), hit('gt', '40', 50), hit('le', '4.5', 5)],
    [true, false, true, false],
  );
  assert.deepEqual(
    [hit('eq', '', 0), hit('eq', 'RUN', 0), hit('eq', '50', '50'), hit('eq', '50', '050')],
    [false, false, true, false],
  );
  assert.deepEqual(
    [
      hit('eq', ' 50 ', 50),
      hit('eq', '1e2', 100),
      hit('eq', 'Infinity', Infinity),
      hit('eq', '  ', 0),
      hit('eq', '50abc', 50),
    ],
    [true, true, false, false, false],
  );
  assert.equal(hit('gt', '6', '50'), false, 'a text tag compares as text ("50" < "6"), not as a number');
});

test('rules: first match wins, a rule without op is the else, no match means no effect', async () => {
  const { resolve } = await load();
  const b = {
    tag: 'A',
    rules: [
      { op: 'ge', v: 90, set: { color: 'alarm-1', blink: true } },
      { op: 'ge', v: 75, set: { color: 'alarm-3' } },
      { set: { color: 'ok', hide: true } },
      { set: { color: 'accent' } }, // after the else: never reached
    ],
  };
  const at = (x) => resolve(b, tags({ A: x }));
  assert.deepEqual([at(95).color, at(95).blink, at(95).hide], ['alarm-1', true, undefined]);
  assert.deepEqual([at(80).color, at(80).blink], ['alarm-3', undefined]);
  assert.deepEqual([at(10).color, at(10).hide], ['ok', true]);
  const none = resolve({ tag: 'A', rules: [{ op: 'gt', v: 100, set: { color: 'alarm' } }] }, tags({ A: 1 }));
  assert.equal(none.color, undefined);
  assert.equal(none.bad, false);
  assert.equal(resolve({ tag: 'A' }, tags({ A: 1 })).color, undefined);
});

test('property: boolean → on, number → n clamped to 0–1 by span, text → fmt with dec and unit', async () => {
  const { resolve } = await load();
  const { fmt } = await import('../ui/src/lib/format.js');
  assert.equal(resolve({ tag: 'A' }, tags({ A: true })).on, true);
  assert.equal(resolve({ tag: 'A' }, tags({ A: false })).on, false);
  assert.equal(resolve({ tag: 'A' }, tags({ A: 0 })).on, false);
  assert.equal(resolve({ tag: 'A' }, tags({ A: 1 })).on, true);
  assert.equal(resolve({ tag: 'A' }, tags({ A: 'x' })).on, false);
  const n = (b, x) => resolve({ tag: 'A', ...b }, tags({ A: x })).n;
  assert.equal(n({ span: [0, 100] }, 62), 0.62);
  assert.equal(n({ span: [0, 100] }, -5), 0);
  assert.equal(n({ span: [0, 100] }, 400), 1);
  assert.equal(n({ span: [20, 30] }, 25), 0.5);
  assert.equal(n({}, 0.25), 0.25); // span defaults to [0, 1]
  assert.equal(n({}, 3), 1);
  assert.equal(n({}, true), undefined);
  assert.equal(resolve({ tag: 'A', fmt: { dec: 0 } }, tags({ A: 62.4 })).text, fmt(62.4, 0));
  assert.equal(resolve({ tag: 'A', fmt: { dec: 2, unit: 'bar' } }, tags({ A: 6.2 })).text, `${fmt(6.2, 2)} bar`);
  assert.equal(resolve({ tag: 'A', fmt: { dec: 0, unit: '%' } }, tags({ A: 62 })).text, `${fmt(62, 0)}%`);
  assert.equal(resolve({ tag: 'A' }, tags({ A: 'RUN' })).text, 'RUN');
  assert.equal(resolve({ tag: 'A' }, tags({ A: 4 })).text, fmt(4, 1));
});

test('rule text: {v} is the formatted value; it replaces the shown text', async () => {
  const { resolve } = await load();
  const b = { tag: 'A', fmt: { dec: 0, unit: '%' }, rules: [{ op: 'ge', v: 90, set: { text: 'HIGH {v} ({v})' } }] };
  assert.equal(resolve(b, tags({ A: 95 })).text, 'HIGH 95% (95%)');
  assert.equal(resolve(b, tags({ A: 50 })).text, '50%');
});

test('colorVar maps the color tokens to CSS variables', async () => {
  const { colorVar } = await load();
  assert.equal(colorVar('normal'), 'var(--hmi-normal)');
  for (const n of [1, 2, 3, 4]) assert.equal(colorVar(`alarm-${n}`), `var(--hmi-alarm-${n})`);
  for (const t of ['ok', 'warn', 'alarm', 'muted', 'accent']) assert.equal(colorVar(t), `var(--${t})`);
  assert.equal(colorVar(undefined), undefined);
  assert.equal(colorVar('#f00'), undefined); // colors only from tokens
});

test('evalItem: bindings of one item, color, blink and hide act on the whole item', async () => {
  const { evalItem } = await load();
  const item = {
    id: 't1',
    type: 'symbol',
    bind: {
      level: { tag: 'L', span: [0, 100], rules: [{ op: 'ge', v: 90, set: { color: 'alarm-1', blink: true } }] },
      running: { tag: 'R', rules: [{ op: 'eq', v: false, set: { color: 'muted', hide: true } }] },
      value: { tag: 'L', fmt: { dec: 0, unit: '%' } },
    },
  };
  const r = evalItem(item, tags({ L: 95, R: false }));
  assert.equal(r.bad, false);
  assert.equal(r.color, 'alarm-1'); // first binding with a color wins
  assert.equal(r.blink, true);
  assert.equal(r.hide, true); // any binding can hide
  assert.equal(r.props.level.n, 0.95);
  assert.equal(r.props.running.on, false);
  assert.match(r.text, /95/);
  assert.equal(r.text.endsWith('%'), true);
});

test('evalItem: any bad binding makes the item is-bad; a rule text beats the value text; no bind is a quiet item', async () => {
  const { evalItem } = await load();
  const item = { id: 'a', type: 'symbol', bind: { level: { tag: 'L' }, running: { tag: 'R' }, value: { tag: 'L' } } };
  const r = evalItem(item, tags({ L: 4 })); // R unknown
  assert.equal(r.bad, true);
  assert.equal(r.props.running.on, false);
  assert.equal(r.props.level.bad, false);
  const v = evalItem({ id: 'v', type: 'value', bind: { value: { tag: 'L' } } }, tags({ L: { v: 1, q: 'bad' } }));
  assert.deepEqual([v.bad, v.text], [true, '—']);
  const set = evalItem(
    { id: 's', type: 'symbol', bind: { level: { tag: 'L', rules: [{ set: { text: 'HI' } }] }, value: { tag: 'L' } } },
    tags({ L: 3 }),
  );
  assert.equal(set.text, 'HI');
  const t = evalItem(
    { id: 'x', type: 'text', text: 'Tank', bind: { text: { tag: 'L', fmt: { dec: 0 } } } },
    tags({ L: 7 }),
  );
  assert.equal(t.text, '7');
  const quiet = evalItem({ id: 'q', type: 'symbol' }, tags({}));
  assert.deepEqual([quiet.bad, quiet.text, quiet.color, quiet.props], [false, undefined, undefined, {}]);
});

test('evalItem: a stale binding makes the item is-stale with its last text; bad wins over stale', async () => {
  const { evalItem } = await load();
  const item = {
    id: 'a',
    type: 'symbol',
    bind: { level: { tag: 'L' }, value: { tag: 'L', fmt: { dec: 0 } }, running: { tag: 'R' } },
  };
  const r = evalItem(item, tags({ L: { v: 41.6, q: 'stale' }, R: true }));
  assert.deepEqual([r.bad, r.stale, r.text], [false, true, '42']);
  assert.equal(evalItem(item, tags({ L: 1, R: true })).stale, false);
  const both = evalItem(item, tags({ L: { v: 4, q: 'stale' } })); // R unknown: no data
  assert.deepEqual([both.bad, both.stale], [true, false]);
});

test('evalItem speed (S9): a bound number by span, else 1 while running/open/flowing; still when off, bad or stale', async () => {
  const { evalItem } = await load();
  const sym = (bind) => ({ id: 'p', type: 'symbol', bind });
  const sp = (item, t) => evalItem(item, tags(t)).speed;
  assert.equal(sp(sym({ running: { tag: 'R' } }), { R: true }), 1);
  assert.equal(sp(sym({ running: { tag: 'R' } }), { R: false }), 0);
  assert.equal(sp(sym({ open: { tag: 'O' } }), { O: true }), 1);
  assert.equal(sp(sym({}), {}), 0);
  // a bound number wins over the booleans: the VFD of a pump, the flow of a pipe
  const vfd = sym({ running: { tag: 'R' }, speed: { tag: 'S', span: [0, 50] } });
  assert.equal(sp(vfd, { R: true, S: 20 }), 0.4);
  assert.equal(sp(vfd, { R: true, S: 0 }), 0);
  const pipe = (b) => ({ id: 'l', type: 'pipe', bind: { flow: b } });
  assert.equal(sp(pipe({ tag: 'F' }), { F: true }), 1);
  assert.equal(sp(pipe({ tag: 'F' }), { F: false }), 0);
  assert.equal(sp(pipe({ tag: 'F', span: [0, 160] }), { F: 40 }), 0.25);
  assert.equal(sp(pipe({ tag: 'F', span: [0, 160] }), { F: 400 }), 1);
  assert.equal(sp({ id: 'l', type: 'pipe' }, {}), 0);
  assert.equal(sp(pipe({ tag: 'F' }), {}), 0, 'no data: still');
  assert.equal(sp(pipe({ tag: 'F' }), { F: { v: true, q: 'stale' } }), 0, 'stale: the picture freezes');
});

// #113 T1c (S10): the state signature. Priority is the N of the `alarm-N` color the rules already resolve, unacknowledged
// is `blink`; manual and interlocked are the optional boolean bindings `manual` and `locked` of a symbol.
const alarmItem = (rule, extra = {}) => ({
  id: 'p',
  type: 'symbol',
  bind: { alarm: { tag: 'A', rules: [{ op: 'ge', v: 1, set: rule }] }, ...extra },
});

test('evalItem pri (S10): the N of the alarm-N color; other colors, no rule match and bad have none', async () => {
  const { evalItem } = await load();
  for (const n of [1, 2, 3, 4]) assert.equal(evalItem(alarmItem({ color: `alarm-${n}` }), tags({ A: 1 })).pri, n);
  for (const color of ['alarm', 'warn', 'ok', 'normal', 'muted', 'accent', undefined])
    assert.equal(evalItem(alarmItem({ color }), tags({ A: 1 })).pri, undefined, `color ${color}`);
  assert.equal(evalItem(alarmItem({ color: 'alarm-2' }), tags({ A: 0 })).pri, undefined, 'rule not met');
  assert.equal(evalItem({ id: 'q', type: 'symbol' }, tags({})).pri, undefined);
  // no data: no rules, so no priority, even if another binding is fine
  assert.equal(evalItem(alarmItem({ color: 'alarm-2' }, { running: { tag: 'R' } }), tags({ A: 1 })).pri, undefined);
  // a stale alarm keeps its priority (it does not vanish in silence) and its blink flag
  const r = evalItem(alarmItem({ color: 'alarm-3', blink: true }), tags({ A: { v: 1, q: 'stale' } }));
  assert.deepEqual([r.pri, r.stale, r.blink], [3, true, true]);
});

test('evalItem off (S10): a bound running/open boolean that is false; absent, true, bad or other types are not off', async () => {
  const { evalItem } = await load();
  const off = (bind, t) => evalItem({ id: 'p', type: 'symbol', bind }, tags(t)).off;
  assert.equal(off({ running: { tag: 'R' } }, { R: false }), true);
  assert.equal(off({ open: { tag: 'O' } }, { O: false }), true);
  assert.equal(off({ running: { tag: 'R' } }, { R: true }), false);
  assert.equal(off({ open: { tag: 'O' } }, { O: true }), false);
  assert.equal(off({}, {}), false, 'nothing bound: normal, not stopped');
  assert.equal(off({ level: { tag: 'L' } }, { L: 0 }), false);
  assert.equal(off({ running: { tag: 'R' } }, {}), false, 'no data is bad, not stopped');
  assert.equal(off({ running: { tag: 'R' } }, { R: 0 }), false, 'only a boolean false');
});

test('signature (S10): alarm > fault > interlocked > manual > stale > bad; a quiet item has none', async () => {
  const { evalItem, signature } = await load();
  const sig = (bind, t) => signature(evalItem({ id: 'p', type: 'symbol', bind }, tags(t)));
  const alarm = { alarm: { tag: 'A', rules: [{ op: 'ge', v: 1, set: { color: 'alarm-2' } }] } };
  const man = { manual: { tag: 'M' } };
  const lock = { locked: { tag: 'K' } };
  assert.equal(sig({}, {}), undefined);
  assert.equal(sig({ running: { tag: 'R' } }, { R: true }), undefined);
  assert.equal(sig({ running: { tag: 'R' } }, { R: false }), undefined, 'stopped is the drawing, not a marker');
  assert.equal(sig({ ...alarm, ...man, ...lock }, { A: 1, M: true, K: true }), 'alarm');
  assert.equal(sig({ ...man, ...lock }, { M: true, K: true }), 'locked');
  assert.equal(sig(man, { M: true }), 'manual');
  assert.equal(sig({ ...man, ...lock }, { M: false, K: false }), undefined, 'bound but off: nothing');
  assert.equal(sig({ ...man, running: { tag: 'R' } }, { M: true, R: { v: true, q: 'stale' } }), 'manual');
  assert.equal(sig({ running: { tag: 'R' } }, { R: { v: true, q: 'stale' } }), 'stale');
  assert.equal(sig({ running: { tag: 'R' } }, {}), 'bad');
  assert.equal(
    sig({ running: { tag: 'R' }, level: { tag: 'L' } }, { R: { v: true, q: 'stale' } }),
    'bad',
    'bad beats stale',
  );
  // an alarm priority on a stale tag still shows the alarm
  assert.equal(sig(alarm, { A: { v: 1, q: 'stale' } }), 'alarm');
});

test('S12: the signature is a separate chunk, imported on demand and never statically', () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(require.resolve('../ui/src/widgets/Synoptic.svelte'), 'utf8');
  assert.match(src, /import\(\s*'\.\/SynopticSignature\.svelte'\s*\)/);
  assert.doesNotMatch(src, /^\s*import\s[^(]*SynopticSignature/m);
  assert.doesNotMatch(src, /^\s*import\s[^(]*synoptic-signature/m);
});

test('T4b: the viewer stretches shapes without a non-uniform stroke, and eases needle and slide', () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(require.resolve('../ui/src/widgets/Synoptic.svelte'), 'utf8');
  // a symbol whose root asks for preserveAspectRatio="none" (the shapes) is stretched with strokes that do not scale
  assert.match(src, /preserveAspectRatio/);
  assert.match(src, /vector-effect:\s*non-scaling-stroke/);
  // needle and slide transition their own transform property, like the other parts ease colour
  assert.match(src, /data-part='needle'[\s\S]{0,400}rotate\s+0?\.\d+s/);
  assert.match(src, /data-part='slide'[\s\S]{0,400}translate\s+0?\.\d+s/);
});

// #332 T3 (S3-S5): the alarm-engine state the runtime puts in `state.alarms` ({ tag: [{ id, severity, ack, cleared, firstOut?,
// shelved?: { user, reason, until }, level? }] }), read per item over the tags it binds.
const eAlarm = { alarm: { tag: 'A', rules: [{ op: 'ge', v: 1, set: { color: 'alarm-2', blink: true } }] } };
const eItem = { id: 'p', type: 'symbol', bind: { ...eAlarm, running: { tag: 'R' } } };
const eng = (o) => ({ id: 'x', severity: 'major', ack: false, cleared: false, ...o });
const shelf = { user: 'ana', reason: 'maintenance', until: 1700000000000 };
const eTags = tags({ A: 1, R: true });

test('S4 shelved: every live engine alarm of the item shelved drops the alarm from the signature, the rules stay', async () => {
  const { engineOf, evalItem, signature } = await load();
  assert.equal(signature(evalItem(eItem, eTags, {})), 'alarm');
  const alarms = { A: [eng({ shelved: shelf }), eng({ id: 'y', shelved: shelf }), eng({ id: 'c', cleared: true })] };
  const r = evalItem(eItem, eTags, alarms);
  assert.equal(r.engine.shelved, true);
  assert.deepEqual(
    r.engine.list.filter((a) => a.shelved).map((a) => [a.id, a.shelved]),
    [
      ['x', shelf],
      ['y', shelf],
    ],
  );
  assert.deepEqual(
    [r.pri, r.blink, signature(r)],
    [undefined, undefined, 'marks'],
    'no urgency: only the mark is left',
  );
  assert.equal(r.color, 'alarm-2', 'the colors the rules set are the drawing');
  // one live alarm not shelved: it still counts
  const some = evalItem(eItem, eTags, { A: [eng({ shelved: shelf }), eng({ id: 'y' })] });
  assert.deepEqual([some.engine, some.pri, some.blink, signature(some)], [undefined, 2, true, 'alarm']);
  // a shelve with nobody and no end is still shelved
  assert.equal(engineOf({ A: [eng({ shelved: { user: null, reason: null, until: null } })] }, eItem).shelved, true);
  // other signature states are not touched by a shelved alarm
  const man = { ...eItem, bind: { ...eAlarm, manual: { tag: 'M' } } };
  assert.equal(signature(evalItem(man, tags({ A: 1, M: true }), alarms)), 'manual');
});

test('S3 first-out: any engine alarm on the item tags with firstOut; only the tags the item binds count', async () => {
  const { engineOf, evalItem, signature } = await load();
  assert.equal(engineOf({ A: [eng(), eng({ id: 'y', firstOut: true })] }, eItem).firstOut, true);
  assert.equal(engineOf({ A: [eng()] }, eItem), undefined, 'a plain engine alarm has no mark');
  assert.equal(engineOf({ R: [eng({ firstOut: true })] }, eItem).firstOut, true, 'any bound tag');
  assert.equal(engineOf({ Z: [eng({ firstOut: true })] }, eItem), undefined, 'a tag the item does not bind');
  // with no alarm priority the mark alone asks for the signature chunk; with one it rides on the alarm
  assert.equal(
    signature(
      evalItem({ id: 'q', type: 'symbol', bind: { running: { tag: 'R' } } }, eTags, { R: [eng({ firstOut: true })] }),
    ),
    'marks',
  );
  assert.equal(signature(evalItem(eItem, eTags, { A: [eng({ firstOut: true })] })), 'alarm');
});

test('S5 level: the highest level of the non-shelved engine alarms; none without one', async () => {
  const { engineOf } = await load();
  const lv = (a) => engineOf(a, eItem)?.level;
  assert.equal(lv({ A: [eng({ level: 2 }), eng({ id: 'y', level: 3, shelved: shelf }), eng({ id: 'z' })] }), 2);
  assert.equal(lv({ A: [eng({ level: 2 })], R: [eng({ id: 'y', level: 4 })] }), 4);
  assert.equal(lv({ A: [eng()] }), undefined);
  assert.equal(lv({ A: [eng({ level: 3, shelved: shelf })] }), undefined, 'a shelved item has no level');
});

test('no Source (no state.alarms): nothing changes', async () => {
  const { engineOf, evalItem, signature } = await load();
  for (const a of [undefined, null, {}, { A: [] }]) assert.equal(engineOf(a, eItem), undefined);
  assert.equal(engineOf({ A: [eng({ firstOut: true })] }, { id: 'q', type: 'symbol' }), undefined, 'no bindings');
  const none = evalItem(eItem, eTags);
  for (const a of [undefined, {}]) assert.deepEqual(evalItem(eItem, eTags, a), none);
  assert.deepEqual([none.engine, none.pri, none.blink, signature(none)], [undefined, 2, true, 'alarm']);
  assert.equal(signature(evalItem({ id: 'q', type: 'symbol' }, tags({}))), undefined);
});

test('the signature chunk and faceplate read the engine state', () => {
  const fs = require('node:fs');
  const read = (f) => fs.readFileSync(require.resolve(`../ui/src/widgets/${f}`), 'utf8');
  assert.match(read('Synoptic.svelte'), /evalItem\(it, tags, w\.state\?\.alarms\)/);
  assert.match(read('SynopticFaceplate.svelte'), /engineOf\(/);
});
