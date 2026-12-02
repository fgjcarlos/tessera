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

// S10: one bad entry never locks the builder.
const item = (over) => ({ ...template().items[0], ...over });
const entryWith = (items, id = 'tpl-x') => ({ id, name: 'Entry', template: { ...template(), items } });

test('an entry that only fails builder validation (stale props of a known type) is preserved, not fatal', () => {
  const stale = entryWith([item({ props: { label: 'Pump', removedInLaterVersion: 1 } })]);
  const good = { id: 'tpl-good', name: 'Good', template: template() };
  const out = library.validateLibrary([stale, good]);
  assert.deepEqual(out, [stale, good]);
  assert.throws(() => templates.parseTemplate(JSON.stringify(stale.template)), /unsupported prop for text/);
  assert.equal(library.serializeLibrary([stale, good]), JSON.stringify([stale, good]));
});

test('preserved unavailable entries are sanitized: media src and embed sandbox flags are reset', () => {
  const [out] = library.validateLibrary([
    entryWith([
      item({ id: 'i0', type: 'tessera-missing-widget', props: {} }),
      item({ id: 'i1', type: 'image', props: { label: 'x', src: 'http://cam.local/a.jpg' } }),
      item({ id: 'i2', type: 'camera', props: { src: 'http://cam.local/stream' } }),
      item({
        id: 'i3',
        type: 'embed',
        props: { src: 'http://x', allowScripts: false, allowSameOrigin: true, allowPopups: true },
      }),
    ]),
  ]);
  const [, image, camera, embed] = out.template.items;
  assert.equal('src' in image.props, false);
  assert.equal('src' in camera.props, false);
  assert.deepEqual(embed.props, { allowScripts: true, allowPopups: false, allowSameOrigin: false });
});

test('envelope or structural corruption still fails, even for entries that would be unavailable', () => {
  const missing = (props = {}) => entryWith([item({ type: 'tessera-missing-widget', props })]);
  const bad = {
    'bad id': { ...missing(), id: '../x' },
    'empty name': { ...missing(), name: ' ' },
    'extra key': { ...missing(), extra: 1 },
    'zero width': entryWith([item({ type: 'tessera-missing-widget', width: 0 })]),
    'no items': entryWith([]),
    'non-object props': entryWith([item({ type: 'tessera-missing-widget', props: [] })]),
    'source key': missing({ script: 'x' }),
    'executable template key': entryWith([item({ props: { template: 'x' } })]),
    'unsafe key': entryWith([item({ props: JSON.parse('{"__proto__":{"p":1}}') })]),
    'future version': { ...missing(), template: { ...missing().template, version: 2 } },
  };
  for (const [why, entry] of Object.entries(bad))
    assert.throws(() => library.validateLibrary([entry]), /Invalid Tessera/, why);
  assert.throws(() => library.validateLibrary([missing(), missing()]), /duplicate id/);
});

test('an unavailable entry can still be exported (structurally, sanitized) while strict serialization refuses it', () => {
  const [out] = library.validateLibrary([
    entryWith([
      item({ type: 'tessera-missing-widget', props: {} }),
      item({ id: 'i1', type: 'image', props: { src: 'http://x' } }),
    ]),
  ]);
  assert.throws(() => templates.serializeTemplate(out.template), /widget type cannot be placed/);
  const json = templates.serializeTemplate(out.template, true);
  assert.deepEqual(JSON.parse(json), out.template);
  assert.equal(json.includes('http://x'), false);
});
