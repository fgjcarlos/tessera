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

// #324: no list here: the inspector has a Tag field exactly for the widgets whose editor defaults (nodes/*.html) have `tag`.
test('the Tag field of the inspector: every widget with a `tag` in its node (not button, section, notification), a picker over free text', async () => {
  const { buildCatalog } = await import('../ui/scripts/build-catalog.mjs');
  const { FIELDS, NO_TAG } = await import('../ui/src/lib/catalog.js');
  const { widgets } = await buildCatalog();
  for (const w of widgets) {
    const f = FIELDS[w.type].find((x) => x.key === 'tag');
    if (!('tag' in w.config)) assert.equal(f, undefined, `${w.type}: no tag in its node, no Tag field`);
    else assert.deepEqual([f?.type, f?.config, f?.group], ['tag', true, 'Behaviour'], `${w.type}: tag picker`);
  }
  // pinned: no value to bind (a frame, a toast, a sound, a button ignores msg.payload, #158 S17); a synoptic and an
  // equipment widget take their tags from the diagram and the prefix (#112)
  for (const t of ['button', 'section', 'notification']) assert.ok(NO_TAG.includes(t), t);
  assert.ok(widgets.filter((w) => 'tag' in w.config).length > 20, 'most widgets bind a tag');
});

test('the bridge answers `tags` for a builder pinned to a dashboard, and BRIDGE moved with it', () => {
  const html = read('nodes/tessera.html');
  const builder = read('ui/src/lib/layout.svelte.js');
  assert.match(html, /const BRIDGE = 50;/);
  assert.match(builder, /export const BRIDGE = 50;/);
  assert.match(html, /m\.type === 'tags'/);
  assert.match(html, /function tagsMessageOk\(m\)/);
  assert.match(html, /tessera\/tags\?value=1&q=/);
  assert.match(html, /'&offset=' \+ m\.offset \+ '&limit=50'/); // the picker's pages
  assert.match(builder, /m\.type === 'tags'/);
});

test('the tags branch is behind the media gate, in order, and caps q', () => {
  const html = read('nodes/tessera.html');
  assert.match(
    html,
    /m\.type === 'tags'\) \{[\s\S]*?mediaGateOk\(m, e\.source, windowApps\)[\s\S]*?tagsMessageOk\(m\)[\s\S]*?tagsCall\(m\)/,
  );
  assert.match(
    html,
    /function tagsMessageOk\(m\)[\s\S]*?Number\.isInteger\(m\.offset\) && m\.offset >= 0[\s\S]*?m\.q\.length <= 200 && paged/,
  );
});

const tag = (name) => ({ name, quality: 'good', type: 'number' });
const page = (names, total) => ({ total, tags: names.map(tag) });

test('the picker pages: the first answer replaces the list, the next one is appended, in order', async () => {
  const { addPage, hasMore, noTags } = await load();
  let p = addPage(noTags, 0, page(['a', 'b'], 5));
  assert.deepEqual(
    p.tags.map((t) => t.name),
    ['a', 'b'],
  );
  assert.deepEqual([p.next, p.total, hasMore(p)], [2, 5, true]);
  p = addPage(p, 2, page(['c', 'd', 'e'], 5));
  assert.deepEqual(
    p.tags.map((t) => t.name),
    ['a', 'b', 'c', 'd', 'e'],
  );
  assert.equal(hasMore(p), false, 'everything is loaded');
  p = addPage(p, 0, page(['x'], 1)); // a new filter starts again
  assert.deepEqual([p.tags.map((t) => t.name), p.next, p.total, hasMore(p)], [['x'], 1, 1, false]);
});

test('the picker ignores a page that is not the next one, and a tag that moved into an earlier page is not listed twice', async () => {
  const { addPage, hasMore, noTags } = await load();
  const first = addPage(noTags, 0, page(['a', 'b'], 6));
  assert.equal(addPage(first, 4, page(['e', 'f'], 6)), first, 'out of order: unchanged');
  assert.equal(addPage(first, 0 + 1, page(['b'], 6)), first, 'a repeated or misplaced offset: unchanged');
  const second = addPage(first, 2, page(['b', 'c'], 7)); // `b` came again: a tag was added before it meanwhile
  assert.deepEqual(
    second.tags.map((t) => t.name),
    ['a', 'b', 'c'],
  );
  assert.equal(second.next, 4, 'the next page is by what the server sent, not by what is shown');
  assert.equal(hasMore(second), true);
  assert.equal(hasMore(noTags), false, 'nothing yet, nothing more');
});

test('tagsMessageOk keeps q <= 200 and only takes an integer offset >= 0 (S16)', () => {
  const html = read('nodes/tessera.html');
  const fn = html.match(/function tagsMessageOk\(m\) \{[\s\S]*?\n {2}\}/)[0];
  const ok = new Function(`${fn}; return tagsMessageOk;`)();
  for (const m of [
    { q: '' },
    { q: 'a'.repeat(200) },
    { q: '', offset: 0 },
    { q: '', offset: 50 },
    { q: '', first: 'RAS1/T101/' },
  ])
    assert.equal(ok(m), true, JSON.stringify(m));
  for (const m of [
    {},
    { q: 5 },
    { q: null },
    { q: 'a'.repeat(201) },
    { q: 'a'.repeat(201), offset: 0 },
    { q: '', offset: -1 },
    { q: '', offset: 1.5 },
    { q: '', offset: '5' },
    { q: '', offset: NaN },
    { q: '', offset: null },
    { q: '', offset: [5] },
    { q: '', offset: true },
    { q: '', offset: 1e9 },
    { q: '', first: 5 },
    { q: '', first: 'a'.repeat(301) },
  ])
    assert.equal(ok(m), false, JSON.stringify(m));
});
