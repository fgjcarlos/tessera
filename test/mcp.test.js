'use strict';
// The MCP server (#86, mcp/): every tool, against a fake Node-RED Admin API (test/helpers/fake-node-red.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { fakeNodeRed } = require('./helpers/fake-node-red.js');
const { createAdmin } = require('../mcp/lib/admin');
const { createServer } = require('../mcp/lib/server');
const { loadConfig } = require('../mcp/lib/config');

const ROOT = path.join(__dirname, '..');
const clone = (v) => JSON.parse(JSON.stringify(v));

const base = (extra = {}) => ({
  id: 'b1',
  type: 'tessera-base',
  name: 'Plant dashboard',
  path: 'tessera',
  title: 'Plant',
  gridCols: 12,
  rowHeight: 104,
  ...extra,
});
const page = (extra = {}) => ({
  id: 'p1',
  type: 'tessera-page',
  base: 'b1',
  title: 'Home',
  path: 'home',
  order: 0,
  layout: 'grid',
  regions: {},
  fit: false,
  fullWidth: false,
  replay: false,
  uiIcon: '',
  ...extra,
});
const widget = (id, type, extra = {}) => ({
  id,
  type: `tessera-${type}`,
  z: 'tab1',
  name: '',
  page: 'p1',
  region: 'main',
  width: 3,
  height: 1,
  order: 0,
  col: '',
  row: '',
  wires: [],
  ...extra,
});
// Nodes of the user's flows, none of them Tessera: the server must never change them (except for the wire it is asked for)
const userNodes = () => [
  { id: 'tab1', type: 'tab', label: 'Plant', disabled: false, info: 'mine', env: [] },
  { id: 'inj1', type: 'inject', z: 'tab1', name: 'tick', repeat: '1', x: 100, y: 100, wires: [['fn1']] },
  {
    id: 'fn1',
    type: 'function',
    z: 'tab1',
    name: 'f',
    func: 'return msg;',
    outputs: 1,
    x: 300,
    y: 100,
    wires: [['dbg1']],
  },
  { id: 'dbg1', type: 'debug', z: 'tab1', name: 'd', x: 500, y: 100, wires: [] },
  { id: 'grp1', type: 'group', z: 'tab1', name: 'mine', style: {}, nodes: ['inj1'], x: 80, y: 60, w: 200, h: 80 },
];
const seed = () => [...userNodes(), base(), page()];
const isTessera = (n) => n.type.startsWith('tessera-');
const geo = (n) => [n.col, n.row, n.width, n.height];
const orderOf = (flows, id) => flows.find((n) => n.id === id).order;

let counter = 0;
async function harness(opts = {}) {
  const nr = await fakeNodeRed({ flows: opts.flows ?? seed(), ...opts.nr });
  const root = opts.dashboardRoot ?? opts.nr?.httpNodeRoot ?? '';
  const admin = createAdmin({ url: nr.url, token: opts.token, dashboardUrl: nr.url + root });
  const server = createServer({ admin, dashboardPath: opts.dashboardPath, ids: () => `id${++counter}` });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(a);
  const call = async (name, args) => {
    const r = await client.callTool({ name, arguments: args ?? {} });
    const message = r.content[0].text;
    return { error: !!r.isError, message, data: r.isError ? null : JSON.parse(message) };
  };
  const close = async () => {
    await client.close();
    await nr.close();
  };
  const flows = () => nr.state.flows;
  return { call, client, close, state: nr.state, flows, node: (id) => flows().find((n) => n.id === id) };
}
const run = (fn, opts) => async () => {
  const h = await harness(opts);
  try {
    await fn(h);
  } finally {
    await h.close();
  }
};

// ------------------------------------------------------------ read tools
test(
  'the server lists the tools of the first cut',
  run(async ({ client }) => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [
      'add_widget',
      'create_page',
      'describe_widget',
      'get_dashboard',
      'list_pages',
      'list_widgets',
      'remove_widget',
      'update_widget',
      'wire_widget',
    ]);
    for (const t of tools) assert.ok(t.description && t.inputSchema.type === 'object', t.name);
  }),
);

test(
  'list_widgets and describe_widget answer from the installed catalog',
  run(async ({ call, state }) => {
    const catalog = await (await import('../ui/scripts/build-catalog.mjs')).buildCatalog();
    const all = (await call('list_widgets')).data;
    assert.deepEqual(
      all.map((w) => w.type),
      catalog.widgets.map((w) => w.type),
    );
    assert.deepEqual(
      all.find((w) => w.type === 'gauge'),
      {
        type: 'gauge',
        node: 'tessera-gauge',
        label: 'Gauge',
        category: 'indicators',
        description: 'Radial gauge with alarm zones',
        placement: 'grid',
        size: { width: 3, height: 3 },
        outputs: 0,
      },
    );
    assert.ok((await call('list_widgets', { category: 'controls' })).data.every((w) => w.category === 'controls'));
    assert.deepEqual(
      (await call('list_widgets', { query: 'radial' })).data.map((w) => w.type),
      ['gauge'],
    );

    const g = (await call('describe_widget', { type: 'tessera-gauge' })).data;
    assert.equal(g.node, 'tessera-gauge');
    assert.deepEqual(g.size, { width: 3, height: 3 });
    assert.ok(g.config.min && g.config.alarm && g.fields.some((f) => f.prop === 'decimals' && f.max === 6));
    assert.match(g.messages.input, /number within min..max/);

    const bad = await call('describe_widget', { type: 'gaugee' });
    assert.ok(bad.error);
    assert.match(bad.message, /Unknown widget type "gaugee"\. Known types: .*gauge/);
    assert.equal(state.deploys.length, 0);
  }),
);

test(
  'list_pages and get_dashboard summarise bases, pages, templates and the layout',
  run(
    async ({ call }) => {
      const pages = (await call('list_pages')).data;
      assert.equal(pages.bases.length, 1);
      assert.deepEqual(pages.bases[0].grid, { cols: 12, rowHeight: 104 });
      assert.deepEqual(pages.bases[0].pages, [
        { id: 'p1', title: 'Home', path: 'home', layout: 'grid', regions: ['main'], widgets: 1 },
      ]);
      assert.ok(pages.templates.some((t) => t.id === 'monitoring' && t.widgets === 6));
      assert.ok(pages.layouts.some((l) => l.id === 'band-sidebar' && l.regions.join() === 'band,main,side'));

      const d = (await call('get_dashboard', { page: 'home' })).data;
      assert.deepEqual(d.bases[0].pages[0].content.main, [
        { id: 'w1', type: 'stat', label: 'Temp', region: 'main', col: null, row: null, width: 3, height: 1 },
      ]);
      assert.ok((await call('get_dashboard', { page: 'nope' })).error);
    },
    { flows: [...seed(), widget('w1', 'stat', { label: 'Temp' })] },
  ),
);

// ------------------------------------------------------------ create_page
test(
  'create_page makes an empty page under the base: slug path, next order, one deploy at the rev read',
  run(async ({ call, state, node }) => {
    const r = (await call('create_page', { title: 'Líne 3 — Overview', icon: 'factory' })).data;
    assert.deepEqual(r.page, {
      id: r.page.id,
      title: 'Líne 3 — Overview',
      path: 'line-3-overview',
      layout: 'grid',
      base: 'b1',
    });
    assert.equal(r.deployed, true);
    assert.deepEqual(node(r.page.id), {
      id: r.page.id,
      type: 'tessera-page',
      base: 'b1',
      title: 'Líne 3 — Overview',
      path: 'line-3-overview',
      order: 1,
      layout: 'grid',
      regions: {},
      fit: false,
      fullWidth: false,
      replay: false,
      uiIcon: 'factory',
    });
    assert.deepEqual([state.deploys.length, state.deploys[0].type, state.deploys[0].rev], [1, 'nodes', 'r1']);
    assert.equal(r.rev, 'r2');
    const again = (await call('create_page', { title: 'Home' })).data; // the path "home" is taken
    assert.equal(node(again.page.id).path, 'home-2');
    assert.equal(node(again.page.id).order, 2);
  }),
);

test(
  'create_page from a template lays the widgets out as the builder does, in the Tessera UI flow and a group named after the page',
  run(async ({ call, flows }) => {
    const r = (await call('create_page', { template: 'monitoring' })).data;
    assert.equal(r.page.title, 'Monitoring');
    assert.deepEqual(
      r.widgets.map((w) => [w.type, w.col, w.row, w.width, w.height, w.region]),
      [
        ['stat', 0, 0, 3, 1, 'main'],
        ['stat', 3, 0, 3, 1, 'main'],
        ['stat', 6, 0, 3, 1, 'main'],
        ['stat', 9, 0, 3, 1, 'main'],
        ['gauge', 0, 1, 4, 3, 'main'],
        ['chart', 4, 1, 8, 3, 'main'],
      ],
    );
    assert.deepEqual(
      r.widgets.map((w) => orderOf(flows(), w.id)),
      [0, 1, 2, 3, 4, 5], // order = reading order
    );
    const tab = flows().find((n) => n.type === 'tab' && n.label === 'Tessera UI');
    const group = flows().find((n) => n.type === 'group' && n.z === tab.id);
    assert.equal(group.name, 'Monitoring');
    assert.deepEqual(
      group.nodes,
      r.widgets.map((w) => w.id),
    );
    const gauge = flows().find((n) => n.id === r.widgets[4].id);
    assert.deepEqual(
      [gauge.z, gauge.g, gauge.label, gauge.unit, gauge.max, gauge.page],
      [tab.id, group.id, 'Temperature', '°C', 40, r.page.id],
    );
    assert.equal(gauge.decimals, 1); // from the template props
    assert.equal(gauge.persist, ''); // editor defaults fill the rest
    const stat = flows().find((n) => n.id === r.widgets[0].id);
    assert.equal(stat.uiIcon, 'thermometer'); // the prop `icon` is the config key uiIcon
    assert.ok(!('icon' in stat));
    assert.deepEqual(stat.wires, []);
  }),
);

test(
  'create_page validates the template, layout, base and icon',
  run(async ({ call, state }) => {
    assert.match(
      (await call('create_page', { template: 'nope' })).message,
      /Unknown template "nope"\. Templates: monitoring/,
    );
    assert.match((await call('create_page', { title: 'x', layout: 'nope' })).message, /Unknown layout "nope"/);
    assert.match(
      (await call('create_page', { template: 'process-screen', layout: 'grid' })).message,
      /uses the layout "screen"/,
    );
    assert.match((await call('create_page', {})).message, /title is required/);
    assert.match((await call('create_page', { title: 'x', icon: 'Not An Icon' })).message, /Lucide icon name/);
    assert.match(
      (await call('create_page', { title: 'x', base: 'zzz' })).message,
      /Unknown base "zzz"\. Bases: b1 \(path "tessera"/,
    );
    assert.equal(state.deploys.length, 0);
    const screen = (await call('create_page', { template: 'process-screen' })).data;
    assert.equal(screen.page.layout, 'screen');
  }),
);

test(
  'with several bases create_page takes a base (id or path); the default is the first',
  run(
    async ({ call, node }) => {
      assert.equal(node((await call('create_page', { title: 'A' })).data.page.id).base, 'b1');
      assert.equal(node((await call('create_page', { title: 'B', base: 'b2' })).data.page.id).base, 'b2');
      assert.equal(node((await call('create_page', { title: 'C', base: 'second' })).data.page.id).base, 'b2');
      const d = (await call('list_pages')).data;
      assert.deepEqual(
        d.bases.map((b) => [b.id, b.path, b.pages.length]),
        [
          ['b1', 'tessera', 2],
          ['b2', 'second', 3],
        ],
      );
    },
    {
      flows: [
        ...seed(),
        base({ id: 'b2', path: 'second', name: 'Second' }),
        page({ id: 'p2', base: 'b2', title: 'Other', path: 'other' }),
      ],
    },
  ),
);

test(
  'without a tessera-base there is no dashboard to read the catalog from, and nothing is deployed',
  run(
    async ({ call, state }) => {
      const r = await call('create_page', { title: 'x' });
      assert.ok(r.error);
      assert.match(r.message, /No dashboard to read the catalog from: there is no tessera-base/);
      assert.equal(state.deploys.length, 0);
    },
    { flows: userNodes() },
  ),
);

// ------------------------------------------------------------ add_widget and placement
test(
  'add_widget places in the first free cell with the catalog size, writing the cells of widgets that had none',
  run(
    async ({ call, flows, node }) => {
      const P = await import('../ui/src/lib/placement.js');
      const items = P.autoPlace([{ id: 'w1', col: null, row: null, w: 3, h: 1 }], 12);
      const want = P.firstFree(items, 3, 3, { row: 0, col: 0 }, 12);
      const r = (
        await call('add_widget', {
          type: 'gauge',
          page: 'Home',
          config: { label: 'Oil', min: 10, unit: 'bar' },
        })
      ).data;
      assert.deepEqual([r.widget.col, r.widget.row], [want.col, want.row]);
      assert.deepEqual(geo(node(r.widget.id)), [3, 0, 3, 3]);
      assert.deepEqual(geo(node('w1')), [0, 0, 3, 1]); // the unplaced widget got the cell auto-flow showed
      assert.deepEqual([node('w1').order, node(r.widget.id).order], [0, 1]);
      assert.deepEqual(r.moved, [{ id: 'w1', type: 'stat', col: 0, row: 0 }]);
      const g = node(r.widget.id);
      assert.deepEqual([g.label, g.min, g.unit, g.max, g.page, g.region], ['Oil', 10, 'bar', 100, 'p1', 'main']);
      // the next ones fill the row, then the free cells below the stat
      const next = [];
      for (let i = 0; i < 3; i++) next.push((await call('add_widget', { type: 'gauge', page: 'p1' })).data.widget);
      assert.deepEqual(
        next.map((w) => [w.col, w.row]),
        [
          [6, 0],
          [9, 0],
          [0, 1],
        ],
      );
      assert.equal(flows().filter((n) => n.type === 'tessera-gauge').length, 4);
      const stat = (await call('add_widget', { type: 'stat', page: 'p1', config: { icon: 'zap' } })).data.widget; // a prop name is accepted
      assert.equal(node(stat.id).uiIcon, 'zap');
      assert.ok(!('icon' in node(stat.id)));
    },
    { flows: [...seed(), widget('w1', 'stat', { label: 'Temp' })] },
  ),
);

test(
  'add_widget scales the catalog size to the dashboard grid and never assumes 12 columns',
  run(
    async ({ call, node }) => {
      const { sizeIn } = await import('../ui/src/lib/grid-convert.js');
      assert.deepEqual(sizeIn([3, 3], { cols: 24, rowHeight: 44 }), [6, 6]);
      const a = (await call('add_widget', { type: 'gauge', page: 'p1' })).data.widget;
      assert.deepEqual([a.col, a.row, a.width, a.height], [0, 0, 6, 6]);
      for (let i = 0; i < 3; i++) await call('add_widget', { type: 'gauge', page: 'p1' });
      const fifth = (await call('add_widget', { type: 'gauge', page: 'p1' })).data.widget; // 4 × 6 = 24 columns
      assert.deepEqual([fifth.col, fifth.row], [0, 6]);
      assert.match(
        (await call('add_widget', { type: 'gauge', page: 'p1', width: 25 })).message,
        /width must be a whole number from 1 to 24/,
      );
      assert.equal(node(a.id).width, 6);
    },
    { flows: [...userNodes(), base({ gridCols: 24, rowHeight: 44 }), page()] },
  ),
);

test(
  'add_widget measures rows with the dashboard gap (#385): None changes the scaled size, Normal does not',
  run(
    async ({ call }) => {
      const a = (await call('add_widget', { type: 'gauge', page: 'p1' })).data.widget;
      // 3 rows of 104 px with no gap = 312 px = 7.1 rows of 44 (6 with the 16 px gap)
      assert.deepEqual([a.width, a.height], [6, 7]);
      assert.deepEqual((await call('list_pages', {})).data.bases[0].grid, { cols: 24, rowHeight: 44, gap: 'none' });
    },
    { flows: [...userNodes(), base({ gridCols: 24, rowHeight: 44, gap: 'none' }), page()] },
  ),
);

test(
  'add_widget at a cell keeps it and pushes what it overlaps down, as the builder does',
  run(
    async ({ call, node }) => {
      const P = await import('../ui/src/lib/placement.js');
      const before = [
        { id: 'a', col: 0, row: 0, w: 4, h: 2 },
        { id: 'b', col: 4, row: 0, w: 4, h: 2 },
      ];
      const want = P.resolve([...before, { id: 'new', col: 2, row: 0, w: 3, h: 3 }], ['new'], 12);
      const r = (await call('add_widget', { type: 'gauge', page: 'p1', col: 2, row: 0 })).data;
      assert.deepEqual([r.widget.col, r.widget.row], [2, 0]);
      for (const id of ['a', 'b']) {
        const w = want.find((x) => x.id === id);
        assert.deepEqual([node(id).col, node(id).row], [w.col, w.row]);
      }
      assert.deepEqual(
        r.moved.map((m) => [m.id, m.col, m.row]),
        [
          ['a', 0, 3],
          ['b', 4, 3],
        ],
      );
      assert.deepEqual([node('a').order, node('b').order, node(r.widget.id).order], [1, 2, 0]); // reading order
      assert.match(
        (await call('add_widget', { type: 'gauge', page: 'p1', col: 11, row: 0 })).message,
        /col must be a whole number from 0 to 9/,
      );
      assert.match(
        (await call('add_widget', { type: 'gauge', page: 'p1', col: 1 })).message,
        /col and row go together/,
      );
    },
    {
      flows: [
        ...seed(),
        widget('a', 'stat', { width: 4, height: 2, col: 0, row: 0 }),
        widget('b', 'stat', { width: 4, height: 2, order: 1, col: 4, row: 0 }),
      ],
    },
  ),
);

test(
  'add_widget puts widgets in the Tessera UI flow, in the group of their page; notifications go to Feedback',
  run(async ({ call, flows, node }) => {
    const a = (await call('add_widget', { type: 'gauge', page: 'p1' })).data.widget;
    const b = (await call('add_widget', { type: 'switch', page: 'p1' })).data.widget;
    const tabs = flows().filter((n) => n.type === 'tab' && n.label === 'Tessera UI');
    assert.equal(tabs.length, 1);
    const groups = flows().filter((n) => n.type === 'group' && n.z === tabs[0].id);
    assert.deepEqual(
      groups.map((g) => [g.name, g.nodes]),
      [['Home', [a.id, b.id]]],
    );
    for (const id of [a.id, b.id]) assert.deepEqual([node(id).z, node(id).g], [tabs[0].id, groups[0].id]);
    assert.deepEqual(node(b.id).wires, [[]]); // a switch has an output
    assert.deepEqual(node(a.id).wires, []);
    assert.ok(groups[0].w > 0 && groups[0].h > 0 && groups[0].x <= node(a.id).x);
    const n = (await call('add_widget', { type: 'notification' })).data.widget;
    assert.equal(flows().find((g) => g.type === 'group' && g.name === 'Feedback').nodes[0], n.id);
    assert.match((await call('add_widget', { type: 'notification', page: 'p1' })).message, /has no position/);
  }),
);

test(
  'add_widget in the regions of the page layout; a column region has no cells',
  run(
    async ({ call, node }) => {
      const side = (await call('add_widget', { type: 'gauge', page: 'p1', region: 'side' })).data.widget;
      assert.deepEqual([side.region, side.col, side.row], ['side', null, null]);
      assert.deepEqual([node(side.id).col, node(side.id).row], ['', '']);
      const main = (await call('add_widget', { type: 'gauge', page: 'p1', region: 'main' })).data.widget;
      assert.deepEqual([main.col, main.row], [0, 0]);
      assert.match(
        (await call('add_widget', { type: 'gauge', page: 'p1', region: 'side', col: 0, row: 0 })).message,
        /is a column: it has no cells/,
      );
      assert.match(
        (await call('add_widget', { type: 'gauge', page: 'p1', region: 'band' })).message,
        /Region "band" is not in the layout "sidebar-right".*Regions: main, side/,
      );
    },
    { flows: [...userNodes(), base(), page({ layout: 'sidebar-right' })] },
  ),
);

test(
  'add_widget validates the type, page and config against the catalog and deploys nothing on error',
  run(async ({ call, state, flows }) => {
    const before = clone(flows());
    const errors = [
      [{ type: 'gauge' }, /page is required/],
      [{ type: 'gauge', page: 'nope' }, /Unknown page "nope"\. Pages: p1 \("Home", path "home"\)/],
      [{ type: 'speedometer', page: 'p1' }, /Unknown widget type "speedometer"/],
      [
        { type: 'gauge', page: 'p1', config: { bogus: 1 } },
        /"bogus" is not a config key of tessera-gauge\. Valid keys: .*min.*describe_widget "gauge"/,
      ],
      [{ type: 'gauge', page: 'p1', config: { min: 'low' } }, /min must be a number/],
      [{ type: 'gauge', page: 'p1', config: { decimals: 9 } }, /decimals must be at most 6/],
      [{ type: 'gauge', page: 'p1', config: { persist: 'maybe' } }, /persist must be one of: "", "yes", "no"/],
      [{ type: 'gauge', page: 'p1', config: { label: 5 } }, /label must be a string/],
      [{ type: 'gauge', page: 'p1', config: { page: 'p9' } }, /"page" has its own argument/],
      [{ type: 'gauge', page: 'p1', config: { wires: [] } }, /"wires" is not a config key/],
      [{ type: 'gauge', page: 'p1', config: { id: 'x' } }, /"id" is not a config key/],
      ...['constructor', 'toString', 'valueOf', 'hasOwnProperty'].map((k) => [
        { type: 'gauge', page: 'p1', config: JSON.parse(`{"${k}": 1}`) },
        new RegExp(`"${k}" is not a config key of tessera-gauge`),
      ]),
      [{ type: 'gauge', page: 'p1', height: 0 }, /height must be a whole number from 1 to 99/],
      [{ type: 'table', page: 'p1', config: { columns: 'a,b' } }, /columns must be an array/],
      [{ type: 'chart', page: 'p1', config: { gaps: 'yes' } }, /gaps must be true or false/],
      [
        { type: 'gauge', page: 'p1', config: 'x' },
        /Invalid arguments for tool add_widget:.*expected record, received string at config/,
      ],
    ];
    for (const [args, re] of errors) {
      const r = await call('add_widget', args);
      assert.ok(r.error, JSON.stringify(args));
      assert.match(r.message, re, JSON.stringify(args));
    }
    assert.equal(state.deploys.length, 0);
    assert.deepEqual(flows(), before);
  }),
);

// ------------------------------------------------------------ update, remove, wire
const widgetFlows = () => [
  ...seed(),
  widget('a', 'gauge', { label: 'A', width: 3, height: 3, col: 0, row: 0, min: 0, max: 100 }),
  widget('b', 'gauge', { label: 'B', width: 3, height: 3, order: 1, col: 3, row: 0, min: 0, max: 100 }),
  widget('btn', 'button', { width: 2, order: 2, col: 6, row: 0, wires: [[]] }),
];

test(
  'update_widget changes config, size and cell; neighbours are pushed down; other nodes are refused',
  run(
    async ({ call, node, state }) => {
      const r = (await call('update_widget', { id: 'a', config: { label: 'Pressure', max: 250 } })).data;
      assert.equal(r.widget.label, 'Pressure');
      assert.deepEqual([node('a').max, node('a').label], [250, 'Pressure']);

      const grown = (await call('update_widget', { id: 'a', width: 5 })).data; // now overlaps b
      assert.deepEqual([grown.widget.width, node('b').col, node('b').row], [5, 3, 3]);
      assert.deepEqual(
        grown.moved.map((m) => m.id),
        ['b'],
      );

      const moved = (await call('update_widget', { id: 'a', col: 7, row: 0 })).data;
      assert.deepEqual([moved.widget.col, moved.widget.row], [7, 0]);
      assert.match(
        (await call('update_widget', { id: 'a', col: 9, row: 0 })).message,
        /col must be a whole number from 0 to 7/,
      );

      const same = await call('update_widget', { id: 'a', config: { max: 250 } }); // nothing changes: no deploy
      assert.equal(same.data.deployed, false);
      const deploys = state.deploys.length;

      for (const id of ['fn1', 'b1', 'p1', 'tab1']) {
        const bad = await call('update_widget', { id, config: { name: 'x' } });
        assert.ok(bad.error, id);
        assert.match(bad.message, /is not a Tessera widget: it is left untouched/);
      }
      assert.match((await call('update_widget', { id: 'zzz' })).message, /There is no node with id "zzz"/);
      assert.match((await call('update_widget', { id: 'a', config: { nope: 1 } })).message, /not a config key/);
      assert.equal(state.deploys.length, deploys);
    },
    { flows: widgetFlows() },
  ),
);

test(
  'remove_widget deletes a widget and its group entry, lists what is still wired to it, and refuses other nodes',
  run(
    async ({ call, flows, node }) => {
      await call('add_widget', { type: 'gauge', page: 'p1' }); // creates the Tessera UI group
      const g = flows().find((n) => n.type === 'group' && n.name === 'Home');
      const r = (await call('remove_widget', { id: 'a' })).data;
      assert.equal(r.removed.id, 'a');
      assert.deepEqual(r.stillWiredFrom, ['inj2']);
      assert.equal(node('a'), undefined);
      const own = (await call('remove_widget', { id: g.nodes[0] })).data;
      assert.equal(own.removed.id, g.nodes[0]);
      assert.deepEqual(node(g.id).nodes, []);
      for (const id of ['fn1', 'b1', 'tab1']) {
        const bad = await call('remove_widget', { id });
        assert.ok(bad.error);
        assert.ok(node(id), `${id} is still there`);
      }
      assert.deepEqual(node('inj2').wires, [['a']]); // the user's node is not rewritten
    },
    { flows: [...widgetFlows(), { id: 'inj2', type: 'inject', z: 'tab1', name: '', x: 1, y: 1, wires: [['a']] }] },
  ),
);

test(
  'wire_widget adds one wire, from a widget output or into a widget input, and touches nothing else',
  run(
    async ({ call, node, flows, state }) => {
      const before = clone(flows());
      const out = (await call('wire_widget', { widget: 'btn', node: 'fn1' })).data; // button → function
      assert.deepEqual([out.from, out.to, out.already], ['btn', 'fn1', false]);
      assert.deepEqual(node('btn').wires, [['fn1']]);
      const into = (await call('wire_widget', { widget: 'a', node: 'inj1' })).data; // inject → gauge (a gauge has no output)
      assert.deepEqual([into.from, into.to], ['inj1', 'a']);
      assert.deepEqual(node('inj1').wires, [['fn1', 'a']]);
      // only those two nodes differ from before, and only in their wires
      const changed = flows().filter((n) => JSON.stringify(n) !== JSON.stringify(before.find((b) => b.id === n.id)));
      assert.deepEqual(changed.map((n) => n.id).sort(), ['btn', 'inj1']);
      for (const n of changed) assert.deepEqual({ ...n, wires: 0 }, { ...before.find((b) => b.id === n.id), wires: 0 });

      const deploys = state.deploys.length;
      assert.equal((await call('wire_widget', { widget: 'btn', node: 'fn1' })).data.already, true);
      assert.equal(state.deploys.length, deploys); // nothing to deploy
      const errors = [
        [{ widget: 'a', node: 'fn1', direction: 'output' }, /has no output/],
        [{ widget: 'btn', node: 'fn1', port: 3 }, /has 1 output\(s\): port 3 does not exist/],
        [{ widget: 'a', node: 'dbg1', direction: 'input' }, /debug \(dbg1\) has 0 output\(s\)/],
        [{ widget: 'fn1', node: 'a' }, /is not a Tessera widget/],
        [{ widget: 'a', node: 'zzz' }, /There is no node with id "zzz"/],
        [{ widget: 'a', node: 'b1' }, /not a node of a flow/],
        [{ widget: 'a', node: 'a', direction: 'input' }, /cannot be wired to itself/],
      ];
      for (const [args, re] of errors) {
        const r = await call('wire_widget', args);
        assert.ok(r.error, JSON.stringify(args));
        assert.match(r.message, re, JSON.stringify(args));
      }
      assert.equal(state.deploys.length, deploys);
    },
    { flows: widgetFlows() },
  ),
);

// ------------------------------------------------------------ safety
test('a change made in Node-RED meanwhile (rev mismatch) is refused and nothing is overwritten', async () => {
  let bumped = false;
  const beforeDeploy = (s) => {
    if (!bumped) [bumped, s.rev] = [true, 'r-editor']; // the editor deploys between the read and the write
  };
  await run(
    async ({ call, state, flows }) => {
      const r = await call('add_widget', { type: 'gauge', page: 'p1' });
      assert.ok(r.error);
      assert.match(r.message, /flows changed in Node-RED since they were read.*nothing was deployed/);
      assert.deepEqual(state.deploys, []);
      assert.equal(
        flows().some((n) => n.type === 'tessera-gauge'),
        false,
      );
      // read again, the same call works
      assert.equal((await call('add_widget', { type: 'gauge', page: 'p1' })).data.deployed, true);
    },
    { nr: { beforeDeploy } },
  )();
});

test(
  'whatever the tools do, the nodes that are not Tessera are returned as they were',
  run(async ({ call, flows }) => {
    const mine = userNodes();
    const page2 = (await call('create_page', { template: 'monitoring' })).data.page;
    const w = (await call('add_widget', { type: 'switch', page: page2.id })).data.widget;
    await call('update_widget', { id: w.id, config: { label: 'Pump' }, width: 4 });
    await call('add_widget', { type: 'notification' });
    await call('remove_widget', { id: w.id });
    for (const n of mine)
      assert.deepEqual(
        flows().find((x) => x.id === n.id),
        n,
        n.id,
      );
    // every node written is a Tessera node, or the tab and groups the builder also writes
    const created = flows().filter((n) => !mine.some((m) => m.id === n.id) && !['b1', 'p1'].includes(n.id));
    assert.ok(created.every((n) => isTessera(n) || n.type === 'tab' || n.type === 'group'));
    assert.equal(flows().filter((n) => n.type === 'tab').length, 2);
  }),
);

// ------------------------------------------------------------ connection and config
test('the Admin API token goes as a bearer; without it the error says what to set', async () => {
  const noToken = await harness({ nr: { token: 's3cret' } });
  const r = await noToken.call('list_pages');
  assert.ok(r.error);
  assert.match(r.message, /refused the flows request \(401\).*TESSERA_NODE_RED_TOKEN/);
  await noToken.close();
  const ok = await harness({ nr: { token: 's3cret' }, token: 's3cret' });
  assert.equal((await ok.call('list_pages')).error, false);
  assert.equal((await ok.call('add_widget', { type: 'gauge', page: 'p1' })).data.deployed, true);
  await ok.close();
});

test('the catalog is read from the dashboard path under httpNodeRoot; the path comes from the base or the settings', async () => {
  const lost = await harness({ nr: { httpNodeRoot: '/api' }, dashboardRoot: '' }); // TESSERA_DASHBOARD_URL missing the root
  const r = await lost.call('list_widgets');
  assert.ok(r.error);
  assert.match(r.message, /Cannot read the catalog at .*\/tessera\/catalog\.json \(404\).*TESSERA_DASHBOARD_URL/);
  await lost.close();
  const root = await harness({ nr: { httpNodeRoot: '/api' } });
  assert.ok((await root.call('list_widgets')).data.length > 20);
  assert.ok(root.state.requests.includes('GET /api/tessera/catalog.json'));
  await root.close();
  const own = await harness({ nr: { path: 'plant' }, flows: [...userNodes(), base({ path: '/plant/' }), page()] });
  assert.ok((await own.call('list_widgets')).data.length > 20); // the path comes from the tessera-base
  await own.close();
  const set = await harness({ flows: userNodes(), dashboardPath: '/tessera/' }); // no base yet: the setting
  assert.ok((await set.call('list_widgets')).data.length > 20);
  await set.close();
});

test('an unreachable Node-RED is reported, not thrown', async () => {
  const server = createServer({ admin: createAdmin({ url: 'http://127.0.0.1:9' }) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 't', version: '0' });
  await client.connect(a);
  const r = await client.callTool({ name: 'list_pages', arguments: {} });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /Cannot reach Node-RED at http:\/\/127\.0\.0\.1:9\/flows/);
  await client.close();
});

test('loadConfig reads the environment and refuses bad values', () => {
  assert.deepEqual(loadConfig({}), {
    url: 'http://127.0.0.1:1880',
    token: '',
    dashboardUrl: 'http://127.0.0.1:1880',
    dashboardPath: '',
    deployType: 'nodes',
  });
  assert.deepEqual(
    loadConfig({
      TESSERA_NODE_RED_URL: 'https://nr.example/admin/',
      TESSERA_NODE_RED_TOKEN: 't',
      TESSERA_DASHBOARD_URL: 'https://nr.example/api',
      TESSERA_DASHBOARD_PATH: '/plant/',
      TESSERA_DEPLOY_TYPE: 'full',
    }),
    {
      url: 'https://nr.example/admin',
      token: 't',
      dashboardUrl: 'https://nr.example/api',
      dashboardPath: 'plant',
      deployType: 'full',
    },
  );
  assert.throws(() => loadConfig({ TESSERA_NODE_RED_URL: 'nr.local' }), /TESSERA_NODE_RED_URL is not a URL/);
  assert.throws(() => loadConfig({ TESSERA_NODE_RED_URL: 'ftp://x' }), /must be http or https/);
  assert.throws(
    () => loadConfig({ TESSERA_DEPLOY_TYPE: 'reload' }),
    /TESSERA_DEPLOY_TYPE must be one of nodes, flows, full/,
  );
});

test('the deployment type is the one configured', async () => {
  const nr = await fakeNodeRed({ flows: seed() });
  const admin = createAdmin({ url: nr.url, deployType: 'full' });
  const { flows, rev } = await admin.getFlows();
  await admin.deploy(flows, rev);
  assert.equal(nr.state.deploys[0].type, 'full');
  await nr.close();
});

test('the server answers over stdio: initialize, tools/list and a tool call', async () => {
  const nr = await fakeNodeRed({ flows: seed() });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT, 'mcp', 'bin', 'tessera-mcp.js')],
    env: { PATH: process.env.PATH, TESSERA_NODE_RED_URL: nr.url },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'smoke', version: '0' });
  try {
    await client.connect(transport);
    assert.equal(client.getServerVersion().name, 'tessera-mcp');
    assert.match(client.getInstructions(), /Builds Tessera dashboards/);
    assert.equal((await client.listTools()).tools.length, 9);
    const r = await client.callTool({ name: 'list_pages', arguments: {} });
    assert.equal(JSON.parse(r.content[0].text).bases[0].pages[0].title, 'Home');
  } finally {
    await client.close();
    await nr.close();
  }
});

// ------------------------------------------------------------ packaging
test('the package is versioned with the root, ships its own files and stays out of the main tarball', () => {
  const root = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const mcp = JSON.parse(fs.readFileSync(path.join(ROOT, 'mcp', 'package.json'), 'utf8'));
  assert.equal(mcp.name, '@fgjcarlos/tessera-mcp');
  assert.equal(
    mcp.version,
    root.version,
    'mcp/package.json is synced by the root `version` script (mcp/scripts/sync-version.js)',
  );
  assert.ok(root.workspaces.includes('mcp'));
  assert.ok(!root.files.some((f) => f === 'mcp' || f.startsWith('mcp/')), 'the main package must not pack mcp/');
  assert.equal(
    root.scripts.version,
    'node mcp/scripts/sync-version.js && git add mcp/package.json create-widget/package.json package-lock.json',
  );
  assert.deepEqual(mcp.bin, { 'tessera-mcp': 'bin/tessera-mcp.js' });
  for (const f of mcp.files) assert.ok(fs.existsSync(path.join(ROOT, 'mcp', f)), f);
  assert.ok(fs.statSync(path.join(ROOT, 'mcp', 'bin', 'tessera-mcp.js')).mode & 0o111, 'the bin is executable');
});

test('admin: the catalog is fetched without the Admin API token (the dashboard URL may be another host)', async () => {
  const seen = [];
  const fetch = async (u, opts) => {
    seen.push([u, opts.headers.Authorization]);
    return new Response(
      JSON.stringify(u.endsWith('catalog.json') ? { schemaVersion: 1, widgets: {} } : { rev: 'r', flows: [] }),
    );
  };
  const admin = createAdmin({ url: 'http://nr', dashboardUrl: 'http://other', token: 'SECRET', fetch });
  await admin.getCatalog('tessera');
  await admin.getFlows();
  assert.deepEqual(seen, [
    ['http://other/tessera/catalog.json', undefined],
    ['http://nr/flows', 'Bearer SECRET'],
  ]);
});

test('admin: a 401 with a token set says the token lacks a permission, not that it is missing', async () => {
  const fetch = async () => new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 });
  const withToken = createAdmin({ url: 'http://nr', token: 'T', fetch });
  await assert.rejects(withToken.deploy([], 'r'), /flows\.write/);
  const without = createAdmin({ url: 'http://nr', fetch });
  await assert.rejects(without.getFlows(), /set TESSERA_NODE_RED_TOKEN/);
});

// ------------------------------------------------------------ review follow-ups
test(
  'update_widget refuses inherited object keys as config, with no deploy',
  run(
    async ({ call, state }) => {
      for (const k of ['constructor', 'toString', 'valueOf', 'hasOwnProperty']) {
        const r = await call('update_widget', { id: 'a', config: JSON.parse(`{"${k}": 1}`) });
        assert.ok(r.error, k);
        assert.match(r.message, new RegExp(`"${k}" is not a config key of tessera-gauge`));
      }
      assert.equal(state.deploys.length, 0);
    },
    { flows: widgetFlows() },
  ),
);

test(
  'update_widget keeps a widget inside the grid when it grows near the right edge (the builder clamps the column)',
  run(
    async ({ call, node }) => {
      const r = (await call('update_widget', { id: 'edge', width: 6 })).data;
      assert.deepEqual([r.widget.col, r.widget.width], [6, 6]); // 9 + 6 would be 15 > 12: moved left, not cut
      assert.ok(node('edge').col + node('edge').width <= 12);
      const g = await call('update_widget', { id: 'edge', width: 13 });
      assert.match(g.message, /width must be a whole number from 1 to 12/);
      const c = await call('update_widget', { id: 'edge', col: 10, row: 0 }); // width 6 does not fit at col 10
      assert.match(c.message, /col must be a whole number from 0 to 6/);
    },
    { flows: [...seed(), widget('edge', 'gauge', { width: 3, height: 3, col: 9, row: 0 })] },
  ),
);

test('a timeout on the deploy says it may have been applied; a failed read says Cannot reach', async () => {
  const nr = await fakeNodeRed({ flows: seed() });
  const abort = (url, opts) => {
    if (opts?.method === 'POST') {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      return Promise.reject(err);
    }
    return fetch(url, opts);
  };
  const admin = createAdmin({ url: nr.url, fetch: abort });
  const { flows, rev } = await admin.getFlows();
  await assert.rejects(
    admin.deploy(flows, rev),
    /deploy may have been applied.*get_dashboard.*before (retrying|repeating)/s,
  );
  // the body of a read that stalls (text() rejects) is a connection error too, not an unhandled one
  const stall = async (url, opts) => ({
    ok: true,
    status: 200,
    text: () => Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
  });
  await assert.rejects(createAdmin({ url: nr.url, fetch: stall }).getFlows(), /Cannot reach Node-RED/);
  await nr.close();
});

test('a widget type the catalog gained after the first read is found: the catalog is read again once before failing', async () => {
  const { realCatalog } = require('./helpers/fake-node-red.js');
  const full = await realCatalog();
  const old = clone(full);
  old.widgets = old.widgets.filter((w) => w.type !== 'gauge');
  let reads = 0;
  const admin = {
    getFlows: async () => ({ flows: seed(), rev: 'r1' }),
    getCatalog: async () => (++reads === 1 ? old : full),
    deploy: async () => 'r2',
  };
  const server = createServer({ admin, ids: () => `x${++counter}` });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 't', version: '0' });
  await client.connect(a);
  const call = async (name, arguments_) =>
    JSON.parse((await client.callTool({ name, arguments: arguments_ })).content[0].text);
  assert.ok((await call('list_widgets')).every((w) => w.type !== 'gauge'));
  const r = await call('add_widget', { type: 'gauge', page: 'p1' }); // Tessera was upgraded meanwhile
  assert.equal(r.widget.type, 'gauge');
  assert.equal(reads, 2);
  const bad = await client.callTool({ name: 'add_widget', arguments: { type: 'nope', page: 'p1' } });
  assert.match(bad.content[0].text, /Unknown widget type "nope"/);
  assert.equal(reads, 3); // one more read for the miss, then it fails
  await client.close();
});

// wire_widget across tabs: Node-RED wires only inside one tab
const otherTab = () => [{ id: 'tab2', type: 'tab', label: 'Logic', disabled: false, info: '', env: [] }];
const tessTab = (...ids) => [
  { id: 'ui', type: 'tab', label: 'Tessera UI', disabled: false, info: '', env: [] },
  { id: 'gH', type: 'group', z: 'ui', name: 'Home', style: { label: true }, nodes: ids, x: 0, y: 0, w: 10, h: 10 },
];
const onUi = (id, type, extra = {}) => widget(id, type, { z: 'ui', g: 'gH', ...extra });
const logic = () => ({
  id: 'logic1',
  type: 'function',
  z: 'tab2',
  name: 'logic',
  func: '',
  outputs: 1,
  x: 1,
  y: 1,
  wires: [[]],
});

test(
  'wire_widget to a node on another tab moves the widget to that tab when it has no wires on its own',
  run(
    async ({ call, node, flows }) => {
      const userBefore = clone(
        flows().filter((n) => (!isTessera(n) && n.id !== 'gH' && n.type !== 'tab') || n.id === 'tab2'),
      );
      const r = (await call('wire_widget', { widget: 'btn', node: 'logic1' })).data;
      assert.equal(r.deployed, true);
      assert.deepEqual(r.movedToTab, { id: 'tab2', label: 'Logic' });
      assert.deepEqual(node('btn').wires, [['logic1']]);
      assert.equal(node('btn').z, 'tab2');
      assert.equal(node('btn').g, undefined); // left the Tessera UI group
      assert.deepEqual(node('gH').nodes, ['gau']); // the group no longer lists it
      assert.deepEqual(
        flows()
          .filter((n) => (!isTessera(n) && n.id !== 'gH' && n.type !== 'tab') || n.id === 'tab2')
          .map((n) => (n.id === 'logic1' ? { ...n, wires: 0 } : n)),
        userBefore.map((n) => (n.id === 'logic1' ? { ...n, wires: 0 } : n)),
      ); // the user's nodes and groups are as they were
      // an input wire works the same: the second widget joins the first on that tab
      const g = (await call('wire_widget', { widget: 'gau', node: 'logic1' })).data;
      assert.equal(g.movedToTab.id, 'tab2');
      assert.deepEqual(node('logic1').wires, [['gau']]);
      // already on the same tab: nothing moves
      const same = (await call('wire_widget', { widget: 'gau', node: 'logic1' })).data;
      assert.equal(same.movedToTab, undefined);
    },
    {
      flows: [
        ...seed(),
        ...otherTab(),
        logic(),
        ...tessTab(['btn', 'gau']),
        onUi('btn', 'button', { wires: [[]], width: 2 }),
        onUi('gau', 'gauge', { width: 3, height: 3 }),
      ].map((n) => (n.id === 'gH' ? { ...n, nodes: ['btn', 'gau'] } : n)),
    },
  ),
);

test(
  'wire_widget refuses a node on another tab when the widget already has wires on its tab, and deploys nothing',
  run(
    async ({ call, state, flows }) => {
      const before = clone(flows());
      for (const args of [
        { widget: 'btn', node: 'logic1' }, // btn → other on its own tab
        { widget: 'gau', node: 'logic1' }, // other → gau on its own tab
      ]) {
        const r = await call('wire_widget', args);
        assert.ok(r.error);
        assert.match(
          r.message,
          /different flows \(tabs\).*already wired to .*Tessera UI.*Node-RED wires only within one tab/s,
        );
      }
      assert.equal(state.deploys.length, 0);
      assert.deepEqual(flows(), before);
    },
    {
      flows: [
        ...seed(),
        ...otherTab(),
        logic(),
        ...tessTab(),
        { id: 'peer', type: 'debug', z: 'ui', name: 'p', x: 1, y: 1, wires: [] },
        onUi('btn', 'button', { wires: [['peer']] }),
        onUi('gau', 'gauge', { width: 3, height: 3 }),
        { id: 'src', type: 'inject', z: 'ui', name: 's', x: 1, y: 1, wires: [['gau']] },
      ],
    },
  ),
);

test('config keys are looked up as own keys: an own "__proto__" or an inherited name is not a key', async () => {
  const model = require('../mcp/lib/model.js');
  const { realCatalog } = require('./helpers/fake-node-red.js');
  const catalog = await realCatalog();
  for (const k of ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty'])
    assert.throws(
      () =>
        model.addWidget(seed(), catalog, { type: 'gauge', page: 'p1', config: JSON.parse(`{"${k}": 1}`) }, () => 'n1'),
      new RegExp(`"${k}" is not a config key of tessera-gauge`),
      k,
    );
});

// ------------------------------------------------------------ #479: waitFor and the second output
test(
  'add_widget and update_widget set outputs from waitFor, and going back to 1 drops port 2 and says so',
  run(async ({ call, node }) => {
    const plain = (await call('add_widget', { type: 'switch', page: 'p1' })).data.widget.id;
    assert.equal(node(plain).outputs, 1);
    assert.equal(node(plain).wires.length, 1);

    const added = await call('add_widget', { type: 'slider', page: 'p1', config: { waitFor: 5 } });
    const id = added.data.widget.id;
    assert.equal(node(id).outputs, 2);
    assert.deepEqual(node(id).wires, [[], []]);

    await call('wire_widget', { widget: id, node: 'fn1', port: 1 });
    assert.deepEqual(node(id).wires, [[], ['fn1']]);

    const off = (await call('update_widget', { id, config: { waitFor: '' } })).data;
    assert.equal(node(id).outputs, 1);
    assert.deepEqual(node(id).wires, [[]]);
    assert.deepEqual(off.removedOutput, { port: 1, wiredTo: ['fn1'] });

    const on = (await call('update_widget', { id, config: { waitFor: 10 }, width: 4 })).data;
    assert.equal(on.removedOutput, undefined);
    assert.deepEqual(node(id).wires, [[], []]);
  }),
);

test(
  'the second output exists only with waitFor, outputs cannot be set and a bad time is refused',
  run(async ({ call, node, state }) => {
    const id = (await call('add_widget', { type: 'switch', page: 'p1' })).data.widget.id;
    const deploys = state.deploys.length;
    const port = await call('wire_widget', { widget: id, node: 'fn1', port: 1 });
    assert.ok(port.error);
    assert.match(port.message, /has 1 output\(s\): port 1 does not exist/);
    for (const [name, args] of [
      ['add_widget', { type: 'switch', page: 'p1', config: { outputs: 2 } }],
      ['update_widget', { id, config: { outputs: 2 } }],
    ]) {
      const r = await call(name, args);
      assert.ok(r.error, name);
      assert.match(r.message, /"outputs" follows waitFor/);
    }
    for (const waitFor of [0, -1, 3601, 'abc']) {
      const r = await call('update_widget', { id, config: { waitFor } });
      assert.ok(r.error, String(waitFor));
      assert.match(r.message, /waitFor must be/);
    }
    assert.equal(node(id).outputs, 1);
    assert.equal(state.deploys.length, deploys);
  }),
);

test(
  '#479 S6: the equipment card and the synoptic get their second output from waitFor, and lose it',
  run(async ({ call, node }) => {
    for (const type of ['equipment', 'synoptic']) {
      const plain = (await call('add_widget', { type, page: 'p1' })).data.widget.id;
      assert.equal(node(plain).outputs, 1, type);
      assert.equal(node(plain).wires.length, 1, type);

      const id = (await call('add_widget', { type, page: 'p1', config: { waitFor: 5 } })).data.widget.id;
      assert.equal(node(id).outputs, 2, type);
      assert.deepEqual(node(id).wires, [[], []], type);
      await call('wire_widget', { widget: id, node: 'fn1', port: 1 });
      assert.deepEqual(node(id).wires, [[], ['fn1']], type);

      const off = (await call('update_widget', { id, config: { waitFor: '' } })).data;
      assert.equal(node(id).outputs, 1, type);
      assert.deepEqual(off.removedOutput, { port: 1, wiredTo: ['fn1'] }, type);
      await call('update_widget', { id: plain, config: { waitFor: 10 } });
      assert.equal(node(plain).outputs, 2, type);
      assert.deepEqual(node(plain).wires, [[], []], type);
      assert.match((await call('update_widget', { id, config: { waitFor: 0 } })).message, /waitFor must be/, type);
    }
  }),
);
