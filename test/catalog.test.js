'use strict';
// Builder catalog: palette defaults and the props <-> node config mapping.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/lib/catalog.js');

test('every palette entry has a size, default props and sample data', async () => {
  const { CATALOG, newWidget } = await load();
  for (const [type, c] of Object.entries(CATALOG)) {
    assert.equal(c.size.length, 2, type);
    if (c.placement === 'none') assert.ok('title' in c.props, `${type}: page-less widgets have a title`);
    else assert.ok(c.props.label, type);
    const w = newWidget(type, 'p1', 'new-1');
    assert.equal(w.type, type);
    assert.equal(w.page, 'p1');
    assert.deepEqual([w.width, w.height], c.size);
    assert.notEqual(w.props, c.props, 'props are copied, not shared');
  }
});

test('section (#106): a layout widget in the core set, geometry only', async () => {
  const { CATALOG, CATEGORIES, FIELDS, nodeSet } = await load();
  const s = CATALOG.section;
  assert.equal(s.category, 'layout');
  assert.ok(CATEGORIES.some((c) => c.id === 'layout'));
  assert.equal(nodeSet('section'), 'tessera', 'page structure, not a category to disable');
  assert.equal(s.outputs, 0);
  assert.equal(s.messages.output, null);
  assert.deepEqual(s.style, ['background', 'border']);
  assert.deepEqual(s.inline, ['label']);
  assert.deepEqual(s.props, { label: 'Section', icon: '', background: 'none', border: true });
  assert.deepEqual(
    FIELDS.section.map((field) => field.key),
    ['label', 'icon', 'background', 'border', 'persist'],
  );
});

test('synoptic (#112): the hmi category, set tessera-hmi, minimal fields, and a sample diagram the runtime accepts', async () => {
  const { CATALOG, CATEGORIES, FIELDS, SAMPLE_DIAGRAM, nodeSet, newWidget } = await load();
  const { cleanDiagram } = require('../nodes/lib/synoptic');
  const s = CATALOG.synoptic;
  assert.equal(s.category, 'hmi');
  assert.ok(CATEGORIES.some((c) => c.id === 'hmi'));
  assert.equal(nodeSet('synoptic'), 'tessera-hmi');
  assert.equal(s.outputs, 1);
  assert.ok(s.messages.input && s.messages.output);
  assert.deepEqual(
    FIELDS.synoptic.map((f) => f.key),
    ['label', 'topic', 'zoom', 'persist', 'waitFor', 'card', 'cardColor'],
  );
  assert.equal(newWidget('synoptic', 'p1', 'new-1').props.diagram, undefined, 'the diagram is not a catalog prop');
  const r = cleanDiagram(SAMPLE_DIAGRAM);
  assert.equal(r.error, undefined);
  assert.deepEqual([...new Set(r.diagram.items.filter((i) => i.sym).map((i) => i.sym))].sort(), [
    'core/pump',
    'core/tank',
    'core/valve',
  ]);
  assert.deepEqual(Object.keys(s.sample().tags).sort(), r.tags.sort());
});

test('equipment (#118 spike): the hmi category and set, a prefix and kind to edit, no `tag`, messages for input and output', async () => {
  const { CATALOG, FIELDS, nodeSet, newWidget } = await load();
  const e = CATALOG.equipment;
  assert.equal(e.category, 'hmi');
  assert.equal(nodeSet('equipment'), 'tessera-hmi');
  assert.equal(e.outputs, 1);
  assert.ok(e.messages.input && e.messages.output);
  assert.deepEqual(
    FIELDS.equipment.map((f) => f.key),
    ['label', 'kind', 'symbol', 'prefix', 'tags', 'theme', 'topic', 'persist', 'roles', 'waitFor', 'card', 'cardColor'],
  );
  assert.deepEqual(newWidget('equipment', 'p1', 'new-1').props, {
    label: 'T101',
    kind: 'tank',
    symbol: '',
    prefix: 'RAS1/T101',
    theme: 'classic',
  });
  const { KINDS, SYMBOLS } = await import('../ui/src/lib/equipment-kinds.js');
  assert.deepEqual(
    FIELDS.equipment.find((f) => f.key === 'kind').options.map((o) => o.value),
    Object.keys(KINDS),
    'every template is a choice',
  );
  assert.deepEqual(
    FIELDS.equipment.find((f) => f.key === 'symbol').options.map((o) => o.value),
    ['', ...Object.keys(SYMBOLS)],
    'the template default, then every equipment symbol',
  );
});

test('synoptic sample: every pipe end touches a port of a core symbol', async () => {
  const { SAMPLE_DIAGRAM } = await load();
  const fs = require('node:fs');
  const path = require('node:path');
  const ports = SAMPLE_DIAGRAM.items
    .filter((i) => i.type === 'symbol')
    .flatMap((i) => {
      const m = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'ui', 'symbols', i.sym + '.json'), 'utf8'));
      assert.deepEqual([i.w, i.h], m.size, `${i.id} is drawn at the size of its symbol`);
      return m.ports.map((p) => [i.x + p.x * i.w, i.y + p.y * i.h]);
    });
  for (const pipe of SAMPLE_DIAGRAM.items.filter((i) => i.type === 'pipe'))
    for (const end of [pipe.pts[0], pipe.pts.at(-1)])
      assert.ok(
        ports.some(([x, y]) => Math.hypot(x - end[0], y - end[1]) <= 1),
        `${pipe.id} ends at ${end}, no port there`,
      );
});

test('icons map to uiIcon in node config and back', async () => {
  const { configFromProps, propsFromConfig } = await load();
  assert.deepEqual(configFromProps({ label: 'Go', icon: 'play', iconRight: 'arrow-right' }), {
    label: 'Go',
    uiIcon: 'play',
    uiIconRight: 'arrow-right',
  });
  const props = propsFromConfig('button', { label: 'Go', uiIcon: 'play', variant: 'soft', size: '' });
  assert.equal(props.icon, 'play');
  assert.equal(props.variant, 'soft');
  assert.equal(props.size, 'md', 'empty config keeps the default');
});

test('numeric props stay numbers when read from config', async () => {
  const { propsFromConfig } = await load();
  const p = propsFromConfig('gauge', { min: '10', max: '90', label: 'Tank' });
  assert.equal(p.min, 10);
  assert.equal(p.max, 90);
  assert.equal(p.label, 'Tank');
});

test('every widget belongs to a known category and has search tags', async () => {
  const { CATALOG, CATEGORIES } = await load();
  const ids = CATEGORIES.map((c) => c.id);
  for (const [type, c] of Object.entries(CATALOG)) {
    assert.ok(ids.includes(c.category), `${type}: unknown category ${c.category}`);
    assert.ok(Array.isArray(c.tags) && c.tags.length, `${type}: tags`);
  }
});

test('palette search matches names, tags and categories', async () => {
  const { grouped, matches } = await load();
  assert.ok(matches('switch', 'toggle'), 'tag');
  assert.ok(matches('chart', 'trend'), 'tag');
  assert.ok(matches('gauge', 'indicators'), 'category');
  assert.ok(matches('slider', 'Set Point'.replace(' ', '')), 'case-insensitive tag');
  assert.equal(matches('button', 'chart'), false);
  // #324: the categories of the matching widgets, in palette order (a new widget tagged `alarm` must not break it)
  const { CATEGORIES } = await load();
  const alarm = grouped('alarm').map((g) => g.id);
  for (const c of ['indicators', 'data']) assert.ok(alarm.includes(c), c);
  assert.deepEqual(
    alarm,
    CATEGORIES.map((c) => c.id).filter((id) => alarm.includes(id)),
  );
  assert.equal(
    grouped('').reduce((n, g) => n + g.items.length, 0),
    Object.keys((await load()).CATALOG).length,
  );
});

test('segmented and color (#91): tags do not collide with switch, dropdown or status', async () => {
  const { CATALOG } = await load();
  const taken = new Set(['switch', 'dropdown', 'status'].flatMap((t) => CATALOG[t].tags));
  for (const t of ['segmented', 'color'])
    assert.deepEqual(
      CATALOG[t].tags.filter((x) => taken.has(x)),
      [],
      t,
    );
});

test('inspector schema: every widget has fields, keys map to props or node config', async () => {
  const { CATALOG, FIELDS, configKey, sharedFields } = await load();
  const types = [
    'text',
    'number',
    'select',
    'segmented',
    'swatch',
    'toggle',
    'icon',
    'payload',
    'states',
    'limits',
    'options',
    'columns',
    'formfields',
    'code',
    'image',
    'tag',
    'signal-tags',
  ];
  for (const [type, c] of Object.entries(CATALOG)) {
    const fields = FIELDS[type];
    assert.ok(fields?.length, `${type}: fields`);
    for (const f of fields) {
      assert.ok(types.includes(f.type), `${type}.${f.key}: type ${f.type}`);
      assert.ok(['Content', 'Appearance', 'Behaviour'].includes(f.group), `${type}.${f.key}: group`);
      assert.ok(
        f.config ||
          f.key in c.props ||
          ['icon', 'iconRight', 'confirm', 'warn', 'alarm', 'description', 'card', 'cardColor'].includes(f.key),
        `${type}.${f.key}: unknown prop`,
      );
    }
  }
  assert.equal(configKey('icon'), 'uiIcon');
  // #108: the image widget's source is picked in the media library, and the value stays editable as text
  assert.equal(FIELDS.image.find((f) => f.key === 'src').type, 'image');
  assert.equal(sharedFields(['stat', 'stat']).length, FIELDS.stat.length);
  // mixed types share the card look (#386), unless one of them draws no card
  assert.deepEqual(
    sharedFields(['stat', 'gauge']).map((f) => f.key),
    ['card', 'cardColor'],
  );
  assert.deepEqual(sharedFields(['stat', 'button']), []);
  assert.deepEqual(sharedFields([]), []);
});

test('table export (#250): the exportable prop defaults on and has its inspector toggle', async () => {
  const { CATALOG, FIELDS, newWidget } = await load();
  assert.equal(CATALOG.table.props.exportable, true, 'the download button is on by default');
  assert.deepEqual(
    FIELDS.table.filter((f) => f.key === 'exportable').map((f) => [f.type, f.group]),
    [['toggle', 'Behaviour']],
    'one toggle, in Behaviour (never a style)',
  );
  assert.equal(CATALOG.table.style.includes('exportable'), false);
  assert.equal(newWidget('table', 'p1', 'new-1').props.exportable, true);
});

test('alarms export (#252): the exportable prop defaults on, has its toggle, and the output message says so', async () => {
  const { CATALOG, FIELDS, newWidget } = await load();
  assert.equal(CATALOG.alarms.props.exportable, true);
  assert.deepEqual(
    FIELDS.alarms.filter((f) => f.key === 'exportable').map((f) => [f.type, f.group]),
    [['toggle', 'Behaviour']],
  );
  assert.equal(CATALOG.alarms.style.includes('exportable'), false);
  assert.equal(newWidget('alarms', 'p1', 'new-1').props.exportable, true);
  assert.match(CATALOG.alarms.messages.output, /export/, 'the export event is part of the output contract');
});

test('chart, bar and pie export (#251): the exportable prop defaults on with its toggle; the chart has an output', async () => {
  const { CATALOG, FIELDS, newWidget } = await load();
  for (const type of ['chart', 'bar', 'pie']) {
    assert.equal(CATALOG[type].props.exportable, true, `${type}: the download button is on by default`);
    assert.deepEqual(
      FIELDS[type].filter((f) => f.key === 'exportable').map((f) => [f.type, f.group]),
      [['toggle', 'Behaviour']],
      `${type}: one toggle, in Behaviour (never a style)`,
    );
    assert.equal(CATALOG[type].style.includes('exportable'), false);
    assert.equal(newWidget(type, 'p1', 'new-1').props.exportable, true);
  }
  // the export event needs a wire to leave by (the chart had none)
  assert.equal(CATALOG.chart.outputs, 1);
  assert.match(CATALOG.chart.messages.output, /export/);
  for (const type of ['bar', 'pie'])
    assert.match(CATALOG[type].messages.output, /export/, `${type}: documented output`);
});

test('page templates are valid: known widgets, regions of their layout, sane sizes', async () => {
  const { PAGE_TEMPLATES, CATALOG, newWidget, seriesFor } = await load();
  const { regionsOf, TEMPLATES } = await import('../ui/src/lib/regions.js');
  assert.ok(PAGE_TEMPLATES.length >= 3);
  const ids = new Set();
  for (const t of PAGE_TEMPLATES) {
    assert.ok(!ids.has(t.id), `duplicate template ${t.id}`);
    ids.add(t.id);
    assert.ok(TEMPLATES[t.layout], `${t.id}: unknown layout ${t.layout}`);
    const regions = regionsOf(t.layout);
    for (const spec of t.widgets) {
      assert.ok(CATALOG[spec.type], `${t.id}: unknown widget ${spec.type}`);
      assert.ok(regions.includes(spec.region ?? 'main'), `${t.id}: region ${spec.region} not in ${t.layout}`);
      const w = newWidget(spec.type, 'p', 'x', spec);
      assert.ok(w.width >= 1 && w.width <= 12 && w.height >= 1, `${t.id}: size`);
      assert.ok(w.props.label, `${t.id}: every widget has a label`);
      if (spec.type === 'table' && spec.rows) {
        assert.equal(w.state.rows.length, spec.rows.length, `${t.id}: table sample rows`);
        for (const c of spec.props.columns ?? []) assert.ok(c.key in spec.rows[0], `${t.id}: column ${c.key}`);
      }
      if (spec.type === 'dropdown' && spec.base !== undefined) {
        assert.ok(
          spec.props.options.some((o) => o.value === spec.base),
          `${t.id}: dropdown value in options`,
        );
      }
      if (spec.type === 'chart') {
        const names = new Set(seriesFor(spec).map((p) => p[1]));
        assert.deepEqual([...names], spec.series ?? ['value']);
      }
    }
  }
});

test('card look (#386): two fields and two node defaults on every widget that draws a card, and nowhere else', async () => {
  const { FIELDS, NO_CARD, propsFromConfig } = await load();
  const { CARDS, CARD_COLORS } = await import('../ui/src/lib/rules.js');
  const { buildCatalog } = await import('../ui/scripts/build-catalog.mjs');
  for (const w of (await buildCatalog()).widgets) {
    const has = !NO_CARD.includes(w.type);
    for (const [key, values] of [
      ['card', CARDS],
      ['cardColor', CARD_COLORS],
    ]) {
      assert.deepEqual(w.config[key], has ? { default: '' } : undefined, `${w.type}: ${key} default`);
      const field = FIELDS[w.type].find((f) => f.key === key);
      assert.deepEqual(
        field?.options.map((o) => o.value),
        has ? ['', ...values] : undefined,
        `${w.type}: ${key} field`,
      );
    }
  }
  assert.deepEqual(
    [propsFromConfig('stat', { card: 'flat', cardColor: '' })].map((p) => [p.card, 'cardColor' in p]),
    [['flat', false]],
  );
});

test('#479: the five controls that hold a value have the wait fields, and the catalog says when output 2 exists', async () => {
  const { FIELDS, CATALOG } = await load();
  const { buildCatalog } = await import('../ui/scripts/build-catalog.mjs');
  const catalog = await buildCatalog();
  const waiting = ['switch', 'slider', 'segmented', 'dropdown', 'input'];
  assert.equal(catalog.schemaVersion, 1);
  for (const [type, fields] of Object.entries(FIELDS)) {
    const has = (key) => fields.find((f) => f.key === key);
    const tolerance = ['slider', 'input'].includes(type);
    assert.equal(!!has('waitFor'), [...waiting, 'equipment', 'synoptic'].includes(type), `${type}: waitFor`);
    assert.equal(!!has('stateTag'), waiting.includes(type), `${type}: stateTag`);
    assert.equal(!!has('tolerance'), tolerance, `${type}: tolerance`);
    if (!waiting.includes(type)) continue;
    assert.equal(has('stateTag').type, 'tag');
    for (const key of ['waitFor', 'stateTag', ...(tolerance ? ['tolerance'] : [])])
      assert.ok(has(key).config && has(key).group === 'Behaviour', `${type}: ${key} is config only`);
    const w = catalog.widgets.find((x) => x.type === type);
    assert.equal(w.outputs, 1);
    assert.equal(w.config.outputs.default, 1);
    assert.match(w.config.outputs.note, /waitFor/);
    assert.match(w.messages.output, /waitFor.*unconfirmed/);
    assert.equal('waitFor' in CATALOG[type].props, false, `${type}: never a prop`);
  }
  const input = (key) => FIELDS.input.find((f) => f.key === key).when;
  assert.deepEqual(input('tolerance'), { mode: ['number'] });
  assert.deepEqual(input('waitFor'), { mode: ['text', 'number', 'multiline'] });
});

test('#479 S6: the equipment card and the synoptic only have Wait for the value, and the catalog says what output 2 sends', async () => {
  const { FIELDS, CATALOG } = await load();
  const { buildCatalog } = await import('../ui/scripts/build-catalog.mjs');
  const catalog = await buildCatalog();
  for (const type of ['equipment', 'synoptic']) {
    const field = FIELDS[type].find((f) => f.key === 'waitFor');
    assert.deepEqual(
      [field.label, field.type, field.group, field.config, field.optional, field.min, field.max],
      ['Wait for the value', 'number', 'Behaviour', true, true, 0, 3600],
      type,
    );
    const w = catalog.widgets.find((x) => x.type === type);
    assert.equal(w.outputs, 1);
    assert.equal(w.config.outputs.default, 1);
    assert.match(w.config.outputs.note, /waitFor/);
    assert.match(w.messages.output, /waitFor.*state: 'unconfirmed', item, part\?, action, sent, value/);
    assert.equal('waitFor' in CATALOG[type].props, false, `${type}: never a prop`);
  }
  const synoptic = catalog.widgets.find((x) => x.type === 'synoptic').messages.output;
  assert.match(synoptic, /cmd\.stateTag/);
  assert.match(synoptic, /cmd\.tolerance/);
  const equipment = catalog.widgets.find((x) => x.type === 'equipment').messages.output;
  assert.match(equipment, /run signal|command signal/);
});
