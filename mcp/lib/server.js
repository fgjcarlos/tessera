'use strict';
// The MCP server: the tools of #86, each a read of the flows (+ the installed catalog) and, for changes, one deploy
// guarded by the flows' rev. The edits themselves are in ./model.js.
const crypto = require('node:crypto');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { z } = require('zod');
const { AdminError } = require('./admin');
const model = require('./model');
const { version } = require('../package.json');

const INSTRUCTIONS =
  'Builds Tessera dashboards in Node-RED. Start with list_pages (bases, pages, page templates), use list_widgets and describe_widget to learn the widget types and their config keys, then create_page / add_widget. Every change is one Node-RED deploy, refused if the flows changed meanwhile. Widgets are placed on the dashboard grid like the visual builder does; wire_widget connects a widget to a node of your flows (the only change to non-Tessera nodes).';

const newId = () => crypto.randomBytes(8).toString('hex');
const text = (v) => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }] });
const failure = (message) => ({ isError: true, content: [{ type: 'text', text: message }] });

function createServer({ admin, dashboardPath = '', ids = newId }) {
  const server = new McpServer({ name: 'tessera-mcp', version }, { instructions: INSTRUCTIONS });
  const catalogs = new Map();

  /** The installed catalog, read once per dashboard path (from the env, or the first tessera-base); `fresh` reads it again. */
  async function catalogOf(flows, fresh = false) {
    const path =
      dashboardPath ||
      flows.find((n) => n.type === 'tessera-base')?.path ||
      (flows.some((n) => n.type === 'tessera-base') ? 'tessera' : '');
    if (!path)
      throw new model.ToolError(
        'No dashboard to read the catalog from: there is no tessera-base in the flows. Deploy one in the Node-RED editor, or set TESSERA_DASHBOARD_PATH',
      );
    const key = String(path).replace(/^\/+|\/+$/g, '');
    if (fresh || !catalogs.has(key)) catalogs.set(key, await admin.getCatalog(key));
    return catalogs.get(key);
  }

  const guard = (fn) => async (args) => {
    try {
      return text(await fn(args ?? {}));
    } catch (err) {
      if (err instanceof model.ToolError || err instanceof AdminError) return failure(err.message);
      return failure(`Unexpected error: ${err?.message ?? err}`);
    }
  };
  /** Runs fn with the catalog; a failure the catalog explains (unknown type, key, template) may be a Tessera upgraded since the first read: read it again once and retry. */
  const withCatalog = async (flows, fn) => {
    try {
      return fn(await catalogOf(flows));
    } catch (err) {
      if (!err.catalogMiss) throw err;
      return fn(await catalogOf(flows, true));
    }
  };
  const read = (fn) => async (args) => {
    const { flows } = await admin.getFlows();
    return withCatalog(flows, (catalog) => fn(flows, catalog, args));
  };
  /** Read, edit, deploy once (with the rev the flows were read at); a change that changes nothing is not deployed. */
  const change = (fn) => async (args) => {
    const { flows, rev } = await admin.getFlows();
    const out = await withCatalog(flows, (catalog) => fn(flows, catalog, args, ids));
    if (!out.changed) return { ...out.result, deployed: false };
    return { ...out.result, deployed: true, rev: await admin.deploy(out.flows, rev) };
  };
  const tool = (name, description, inputSchema, annotations, handler) =>
    server.registerTool(
      name,
      { description, inputSchema, annotations: { openWorldHint: false, ...annotations } },
      guard(handler),
    );

  const readOnly = { readOnlyHint: true };
  const base = z.string().optional().describe('tessera-base id or its path; the only (or first) base when omitted');
  const grid = {
    region: z.string().optional().describe('region of the page layout (default main)'),
    width: z
      .number()
      .int()
      .optional()
      .describe('columns of the dashboard grid (catalog size scaled to the grid when omitted)'),
    height: z.number().int().optional().describe('rows of the dashboard grid'),
    col: z.number().int().optional().describe('0-based column of the top-left cell (with row); free cell when omitted'),
    row: z.number().int().optional().describe('0-based row of the top-left cell (with col)'),
  };
  const config = z
    .record(z.string(), z.any())
    .optional()
    .describe('node config keys → values, as in describe_widget (validated against the catalog)');

  tool(
    'list_widgets',
    'Widget types the installed Tessera offers (type, category, default size, outputs), optionally filtered.',
    { category: z.string().optional(), query: z.string().optional().describe('text in the name, description or tags') },
    readOnly,
    read((flows, catalog, args) => model.listWidgets(catalog, args)),
  );
  tool(
    'describe_widget',
    'Everything needed to add a widget: config keys and defaults, inspector fields (with options and ranges), size, input/output messages.',
    { type: z.string().describe('e.g. gauge') },
    readOnly,
    read((flows, catalog, args) => model.describeWidget(catalog, args.type)),
  );
  tool(
    'list_pages',
    'The dashboards (tessera-base: path, grid), their pages (id, title, layout, regions, widget count), the page templates and layouts.',
    { base },
    readOnly,
    read((flows, catalog, args) => model.listPages(flows, catalog, args)),
  );
  tool(
    'get_dashboard',
    'Layout summary: for each page the widgets of every region with their grid cells, sizes and labels.',
    { base, page: z.string().optional().describe('only this page (id, path or title)') },
    readOnly,
    read((flows, catalog, args) => model.getDashboard(flows, catalog, args)),
  );
  tool(
    'create_page',
    'Creates a page under a tessera-base, empty or from a page template (list_pages shows the templates). One deploy.',
    {
      title: z.string().optional().describe('page title (the template name when omitted)'),
      template: z.string().optional().describe('page template id, e.g. monitoring'),
      layout: z.string().optional().describe('page layout when there is no template (default grid)'),
      icon: z.string().optional().describe('Lucide icon name'),
      base,
    },
    {},
    change(model.createPage),
  );
  tool(
    'add_widget',
    'Adds a widget to a page, placed in a free cell of the dashboard grid like the visual builder does (others are pushed down only when col and row are given). Widgets go to the "Tessera UI" flow, in a group named after the page. One deploy.',
    {
      type: z.string().describe('widget type from list_widgets, e.g. gauge'),
      page: z.string().optional().describe('page id, path or title (not for notification)'),
      config,
      ...grid,
    },
    {},
    change(model.addWidget),
  );
  tool(
    'update_widget',
    'Changes the config, size, region or cell of a Tessera widget (by node id). Setting waitFor adds the second output of a control, an equipment card or a synoptic; clearing it removes that output and its wires (removedOutput in the answer). One deploy.',
    { id: z.string().describe('node id of the widget'), config, ...grid },
    { idempotentHint: true },
    change(model.updateWidget),
  );
  tool(
    'remove_widget',
    'Deletes a Tessera widget (by node id). Wires from other nodes to it are not rewritten (they are not Tessera nodes): the result lists them. One deploy.',
    { id: z.string() },
    { destructiveHint: true },
    change(model.removeWidget),
  );
  tool(
    'wire_widget',
    'Connects a widget to an existing node of the flows: its output to that node (default for widgets with an output) or that node to its input. Only adds a wire. Node-RED wires only within one tab: when the node is on another tab the widget moves to it (refused if the widget already has wires on its own tab). One deploy.',
    {
      widget: z.string().describe('node id of the Tessera widget'),
      node: z.string().describe('node id of the other node'),
      direction: z.enum(['output', 'input']).optional().describe('output: widget → node; input: node → widget'),
      port: z
        .number()
        .int()
        .optional()
        .describe(
          'output port of the source node (default 0; a control, equipment card or synoptic has port 1, "order not confirmed", only with waitFor)',
        ),
    },
    { idempotentHint: true },
    change(model.wireWidget),
  );
  return server;
}

module.exports = { createServer };
