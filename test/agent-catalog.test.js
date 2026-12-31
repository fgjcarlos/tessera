'use strict';
// catalog.json / llms-full.txt for AI agents and tools (#41).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const load = () => import('../ui/scripts/build-catalog.mjs');

test('catalog covers every node type registered in the editor, as JSON', async () => {
  const { buildCatalog } = await load();
  const c = JSON.parse(JSON.stringify(await buildCatalog())); // must survive JSON
  const pkg = JSON.parse(read('package.json'));
  assert.equal(c.schemaVersion, 1);
  assert.equal(c.tesseraVersion, pkg.version);
  const { editorHtml } = await load();
  const registered = [...editorHtml(pkg).matchAll(/registerType\('(tessera-[\w-]+)'/g)].map((m) => m[1]);
  const described = [
    'tessera-base',
    'tessera-page',
    c.tags.node,
    c.alarmRules.node,
    c.alarmFigures.node,
    c.history.node,
    c.schedule.node,
    c.screens.node,
    ...c.widgets.map((w) => w.node),
  ];
  for (const k of ['rules', 'topic', 'persist']) assert.ok(k in c.alarmRules.config, `alarmRules config ${k}`);
  for (const k of ['escalateP1', 'escalateP2', 'escalateP3', 'escalateP4'])
    assert.deepEqual(c.alarmRules.config[k], { default: '' }); // #294
  assert.deepEqual(Object.keys(c.alarmFigures.config), ['name', 'source', 'hours', 'keep']); // #464
  assert.match(c.alarmRules.escalation, /escalated/);
  assert.match(c.alarmRules.messages.output, /escalated/);
  assert.match(c.alarmRules.rules, /group/); // #293, additive: the rule row has a `group`
  assert.match(c.alarmRules.firstOut, /firstOut: true/);
  assert.match(c.alarmRules.messages.output, /firstOut: true/);
  assert.deepEqual(c.widgets.find((w) => w.type === 'alarms').config.source, { default: '' }); // #264
  assert.match(c.alarmRules.binding, /`source`/);
  for (const k of ['rows', 'retention', 'maxSize', 'store']) assert.ok(k in c.history.config, `history config ${k}`); // #266
  assert.deepEqual(c.history.config.store, { default: 'built-in' });
  assert.match(c.history.adapter, /registerHistoryStore/);
  assert.match(c.history.endpoint, /GET \/<path>\/history\?tag=.*from=.*to=.*points=/); // #267
  for (const w of ['404', '400', '500', 'no-store', '1000', '366']) assert.ok(c.history.endpoint.includes(w), w);
  assert.deepEqual([...described].sort(), [...new Set(registered)].sort());
  assert.equal(c.app.node, 'tessera-base');
  assert.equal(c.page.node, 'tessera-page');
});

test('widget fields and props map to config keys the editor defines', async () => {
  const { buildCatalog } = await load();
  const c = await buildCatalog();
  for (const w of c.widgets) {
    assert.ok(Object.keys(w.config).length, `${w.type}: editor defaults`);
    for (const f of w.fields)
      assert.ok(f.config in w.config, `${w.type}: field ${f.prop} → ${f.config} not in defaults`);
    for (const k of Object.keys(w.props)) {
      const ck = k === 'icon' ? 'uiIcon' : k === 'iconRight' ? 'uiIconRight' : k;
      assert.ok(ck in w.config, `${w.type}: default prop ${k} → ${ck} not in defaults`);
    }
    assert.ok(Array.isArray(w.style), `${w.type}: style list`);
    for (const k of w.style) {
      const ck = k === 'icon' ? 'uiIcon' : k === 'iconRight' ? 'uiIconRight' : k;
      assert.ok(ck in w.config, `${w.type}: style key ${k} → ${ck} not in defaults`);
      assert.ok(!['topic', 'payload', 'page', 'order', 'width', 'height', 'col', 'row', 'region'].includes(k), k);
    }
    assert.ok(Array.isArray(w.inline), `${w.type}: inline list`);
    for (const k of w.inline) assert.ok(k in w.config, `${w.type}: inline key ${k} not in defaults`);
    assert.ok(w.messages?.input, `${w.type}: messages.input`);
    assert.equal(w.outputs > 0, w.messages.output !== null, `${w.type}: messages.output matches outputs`);
    if (w.placement === 'grid') assert.equal(w.config.page.ref, 'tessera-page', `${w.type}: page ref`);
  }
  const icon = c.widgets.find((w) => w.type === 'stat').fields.find((f) => f.prop === 'icon');
  assert.equal(icon.config, 'uiIcon');
});

// no `tag` of their own: no value to bind (button, notification, section) or the tags come from the diagram (synoptic, #112)
const NO_TAG = ['audio', 'button', 'equipment', 'file-input', 'notification', 'section', 'synoptic'];

test('tag (#158): an optional config key of every grid widget, and the tessera-tags node is described', async () => {
  const { buildCatalog } = await load();
  const c = JSON.parse(JSON.stringify(await buildCatalog()));
  for (const w of c.widgets) {
    // no value to bind: a section only draws a frame, a notification is no grid widget, a button ignores msg.payload (S17)
    if (NO_TAG.includes(w.type)) assert.equal('tag' in w.config, false, `${w.type}: no tag`);
    else assert.deepEqual(w.config.tag, { default: '' }, `${w.type}: optional tag, empty by default`);
  }
  assert.deepEqual(
    c.widgets
      .filter((w) => !('tag' in w.config))
      .map((w) => w.type)
      .sort(),
    NO_TAG,
    'exactly these widgets have no tag',
  );
  assert.equal(
    c.widgets.find((w) => w.type === 'button').fields.some((f) => f.prop === 'tag'),
    false,
  );
  assert.deepEqual(c.grid.widgetConfig.tag, { default: '' });
  assert.equal(c.schemaVersion, 1, 'additive: no schema bump');
  assert.equal(c.tags.node, 'tessera-tags');
  assert.deepEqual(c.tags.config, {
    name: { default: '', required: true },
    staleTimeout: { default: 0 },
    deadband: { default: 0 },
    aliases: { default: [] },
    tagList: { default: [] },
  });
  assert.match(c.tags.aliases, /`aliases`/);
  assert.match(c.tags.knownTags, /`tagList`/);
  assert.match(c.tags.source, /`source`/);
  assert.match(c.tags.knownTags, /source/);
  assert.match(c.tags.binding, /`tag`/);
  assert.ok(c.nodeSets.sets.find((s) => s.core).types.includes('tessera-tags'));
  assert.ok(c.nodeSets.sets.find((s) => s.core).types.includes('tessera-screens'));
  assert.deepEqual(c.screens.config, { name: { default: '' }, topic: { default: '' } });
});

// #83: the config key `persist` is '' (inherit the dashboard default, `persistDefault` of tessera-base), 'yes' or
// 'no'. No `persist` for a notification: it has no state of its own, it shows messages and dismisses them.
const NO_PERSIST = ['audio', 'file-input', 'notification'];

test('persist (#83): a Keep last value option on every widget, off by default for inputs', async () => {
  const { buildCatalog } = await load();
  const c = JSON.parse(JSON.stringify(await buildCatalog()));
  assert.deepEqual(c.app.config.persistDefault, { default: true }, 'the dashboard default is on');
  for (const w of c.widgets) {
    if (NO_PERSIST.includes(w.type)) {
      assert.equal('persist' in w.config, false, `${w.type}: no persist`);
      assert.equal(
        w.fields.some((f) => f.prop === 'persist'),
        false,
        `${w.type}: no persist field`,
      );
      continue;
    }
    // a form, an input or a dropdown hold what the operator typed there, not a plant value
    assert.deepEqual(w.config.persist, { default: w.category === 'inputs' ? 'no' : '' }, `${w.type}: persist default`);
    const f = w.fields.find((f) => f.prop === 'persist');
    assert.deepEqual(
      [f.config, f.type, f.label, f.configOnly, f.options.map((o) => o.value)],
      ['persist', 'select', 'Keep last value after restart', true, ['', 'yes', 'no']],
      `${w.type}: persist field`,
    );
  }
});

test('synoptic (#112): in the hmi set, no `tag`, a diagram object in its config, messages for input and commands', async () => {
  const { buildCatalog } = await load();
  const c = JSON.parse(JSON.stringify(await buildCatalog()));
  const w = c.widgets.find((x) => x.type === 'synoptic');
  assert.equal(w.node, 'tessera-synoptic');
  assert.equal(w.category, 'hmi');
  assert.equal(w.set, 'tessera-hmi');
  assert.equal(w.outputs, 1);
  assert.deepEqual(w.config.diagram, { default: {} });
  assert.equal('tag' in w.config, false);
  assert.deepEqual(
    w.fields.map((f) => f.prop),
    ['label', 'topic', 'zoom', 'persist', 'waitFor', 'card', 'cardColor'],
  );
  assert.deepEqual(w.config.zoom, { default: false });
  assert.match(w.messages.input, /msg\.payload/);
  assert.match(w.messages.output, /\{ item, action, value \}.*set.*toggle.*pulse.*goto/s);
  assert.ok(c.categories.some((x) => x.id === 'hmi'));
  assert.deepEqual(
    c.nodeSets.sets.find((s) => s.name === 'tessera-hmi'),
    {
      name: 'tessera-hmi',
      core: false,
      types: ['tessera-synoptic', 'tessera-equipment'],
    },
  );
  assert.equal(c.schemaVersion, 1, 'additive: no schema bump');
});

test('equipment (S1): a config key `tags` (signal → tag, {} by default) and its inspector field are in the catalog', async () => {
  const { buildCatalog } = await load();
  const w = (await buildCatalog()).widgets.find((x) => x.type === 'equipment');
  assert.deepEqual(w.config.tags, { default: {} });
  assert.deepEqual(
    w.fields.find((f) => f.prop === 'tags'),
    { prop: 'tags', config: 'tags', label: 'Signal tags', type: 'signal-tags', group: 'Content', configOnly: true },
  );
  assert.match(w.messages.input, /config `tags`.*<prefix>\/<Signal>.*not bound/s);
  assert.match(w.messages.output, /command signal tag/);
});

test('equipment (S2): templates, `signals` and `symbol` are documented and the config keys are in the editor defaults', async () => {
  const { buildCatalog } = await load();
  const w = (await buildCatalog()).widgets.find((x) => x.type === 'equipment');
  assert.deepEqual([w.config.symbol, w.config.signals], [{ default: '' }, { default: [] }]);
  assert.match(
    w.messages.input,
    /valve.*compressor.*heat-exchanger.*conveyor.*agitator.*silo.*blower.*custom.*culture-tank.*feeder/s,
  );
  assert.match(w.messages.input, /signals.*key, label, unit, type.*role/s);
  assert.deepEqual(
    w.fields.find((f) => f.prop === 'kind').options.map((o) => o.value),
    [
      'tank',
      'pump',
      'motor',
      'valve',
      'compressor',
      'heat-exchanger',
      'conveyor',
      'agitator',
      'silo',
      'blower',
      'custom',
      'culture-tank',
      'feeder',
    ],
  );
  assert.deepEqual(
    w.fields.find((f) => f.prop === 'kind').options.map((o) => o.group),
    [...Array(11).fill('General'), 'Aquaculture', 'Aquaculture'],
    'the template choices carry their group',
  );
});

test('camera: the on/off button is a documented config key, default shown (#141)', async () => {
  const { buildCatalog } = await load();
  const cam = (await buildCatalog()).widgets.find((w) => w.type === 'camera');
  assert.equal(cam.props.showPower, true);
  assert.equal(cam.config.showPower.default, true);
  assert.deepEqual(
    cam.fields.find((f) => f.prop === 'showPower'),
    {
      prop: 'showPower',
      label: 'On/off button',
      type: 'toggle',
      group: 'Behaviour',
      config: 'showPower',
    },
  );
  assert.match(cam.messages.input, /msg\.ui\.live/);
});

test('layouts, regions and navigation styles match the runtime', async () => {
  const { buildCatalog } = await load();
  const c = await buildCatalog();
  const rules = require('../nodes/lib/shared/rules.js'); // what the runtime and the editor use (ui/src/lib/rules.js)
  assert.deepEqual(
    c.app.nav,
    rules.NAV_STYLES.map((n) => ({ value: n.id, label: n.label })),
  );
  assert.deepEqual(
    c.page.layouts.map((l) => l.id),
    rules.PAGE_LAYOUTS,
  );
  assert.deepEqual(
    c.page.regions.map((r) => r.id),
    Object.keys(rules.REGIONS),
  );
  for (const t of c.pageTemplates) {
    const regions = c.page.layouts.find((l) => l.id === t.layout).regions;
    for (const w of t.widgets) assert.ok(regions.includes(w.region), `${t.id}: ${w.region}`);
  }
});

test('kiosk is full screen: one app key, no rotation or page key; nav "kiosk" is a deprecated alias (#151)', async () => {
  const { buildCatalog } = await load();
  const c = await buildCatalog();
  assert.ok(!c.app.nav.some((n) => n.value === 'kiosk'));
  assert.equal(c.app.config.kioskDefault.default, false);
  assert.deepEqual([c.app.config.lang.default, c.app.languages], ['', ['en', 'es', 'pt']]); // #98
  assert.equal(c.app.config.keepAwake.default, false, 'keep screen awake is off by default (#234)');
  assert.equal('kioskRotate' in c.app.config, false);
  assert.equal('kiosk' in c.page.config, false);
  assert.equal('kiosk' in c.page, false);
  assert.equal(c.app.navDeprecated.length, 1);
  assert.equal(c.app.navDeprecated[0].value, 'kiosk');
  assert.match(c.app.navDeprecated[0].use, /topbar.*kioskDefault/);
  assert.match(c.app.kiosk, /full screen/);
  assert.match(c.app.kiosk, /\?kiosk=0/);
  assert.doesNotMatch(JSON.stringify(c), /kioskRotate|Include in kiosk/);
  assert.equal(c.schemaVersion, 1);
});

test('MDX → text: imports, data exports and demos removed, code blocks kept', async () => {
  const { stripMdx, buildLlmsFull } = await load();
  const out = stripMdx(
    [
      "import Demo from '../x.svelte';",
      'export const rows = [',
      "  { a: 1, b: '(' },",
      '];',
      '',
      'Text before.',
      '',
      '<Demo client:only="svelte" type="stat"',
      '  props={{ label: "x" }} />',
      '',
      '```js',
      'export const kept = 1;',
      '  msg.payload = 1;',
      '```',
      '<Card title="Fast" icon="x">',
      '    Body text.',
      '</Card>',
    ].join('\n'),
  );
  assert.ok(!/import Demo|export const rows|<Demo|<Card/.test(out), out);
  assert.ok(out.includes('Text before.'));
  assert.ok(out.includes('export const kept = 1;\n  msg.payload = 1;'), 'code untouched');
  assert.ok(out.includes('### Fast\nBody text.'));
  const full = buildLlmsFull();
  assert.match(full, /## Draw your plant, not only cards\n\nTanks fill/, 'the text of the home sections stays');
  assert.doesNotMatch(full, /<\/?Feature|<img slot/);
  for (const page of ['# Getting started', '# Messages', '# Table', '# Notification'])
    assert.ok(full.includes(page), page);
  assert.ok(!/client:only|^import /m.test(full));
});

test('per-device layout keys (#105): in every grid widget config and documented in grid', async () => {
  const { buildCatalog } = await load();
  const c = await buildCatalog();
  assert.deepEqual(
    Object.keys(c.grid.widgetConfig)
      .filter((k) => /^(hideOn|phone)/.test(k))
      .sort(),
    ['hideOn', 'phoneHeight', 'phoneOrder'],
  );
  assert.deepEqual(c.grid.widgetConfig.hideOn.default, []);
  assert.equal(c.grid.widgetConfig.phoneOrder.default, '');
  assert.match(c.grid.devices, /hideOn.*phoneOrder.*phoneHeight/s);
  for (const w of c.widgets.filter((w) => w.placement === 'grid'))
    for (const k of ['hideOn', 'phoneOrder', 'phoneHeight']) assert.ok(k in w.config, `${w.type}: ${k}`);
});

test('grid (#148): the app config has the grid and per-device columns, documented in grid (additive)', async () => {
  const { buildCatalog } = await load();
  const c = await buildCatalog();
  assert.equal(c.schemaVersion, 1);
  for (const [k, v] of Object.entries({ gridCols: 12, rowHeight: 104, tabletCols: 0, phoneCols: 4 }))
    assert.equal(c.app.config[k].default, v, k);
  assert.equal(c.grid.columns, 12);
  assert.equal(c.grid.rowHeight, 104);
  assert.match(c.grid.perDashboard, /4–48.*16–240.*8 px/s);
  assert.match(c.grid.deviceColumns, /tabletCols.*0.*4–16.*phoneCols.*2–8.*default 4/s);
});

test('the builder-managed template library is not editable app config (S11)', async () => {
  const { buildCatalog } = await load();
  const c = await buildCatalog();
  assert.equal('userTemplates' in c.app.config, false);
  assert.ok('gridCols' in c.app.config); // the rest of the app config is still there
});

test('symbols (#116): every core symbol is listed with its bindable props and ports, from the manifests; additive, no schema bump', async () => {
  const { buildCatalog } = await load();
  const c = JSON.parse(JSON.stringify(await buildCatalog()));
  const dir = path.join(ROOT, 'ui', 'symbols', 'core');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 29);
  assert.equal(c.schemaVersion, 1);
  assert.deepEqual(
    c.symbols.list.map((s) => s.id),
    files.map((f) => `core/${f.replace(/\.json$/, '')}`).sort(),
  );
  for (const f of files) {
    const m = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const s = c.symbols.list.find((x) => x.id === `core/${m.id}`);
    assert.deepEqual(
      s,
      {
        id: `core/${m.id}`,
        label: m.label,
        category: m.category,
        tags: m.tags,
        size: m.size,
        ports: m.ports,
        props: m.props,
      },
      s.id,
    );
  }
  const pump = c.symbols.list.find((s) => s.id === 'core/pump');
  assert.deepEqual(pump.props, [
    { name: 'running', type: 'boolean' },
    { name: 'fault', type: 'boolean' },
  ]);
  assert.deepEqual(
    pump.ports.map((p) => p.id),
    ['in', 'out'],
  );
  assert.match(c.symbols.index, /symbols\/index\.json/);
  assert.match(c.symbols.docs, /components\/synoptic\//);
});

// #251: the chart gains an output for the `export` event; the editor and the catalog must agree on it
test('chart (#251): the editor registers one output, like the catalog says', async () => {
  const { buildCatalog } = await load();
  const c = JSON.parse(JSON.stringify(await buildCatalog()));
  const html = read('nodes/charts.html');
  const block = (type) => html.slice(html.indexOf(`registerType('tessera-${type}'`)).split('RED.nodes.registerType')[0];
  for (const type of ['chart', 'bar', 'pie']) {
    const outputs = Number(block(type).match(/\boutputs:\s*(\d+)/)[1]);
    assert.equal(outputs, c.widgets.find((w) => w.type === type).outputs, `${type}: editor outputs = catalog outputs`);
    assert.equal(outputs, 1);
    assert.equal(c.widgets.find((w) => w.type === type).config.exportable.default, true);
  }
});

test('chart (#449): the fixed range and the limit lines are in the catalog, off by default', async () => {
  const { buildCatalog } = await load();
  const w = (await buildCatalog()).widgets.find((x) => x.type === 'chart');
  assert.deepEqual([w.config.min, w.config.max, w.config.limits], [{ default: '' }, { default: '' }, { default: [] }]);
  assert.deepEqual(
    ['min', 'max', 'limits'].map((k) => w.fields.find((f) => f.prop === k)?.type),
    ['number', 'number', 'limits'],
  );
  assert.match(w.messages.input, /msg\.ui\.limits/);
});

test('chart (#268): config keys `tags` (a list, empty) and `range` (empty), their inspector fields and the messages', async () => {
  const { buildCatalog } = await load();
  const w = (await buildCatalog()).widgets.find((x) => x.type === 'chart');
  assert.deepEqual([w.config.tags, w.config.range], [{ default: [] }, { default: '' }]);
  assert.deepEqual(
    w.fields.find((f) => f.prop === 'tags'),
    {
      prop: 'tags',
      config: 'tags',
      label: 'Tags',
      type: 'tag',
      group: 'Behaviour',
      configOnly: true,
      list: true,
    },
  );
  const range = w.fields.find((f) => f.prop === 'range');
  assert.deepEqual(
    range.options.map((o) => o.value),
    ['', '1h', '8h', '24h', '7d'],
  );
  assert.match(w.messages.input, /`tags`.*`range`.*history.*HTTP/s);
  assert.equal('range' in w.props, true);
});

// #478: a Roles setting on every control that sends a value, and on the equipment card (Start and Stop).
test('roles (#478): config only, on the controls and the equipment card, with a dialog row', async () => {
  const { buildCatalog, editorHtml } = await load();
  const c = await buildCatalog();
  const types = 'button switch slider segmented color dropdown input datetime form equipment'.split(' ');
  const html = editorHtml(JSON.parse(read('package.json')));
  const having = c.widgets.filter((w) => w.fields.some((f) => f.prop === 'roles')).map((w) => w.type);
  assert.deepEqual(having.sort(), [...types].sort());
  for (const w of c.widgets.filter((w) => types.includes(w.type))) {
    assert.deepEqual(w.config.roles, { default: '' }, `${w.type}: roles default`);
    assert.equal('roles' in w.props, false, `${w.type}: never a prop`);
    const f = w.fields.find((f) => f.prop === 'roles');
    assert.deepEqual([f.config, f.type, f.label, f.configOnly], ['roles', 'text', 'Roles', true]);
    const template = html.split(`data-template-name="${w.node}">`)[1].split('</script>')[0];
    assert.match(template, /id="node-input-roles" placeholder="empty: anyone who sees the page"/, w.type);
  }
});

// #480: who may acknowledge alarms, set on the alarm rules node and on the alarm list.
test('ackRoles (#480): config only, on the alarm list and the rules node, with a dialog row', async () => {
  const { buildCatalog, editorHtml } = await load();
  const c = await buildCatalog();
  const html = editorHtml(JSON.parse(read('package.json')));
  const list = c.widgets.find((w) => w.type === 'alarms');
  assert.deepEqual(list.config.ackRoles, { default: '' });
  assert.equal('ackRoles' in list.props, false, 'never a prop');
  const f = list.fields.find((f) => f.prop === 'ackRoles');
  assert.deepEqual([f.config, f.type, f.label, f.configOnly], ['ackRoles', 'text', 'Ack roles', true]);
  assert.match(list.messages.input, /`ackRoles`/);
  assert.deepEqual(c.alarmRules.config.ackRoles, { default: '' });
  assert.match(c.alarmRules.binding, /`ackRoles`/);
  assert.doesNotMatch(c.alarmRules.messages.output, /user is null \(who acknowledged/);
  for (const [node, hint] of [
    ['tessera-alarms', 'empty: anyone who sees the page'],
    ['tessera-alarm-rules', "empty: anyone who sees the list's page"],
  ]) {
    const template = html.split(`data-template-name="${node}">`)[1].split('</script>')[0];
    assert.ok(template.includes(`id="node-input-ackRoles" placeholder="${hint}"`), node);
  }
});
