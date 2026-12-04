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
