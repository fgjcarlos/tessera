'use strict';
// The edits behind the MCP tools (#86), as pure functions over the flow array the Admin API returns: each takes the
// flows and the installed catalog.json and returns the new flows, so nothing here touches the network (lib/server.js
// reads, calls these and deploys). They write Tessera nodes, the "Tessera UI" tab and its page groups (where the
// builder puts widgets) and, for wire_widget only, the wires it is asked to add: every other node is returned as it was.
// Positions come from the builder's own code (generated copies in ./shared, see ui/scripts/build-shared.mjs).
const { autoPlace, resolve, readingOrder, firstFree, withLocks } = require('./shared/placement.js');
const { cleanGridConfig } = require('./shared/grid.js');
const { sizeIn } = require('./shared/gridConvert.js');
const { LIMITS, clamp, cellIn } = require('./shared/rules.js');

class ToolError extends Error {}
/** A failure the catalog may explain (unknown type, key or template): the server reads the catalog again once before giving up. */
const failCatalog = (msg) => {
  throw Object.assign(new ToolError(msg), { catalogMiss: true });
};
const fail = (msg) => {
  throw new ToolError(msg);
};

const UI_TAB = 'Tessera UI'; // the builder's convention (catalog.builderConventions)
const FEEDBACK = 'Feedback';
const PROP_TO_CONFIG = { icon: 'uiIcon', iconRight: 'uiIconRight' }; // `icon` is reserved by Node-RED
const cfgKey = (k) => (Object.hasOwn(PROP_TO_CONFIG, k) ? PROP_TO_CONFIG[k] : k); // own keys only: not constructor, toString…
// set with their own arguments (or by the placement), never through `config`
const MANAGED = new Set(['page', 'region', 'width', 'height', 'col', 'row', 'order']);
const clone = (v) => JSON.parse(JSON.stringify(v));
// #479: a control that waits for the value has a second output, there only while `waitFor` is set (nodes/tessera.html)
const waits = (def) => !!def.config.waitFor;
const validWait = (v) => v === '' || (Number(v) > 0 && Number(v) <= 3600);
const portsFor = (waitFor) => (waitFor && validWait(waitFor) ? 2 : 1);
const portList = (n, wires = []) => Array.from({ length: n }, (_, i) => wires[i] ?? []);
const trimPath = (p) => String(p ?? '').replace(/^\/+|\/+$/g, '');

// ------------------------------------------------------------ catalog and flow lookups
const indexes = new WeakMap();
function index(catalog) {
  if (!indexes.has(catalog)) {
    indexes.set(catalog, {
      byType: new Map(catalog.widgets.map((w) => [w.type, w])),
      byNode: new Map(catalog.widgets.map((w) => [w.node, w])),
      layouts: new Map(catalog.page.layouts.map((l) => [l.id, l])),
      kind: Object.fromEntries(catalog.page.regions.map((r) => [r.id, r.kind])),
    });
  }
  return indexes.get(catalog);
}

/** The catalog entry of a widget type ("gauge" or "tessera-gauge"). */
function widgetDef(catalog, type) {
  const t = String(type ?? '').replace(/^tessera-/, '');
  const w = index(catalog).byType.get(t);
  if (w) return w;
  const off = (catalog.disabled ?? []).find((d) => d.type === t);
  failCatalog(
    off
      ? `Widget "${t}" is in the node set "${off.set}", which is disabled in Node-RED (Manage palette): enable it first`
      : `Unknown widget type "${type}". Known types: ${catalog.widgets.map((x) => x.type).join(', ')} (list_widgets)`,
  );
}

const basePath = (b) => trimPath(b.path || 'tessera');
const describeBase = (b) => `${b.id} (path "${basePath(b)}"${b.name ? `, "${b.name}"` : ''})`;
const basesOf = (flows) => flows.filter((n) => n.type === 'tessera-base');
const pagesOf = (flows) => flows.filter((n) => n.type === 'tessera-page');
const byId = (flows, id) => flows.find((n) => n.id === id);
const isWidgetOf = (catalog) => (n) => n && index(catalog).byNode.has(n.type);

/** The base a tool works on: its id or its path, or the only / first one when none is given. */
function pickBase(flows, ref) {
  const bases = basesOf(flows);
  if (!bases.length)
    fail(
      'There is no tessera-base node in the flows. Add one in the Node-RED editor (palette: Tessera) and deploy it first',
    );
  if (ref === undefined || ref === null || ref === '') return bases[0];
  const found = bases.find((b) => b.id === ref) ?? bases.find((b) => basePath(b) === trimPath(ref));
  return found ?? fail(`Unknown base "${ref}". Bases: ${bases.map(describeBase).join('; ')}`);
}

/** The dashboard's grid (#74): bases that share a path are one dashboard, the first one's settings win. */
function gridOf(flows, base) {
  const app = basesOf(flows).find((b) => basePath(b) === basePath(base)) ?? base;
  const g = cleanGridConfig(app);
  // the gap (#385) only when set: a Normal dashboard answers exactly as before
  return { cols: g.gridCols, rowHeight: g.rowHeight, ...(g.gap ? { gap: g.gap } : {}) };
}

function pickPage(flows, ref, baseRef) {
  if (ref === undefined || ref === null || ref === '') fail('page is required (an id, path or title: list_pages)');
  let pages = pagesOf(flows);
  if (baseRef) {
    const base = pickBase(flows, baseRef);
    pages = pages.filter((p) => p.base === base.id);
  }
  const list = () => pages.map((p) => `${p.id} ("${p.title}", path "${p.path}")`).join('; ') || 'none';
  const exact = pages.find((p) => p.id === ref);
  if (exact) return exact;
  const key = String(ref).toLowerCase();
  const hits = pages.filter((p) => String(p.path).toLowerCase() === key || String(p.title).toLowerCase() === key);
  if (hits.length > 1) fail(`Page "${ref}" is ambiguous: use its id. Matches: ${hits.map((p) => p.id).join(', ')}`);
  return hits[0] ?? fail(`Unknown page "${ref}". Pages: ${list()}`);
}

const layoutOf = (catalog, page) => {
  const id = page.layout || 'grid';
  return index(catalog).layouts.has(id) ? id : 'grid';
};
const stackOf = (catalog, page) => index(catalog).layouts.get(layoutOf(catalog, page)).phoneOrder;
const regionFor = (catalog, page, region) => (stackOf(catalog, page).includes(region) ? region : 'main');
const isGrid = (catalog, region) => index(catalog).kind[region] !== 'stack';
const placeable = (catalog, n) => index(catalog).byNode.get(n.type).placement !== 'none';

// ------------------------------------------------------------ geometry (the builder's rules, on node config)
const itemOf = (n) => ({
  id: n.id,
  col: cellIn(n.col, LIMITS.col),
  row: cellIn(n.row, LIMITS.row),
  w: clamp(Math.round(Number(n.width)) || 1, LIMITS.width),
  h: clamp(Math.round(Number(n.height)) || 1, LIMITS.height),
  section: n.type === 'tessera-section',
  locked: n.locked === true,
});

const widgetsOf = (flows, catalog, pageId) =>
  flows.filter((n) => isWidgetOf(catalog)(n) && n.page === pageId && placeable(catalog, n));
const inRegion = (flows, catalog, page, region) =>
  widgetsOf(flows, catalog, page.id)
    .filter((n) => regionFor(catalog, page, n.region) === region)
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));

/**
 * Gives every grid widget of the page a cell (those without one where auto-flow shows them), pushes overlaps
 * down (the `first` widgets keep their place) and rewrites `order` as the reading order: the builder's settle().
 */
function settle(flows, catalog, page, first = []) {
  const { cols } = gridOf(flows, basesOf(flows).find((b) => b.id === page.base) ?? {});
  const seen = [];
  for (const region of stackOf(catalog, page)) {
    const ws = inRegion(flows, catalog, page, region);
    if (!isGrid(catalog, region)) {
      for (const n of ws) (Object.assign(n, { col: '', row: '' }), seen.push(n));
      continue;
    }
    const placed = resolve(withLocks(autoPlace(ws.map(itemOf), cols)), first, cols);
    for (const it of readingOrder(placed)) {
      const n = ws.find((x) => x.id === it.id);
      Object.assign(n, { col: it.col, row: it.row });
      seen.push(n);
    }
  }
  seen.forEach((n, i) => (n.order = clamp(i, LIMITS.order)));
}

const cellsOf = (flows, catalog, pageId) =>
  Object.fromEntries(widgetsOf(flows, catalog, pageId).map((n) => [n.id, `${n.col},${n.row}`]));
/** Widgets of the page (other than `skip`) whose cell changed between two states of the flows. */
const movedBetween = (before, after, catalog, pageId, skip) => {
  const was = cellsOf(before, catalog, pageId);
  const now = cellsOf(after, catalog, pageId);
  return Object.keys(now)
    .filter((id) => id !== skip && id in was && was[id] !== now[id])
    .map((id) => {
      const n = byId(after, id);
      return { id, type: n.type.replace(/^tessera-/, ''), col: n.col, row: n.row };
    });
};

const whole = (name, v, [min, max]) => {
  if (!Number.isInteger(v) || v < min || v > max) fail(`${name} must be a whole number from ${min} to ${max}`);
  return v;
};

/** Size, in the dashboard's grid, of a widget: given, or the catalog size (written for 12 × 104) scaled to it. */
function sizeFor(def, grid, { width, height } = {}) {
  const [w, h] = sizeIn([def.size?.width ?? 1, def.size?.height ?? 1], grid);
  return [
    width === undefined ? w : whole('width', width, [1, grid.cols]),
    height === undefined ? h : whole('height', height, LIMITS.height),
  ];
}

/** The first free cell of the region for a width × height widget, or the cell asked for (the rest is pushed down by settle). */
function cellFor(flows, catalog, page, region, grid, [w, h], { col, row }, skip) {
  if (!isGrid(catalog, region)) {
    if (col !== undefined || row !== undefined)
      fail(`Region "${region}" is a column: it has no cells, leave col and row out`);
    return { col: '', row: '' };
  }
  if (col !== undefined || row !== undefined) {
    if (col === undefined || row === undefined) fail('col and row go together');
    return { col: whole('col', col, [0, grid.cols - w]), row: whole('row', row, LIMITS.row) };
  }
  const items = withLocks(
    autoPlace(
      inRegion(flows, catalog, page, region)
        .filter((n) => n.id !== skip)
        .map(itemOf),
      grid.cols,
    ),
  );
  return firstFree(items, w, h, { row: 0, col: 0 }, grid.cols);
}

// ------------------------------------------------------------ node config
function checkValue(key, field, fallback, v) {
  const type = field?.type;
  const bad = (what) => fail(`${key} must be ${what}`);
  if (type === 'number') {
    if (v === '' && field.optional) return;
    if (typeof v !== 'number' || !Number.isFinite(v)) bad('a number');
    if (field.min !== undefined && v < field.min) bad(`at least ${field.min}`);
    if (field.max !== undefined && v > field.max) bad(`at most ${field.max}`);
  } else if (type === 'toggle') {
    if (typeof v !== 'boolean') bad('true or false');
  } else if (type === 'select' || type === 'segmented') {
    const ok = (field.options ?? []).map((o) => o.value);
    if (ok.length && !ok.includes(v)) bad(`one of: ${ok.map((o) => JSON.stringify(o)).join(', ')}`);
  } else if (['text', 'icon', 'tag', 'swatch', 'image', 'code'].includes(type)) {
    if (typeof v !== 'string') bad('a string');
  } else if (
    ['states', 'limits', 'options', 'formfields', 'columns', 'signal-tags'].includes(type) ||
    Array.isArray(fallback)
  ) {
    if (!Array.isArray(v)) bad('an array');
  } else if (typeof fallback === 'boolean' && typeof v !== 'boolean') bad('true or false');
}

/** `config` from a tool call → node config keys, checked against the widget's catalog entry (prop names such as icon are accepted). */
function normalizeConfig(def, input) {
  if (input === undefined || input === null) return {};
  if (typeof input !== 'object' || Array.isArray(input)) fail('config must be an object');
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    const field = def.fields.find((f) => f.prop === k || f.config === k);
    const key = field?.config ?? cfgKey(k);
    if (key === 'outputs' && waits(def)) fail('"outputs" follows waitFor: leave it out of config');
    if (MANAGED.has(key))
      fail(`"${k}" has its own argument (page, region, width, height, col, row): leave it out of config`);
    if (!Object.hasOwn(def.config, key)) {
      const valid = Object.keys(def.config).filter((c) => !MANAGED.has(c));
      failCatalog(
        `"${k}" is not a config key of ${def.node}. Valid keys: ${valid.join(', ')} (describe_widget "${def.type}")`,
      );
    }
    checkValue(key, field, def.config[key].default, v);
    if (key === 'waitFor' && !validWait(v))
      fail('waitFor must be "" (do not wait) or a number of seconds, more than 0 and at most 3600');
    if (key === 'tolerance' && !(Number(v) >= 0)) fail('tolerance must be "" or a number, 0 or more');
    out[key] = v;
  }
  return out;
}

/** A new widget node: the editor's defaults, the catalog props (as the builder writes them), then the caller's config. */
function newNode(def, id, { page, region, size, config = {}, props = {} }) {
  const node = { id, type: def.node, name: '' };
  for (const [k, d] of Object.entries(def.config)) node[k] = clone(d.default);
  for (const [k, v] of Object.entries(props)) if (Object.hasOwn(def.config, cfgKey(k))) node[cfgKey(k)] = clone(v);
  if (def.placement !== 'none')
    Object.assign(node, { page, region, width: size[0], height: size[1], order: 9999, col: '', row: '' });
  Object.assign(node, config);
  if (waits(def)) node.outputs = portsFor(node.waitFor);
  node.wires = portList(node.outputs ?? def.outputs ?? 0);
  return node;
}

// ------------------------------------------------------------ the "Tessera UI" tab and its groups
const box = (n) => ({ x1: n.x - 80, y1: n.y - 15, x2: n.x + 80, y2: n.y + 15 });

/** Puts new nodes on the "Tessera UI" tab, in the group named after their page (both created when missing), like the builder. */
function addToTab(flows, nodes, title, newId) {
  let tab = flows.find((n) => n.type === 'tab' && n.label === UI_TAB);
  if (!tab) {
    tab = {
      id: newId(),
      type: 'tab',
      label: UI_TAB,
      disabled: false,
      info: 'Widgets created with the Tessera builder, one group per page. Wire them to your logic.',
      env: [],
    };
    flows.push(tab);
  }
  let group = flows.find((n) => n.type === 'group' && n.z === tab.id && n.name === title);
  const onTab = flows.filter((n) => n.z === tab.id);
  const bottom = Math.max(0, ...onTab.map((n) => (n.type === 'group' ? n.y + n.h : (n.y ?? 0) + 20)));
  const x0 = group ? group.x + 90 : 150;
  const y0 = group ? group.y + group.h + 20 : bottom + 80;
  if (!group) {
    group = {
      id: newId(),
      type: 'group',
      z: tab.id,
      name: title,
      style: { label: true },
      nodes: [],
      x: 0,
      y: 0,
      w: 0,
      h: 0,
    };
    flows.push(group);
  }
  const boxes = group.w ? [{ x1: group.x, y1: group.y, x2: group.x + group.w, y2: group.y + group.h }] : [];
  nodes.forEach((n, i) => {
    Object.assign(n, { z: tab.id, g: group.id, x: x0 + (i % 3) * 240, y: y0 + Math.floor(i / 3) * 60 });
    group.nodes.push(n.id);
    boxes.push(box(n));
  });
  const pad = 20;
  const [x1, y1] = [
    Math.min(...boxes.map((b) => b.x1)) - (group.w ? 0 : pad),
    Math.min(...boxes.map((b) => b.y1)) - (group.w ? 0 : pad),
  ];
  const [x2, y2] = [
    Math.max(...boxes.map((b) => b.x2)) + (group.w ? 0 : pad),
    Math.max(...boxes.map((b) => b.y2)) + (group.w ? 0 : pad),
  ];
  Object.assign(group, { x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
  flows.push(...nodes);
}

// ------------------------------------------------------------ summaries
const labelOf = (n) => n.label || n.name || '';
const summary = (n) => ({
  id: n.id,
  type: n.type.replace(/^tessera-/, ''),
  label: labelOf(n),
  region: n.region,
  col: n.col === '' || n.col === undefined ? null : Number(n.col),
  row: n.row === '' || n.row === undefined ? null : Number(n.row),
  width: Number(n.width),
  height: Number(n.height),
});

function listWidgets(catalog, { category, query } = {}) {
  const q = String(query ?? '').toLowerCase();
  return catalog.widgets
    .filter((w) => !category || w.category === category)
    .filter((w) => !q || [w.type, w.label, w.description, ...(w.tags ?? [])].join(' ').toLowerCase().includes(q))
    .map((w) => ({
      type: w.type,
      node: w.node,
      label: w.label,
      category: w.category,
      description: w.description,
      placement: w.placement,
      size: w.size ?? null,
      outputs: w.outputs,
    }));
}

function describeWidget(catalog, type) {
  const w = widgetDef(catalog, type);
  const { set, tags, style, inline, ...rest } = w;
  return {
    ...rest,
    set,
    tags,
    notes: [
      'size is written for the 12 × 104 px grid; add_widget scales it to the dashboard grid',
      'config keys are node config; pass any of them in add_widget / update_widget `config` (prop names such as icon are accepted)',
      'page, region, width, height, col and row have their own arguments',
    ],
    regions: catalog.page.regions,
  };
}

function listPages(flows, catalog, { base } = {}) {
  const bases = base ? [pickBase(flows, base)] : basesOf(flows);
  return {
    bases: bases.map((b) => ({
      id: b.id,
      path: basePath(b),
      title: b.title || '',
      grid: gridOf(flows, b),
      pages: pagesOf(flows)
        .filter((p) => p.base === b.id)
        .sort((a, c) => (Number(a.order) || 0) - (Number(c.order) || 0))
        .map((p) => ({
          id: p.id,
          title: p.title,
          path: p.path,
          layout: layoutOf(catalog, p),
          regions: stackOf(catalog, p),
          widgets: flows.filter((n) => isWidgetOf(catalog)(n) && n.page === p.id).length,
        })),
    })),
    templates: catalog.pageTemplates.map((t) => ({
      id: t.id,
      label: t.label,
      description: t.description,
      layout: t.layout,
      widgets: t.widgets.length,
    })),
    layouts: catalog.page.layouts.map((l) => ({ id: l.id, label: l.label, regions: l.phoneOrder })),
  };
}

function getDashboard(flows, catalog, { base, page } = {}) {
  const only = page ? pickPage(flows, page, base) : null;
  const out = listPages(flows, catalog, { base });
  for (const b of out.bases) {
    b.pages = b.pages
      .filter((p) => !only || p.id === only.id)
      .map((p) => {
        const regions = {};
        for (const n of flows
          .filter((x) => isWidgetOf(catalog)(x) && x.page === p.id)
          .sort((a, c) => a.order - c.order))
          (regions[regionFor(catalog, byId(flows, p.id), n.region)] ??= []).push(summary(n));
        return { ...p, widgets: undefined, regions: undefined, layoutRegions: p.regions, content: regions };
      });
  }
  delete out.templates;
  delete out.layouts;
  return out;
}

// ------------------------------------------------------------ changes
const done = (before, flows, result) => ({ flows, result, changed: JSON.stringify(before) !== JSON.stringify(flows) });

function createPage(flows, catalog, args, newId) {
  const f = clone(flows);
  const base = pickBase(f, args.base);
  const tpl = args.template ? catalog.pageTemplates.find((t) => t.id === args.template) : null;
  if (args.template && !tpl)
    failCatalog(`Unknown template "${args.template}". Templates: ${catalog.pageTemplates.map((t) => t.id).join(', ')}`);
  const title = String(args.title ?? tpl?.label ?? '').trim();
  if (!title) fail('title is required (or pass a template, whose name is the default title)');
  const layout = tpl?.layout ?? args.layout ?? 'grid';
  if (!index(catalog).layouts.has(layout))
    failCatalog(`Unknown layout "${layout}". Layouts: ${[...index(catalog).layouts.keys()].join(', ')}`);
  if (tpl && args.layout && args.layout !== tpl.layout)
    fail(`The template "${tpl.id}" uses the layout "${tpl.layout}": leave layout out`);
  const icon = args.icon ?? '';
  if (!/^[a-z0-9-]*$/.test(icon)) fail('icon is a Lucide icon name (lowercase letters, digits and dashes)');

  const mine = pagesOf(f).filter((p) => p.base === base.id);
  const sharing = basesOf(f)
    .filter((b) => basePath(b) === basePath(base))
    .map((b) => b.id); // one dashboard: paths must not repeat
  const taken = pagesOf(f)
    .filter((p) => sharing.includes(p.base))
    .map((p) => p.path);
  const slug =
    title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'page';
  let path = slug;
  for (let n = 2; taken.includes(path); n++) path = `${slug}-${n}`;
  const page = {
    id: newId(),
    type: 'tessera-page',
    base: base.id,
    title,
    path,
    order: Math.max(-1, ...mine.map((p) => Number(p.order) || 0)) + 1,
    layout,
    regions: {},
    fit: false,
    fullWidth: false,
    replay: false,
    uiIcon: icon,
  };
  f.push(page);

  const grid = gridOf(f, base);
  const nodes = (tpl?.widgets ?? []).map((spec, i) => {
    const def = widgetDef(catalog, spec.type);
    const region = regionFor(catalog, page, spec.region);
    const size = sizeIn([spec.width, spec.height], grid);
    const node = newNode(def, newId(), { page: page.id, region, size, props: spec.props });
    node.order = i;
    return node;
  });
  if (nodes.length) {
    addToTab(f, nodes, title, newId);
    settle(f, catalog, page);
  }
  return done(flows, f, {
    page: { id: page.id, title, path, layout, base: base.id },
    widgets: nodes.map((n) => summary(byId(f, n.id))),
  });
}

function addWidget(flows, catalog, args, newId) {
  const f = clone(flows);
  const def = widgetDef(catalog, args.type);
  const config = normalizeConfig(def, args.config);
  if (def.placement === 'none') {
    if ([args.page, args.region, args.width, args.height, args.col, args.row].some((v) => v !== undefined))
      fail(`${def.node} has no position: leave page, region, width, height, col and row out`);
    const node = newNode(def, newId(), { config, props: def.props });
    addToTab(f, [node], FEEDBACK, newId);
    return done(flows, f, { widget: { id: node.id, type: def.type } });
  }
  const page = pickPage(f, args.page);
  const base =
    byId(f, page.base) ?? fail(`The page "${page.title}" points to a tessera-base that does not exist (${page.base})`);
  const grid = gridOf(f, base);
  const region = args.region ?? 'main';
  if (!stackOf(catalog, page).includes(region))
    fail(
      `Region "${region}" is not in the layout "${layoutOf(catalog, page)}" of the page. Regions: ${stackOf(catalog, page).join(', ')}`,
    );
  const size = sizeFor(def, grid, args);
  const node = newNode(def, newId(), { page: page.id, region, size, config, props: def.props });
  Object.assign(node, cellFor(f, catalog, page, region, grid, size, args));
  addToTab(f, [node], page.title, newId);
  settle(f, catalog, page, [node.id]);
  return done(flows, f, {
    widget: summary(byId(f, node.id)),
    grid,
    moved: movedBetween(flows, f, catalog, page.id, node.id),
  });
}

function updateWidget(flows, catalog, args) {
  const f = clone(flows);
  const node = byId(f, args.id);
  if (!node) fail(`There is no node with id "${args.id}"`);
  if (!isWidgetOf(catalog)(node))
    fail(`Node "${args.id}" (${node.type}) is not a Tessera widget: it is left untouched`);
  const def = index(catalog).byNode.get(node.type);
  const config = normalizeConfig(def, args.config);
  Object.assign(node, config);
  let removedOutput;
  if ('waitFor' in config) {
    const ports = portsFor(node.waitFor);
    if (ports < (node.outputs ?? 1)) removedOutput = { port: 1, wiredTo: node.wires?.[1] ?? [] };
    node.outputs = ports;
    node.wires = portList(ports, node.wires);
  }
  const geometry = ['region', 'width', 'height', 'col', 'row'].some((k) => args[k] !== undefined);
  if (geometry) {
    if (def.placement === 'none') fail(`${def.node} has no position`);
    const page = byId(f, node.page) ?? fail(`The widget's page (${node.page}) does not exist`);
    const grid = gridOf(f, byId(f, page.base) ?? {});
    if (args.region !== undefined && !stackOf(catalog, page).includes(args.region))
      fail(
        `Region "${args.region}" is not in the layout "${layoutOf(catalog, page)}". Regions: ${stackOf(catalog, page).join(', ')}`,
      );
    const width = args.width === undefined ? Number(node.width) : whole('width', args.width, [1, grid.cols]);
    const height = args.height === undefined ? Number(node.height) : whole('height', args.height, LIMITS.height);
    const region = args.region ?? node.region;
    const relocate = args.col !== undefined || args.row !== undefined || region !== node.region;
    Object.assign(node, { region, width, height });
    if (relocate) Object.assign(node, cellFor(f, catalog, page, region, grid, [width, height], args, node.id));
    settle(f, catalog, page, [node.id]);
    return done(flows, f, {
      widget: summary(byId(f, node.id)),
      moved: movedBetween(flows, f, catalog, page.id, node.id),
      ...(removedOutput && { removedOutput }),
    });
  }
  return done(flows, f, { widget: summary(node), ...(removedOutput && { removedOutput }) });
}

function removeWidget(flows, catalog, args) {
  const f = clone(flows);
  const node = byId(f, args.id);
  if (!node) fail(`There is no node with id "${args.id}"`);
  if (!isWidgetOf(catalog)(node))
    fail(`Node "${args.id}" (${node.type}) is not a Tessera widget: it is left untouched`);
  const out = f.filter((n) => n.id !== node.id);
  for (const g of out)
    if (g.type === 'group' && Array.isArray(g.nodes)) g.nodes = g.nodes.filter((id) => id !== node.id);
  // wires from other nodes are not rewritten (they are not Tessera nodes): they stay, pointing at nothing, until removed in the editor
  const wiredFrom = out.filter((n) => (n.wires ?? []).some((w) => w.includes(node.id))).map((n) => n.id);
  return done(flows, out, { removed: summary(node), stillWiredFrom: wiredFrom });
}

/**
 * Node-RED wires only inside one tab, and widgets are created on "Tessera UI": to wire one to a node of another tab
 * the widget moves there (Tessera widgets work on any tab). It only moves when it has no wires of its own (they would
 * point across tabs); it leaves its group, as a node dragged out of it does. Nothing else is touched.
 */
function moveToTabOf(f, w, other, direction) {
  const tab = (id) => f.find((n) => n.type === 'tab' && n.id === id);
  const target =
    tab(other.z) ??
    fail(`Node "${other.id}" is in a subflow or a flow that is not a tab: a widget cannot be wired to it`);
  const own = tab(w.z);
  const label = (t, id) => `"${t?.label ?? id}"`;
  const wired =
    (w.wires ?? []).some((p) => p.length) ||
    f.some((n) => n.z === w.z && (n.wires ?? []).some((p) => p.includes(w.id)));
  if (wired)
    fail(
      `"${w.id}" and "${other.id}" are on different flows (tabs): ${label(own, w.z)} and ${label(target, other.z)}. The widget is already wired to nodes on ${label(own, w.z)}, so it was not moved. Node-RED wires only within one tab: remove those wires in the editor, or wire the widget to a node of its own tab`,
    );
  for (const g of f) if (g.type === 'group' && g.nodes?.includes(w.id)) g.nodes = g.nodes.filter((id) => id !== w.id);
  delete w.g;
  Object.assign(w, { z: other.z, x: (other.x ?? 0) + (direction === 'output' ? -240 : 240), y: other.y ?? 0 });
  return { id: target.id, label: target.label };
}

function wireWidget(flows, catalog, args) {
  const f = clone(flows);
  const w = byId(f, args.widget);
  if (!w) fail(`There is no node with id "${args.widget}"`);
  if (!isWidgetOf(catalog)(w)) fail(`Node "${args.widget}" (${w.type}) is not a Tessera widget`);
  const other = byId(f, args.node);
  if (!other) fail(`There is no node with id "${args.node}"`);
  if (!other.z || other.type === 'tab' || other.type === 'group')
    fail(`Node "${args.node}" (${other.type}) is not a node of a flow: it has no wires`);
  const def = index(catalog).byNode.get(w.type);
  const direction = args.direction ?? (def.outputs ? 'output' : 'input');
  const port = args.port ?? 0;
  if (!Number.isInteger(port) || port < 0) fail('port must be a whole number from 0');
  if (direction === 'output' && !def.outputs)
    fail(`${w.type} has no output (it only receives messages): use direction "input" to feed it`);
  if (w.id === other.id) fail('A node cannot be wired to itself');
  const [from, to] = direction === 'output' ? [w, other] : [other, w];
  const own = waits(def) ? (w.outputs ?? def.outputs) : def.outputs;
  const outputs = direction === 'output' ? own : (from.wires ?? []).length;
  if (port >= outputs) fail(`${from.type} (${from.id}) has ${outputs} output(s): port ${port} does not exist`);
  const moved = w.z === other.z ? null : moveToTabOf(f, w, other, direction);
  from.wires = Array.isArray(from.wires) ? from.wires : [];
  while (from.wires.length < outputs) from.wires.push([]);
  const already = from.wires[port].includes(to.id);
  if (!already) from.wires[port].push(to.id);
  return done(flows, f, { from: from.id, to: to.id, port, already, ...(moved && { movedToTab: moved }) });
}

module.exports = {
  ToolError,
  widgetDef,
  listWidgets,
  describeWidget,
  listPages,
  getDashboard,
  createPage,
  addWidget,
  updateWidget,
  removeWidget,
  wireWidget,
  UI_TAB,
};
