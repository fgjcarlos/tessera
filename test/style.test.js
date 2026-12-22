'use strict';
// Copy / paste style (#103): the visual keys of a widget, listed per type in the catalog.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/lib/style.js');
const catalog = () => import('../ui/src/lib/catalog.js');

test('every widget lists its style keys: real props or inspector fields, never data, topic, page or geometry', async () => {
  const { CATALOG, FIELDS } = await catalog();
  const never = [
    'payload',
    'payloadType',
    'topic',
    'passthru',
    'page',
    'width',
    'height',
    'order',
    'region',
    'col',
    'row',
  ];
  for (const [type, c] of Object.entries(CATALOG)) {
    assert.ok(Array.isArray(c.style), `${type}: style list`);
    const fields = Object.fromEntries(FIELDS[type].map((f) => [f.key, f]));
    for (const k of c.style) {
      assert.ok(k in c.props || k in fields, `${type}: style key ${k} is not a prop or field`);
      assert.ok(!never.includes(k), `${type}: ${k} is not style`);
      assert.ok(!fields[k]?.config, `${type}: ${k} is node config only`);
    }
    assert.equal(new Set(c.style).size, c.style.length, `${type}: duplicate style key`);
  }
  assert.deepEqual(CATALOG.button.style, ['variant', 'color', 'size', 'fullWidth', 'icon', 'iconRight']);
  assert.deepEqual(CATALOG.stat.style, ['decimals', 'warn', 'alarm', 'card', 'cardColor']);
  assert.ok(!CATALOG.stat.style.includes('label'));
});

test('copyStyle reads only the style keys of the type, skipping what is unset', async () => {
  const { copyStyle } = await load();
  const values = { variant: 'soft', color: 'danger', size: 'lg', label: 'Go', payload: 'x', fullWidth: undefined };
  assert.deepEqual(
    copyStyle('button', (k) => values[k]),
    { variant: 'soft', color: 'danger', size: 'lg' },
  );
  assert.deepEqual(
    copyStyle('nope', () => 1),
    {},
  );
});

test('copyStyle turns numeric text from the editor into numbers, keeping empty thresholds', async () => {
  const { copyStyle } = await load();
  const values = { decimals: '2', warn: '', alarm: '90' };
  assert.deepEqual(
    copyStyle('stat', (k) => values[k]),
    { decimals: 2, warn: '', alarm: 90, card: '', cardColor: '' },
  );
});

test('pasteStyle keeps only the keys the target type has (cross-type)', async () => {
  const { pasteStyle } = await load();
  const style = { variant: 'soft', color: 'danger', size: 'lg', decimals: 2 };
  assert.deepEqual(pasteStyle('button', style), { variant: 'soft', color: 'danger', size: 'lg' });
  assert.deepEqual(pasteStyle('text', style), { color: 'danger', size: 'lg' });
  assert.deepEqual(pasteStyle('gauge', style), { decimals: 2 });
  assert.deepEqual(pasteStyle('switch', style), {}, 'a switch has no style key but its card');
  assert.deepEqual(pasteStyle('unknown-extension', style), {}, 'extensions without a style list get nothing');
});

test('the card look (#386) is copied even when it is not set, so pasting it goes back to the default', async () => {
  const { copyStyle, pasteStyle } = await load();
  const copied = copyStyle('switch', () => undefined);
  assert.deepEqual(copied, { card: '', cardColor: '' });
  assert.deepEqual(pasteStyle('stat', copied), { card: '', cardColor: '' });
  assert.deepEqual(pasteStyle('button', copied), {}); // no card
});
