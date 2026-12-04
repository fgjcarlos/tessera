'use strict';
// #114 U8: dropping a tag on the synoptic editor (ui/src/builder/synoptic/tag-drop.js): which properties of an item a tag
// binds by its type and unit (the `%` rule: level AND value), the item a tag makes on empty canvas, and the usage of each
// tag in the draft. Every diagram these produce passes the shared schema.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const load = () => import('../ui/src/builder/synoptic/tag-drop.js');
const schema = () => import('../ui/src/lib/synoptic-schema.js');
const manifest = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, `../ui/symbols/core/${name}.json`), 'utf8'));
const sym = (name, extra = {}) => ({
  id: name,
  type: 'symbol',
  sym: `core/${name}`,
  x: 0,
  y: 0,
  w: 80,
  h: 100,
  ...extra,
});
const tag = (name, type, unit) => ({ name, type, ...(unit ? { meta: { unit } } : {}) });
const pipe = (extra = {}) => ({
  id: 'p',
  type: 'pipe',
  pts: [
    [0, 0],
    [10, 0],
  ],
  ...extra,
});
const clean = async (items) => (await schema()).cleanDiagram({ v: 1, items });

// what `plan` says for an item (a core symbol by name, else as given) and a tag: { bind: [names], ask: [names] }
async function planFor(item, t) {
  const { plan } = await load();
  const r = plan(item, item.type === 'symbol' ? manifest(item.id) : undefined, t);
  return { bind: r.bind.map((p) => p.name), ask: r.ask.map((p) => p.name) };
}

test('a `%` number tag on a tank binds level AND value; a symbol that declares only one gets that one', async () => {
  const pct = tag('PLC1/Tank1_Level', 'number', '%');
  assert.deepEqual(await planFor(sym('tank'), pct), { bind: ['level', 'value'], ask: [] });
  assert.deepEqual(await planFor(sym('silo'), pct), { bind: ['level', 'value'], ask: [] });
  assert.deepEqual(await planFor(sym('valve'), pct), { bind: ['level'], ask: [] }, 'a valve has no value text');
  assert.deepEqual(await planFor(sym('vertical-bar'), pct), { bind: ['level', 'value'], ask: [] });
});

test('another unit goes to the value text; no unit on a symbol with level and value asks; one numeric prop binds', async () => {
  assert.deepEqual(await planFor(sym('tank'), tag('T1', 'number', '°C')), { bind: ['value'], ask: [] });
  assert.deepEqual(await planFor(sym('sensor'), tag('T1', 'number')), { bind: ['value'], ask: [] });
  assert.deepEqual(await planFor(sym('tank'), tag('Flow', 'number')), { bind: [], ask: ['level', 'value'] });
  assert.deepEqual(await planFor(sym('cylinder'), tag('Pos', 'number', 'mm')), { bind: ['level'], ask: [] });
  assert.deepEqual(await planFor(sym('pump'), tag('Speed', 'number', 'rpm')), { bind: [], ask: [] }, 'nothing fits');
  assert.deepEqual(
    await planFor(sym('tank'), tag('Unknown')),
    { bind: [], ask: ['level', 'value'] },
    'type not known yet',
  );
});

test('a boolean tag takes the first of running · open · on · active the symbol declares; a fault-like name goes to fault', async () => {
  const b = (n) => tag(n, 'boolean');
  assert.deepEqual(await planFor(sym('pump'), b('PLC1/P101_Run')), { bind: ['running'], ask: [] });
  assert.deepEqual(await planFor(sym('valve'), b('PLC1/V1_Open')), { bind: ['open'], ask: [] });
  assert.deepEqual(await planFor(sym('led'), b('PLC1/Lamp')), { bind: ['on'], ask: [] });
  assert.deepEqual(await planFor(sym('alarm'), b('PLC1/Hi')), { bind: ['active'], ask: [] });
  assert.deepEqual(await planFor(sym('pump'), b('PLC1/P101_Fault')), { bind: ['fault'], ask: [] });
  assert.deepEqual(await planFor(sym('pump'), b('PLC1/P101_TRIP')), { bind: ['fault'], ask: [] });
  assert.deepEqual(await planFor(sym('tank'), b('PLC1/Tank_Fault')), { bind: ['fault'], ask: [] });
  assert.deepEqual(await planFor(sym('stack-light'), b('PLC1/Beacon')), { bind: [], ask: ['red', 'amber', 'green'] });
  assert.deepEqual(await planFor(sym('tank'), b('PLC1/Enable')), { bind: [], ask: ['level', 'value', 'fault'] });
});

test('a text tag goes to value; any tag goes to a pipe flow, a value item value and a text item text; nothing to a command or an image', async () => {
  assert.deepEqual(await planFor(sym('sensor'), tag('Mode', 'string')), { bind: ['value'], ask: [] });
  assert.deepEqual(await planFor(sym('pump'), tag('Mode', 'string')), { bind: [], ask: [] });
  assert.deepEqual(await planFor(sym('tank'), tag('Samples', 'array')), { bind: [], ask: [] });
  for (const t of [tag('A', 'boolean'), tag('B', 'number', '%'), tag('C', 'string')]) {
    assert.deepEqual(await planFor(pipe(), t), { bind: ['flow'], ask: [] });
    assert.deepEqual(await planFor({ id: 'v', type: 'value', x: 0, y: 0 }, t), { bind: ['value'], ask: [] });
    assert.deepEqual(await planFor({ id: 'x', type: 'text', x: 0, y: 0, text: 'a' }, t), { bind: ['text'], ask: [] });
    assert.deepEqual(await planFor({ id: 'c', type: 'command', x: 0, y: 0 }, t), { bind: [], ask: [] });
    const img = { id: 'i', type: 'image', x: 0, y: 0, w: 5, h: 5, src: 'media:a.png' };
    assert.deepEqual(await planFor(img, t), { bind: [], ask: [] });
  }
});

test('bindProps binds every prop, copies the unit, keeps the rules and span it already had, and passes the schema', async () => {
  const { plan, bindProps } = await load();
  const t = tag('PLC1/Tank1_Level', 'number', '%');
  const rules = [{ op: 'ge', v: 90, set: { color: 'alarm' } }];
  const item = sym('tank', { bind: { level: { tag: 'old', span: [0, 200], rules } } });
  bindProps(item, plan(item, manifest('tank'), t).bind, t);
  assert.deepEqual(item.bind.level, { tag: 'PLC1/Tank1_Level', span: [0, 200], rules, fmt: { unit: '%' } });
  assert.deepEqual(item.bind.value, { tag: 'PLC1/Tank1_Level', fmt: { unit: '%' } });
  assert.equal((await clean([item])).error, undefined);
  // another tag with its own unit replaces the unit (it described the old tag), keeping the decimals; no unit changes nothing
  const temp = tag('PLC1/Temp', 'number', '°C');
  item.bind.value.fmt.dec = 1;
  bindProps(item, [{ name: 'value', type: 'text' }], temp);
  assert.deepEqual(item.bind.value, { tag: 'PLC1/Temp', fmt: { unit: '°C', dec: 1 } });
  bindProps(item, [{ name: 'value', type: 'text' }], tag('PLC1/Raw', 'number'));
  assert.deepEqual(item.bind.value, { tag: 'PLC1/Raw', fmt: { unit: '°C', dec: 1 } });
  assert.equal((await clean([item])).error, undefined);
  // a number tag on a flow gets the usual span; a boolean one is just the tag, also on a numeric lamp
  const p = pipe();
  bindProps(p, plan(p, undefined, tag('Speed', 'number')).bind, tag('Speed', 'number'));
  assert.deepEqual(p.bind, { flow: { tag: 'Speed', span: [0, 100] } });
  const run = tag('Run', 'boolean');
  const q = pipe();
  bindProps(q, plan(q, undefined, run).bind, run);
  assert.deepEqual(q.bind, { flow: { tag: 'Run' } });
  const led = sym('led');
  bindProps(led, plan(led, manifest('led'), run).bind, run);
  assert.deepEqual(led.bind, { on: { tag: 'Run' } });
  assert.equal((await clean([p, { ...q, id: 'q' }, led])).error, undefined);
});

test('every core symbol with every kind of tag: what plan returns binds, and the diagram passes the schema', async () => {
  const { plan, bindProps } = await load();
  const tags = [tag('A', 'boolean'), tag('B', 'number', '%'), tag('C', 'number', 'bar'), tag('D', 'string'), tag('E')];
  for (const file of fs.readdirSync(path.join(__dirname, '../ui/symbols/core')).filter((f) => f.endsWith('.json'))) {
    const m = JSON.parse(fs.readFileSync(path.join(__dirname, `../ui/symbols/core/${file}`), 'utf8'));
    for (const t of tags) {
      const item = sym(m.id);
      const r = plan(item, m, t);
      bindProps(item, [...r.bind, ...r.ask.slice(0, 1)], t);
      assert.equal((await clean([item])).error, undefined, `${m.id} + ${t.name}`);
    }
  }
});

test('a tag on empty canvas makes a value item bound to it with its unit, on a free id, inside the canvas; it passes the schema', async () => {
  const { valueFromTag } = await load();
  const t = tag('PLC1/Tank1_Level', 'number', '%');
  const a = valueFromTag([], t, 120, 70, { w: 400, h: 240 });
  const bound = { value: { tag: 'PLC1/Tank1_Level', fmt: { unit: '%' } } };
  assert.deepEqual(a, { id: 'value', type: 'value', x: 120, y: 70, bind: bound });
  const b = valueFromTag([a], tag('Run', 'boolean'), 395, 239, { w: 400, h: 240 });
  assert.equal(b.id, 'value-2');
  assert.deepEqual([b.x, b.y], [330, 216], 'the 70 × 24 box stays in the canvas');
  assert.deepEqual(b.bind, { value: { tag: 'Run' } }, 'no unit, no fmt');
  const c = valueFromTag([], t, -5, -9, {});
  assert.deepEqual([c.x, c.y], [0, 0]);
  assert.equal((await clean([a, b, { ...c, id: 'c' }])).error, undefined);
});

test('usage: the items that bind or command each tag, once per item, in diagram order', async () => {
  const { usage } = await load();
  const items = [
    sym('tank', { id: 'tank', bind: { level: { tag: 'L' }, value: { tag: 'L' } } }),
    sym('pump', { id: 'pump', bind: { running: { tag: 'R' } }, cmd: { action: 'toggle', tag: 'R' } }),
    pipe({ id: 'p1', bind: { flow: { tag: 'R' } } }),
    { id: 'plain', type: 'text', x: 0, y: 0, text: 'x' },
    { id: 'btn', type: 'command', x: 0, y: 0, cmd: { action: 'pulse', tag: 'Go', value: true, ms: 500 } },
  ];
  assert.deepEqual(usage(items), { L: ['tank'], R: ['pump', 'p1'], Go: ['btn'] });
  assert.deepEqual(usage([]), {});
});

test('parseDrag reads the drag payload (name, type, unit); anything else is null', async () => {
  const { parseDrag, MIME } = await load();
  assert.equal(MIME, 'application/x-tessera-tag');
  const text = JSON.stringify({ name: 'A/B', type: 'number', meta: { unit: '%' }, value: 3 });
  assert.deepEqual(parseDrag(text), tag('A/B', 'number', '%'));
  assert.deepEqual(parseDrag('{"name":"X"}'), { name: 'X' });
  for (const bad of ['', 'x', '[]', 'null', '{}', '{"name":""}', '{"name":5}']) assert.equal(parseDrag(bad), null, bad);
});
