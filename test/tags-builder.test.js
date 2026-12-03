'use strict';
// #158 T4: the builder's Tags panel. Pure parts: which widget a tag becomes, its label, how a live value reads,
// and the editor bridge (`tags` message, BRIDGE bump) the panel gets its data through.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const load = () => import('../ui/src/lib/tags.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('a tag becomes the widget that suits its type: boolean → Status, number → Stat (Value), the rest → Text', async () => {
  const { widgetFor } = await load();
  const { CATALOG } = await import('../ui/src/lib/catalog.js');
  assert.equal(widgetFor('boolean'), 'status');
  assert.equal(widgetFor('number'), 'stat');
  for (const t of ['string', 'object', 'array', 'null', 'undefined', '', undefined])
    assert.equal(widgetFor(t), 'text', String(t));
  for (const t of ['status', 'stat', 'text']) assert.ok(CATALOG[t], `${t} is a catalog type`);
  assert.equal(CATALOG.status.props.style, 'led', 'the Status default is the LED');
});

test('the new widget is bound to the tag and labelled with its key', async () => {
  const { tagProps, tagLabel } = await load();
  assert.deepEqual(tagProps('PLC1/P101_Run'), { label: 'P101_Run', tag: 'PLC1/P101_Run' });
  assert.equal(tagLabel('PLC1/a/b'), 'a/b', 'the key may hold slashes (an MQTT topic): only the node name is cut');
  assert.equal(tagLabel('Lonely'), 'Lonely');
  assert.equal(tagLabel('PLC1/'), 'PLC1/', 'an empty key falls back to the whole name');
});

test('live values read short: booleans, numbers, text, null and objects', async () => {
  const { showValue } = await load();
  assert.equal(showValue(true), 'true');
  assert.equal(showValue(false), 'false');
  assert.equal(showValue(62.3), '62.3');
  assert.equal(showValue(0), '0');
  assert.equal(showValue('auto'), 'auto');
  assert.equal(showValue(null), 'null');
  assert.equal(showValue(undefined), '—', 'a known tag without a value yet');
  assert.equal(showValue({ a: 1 }), '{"a":1}');
  assert.equal(showValue([1, 2]), '[1,2]');
  const long = showValue({ text: 'x'.repeat(200) });
  assert.ok(long.length <= 41 && long.endsWith('…'), 'long values are cut');
});

// no value to bind: a frame, a toast, a button (it ignores msg.payload, #158 S17)
const NO_TAG = ['button', 'notification', 'section'];

test('the Tag field of the inspector: every widget with a `tag` in its node (not button, section, notification), a picker over free text', async () => {
  const { FIELDS, CATALOG } = await import('../ui/src/lib/catalog.js');
  for (const type of Object.keys(CATALOG)) {
    const f = FIELDS[type].find((x) => x.key === 'tag');
    if (NO_TAG.includes(type)) assert.equal(f, undefined, `${type}: no tag`);
    else assert.deepEqual([f?.type, f?.config, f?.group], ['tag', true, 'Behaviour'], `${type}: tag picker`);
  }
});

test('the bridge answers `tags` for a builder pinned to a dashboard, and BRIDGE moved with it', () => {
  const html = read('nodes/tessera.html');
  const builder = read('ui/src/lib/layout.svelte.js');
  assert.match(html, /const BRIDGE = 30;/);
  assert.match(builder, /export const BRIDGE = 30;/);
  assert.match(html, /m\.type === 'tags'/);
  assert.match(html, /function tagsMessageOk\(m\)/);
  assert.match(html, /tessera\/tags\?value=1&q=/);
  assert.match(builder, /m\.type === 'tags'/);
});

test('the tags branch is behind the media gate, in order, and caps q', () => {
  const html = read('nodes/tessera.html');
  assert.match(
    html,
    /m\.type === 'tags'\) \{[\s\S]*?mediaGateOk\(m, e\.source, windowApps\)[\s\S]*?tagsMessageOk\(m\)[\s\S]*?tagsCall\(m\)/,
  );
  assert.match(html, /function tagsMessageOk\(m\)\s*\{\s*return typeof m\.q === 'string' && m\.q\.length <= 200;/);
});
