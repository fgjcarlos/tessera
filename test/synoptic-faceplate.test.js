'use strict';
// S4 (synoptic-style): what a click on a symbol does (`click`: auto | faceplate | command | none) and the faceplate model
// built from an item and its tags. Pure functions: the viewer only draws what they return.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const engine = () => import('../ui/src/lib/synoptic.js');
const schema = () => import('../ui/src/lib/synoptic-schema.js');
const fp = () => import('../ui/src/lib/synoptic-faceplate.js');

const sym = (o = {}) => ({ id: 'p101', type: 'symbol', sym: 'core/pump', x: 0, y: 0, w: 80, h: 90, ...o });
const cmd = { action: 'toggle', tag: 'PLC/Run' };
const bind = { running: { tag: 'PLC/Run' } };

test('auto: bound tags open the faceplate (a command is inside it), a symbol with only a command sends it, anything else nothing', async () => {
  const { clickOf } = await engine();
  assert.equal(clickOf(sym({ cmd })), 'command');
  assert.equal(clickOf(sym({ cmd, bind })), 'faceplate'); // the pump: its values, trend and Start/Stop, no accidental start
  assert.equal(clickOf(sym({ click: 'auto', cmd, bind })), 'faceplate');
  assert.equal(clickOf(sym({ bind })), 'faceplate');
  assert.equal(clickOf(sym()), 'none');
  assert.equal(clickOf(sym({ click: 'auto', bind })), 'faceplate');
  assert.equal(clickOf({ id: 'b', type: 'command', x: 0, y: 0, cmd: { action: 'set', value: 1 } }), 'command');
  assert.equal(clickOf({ id: 'v', type: 'value', x: 0, y: 0, bind: { value: { tag: 'A' } } }), 'none'); // not a symbol
  assert.equal(
    clickOf({
      id: 'l',
      type: 'pipe',
      pts: [
        [0, 0],
        [1, 1],
      ],
      bind: { flow: { tag: 'A' } },
    }),
    'none',
  );
});

test('explicit values win; command without a command and an unknown value fall back safely', async () => {
  const { clickOf } = await engine();
  assert.equal(clickOf(sym({ click: 'faceplate', cmd, bind })), 'faceplate');
  assert.equal(clickOf(sym({ click: 'faceplate' })), 'faceplate'); // the author asked for it
  assert.equal(clickOf(sym({ click: 'command', cmd, bind })), 'command');
  assert.equal(clickOf(sym({ click: 'command', bind })), 'none'); // nothing to send
  assert.equal(clickOf(sym({ click: 'none', cmd, bind })), 'none');
  assert.equal(clickOf(sym({ click: 'bogus', bind })), 'faceplate'); // as auto
});

test('schema: click is kept when it is not the default, "auto" is the default and is not stored', async () => {
  const { cleanDiagram } = await schema();
  for (const click of ['faceplate', 'command', 'none']) {
    const r = cleanDiagram({ v: 1, items: [sym({ click, cmd })] });
    assert.equal(r.error, undefined);
    assert.equal(r.diagram.items[0].click, click);
  }
  const auto = cleanDiagram({ v: 1, items: [sym({ click: 'auto' })] });
  assert.equal('click' in auto.diagram.items[0], false);
  assert.equal('click' in cleanDiagram({ v: 1, items: [sym()] }).diagram.items[0], false);
});

test('schema: a bad click is rejected whole, with the reason', async () => {
  const { cleanDiagram } = await schema();
  assert.equal(
    cleanDiagram({ v: 1, items: [sym({ click: 'bogus' })] }).error,
    'item p101: click must be one of auto, faceplate, command, none',
  );
  assert.equal(
    cleanDiagram({ v: 1, items: [sym({ click: ['page'] })] }).error,
    'item p101: click must be one of auto, faceplate, command, none',
  ); // a link is `{ page }` (S5), not a list
  assert.match(
    cleanDiagram({ v: 1, items: [{ id: 't', type: 'text', x: 0, y: 0, text: 'a', click: 'faceplate' }] }).error,
    /^item t: click is only for symbols$/,
  );
});

const tags = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'object' ? v : { v }]));
const pump = sym({
  cmd,
  click: 'faceplate',
  bind: {
    running: { tag: 'PLC/Run' },
    value: { tag: 'PLC/Flow', k: 2, off: 1, span: [0, 100], fmt: { dec: 1, unit: 'm³/h' } },
    alarm: { tag: 'PLC/Alarm', rules: [{ op: 'eq', v: 1, set: { color: 'alarm-2' } }] },
  },
});

test('model: title, state, one row per binding with its unit and format, and the trend of the main value', async () => {
  const { faceplateOf } = await fp();
  const hist = {
    'PLC/Flow': [
      [1000, 10],
      [2000, 20],
    ],
  };
  const m = faceplateOf(pump, tags({ 'PLC/Run': true, 'PLC/Flow': 20, 'PLC/Alarm': 0 }), hist);
  assert.equal(m.title, 'pump p101');
  assert.equal(m.state.text, 'Running');
  assert.deepEqual(
    m.rows.map((r) => [r.label, r.tag, r.text]),
    [
      ['running', 'PLC/Run', 'On'],
      ['value', 'PLC/Flow', '41.0 m³/h'], // 20 × 2 + 1, one decimal
      ['alarm', 'PLC/Alarm', '0.0'],
    ],
  );
  assert.equal(m.trend.prop, 'value');
  assert.deepEqual(m.trend.def, { min: 0, max: 100, dec: 1, unit: 'm³/h' });
  assert.deepEqual(m.trend.samples, [
    [1000, 21],
    [2000, 41],
  ]); // scaled as the value is
});

test('model: state words follow the evaluation: stopped, alarm priority, fault, stale, no data', async () => {
  const { faceplateOf } = await fp();
  const at = (t, item = pump) => faceplateOf(item, tags(t), {}).state;
  assert.equal(at({ 'PLC/Run': false, 'PLC/Flow': 1, 'PLC/Alarm': 0 }).text, 'Stopped');
  const alarm = at({ 'PLC/Run': true, 'PLC/Flow': 1, 'PLC/Alarm': 1 });
  assert.deepEqual([alarm.text, alarm.pri], ['Alarm P2', 2]);
  const faulty = sym({ bind: { fault: { tag: 'F' } } });
  assert.equal(at({ F: true }, faulty).text, 'Fault');
  assert.equal(at({ 'PLC/Run': { v: true, q: 'stale' }, 'PLC/Flow': 1, 'PLC/Alarm': 0 }).text, 'Stale');
  assert.equal(at({ 'PLC/Run': { v: true, q: 'bad' } }).text, 'No data');
  assert.equal(at({ F: false }, faulty).text, 'Normal');
});

test('model: no numeric binding means no trend; a missing history is an empty one', async () => {
  const { faceplateOf } = await fp();
  assert.equal(faceplateOf(sym({ bind }), tags({ 'PLC/Run': true }), {}).trend, null);
  const m = faceplateOf(pump, tags({ 'PLC/Flow': 5 }), {});
  assert.deepEqual(m.trend.samples, []);
  // without a `value`, the first numeric binding is the main one
  const lvl = sym({ bind: { running: { tag: 'R' }, level: { tag: 'L', span: [0, 10] } } });
  assert.equal(faceplateOf(lvl, tags({ R: true, L: 5 }), {}).trend.prop, 'level');
});

test('commands: a toggle is Start and Stop (the one that does nothing is disabled); other actions are one button', async () => {
  const { faceplateOf } = await fp();
  const of = (c, t = {}, b = bind) => faceplateOf(sym({ cmd: c, bind: b }), tags(t), {}).commands;
  assert.deepEqual(of(cmd, { 'PLC/Run': true }), [
    { label: 'Start', disabled: true },
    { label: 'Stop', disabled: false },
  ]);
  assert.deepEqual(of(cmd, { 'PLC/Run': false }), [
    { label: 'Start', disabled: false },
    { label: 'Stop', disabled: true },
  ]);
  assert.deepEqual(of(cmd, {}), [
    { label: 'Start', disabled: false }, // state unknown: both
    { label: 'Stop', disabled: false },
  ]);
  // no `running` binding: the command's own tag says it
  assert.equal(of(cmd, { 'PLC/Run': true }, {})[0].disabled, true);
  assert.deepEqual(of({ action: 'set', value: true }), [{ label: 'Start', disabled: false }]);
  assert.deepEqual(of({ action: 'set', value: false }), [{ label: 'Stop', disabled: false }]);
  assert.deepEqual(of({ action: 'set', value: 42 }), [{ label: 'Send 42', disabled: false }]);
  assert.deepEqual(of({ action: 'set', ask: 'number', min: 0, max: 9 }), [
    { label: 'Send…', disabled: false, ask: { min: 0, max: 9 } },
  ]);
  assert.deepEqual(of({ action: 'pulse', value: true, ms: 500 }), [{ label: 'Pulse', disabled: false }]);
  assert.deepEqual(of({ action: 'goto', page: 'x' }), []); // navigation is not a faceplate command
  assert.deepEqual(faceplateOf(sym({ bind }), tags({}), {}).commands, []);
});
