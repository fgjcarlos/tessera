'use strict';
// Builder catalog: palette defaults and the props <-> node config mapping.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/lib/catalog.js');

test('every palette entry has a size, default props and sample data', async () => {
  const { CATALOG, newWidget } = await load();
  for (const [type, c] of Object.entries(CATALOG)) {
    assert.equal(c.size.length, 2, type);
    assert.ok(c.props.label, type);
    const w = newWidget(type, 'p1', 'new-1');
    assert.equal(w.type, type);
    assert.equal(w.page, 'p1');
    assert.deepEqual([w.width, w.height], c.size);
    assert.notEqual(w.props, c.props, 'props are copied, not shared');
  }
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
  assert.deepEqual(
    grouped('alarm').map((g) => g.id),
    ['indicators'],
  );
  assert.equal(
    grouped('').reduce((n, g) => n + g.items.length, 0),
    Object.keys((await load()).CATALOG).length,
  );
});

test('inspector schema: every widget has fields, keys map to props or node config', async () => {
  const { CATALOG, FIELDS, configKey, sharedFields } = await load();
  const types = ['text', 'number', 'select', 'segmented', 'swatch', 'toggle', 'icon', 'payload'];
  for (const [type, c] of Object.entries(CATALOG)) {
    const fields = FIELDS[type];
    assert.ok(fields?.length, `${type}: fields`);
    for (const f of fields) {
      assert.ok(types.includes(f.type), `${type}.${f.key}: type ${f.type}`);
      assert.ok(['Content', 'Appearance', 'Behaviour'].includes(f.group), `${type}.${f.key}: group`);
      assert.ok(
        f.config ||
          f.key in c.props ||
          ['icon', 'iconRight', 'confirm', 'warn', 'alarm', 'description'].includes(f.key),
        `${type}.${f.key}: unknown prop`,
      );
    }
  }
  assert.equal(configKey('icon'), 'uiIcon');
  assert.equal(sharedFields(['stat', 'stat']).length, FIELDS.stat.length);
  assert.deepEqual(sharedFields(['stat', 'gauge']), []);
});
