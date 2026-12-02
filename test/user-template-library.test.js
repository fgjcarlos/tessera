'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

let library;
let templates;
test.before(async () => {
  library = await import('../ui/src/lib/user-template-library.js');
  templates = await import('../ui/src/lib/user-templates.js');
});

const template = () =>
  templates.capturePage({
    layout: 'grid',
    grid: { cols: 12, rowHeight: 104 },
    widgets: [
      {
        id: 'editor-id',
        type: 'text',
        width: 3,
        height: 1,
        order: 0,
        region: 'main',
        col: null,
        row: null,
        props: { label: 'Pump' },
      },
    ],
  });

test('validates inert named library metadata and round-trips its portable templates', () => {
  const value = [{ id: 'tpl-1', name: 'Pump', template: template() }];
  assert.deepEqual(library.parseLibrary(library.serializeLibrary(value)), value);
});

test('preserves structurally valid saved entries whose widget type is unavailable without loosening imports', () => {
  const unavailable = template();
  unavailable.items[0].type = 'tessera-missing-widget';
  const value = [
    { id: 'tpl-missing', name: 'Unavailable', template: unavailable },
    { id: 'tpl-valid', name: 'Pump', template: template() },
  ];
  assert.deepEqual(library.parseLibrary(library.serializeLibrary(value)), value);
  assert.throws(() => templates.parseTemplate(JSON.stringify(unavailable)), /widget type cannot be placed/);
  assert.throws(() =>
    library.validateLibrary([
      {
        id: 'tpl-bad',
        name: 'Malformed',
        template: { ...unavailable, items: [{ ...unavailable.items[0], props: [] }] },
      },
    ]),
  );
});

test('rejects invalid metadata or model without mutating caller data', () => {
  const good = [{ id: 'tpl-1', name: 'Pump', template: template() }];
  const before = JSON.stringify(good);
  for (const bad of [
    [{ ...good[0], unexpected: true }],
    [{ ...good[0], id: '../base' }],
    [{ ...good[0], name: '  ' }],
    [{ ...good[0], template: { ...good[0].template, items: [] } }],
    [{ ...good[0], template: { ...good[0].template, items: [42] } }],
    [
      {
        ...good[0],
        template: {
          ...good[0].template,
          items: [{ ...good[0].template.items[0], props: { script: 'INERT_SCRIPT_MARKER' } }],
        },
      },
    ],
    [
      {
        ...good[0],
        template: {
          ...good[0].template,
          items: [{ ...good[0].template.items[0], props: { template: 'INERT_TEMPLATE_MARKER' } }],
        },
      },
    ],
    JSON.parse('{"__proto__":{"polluted":true}}'),
  ]) {
    assert.throws(() => library.validateLibrary(bad));
  }
  assert.equal(JSON.stringify(good), before);
});

test('serialization rejects oversized and malformed JSON without partial output', () => {
  assert.throws(() => library.parseLibrary('{'));
  assert.throws(() => library.parseLibrary('x'.repeat(1_000_001)));
  assert.throws(() =>
    library.serializeLibrary([
      { id: 'x', name: 'x', template: template() },
      { id: 'x', name: 'y', template: template() },
    ]),
  );
});
