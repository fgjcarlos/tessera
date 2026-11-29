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
