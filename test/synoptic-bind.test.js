'use strict';
// #114 U6: the binding panel's logic (ui/src/builder/synoptic/bind.js): default bindings, tag + unit copy, rules (order,
// else, limit), the "matches now" rule and the range bar (both through the viewer's own engine), and the schema gate.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const load = () => import('../ui/src/builder/synoptic/bind.js');
const schema = () => import('../ui/src/lib/synoptic-schema.js');
const tank = (extra = {}) => ({ id: 't1', type: 'symbol', sym: 'core/tank', x: 0, y: 0, w: 80, h: 120, ...extra });
const levelRules = () => [
  { op: 'ge', v: 90, set: { color: 'alarm-1', blink: true } },
  { op: 'ge', v: 75, set: { color: 'alarm-3' } },
  { set: { color: 'normal' } },
];

test('what an item can bind: the manifest props plus manual/locked; the fixed one of pipe, value, text; nothing else', async () => {
  const { bindable } = await load();
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../ui/symbols/core/tank.json'), 'utf8'));
  assert.deepEqual(
    bindable(tank(), manifest).map((p) => [p.name, p.type]),
    [
      ['level', 'number'],
      ['value', 'text'],
      ['fault', 'boolean'],
      ['manual', 'boolean'],
      ['locked', 'boolean'],
    ],
  );
  const own = { props: [{ name: 'manual', type: 'boolean' }] };
  assert.equal(bindable(tank(), own).filter((p) => p.name === 'manual').length, 1, 'not listed twice');
  assert.deepEqual(bindable({ type: 'pipe' }), [{ name: 'flow', type: 'number' }], 'flow may be numeric (#113 speed)');
  assert.deepEqual(bindable({ type: 'value' }), [{ name: 'value', type: 'any' }], '#381: rules follow the tag type');
  assert.deepEqual(bindable({ type: 'text' }), [{ name: 'text', type: 'text' }]);
  assert.deepEqual(bindable({ type: 'command' }), []);
  assert.deepEqual(bindable({ type: 'image' }), []);
});

test('every property of every core symbol can be bound as the panel would, and the result passes the schema', async () => {
  const { bindable, setTag, itemError } = await load();
  const dir = path.join(__dirname, '../ui/symbols/core');
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const item = tank({ sym: `core/${manifest.id}` });
    for (const p of bindable(item, manifest)) setTag(item, p.name, p.type, 'PLC1/X');
    assert.equal(itemError(item), '', f);
  }
});

test('default binding by property type, and setTag creates it, copies the unit only into an empty fmt.unit', async () => {
  const { defaultBinding, setTag, unitOf } = await load();
  assert.deepEqual(defaultBinding('boolean', 'a'), { tag: 'a' });
  assert.deepEqual(defaultBinding('text', 'a'), { tag: 'a' });
  assert.deepEqual(defaultBinding('number', 'a'), { tag: 'a', span: [0, 100] });
  const it = tank();
  setTag(it, 'level', 'number', 'PLC1/L', '%');
  assert.deepEqual(it.bind.level, { tag: 'PLC1/L', span: [0, 100], fmt: { unit: '%' } });
  it.bind.level.rules = levelRules();
  setTag(it, 'level', 'number', 'PLC1/L2', 'bar');
  assert.equal(it.bind.level.tag, 'PLC1/L2');
  assert.equal(it.bind.level.fmt.unit, '%', 'a unit already there is kept');
  assert.equal(it.bind.level.rules.length, 3, 're-binding keeps the rules');
  setTag(it, 'fault', 'boolean', 'PLC1/F');
  assert.deepEqual(it.bind.fault, { tag: 'PLC1/F' }, 'no unit, no fmt');
  const tags = [{ name: 'a', meta: { unit: '°C' } }, { name: 'b' }];
  assert.equal(unitOf(tags, 'a'), '°C');
  assert.equal(unitOf(tags, 'b'), '');
  assert.equal(unitOf(tags, 'zz'), '');
  assert.equal(unitOf(undefined, 'a'), '');
});

test('removeBinding drops the property and an empty bind; scale, span and format keep the stored shape small', async () => {
  const { removeBinding, setScale, setSpan, setFmt } = await load();
  const it = tank({ bind: { level: { tag: 'a' }, fault: { tag: 'b' } } });
  removeBinding(it, 'level');
  assert.deepEqual(Object.keys(it.bind), ['fault']);
  removeBinding(it, 'fault');
  assert.equal('bind' in it, false);
  const b = { tag: 'a' };
  setScale(b, 'k', 0.1);
  setScale(b, 'off', -5);
  assert.deepEqual([b.k, b.off], [0.1, -5]);
  setScale(b, 'k', 1);
  setScale(b, 'off', 0);
  assert.deepEqual(b, { tag: 'a' }, 'the defaults are not stored');
  setSpan(b, 1, 50);
  assert.deepEqual(b.span, [0, 50]);
  setSpan(b, 0, -10);
  assert.deepEqual(b.span, [-10, 50]);
  setFmt(b, 'dec', 2);
  setFmt(b, 'unit', 'bar');
  assert.deepEqual(b.fmt, { dec: 2, unit: 'bar' });
  setFmt(b, 'dec', '');
  setFmt(b, 'unit', '');
  assert.equal('fmt' in b, false, 'an empty fmt is dropped');
});

test('rules: add goes before the else, one else at most and last, remove, move; the limit refuses', async () => {
  const { addRule, addElse, removeRule, moveRule } = await load();
  const { LIMITS } = await schema();
  const b = { tag: 'a', span: [0, 200] };
  assert.equal(addElse(b), true);
  assert.equal(addElse(b), false, 'one else');
  assert.equal(addRule(b, 'number'), true);
  assert.deepEqual(b.rules[0], { op: 'ge', v: 100, set: { color: 'warn' } }, 'half the span');
  assert.equal(b.rules.at(-1).op, undefined, 'the else stays last');
  addRule(b, 'number');
  assert.equal(b.rules.length, 3);
  assert.equal(moveRule(b, 1, 1), false, 'nothing passes the else');
  assert.equal(moveRule(b, 2, -1), false, 'the else does not move');
  assert.equal(moveRule(b, 0, -1), false, 'not above the first');
  b.rules[1].v = 150;
  assert.equal(moveRule(b, 1, -1), true);
  assert.deepEqual(
    b.rules.map((r) => r.v),
    [150, 100, undefined],
  );
  removeRule(b, 0);
  removeRule(b, 0);
  removeRule(b, 0);
  assert.equal('rules' in b, false);
  const full = { tag: 'a' };
  while (addRule(full, 'boolean'));
  assert.equal(full.rules.length, LIMITS.rules);
  assert.equal(addElse(full), false, 'else is refused at the limit too');
});

// #390: a binding without a span (Value block, imported-SVG fill/stroke) starts from the value it shows now, else 0
test('a number rule without a span starts at the current value (else 0); with a span, at its middle', async () => {
  const { defaultRule, addRule } = await load();
  const warn = (v) => ({ op: 'ge', v, set: { color: 'warn' } });
  assert.deepEqual(defaultRule('number', {}, 42.5), warn(42.5));
  assert.deepEqual(defaultRule('number', {}, 1 / 3), warn(0.333333)); // rounded like the span's middle
  assert.deepEqual(defaultRule('number', {}, -7), warn(-7));
  for (const unknown of [undefined, null, NaN, Infinity, '12', true])
    assert.deepEqual(defaultRule('number', {}, unknown), warn(0));
  assert.deepEqual(defaultRule('number', { span: [0, 200] }, 42.5), warn(100), 'a span still wins');
  assert.deepEqual(defaultRule('boolean', {}, 42.5), { op: 'eq', v: true, set: { color: 'alarm' } });
  const b = { tag: 'level' };
  assert.equal(addRule(b, 'number', 17), true);
  assert.deepEqual(b.rules, [warn(17)]);
  assert.equal(addRule(b, 'number'), true);
  assert.deepEqual(b.rules[1], warn(0));
});

test('default rule by type, effects (a falsy value clears) and the rule value from its field', async () => {
  const { defaultRule, setEffect, ruleValue } = await load();
  assert.deepEqual(defaultRule('boolean', {}), { op: 'eq', v: true, set: { color: 'alarm' } });
  assert.deepEqual(defaultRule('number', { span: [0, 1] }), { op: 'ge', v: 0.5, set: { color: 'warn' } });
  assert.deepEqual(defaultRule('text', {}), { op: 'eq', v: '', set: { color: 'warn' } });
  const r = { op: 'ge', v: 1, set: {} };
  setEffect(r, 'color', 'alarm-2');
  setEffect(r, 'blink', true);
  setEffect(r, 'text', 'High {v}');
  assert.deepEqual(r.set, { color: 'alarm-2', blink: true, text: 'High {v}' });
  setEffect(r, 'blink', false);
  setEffect(r, 'text', '');
  setEffect(r, 'color', undefined);
  assert.deepEqual(r.set, {});
  assert.equal(ruleValue('boolean', 'true'), true);
  assert.equal(ruleValue('boolean', 'false'), false);
  assert.equal(ruleValue('number', '7.5'), 7.5);
  assert.ok(Number.isNaN(ruleValue('number', 'x')));
  assert.equal(ruleValue('text', 'run'), 'run');
});

test('matchNow: the rule that applies, found by the engine (scale, else, bad, stale)', async () => {
  const { matchNow } = await load();
  const b = { tag: 'L', span: [0, 100], rules: levelRules(), fmt: { dec: 0, unit: '%' } };
  assert.equal(matchNow(b, 95).index, 0);
  assert.equal(matchNow(b, 80).index, 1);
  assert.equal(matchNow(b, 10).index, 2, 'the else');
  assert.equal(matchNow(b, 75).index, 1, 'the threshold counts for ge');
  assert.equal(matchNow(b, 10).n, 0.1);
  assert.equal(matchNow(b, 10).text, '10%');
  assert.equal(matchNow({ ...b, rules: levelRules().slice(0, 2) }, 10).index, -1, 'no else, nothing matches');
  assert.equal(matchNow({ ...b, k: 0.1 }, 950).index, 0, 'rules see the scaled value');
  assert.equal(matchNow({ ...b, k: 0.1 }, 950).x, 95);
  assert.equal(matchNow(b, 95, 'stale').index, 0, 'stale keeps its rules');
  for (const raw of [undefined, null]) {
    const m = matchNow(b, raw);
    assert.deepEqual([m.bad, m.index, m.text], [true, -1, '—']);
  }
  assert.equal(matchNow(b, 95, 'bad').index, -1);
  const flag = { tag: 'R', rules: [{ op: 'eq', v: true, set: { color: 'ok' } }, { set: { color: 'muted' } }] };
  assert.equal(matchNow(flag, true).index, 0);
  assert.equal(matchNow(flag, false).index, 1);
  assert.equal(matchNow({ tag: 'R', rules: [{ op: 'eq', v: 'run', set: { color: 'ok' } }] }, 'run').index, 0);
});

test('rangeSegments: the span cut at the thresholds, each part with the rule that wins there', async () => {
  const { rangeSegments } = await load();
  const segs = rangeSegments({ tag: 'L', span: [0, 100], rules: levelRules() });
  assert.deepEqual(
    segs.map((s) => [s.from, s.to, s.rule, s.color, s.a, s.b]),
    [
      [0, 75, 2, 'normal', 0, 0.75],
      [75, 90, 1, 'alarm-3', 0.75, 0.9],
      [90, 100, 0, 'alarm-1', 0.9, 1],
    ],
  );
  // low-side thresholds and a rule shadowed by an earlier one (first match wins)
  const low = rangeSegments({
    tag: 'L',
    span: [0, 100],
    rules: [
      { op: 'le', v: 10, set: { color: 'alarm-2' } },
      { op: 'ge', v: 80, set: { color: 'warn' } },
      { op: 'ge', v: 95, set: { color: 'alarm-1' } },
    ],
  });
  assert.deepEqual(
    low.map((s) => [s.from, s.to, s.rule]),
    [
      [0, 10, 0],
      [10, 80, -1],
      [80, 100, 1],
    ],
    'the ≥95 rule never wins: it is shadowed by ≥80',
  );
  assert.equal(low[1].color, undefined, 'no rule, no colour');
  assert.deepEqual(
    rangeSegments({ tag: 'L' }).map((s) => [s.from, s.to, s.rule]),
    [[0, 1, -1]],
    'no rules: one plain part',
  );
  const out = rangeSegments({
    tag: 'L',
    span: [0, 100],
    rules: [
      { op: 'ge', v: 500, set: {} },
      { op: 'lt', v: -5, set: {} },
    ],
  });
  assert.equal(out.length, 1, 'thresholds outside the span add no part');
  assert.deepEqual(rangeSegments({ tag: 'L', span: [5, 5] }), []);
});

test('check: an edit the schema would reject is refused with its message; nothing is touched', async () => {
  const { check, setTag, setSpan, addRule, setEffect } = await load();
  const { LIMITS } = await schema();
  const it = tank({ bind: { level: { tag: 'a', span: [0, 100], rules: levelRules() } } });
  const before = JSON.stringify(it);
  assert.equal(
    check(it, (x) => setSpan(x.bind.level, 1, 50)),
    '',
    'a valid edit passes',
  );
  assert.match(
    check(it, (x) => setSpan(x.bind.level, 1, 0)),
    /span needs min below max/,
  );
  assert.match(
    check(it, (x) => setSpan(x.bind.level, 0, NaN)),
    /must be a number/,
  );
  assert.match(
    check(it, (x) => setTag(x, 'level', 'number', '  ')),
    /must not be empty/,
  );
  assert.match(
    check(it, (x) => (x.bind.level.rules[0].v = Infinity)),
    /must be a number/,
  );
  assert.match(
    check(it, (x) => setEffect(x.bind.level.rules[0], 'text', 'x'.repeat(LIMITS.text + 1))),
    /text too long/,
  );
  assert.match(
    check(it, (x) => {
      x.bind.level.rules = [];
      while (addRule(x.bind.level, 'number'));
      x.bind.level.rules.push({ set: {} });
    }),
    /too many rules/,
  );
  assert.match(
    check(it, (x) => {
      for (let i = 0; i <= LIMITS.bindings; i++) setTag(x, `p${i}`, 'boolean', 'a');
    }),
    /too many bindings/,
  );
  assert.equal(JSON.stringify(it), before, 'the item itself is never changed by a check');
  assert.equal(
    check({ id: 'BAD' }, (x) => (x.a = 1)),
    '',
    'an item broken for another reason is not blamed on the edit',
  );
});

test('the colours, operators and actions offered are the ones the schema accepts (and only those)', async () => {
  const { OPS, COLORS, ACTIONS, itemError } = await load();
  for (const c of COLORS)
    assert.equal(itemError(tank({ bind: { level: { tag: 'a', rules: [{ set: { color: c } }] } } })), '', c);
  assert.match(itemError(tank({ bind: { level: { tag: 'a', rules: [{ set: { color: 'pink' } }] } } })), /color/);
  for (const [op] of OPS)
    assert.equal(itemError(tank({ bind: { level: { tag: 'a', rules: [{ op, v: 1, set: {} }] } } })), '', op);
  assert.match(itemError(tank({ bind: { level: { tag: 'a', rules: [{ op: 'xx', v: 1, set: {} }] } } })), /op/);
  assert.equal(OPS.length, 6);
  const ok = {
    set: { action: 'set', value: 1 },
    toggle: { action: 'toggle', tag: 'a' },
    pulse: { action: 'pulse' },
    goto: { action: 'goto', page: 'p' },
  };
  for (const a of ACTIONS) assert.equal(itemError(tank({ cmd: ok[a] })), '', a);
  assert.equal(ACTIONS.length, 4);
});

test('command: switching action keeps what carries over, starts from the action defaults, and the schema gates it', async () => {
  const { cmdAction, cmdSet, cmdAsk, defaultCmd, guessTag, parseScalar, check, bindable } = await load();
  assert.deepEqual(defaultCmd('PLC1/R'), { action: 'toggle', tag: 'PLC1/R' });
  assert.deepEqual(defaultCmd(undefined), { action: 'pulse', value: true, ms: 500 });
  const it = {
    id: 'p1',
    type: 'symbol',
    sym: 'core/pump',
    x: 0,
    y: 0,
    w: 60,
    h: 60,
    bind: { fault: { tag: 'F' }, running: { tag: 'R' } },
  };
  const pump = {
    props: [
      { name: 'running', type: 'boolean' },
      { name: 'fault', type: 'boolean' },
    ],
  };
  assert.equal(guessTag(it, bindable(it, pump)), 'R', 'the first boolean in the manifest order');
  assert.equal(guessTag(tank(), bindable(tank(), pump)), undefined);

  const pulse = { action: 'pulse', value: true, ms: 800, tag: 'T', confirm: 'Sure?' };
  assert.deepEqual(cmdAction(pulse, 'set'), { action: 'set', tag: 'T', confirm: 'Sure?', value: true });
  assert.deepEqual(cmdAction(pulse, 'goto'), { action: 'goto', confirm: 'Sure?', page: '' }, 'goto has no tag');
  assert.deepEqual(cmdAction({ action: 'goto', page: 'main' }, 'toggle', 'G'), { action: 'toggle', tag: 'G' });
  assert.equal(cmdAction({ action: 'goto', page: 'main' }, 'toggle').tag, undefined, 'no guess, no tag');
  assert.deepEqual(cmdAction({ action: 'pulse' }, 'pulse'), { action: 'pulse', value: true, ms: 500 });
  assert.match(
    check(it, (x) => (x.cmd = cmdAction(undefined, 'goto'))),
    /page must not be empty/,
  );
  assert.match(
    check(it, (x) => (x.cmd = cmdAction(undefined, 'toggle'))),
    /tag is required for toggle/,
  );
  assert.equal(
    check(it, (x) => (x.cmd = cmdAction(undefined, 'toggle', 'R'))),
    '',
  );

  assert.deepEqual(cmdSet({ action: 'set', value: 1, tag: 'a' }, 'tag', ''), { action: 'set', value: 1 });
  assert.deepEqual(cmdSet({ action: 'set', value: 1 }, 'confirm', 'Go?'), { action: 'set', value: 1, confirm: 'Go?' });
  const ask = cmdAsk({ action: 'set', value: 5, tag: 'a' }, true);
  assert.deepEqual(ask, { action: 'set', tag: 'a', ask: 'number', min: 0, max: 100 });
  assert.equal(
    check(it, (x) => (x.cmd = ask)),
    '',
  );
  assert.match(
    check(it, (x) => (x.cmd = { ...ask, min: 50, max: 10 })),
    /min must not be above max/,
  );
  assert.deepEqual(cmdAsk(ask, false), { action: 'set', tag: 'a', value: true });
  assert.deepEqual(
    [parseScalar('true'), parseScalar('false'), parseScalar('12.5'), parseScalar('open'), parseScalar('')],
    [true, false, 12.5, 'open', ''],
  );
  assert.match(
    check(it, (x) => (x.cmd = { action: 'pulse', ms: 0 })),
    /ms must be a whole number/,
  );
});

test('pipe flow: a number gets span 0–100 (speed by span), a boolean tag still works, and rules follow the tag type', async () => {
  const { bindable, setTag, itemError, matchNow, ruleType, addRule } = await load();
  const pipe = {
    id: 'l1',
    type: 'pipe',
    pts: [
      [0, 0],
      [10, 0],
    ],
  };
  const [flow] = bindable(pipe);
  setTag(pipe, 'flow', flow.type, 'PLC1/Flow', 'l/min');
  assert.deepEqual(pipe.bind.flow, { tag: 'PLC1/Flow', span: [0, 100], fmt: { unit: 'l/min' } });
  assert.equal(itemError(pipe), '');
  assert.equal(matchNow(pipe.bind.flow, 50).n, 0.5, 'dots speed follows the span');
  assert.equal(matchNow({ tag: 'R' }, true).n, undefined, 'a boolean is just on/off');
  const tags = [
    { name: 'R', type: 'boolean' },
    { name: 'F', type: 'number' },
  ];
  assert.equal(ruleType('number', tags, { tag: 'R' }), 'boolean', 'a boolean tag on a numeric property: boolean rules');
  assert.equal(ruleType('number', tags, { tag: 'F' }), 'number');
  assert.equal(ruleType('number', tags, { tag: 'Z' }), 'number', 'unknown tag: the property type');
  assert.equal(
    ruleType('number', tags, { tag: 'F' }, { op: 'eq', v: true }),
    'boolean',
    'a rule already comparing a boolean',
  );
  assert.equal(ruleType('text', tags, { tag: 'R' }), 'text');
  const b = { tag: 'R' };
  addRule(b, ruleType('number', tags, b));
  assert.deepEqual(b.rules[0], { op: 'eq', v: true, set: { color: 'alarm' } });
});

test('acceptsCmd: symbols and command items only (the schema refuses cmd on the rest)', async () => {
  const { acceptsCmd } = await load();
  assert.deepEqual(
    ['symbol', 'command', 'pipe', 'text', 'value', 'image'].map((t) => acceptsCmd({ type: t })),
    [true, true, false, false, false, false],
  );
});

test('the panel reuses TagPicker, spreads no attributes and uses no literal colours', () => {
  const src = fs.readFileSync(path.join(__dirname, '../ui/src/builder/synoptic/BindingPanel.svelte'), 'utf8');
  assert.equal(/\{\.\.\./.test(src), false, 'no spread attributes');
  assert.match(src, /TagPicker/);
  assert.equal(
    /#[0-9a-fA-F]{3,8}\b/.test(src.replace(/<script[\s\S]*?<\/script>/, '')),
    false,
    'colours from tokens only',
  );
});

// S4: the click action of a symbol, from the binding panel
test('click: the options, setting one stores it through the schema, Auto removes it, and the hint says what happens', async () => {
  const { CLICKS, setClick, clickHint, check } = await load();
  assert.deepEqual(
    CLICKS.map(([v]) => v),
    ['auto', 'faceplate', 'command', 'page', 'none'], // page: S5
  );
  const it = tank({ bind: { level: { tag: 'A' } } });
  setClick(it, 'faceplate');
  assert.equal(it.click, 'faceplate');
  setClick(it, 'auto');
  assert.equal('click' in it, false);
  assert.equal(
    check(it, (x) => setClick(x, 'command')),
    '',
  ); // accepted: nothing to send is the viewer's `none`, not an error

  assert.equal(clickHint(tank()), 'Auto: does nothing (no tags bound, no command)');
  assert.equal(clickHint(it), 'Auto: opens its faceplate (it has bound tags)');
  const toggle = { action: 'toggle', tag: 'A' };
  assert.equal(clickHint({ ...it, cmd: toggle }), 'Auto: opens its faceplate, with its command inside');
  assert.equal(clickHint(tank({ cmd: toggle })), 'Auto: sends its command (no bound tags)');
  assert.equal(clickHint({ ...it, click: 'faceplate' }), 'Opens its faceplate: values, a trend and the command');
  assert.equal(clickHint({ ...it, click: 'command' }), 'Command: there is no command yet, so a click does nothing');
  assert.equal(clickHint({ ...it, click: 'none' }), 'None: a click does nothing');
});

test('command roles (#478): the Roles field ↔ cmd.roles; empty clears, text with no name is nobody', async () => {
  const { parseRoles, rolesText, cmdSet, check } = await load();
  assert.deepEqual(parseRoles(' operator , admin,'), ['operator', 'admin']);
  assert.equal(parseRoles(''), undefined);
  assert.equal(parseRoles('   '), undefined);
  assert.deepEqual(parseRoles(', ,'), ['']);
  assert.equal(rolesText(['operator', 'admin']), 'operator, admin');
  assert.equal(rolesText(undefined), '');
  assert.equal(rolesText([]), '');
  assert.equal(rolesText('operator, admin'), 'operator, admin', 'text of a diagram written by hand');
  assert.deepEqual(parseRoles(rolesText([''])), [''], 'nobody survives a round trip through the field');
  const cmd = { action: 'toggle', tag: 'T' };
  assert.deepEqual(cmdSet(cmd, 'roles', parseRoles('admin')), { ...cmd, roles: ['admin'] });
  assert.deepEqual(cmdSet({ ...cmd, roles: ['admin'] }, 'roles', parseRoles('')), cmd);
  assert.equal(
    check(tank(), (x) => (x.cmd = { ...cmd, roles: parseRoles(', ,') })),
    '',
  );
});

// ---- #479 S6, D15: the State tag and the Tolerance of a command
test('#479: cmd.stateTag and cmd.tolerance go with set and toggle; pulse and goto drop them', async () => {
  const { cmdAction } = await load();
  const extra = { stateTag: '~/Run', tolerance: 0.5 };
  const set = { action: 'set', tag: 'Sp', value: 40, ...extra };
  assert.deepEqual(cmdAction(set, 'set'), set);
  assert.deepEqual(
    cmdAction(set, 'toggle'),
    { action: 'toggle', tag: 'Sp', stateTag: '~/Run' },
    'no number, no tolerance',
  );
  for (const action of ['pulse', 'goto']) {
    const out = cmdAction(set, action);
    assert.ok(!('stateTag' in out) && !('tolerance' in out), action);
  }
});

test('#479: Tolerance is there only while the command sends a number', async () => {
  const { sendsNumber, fitCmd, cmdAsk, cmdSet } = await load();
  const fixed = { action: 'set', value: 40, stateTag: 'S', tolerance: 1 };
  assert.ok(sendsNumber(fixed));
  assert.ok(sendsNumber({ action: 'set', ask: 'number', min: 0, max: 10 }));
  for (const cmd of [{ action: 'set', value: true }, { action: 'set', value: 'auto' }, { action: 'toggle' }, null])
    assert.ok(!sendsNumber(cmd), JSON.stringify(cmd));
  assert.deepEqual(fitCmd(fixed), fixed);
  assert.deepEqual(fitCmd(cmdSet(fixed, 'value', 'auto')), { action: 'set', value: 'auto', stateTag: 'S' });
  assert.deepEqual(fitCmd(cmdAsk(fixed, true)), {
    action: 'set',
    ask: 'number',
    min: 0,
    max: 100,
    stateTag: 'S',
    tolerance: 1,
  });
  assert.deepEqual(fitCmd({ action: 'pulse', value: 1, ms: 5, stateTag: 'S', tolerance: 1 }), {
    action: 'pulse',
    value: 1,
    ms: 5,
  });
  assert.deepEqual(cmdSet(fixed, 'tolerance', undefined), { action: 'set', value: 40, stateTag: 'S' });
});

test('#479: the panel has a State tag picker and a Tolerance field, and the schema takes what they write', async () => {
  const { check, cmdSet } = await load();
  const src = fs.readFileSync(path.join(__dirname, '../ui/src/builder/synoptic/BindingPanel.svelte'), 'utf8');
  assert.match(src, /label=\{t\('State tag'\)\}/);
  assert.match(src, /scope="\{item\.id\}:state"/);
  assert.match(src, /id="cmd-tolerance"/);
  const cmd = { action: 'set', value: 40 };
  const it = tank({ cmd });
  assert.equal(
    check(it, (x) => (x.cmd = cmdSet(cmdSet(cmd, 'stateTag', '~/Sp'), 'tolerance', 0.5))),
    '',
  );
  assert.match(
    check(it, (x) => (x.cmd = cmdSet(cmd, 'tolerance', -1))),
    /tolerance/,
  );
});
