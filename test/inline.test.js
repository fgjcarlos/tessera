'use strict';
// Inline editing in the builder (#100): which key of a widget is edited in place, and what text gets saved.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../ui/src/lib/inline.js');
const catalog = () => import('../ui/src/lib/catalog.js');

test('every widget lists its inline keys: real props that are plain text, the title first', async () => {
  const { CATALOG, FIELDS } = await catalog();
  for (const [type, c] of Object.entries(CATALOG)) {
    assert.ok(Array.isArray(c.inline), `${type}: inline list`);
    const fields = Object.fromEntries(FIELDS[type].map((f) => [f.key, f]));
    for (const k of c.inline) {
      assert.ok(k in c.props, `${type}: inline key ${k} is not a prop`);
      assert.ok(['text', undefined].includes(fields[k]?.type), `${type}: ${k} is not a text field`);
    }
    assert.equal(new Set(c.inline).size, c.inline.length, `${type}: duplicate inline key`);
    if (type !== 'notification') assert.ok(c.inline.includes('label'), `${type}: label is inline`);
  }
  assert.deepEqual(CATALOG.text.inline, ['format', 'label']);
  assert.deepEqual(CATALOG.button.inline, ['label']);
  assert.deepEqual(CATALOG.stat.inline, ['label']);
  assert.deepEqual(CATALOG.notification.inline, []);
});

test('inlineKey: the key under the pointer when the widget lists it, else the first one', async () => {
  const { inlineKey } = await load();
  assert.equal(inlineKey('text', 'label'), 'label');
  assert.equal(inlineKey('text', undefined), 'format');
  assert.equal(inlineKey('text', 'unit'), 'format'); // not listed
  assert.equal(inlineKey('stat', undefined), 'label');
  assert.equal(inlineKey('notification', 'label'), null);
  assert.equal(inlineKey('nope', undefined), null);
});

test('cleanText makes pasted text one plain line', async () => {
  const { cleanText } = await load();
  assert.equal(cleanText('a\nb'), 'a b');
  assert.equal(cleanText('a\r\n  \r\nb'), 'a b');
  assert.equal(cleanText('a\u2029b\u00a0c'), 'a b c');
  assert.equal(cleanText('a\u0007b'), 'ab');
  assert.equal(cleanText('<b>bold</b>'), '<b>bold</b>'); // text, not markup
});

test('inlineValue: the value to save, or undefined to leave the widget as it is', async () => {
  const { inlineValue } = await load();
  assert.equal(inlineValue('stat', 'label', '  Flow rate ', 'Value'), 'Flow rate');
  assert.equal(inlineValue('stat', 'label', 'Value', 'Value'), undefined, 'unchanged');
  assert.equal(inlineValue('stat', 'label', 'Value\u00a0', 'Value'), undefined, 'trailing nbsp is not a change');
  assert.equal(inlineValue('stat', 'label', '', 'Value'), '', 'an empty title hides the header');
  assert.equal(inlineValue('button', 'label', '   ', 'Go'), undefined, 'a button keeps its caption');
  assert.equal(inlineValue('text', 'format', '', 'RUN'), '', 'an empty text shows the value');
  assert.equal(inlineValue('text', 'format', 'a\nb', 'a\nb'), undefined, 'multi-line text is kept as it is');
  assert.equal(inlineValue('text', 'format', 'a\nb!', 'a\nb'), 'a\nb!');
  assert.equal(inlineValue('stat', 'label', 'x', undefined), 'x', 'unset current value');
  assert.equal(inlineValue('stat', 'label', '', undefined), undefined);
});

test('an extension widget opts in through its catalog entry (style and inline), and out by leaving them', async () => {
  const { registerExtensions } = await catalog();
  const { inlineKeys, inlineKey } = await load();
  const { styleKeys } = await import('../ui/src/lib/style.js');
  registerExtensions({
    'x-knob': { catalog: { label: 'Knob', props: { label: 'Knob' }, style: ['color'], inline: ['label'] } },
    'x-plain': { catalog: { label: 'Plain', props: { label: 'Plain' } } },
  });
  try {
    assert.deepEqual(
      [inlineKeys('x-knob'), styleKeys('x-knob'), inlineKey('x-knob', 'label')],
      [['label'], ['color'], 'label'],
    );
    assert.deepEqual([inlineKeys('x-plain'), styleKeys('x-plain'), inlineKey('x-plain')], [[], [], null]);
  } finally {
    registerExtensions({});
  }
});
