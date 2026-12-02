'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

let U;
test.before(async () => {
  U = await import('../ui/src/lib/user-templates.js');
});

const G = { cols: 12, rowHeight: 104 };
const source = () => ({
  layout: 'sidebar-left',
  grid: G,
  widgets: [
    {
      id: 'editor-section',
      type: 'section',
      width: 6,
      height: 3,
      col: 1,
      row: 2,
      order: 0,
      region: 'main',
      props: { label: 'Line', background: 'tint' },
    },
    {
      id: 'editor-member',
      type: 'text',
      width: 3,
      height: 1,
      col: 2,
      row: 3,
      order: 1,
      region: 'main',
      props: { label: 'Pump', format: '{{payload}}', color: 'success' },
    },
    {
      id: 'editor-template',
      type: 'template',
      width: 6,
      height: 3,
      col: 6,
      row: 2,
      order: 2,
      region: 'main',
      props: { label: 'Custom', format: 'html', frame: false, template: '<script>send(1)</script>' },
    },
  ],
});

test('capturePage keeps layout, widget props and geometry but never exports editor ids or custom source', () => {
  const out = U.capturePage(source());
  assert.equal(out.kind, 'page');
  assert.equal(out.layout, 'sidebar-left');
  assert.deepEqual(
    out.items.map(({ type }) => type),
    ['section', 'text', 'template'],
  );
  assert.deepEqual(out.items[1].props, { label: 'Pump', format: '{{payload}}', color: 'success' });
  assert.equal(out.items[2].sourceOmitted, true);
  assert.deepEqual(out.items[2].omittedProps, ['template']);
  assert.equal('template' in out.items[2].props, false);
  assert.equal(JSON.stringify(out).includes('editor-template'), false);
  assert.deepEqual(
    [out.items[1].width, out.items[1].height, out.items[1].col, out.items[1].row, out.items[1].region],
    [3, 1, 2, 3, 'main'],
  );
  assert.deepEqual(U.parseTemplate(U.serializeTemplate(out)), out);
});

test('captureBlock closes a selected section over its members and instantiation remaps local membership ids', () => {
  const input = source();
  const block = U.captureBlock(input.widgets, ['editor-section'], G);
  assert.equal(block.kind, 'block');
  assert.equal(block.items.length, 2);
  assert.equal(block.items[1].section, block.items[0].id);
  const made = U.instantiateTemplate(block, (key) => `new-${key}`);
  assert.deepEqual(
    made.map(({ id }) => id),
    ['new-i0', 'new-i1'],
  );
  assert.equal(made[1].section, 'new-i0');
});

test('custom-code placeholders instantiate as inert, replaceable text widgets', () => {
  const portable = U.captureBlock(source().widgets, ['editor-template'], G);
  const [made] = U.instantiateTemplate(portable, () => 'new-widget');
  assert.equal(made.type, 'text');
  assert.equal(made.sourceType, 'template');
  assert.equal(made.props.format, undefined);
  assert.equal(JSON.stringify(made).includes('<script>'), false);
});

test('capture omits Node-RED topics but rejects undeclared props rather than silently losing them', () => {
  const input = source();
  input.widgets[1].props.topic = 'private/topic';
  const portable = U.capturePage(input);
  assert.equal('topic' in portable.items[1].props, false);
  input.widgets[1].props.customCode = 'run()';
  assert.throws(() => U.capturePage(input), /unsupported prop.*customCode/);
});

test('preserves device layout and typed button payload but drops topic metadata', () => {
  const input = source();
  input.widgets[1].hideOn = ['phone'];
  input.widgets[1].phoneOrder = 2;
  input.widgets[1].phoneHeight = 3;
  input.widgets.push({
    id: 'editor-button',
    type: 'button',
    width: 3,
    height: 1,
    col: 8,
    row: 6,
    order: 3,
    region: 'main',
    hideOn: ['phone'],
    phoneOrder: 2,
    phoneHeight: 3,
    props: { label: 'Start', payload: 'start', payloadType: 'str', topic: 'machine/start' },
  });
  const [button] = U.capturePage(input).items.filter((item) => item.type === 'button');
  assert.deepEqual([button.hideOn, button.phoneOrder, button.phoneHeight], [['phone'], 2, 3]);
  assert.deepEqual([button.props.payload, button.props.payloadType], ['start', 'str']);
  assert.equal('topic' in button.props, false);
  const [made] = U.instantiateTemplate(U.captureBlock(input.widgets, ['editor-button'], G), () => 'fresh');
  assert.deepEqual([made.hideOn, made.phoneOrder, made.phoneHeight], [['phone'], 2, 3]);
  assert.deepEqual([made.props.payload, made.props.payloadType], ['start', 'str']);
  assert.throws(() =>
    U.validateTemplate({
      ...U.captureBlock(input.widgets, ['editor-button'], G),
      items: [{ ...button, props: { ...button.props, payload: { nested: 'marker' }, payloadType: 'num' } }],
    }),
  );
});

test('section membership stays within its region and requires placed geometry', () => {
  const input = source();
  input.layout = 'band';
  input.widgets.push(
    {
      id: 'other-region',
      type: 'text',
      width: 2,
      height: 1,
      col: 2,
      row: 3,
      order: 3,
      region: 'band',
      props: { label: 'Other grid region' },
    },
    {
      id: 'empty-section',
      type: 'section',
      width: 6,
      height: 3,
      col: null,
      row: null,
      order: 4,
      region: 'main',
      props: { label: 'Unplaced' },
    },
    {
      id: 'empty-widget',
      type: 'text',
      width: 2,
      height: 1,
      col: null,
      row: null,
      order: 5,
      region: 'main',
      props: { label: 'Unplaced too' },
    },
  );
  const out = U.capturePage(input);
  assert.equal(out.items.find((item) => item.id === 'i3').section, undefined);
  assert.equal(out.items.find((item) => item.id === 'i5').section, undefined);
  const block = U.captureBlock(input.widgets, ['empty-section'], G);
  assert.equal(block.items.length, 1);
});

test('every placeable built-in keeps its catalog default props through JSON round trip', async () => {
  const { CATALOG } = await import('../ui/src/lib/catalog.js');
  const widgets = Object.entries(CATALOG)
    .filter(([, entry]) => entry.placement !== 'none')
    .map(([type, entry], order) => ({
      id: `builtin-${type}`,
      type,
      width: entry.size[0],
      height: entry.size[1],
      col: null,
      row: null,
      order,
      region: 'main',
      props: structuredClone(entry.props),
    }));
  const portable = U.capturePage({ layout: 'grid', grid: G, widgets });
  assert.equal(portable.items.length, 22);
  const parsed = U.parseTemplate(U.serializeTemplate(portable));
  for (const widget of widgets) {
    const item = parsed.items.find((candidate) => candidate.type === widget.type);
    if (widget.type === 'template') assert.equal(item.sourceOmitted, true);
    else assert.deepEqual(item.props, widget.props, widget.type);
  }
});

test('widget field types reject values that only happen to use familiar prop names', async () => {
  const { CATALOG, registerExtensions, FIELDS } = await import('../ui/src/lib/catalog.js');
  const good = U.capturePage(source());
  for (const props of [
    { label: 'x', alarm: 123 },
    { label: 'x', markdown: { arbitrary: 'value' } },
    { label: 'x', size: 12 },
  ])
    assert.throws(() => U.validateTemplate({ ...good, items: [{ ...good.items[1], props }] }));
  assert.ok(CATALOG.text, 'built-in catalog remains available');
  registerExtensions({
    'test-handler': {
      catalog: {
        category: 'extensions',
        label: 'Test handler',
        props: { label: 'Test handler', handler: 'marker' },
        fields: [
          { key: 'label', label: 'Label', type: 'text' },
          { key: 'handler', label: 'Handler', type: 'code' },
        ],
      },
    },
  });
  const widget = {
    id: 'ext',
    type: 'test-handler',
    width: 2,
    height: 1,
    region: 'main',
    props: { label: 'x', handler: 'harmless' },
  };
  try {
    assert.throws(() => U.captureBlock([widget], ['ext'], G));
    FIELDS['test-handler'] = FIELDS['test-handler'].map((field) =>
      field.key === 'handler' ? { ...field, type: 'text' } : field,
    );
    const portable = U.parseTemplate(U.serializeTemplate(U.captureBlock([widget], ['ext'], G)));
    const [made] = U.instantiateTemplate(portable, () => 'ext-copy');
    assert.equal(made.props.handler, 'harmless');
  } finally {
    delete CATALOG['test-handler'];
    delete FIELDS['test-handler'];
  }
});

function withTextTemplateExtension(run) {
  return import('../ui/src/lib/catalog.js').then(({ CATALOG, FIELDS, registerExtensions }) => {
    registerExtensions({
      'test-template-source': {
        catalog: {
          category: 'extensions',
          label: 'Template source extension',
          props: { label: 'Safe', template: 'marker' },
          fields: [
            { key: 'label', label: 'Label', type: 'text' },
            { key: 'template', label: 'Template', type: 'text' },
          ],
        },
      },
    });
    try {
      run(CATALOG);
    } finally {
      delete CATALOG['test-template-source'];
      delete FIELDS['test-template-source'];
    }
  });
}

test('capture rejects extension template sources even when declared text', () =>
  withTextTemplateExtension(() => {
    assert.throws(() =>
      U.captureBlock(
        [
          {
            id: 'ext',
            type: 'test-template-source',
            width: 2,
            height: 1,
            region: 'main',
            props: { label: 'Safe', template: 'marker' },
          },
        ],
        ['ext'],
        G,
      ),
    );
  }));

test('parse rejects extension template sources even when declared text', () =>
  withTextTemplateExtension(() => {
    const valid = U.captureBlock(
      [{ id: 'ext', type: 'test-template-source', width: 2, height: 1, region: 'main', props: { label: 'Safe' } }],
      ['ext'],
      G,
    );
    const imported = {
      ...valid,
      items: [{ ...valid.items[0], props: { ...valid.items[0].props, template: 'marker' } }],
    };
    assert.throws(() => U.parseTemplate(JSON.stringify(imported)));
  }));

test('validation rejects unknown types, executable source, unsafe merge keys and invalid geometry', () => {
  const good = U.capturePage(source());
  const invalid = [
    { ...good, items: [{ ...good.items[0], type: 'inject' }] },
    { ...good, items: [{ ...good.items[2], props: { ...good.items[2].props, template: '<script>x</script>' } }] },
    { ...good, items: [{ ...good.items[1], props: JSON.parse('{"label":"x","__proto__":{"polluted":true}}') }] },
    { ...good, items: [{ ...good.items[1], col: -1 }] },
    { ...good, items: [{ ...good.items[1], region: 'unknown' }] },
  ];
  const executableExtensionProp = {
    ...good,
    items: [{ ...good.items[1], props: { label: 'x', html: '<b>unsafe</b>' } }],
  };
  const invalidDeviceLayout = [
    { ...good.items[1], hideOn: ['desktop'] },
    { ...good.items[1], phoneOrder: 1000 },
    { ...good.items[1], phoneHeight: 0 },
  ].map((item) => ({ ...good, items: [item] }));
  for (const value of [...invalid, executableExtensionProp, ...invalidDeviceLayout])
    assert.throws(() => U.validateTemplate(value), JSON.stringify(value));
  const before = JSON.stringify(good);
  assert.throws(() =>
    U.parseTemplate('{"schema":"tessera-user-template","version":1,"kind":"page","layout":"grid","items":[]} trailing'),
  );
  assert.equal(JSON.stringify(good), before);
});

const G24 = { cols: 24, rowHeight: 44 };
const geometry = (items) => items.map(({ width, height, col, row }) => [width, height, col, row]);

test('documents record their source grid and instantiate unchanged without a target grid', () => {
  const block = U.captureBlock(source().widgets, ['editor-section'], G);
  assert.deepEqual(block.grid, G);
  assert.deepEqual(U.parseTemplate(U.serializeTemplate(block)).grid, G);
  assert.deepEqual(geometry(U.instantiateTemplate(block, (id) => id)), [
    [6, 3, 1, 2],
    [3, 1, 2, 3],
  ]);
});

test('instantiate converts 12 -> 24 columns like the clipboard (widths, cols, rows and phone rows scale)', () => {
  const widgets = source().widgets;
  widgets[1].phoneHeight = 2;
  const block = U.captureBlock(widgets, ['editor-section'], G);
  const made = U.instantiateTemplate(block, (id) => id, G24);
  assert.deepEqual(geometry(made), [
    [12, 6, 2, 4],
    [6, 2, 4, 6],
  ]);
  assert.equal(made[1].phoneHeight, 4);
  assert.equal(made[1].section, 'i0');
});

test('a 24-column template converts back to 12 columns, and a round trip keeps the geometry', () => {
  const original = U.captureBlock(source().widgets, ['editor-section'], G);
  const widgets24 = U.instantiateTemplate(original, (id) => `w${id}`, G24);
  const at24 = U.captureBlock(widgets24, ['wi0'], G24);
  assert.deepEqual(at24.grid, G24);
  assert.deepEqual(geometry(at24.items), [
    [12, 6, 2, 4],
    [6, 2, 4, 6],
  ]);
  assert.deepEqual(geometry(U.instantiateTemplate(at24, (id) => id, G)), geometry(original.items));
});

test('conversion clamps wide items to a narrower target grid', () => {
  const wide = U.captureBlock(
    [{ id: 'w', type: 'text', width: 24, height: 1, col: 0, row: 0, region: 'main', props: { label: 'Wide' } }],
    ['w'],
    G24,
  );
  assert.deepEqual(geometry(U.instantiateTemplate(wide, (id) => id, { cols: 12, rowHeight: 104 })), [[12, 1, 0, 0]]);
});

test('documents without a valid grid, or whose placed items overflow it, are rejected with the reason', () => {
  const good = U.captureBlock(source().widgets, ['editor-section'], G);
  const { grid, ...withoutGrid } = good;
  assert.throws(() => U.validateTemplate(withoutGrid), /invalid grid|document shape/);
  assert.throws(() => U.captureBlock(source().widgets, ['editor-section']), /invalid grid/);
  for (const bad of [
    { cols: 3, rowHeight: 104 },
    { cols: 12, rowHeight: 10 },
    { cols: 12.5, rowHeight: 104 },
    { cols: '12', rowHeight: 104 },
    { cols: 12 },
    { cols: 12, rowHeight: 104, extra: 1 },
    null,
  ])
    assert.throws(() => U.validateTemplate({ ...good, grid: bad }), /invalid grid/, JSON.stringify(bad));
  const { section, ...member } = good.items[1];
  assert.throws(
    () => U.validateTemplate({ ...good, items: [{ ...member, id: 'i0', col: 10, width: 3 }] }),
    /exceeds the grid columns/,
  );
  assert.equal(U.validateTemplate({ ...good, items: [{ ...member, id: 'i0', col: 9, width: 3 }] }).items[0].col, 9);
  assert.deepEqual(U.validateTemplate({ ...good, grid: G24 }).grid, G24);
  assert.throws(() => U.instantiateTemplate(good, (id) => id, { cols: 99, rowHeight: 104 }), /invalid grid/);
});
