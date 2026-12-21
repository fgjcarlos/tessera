'use strict';

// Converter: Dashboard 1/2 flows.json → Tessera skeleton (#309).
// Pure logic, no I/O. Slice S1: D2 core dialect only (ui-base, ui-page, ui-group,
// ui-spacer, ui-text, ui-markdown, ui-button, ui-chart, ui-gauge).

// --- Catalog sizes (target widget default [width, height]) ---
// From ui/src/lib/catalog.js, verified at 84aebf3.
const CATALOG_SIZE = {
  text: [3, 1],
  stat: [3, 1],
  progress: [3, 1],
  gauge: [3, 3],
  chart: [6, 3],
  bar: [6, 3],
  pie: [4, 3],
  button: [3, 1],
};

// --- Dialect detection ---
function detectDialect(nodes) {
  let d1 = false;
  let d2 = false;
  for (const n of nodes) {
    const t = n.type;
    if (!t) continue;
    if (t === 'ui_base' || t === 'ui_tab' || t === 'ui_group' || /^ui_/.test(t)) d1 = true;
    if (t === 'ui-base' || t === 'ui-page' || t === 'ui-group' || /^ui-/.test(t)) d2 = true;
  }
  if (d1 && d2) return 'mixed';
  if (d1) return 'd1';
  if (d2) return 'd2';
  return 'none';
}

// --- Helpers ---
function slugify(s) {
  return (
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'page'
  );
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return false;
  if (typeof a !== typeof b) return false;
  if (typeof a !== 'object') return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!deepEqual(a[k], b[k])) return false;
  }
  return true;
}

function cloneDeep(x) {
  return JSON.parse(JSON.stringify(x));
}

// --- Geometry packing ---
// Groups sorted by order; widgets within group sorted by order.
// Target grid: 12 columns, rowHeight 104 px. D2: 1:1 height map (approximation).
function packPage(groups, widgetsByGroup, catalogSize) {
  const placed = [];
  let order = 0;
  let cursorCol = 0;
  let cursorRow = 0;
  let bandHeight = 0;

  // Sort groups by order (stable; -1 or missing sorts last)
  const sortedGroups = [...groups].sort((a, b) => {
    const ao = a.order ?? 1e9;
    const bo = b.order ?? 1e9;
    if (ao !== bo) return ao - bo;
    return a._idx - b._idx;
  });

  for (const group of sortedGroups) {
    const gw = clamp(group.width || 6, 1, 12);
    if (cursorCol + gw > 12) {
      cursorCol = 0;
      cursorRow += bandHeight;
      bandHeight = 0;
    }
    const groupCol = cursorCol;
    const groupRow = cursorRow;

    // Widgets within group
    const widgets = (widgetsByGroup.get(group.id) || []).sort((a, b) => {
      const ao = a.order ?? 1e9;
      const bo = b.order ?? 1e9;
      if (ao !== bo) return ao - bo;
      return a._idx - b._idx;
    });

    let gc = 0;
    let gr = 0;
    let rowMax = 0;

    for (const w of widgets) {
      const target = catalogSize[w._target] || [3, 1];
      let ww = w.width > 0 ? clamp(w.width, 1, gw) : gw;
      let wh = w.height > 0 ? Math.max(1, Math.round(w.height)) : target[1];

      if (gc + ww > gw) {
        gc = 0;
        gr += rowMax;
        rowMax = 0;
      }

      placed.push({
        node: w,
        col: groupCol + gc,
        row: groupRow + gr,
        width: ww,
        height: wh,
        order: order++,
      });

      gc += ww;
      rowMax = Math.max(rowMax, wh);
    }

    bandHeight = Math.max(bandHeight, Math.max(1, gr + rowMax));
    cursorCol += gw;
  }

  return placed;
}

// --- Format rewrite for text widgets ---
function rewriteFormat(fmt) {
  if (!fmt) return { value: '', losses: [] };
  const losses = [];
  let out = String(fmt);
  // {{msg.payload}} → '' (Tessera default renders raw value)
  if (out === '{{msg.payload}}') return { value: '', losses: [] };
  // {{msg.payload.x}} → {{payload.x}}
  out = out.replace(/\{\{msg\.payload\.([^}]+)\}\}/g, '{{$1}}');
  // Strip Angular/Vue filters | number, | date, etc.
  if (/\|\s*\w+/.test(out)) {
    out = out.replace(/\|\s*\w+(\([^)]*\))?/g, '');
    losses.push('filter stripped');
  }
  // Anything else: keep + report
  if (/\{\{[^}]*\}\}/.test(out) && out !== fmt) {
    losses.push('template syntax may need review');
  } else if (out !== fmt && !losses.length) {
    losses.push('template syntax may need review');
  }
  return { value: out, losses };
}

// --- Icon best-effort map (Material/MDI → Lucide) ---
const ICON_MAP = {
  'fa-thermometer': 'thermometer',
  'fa-tint': 'droplet',
  'fa-bolt': 'zap',
  'fa-cog': 'settings',
  'fa-home': 'home',
  'fa-power-off': 'power',
  'fa-play': 'play',
  'fa-stop': 'stop',
  'fa-pause': 'pause',
  'fa-check': 'check',
  'fa-times': 'x',
  'fa-arrow-up': 'arrow-up',
  'fa-arrow-down': 'arrow-down',
  'fa-arrow-left': 'arrow-left',
  'fa-arrow-right': 'arrow-right',
  'mdi:thermometer': 'thermometer',
  'mdi:water': 'droplet',
  'mdi:flash': 'zap',
  'mdi:cog': 'settings',
};

function mapIcon(icon) {
  if (!icon) return { value: '', losses: [] };
  const mapped = ICON_MAP[icon];
  if (mapped) return { value: mapped, losses: [] };
  return { value: '', losses: [`icon "${icon}" not mapped`] };
}

// --- D2 widget converters (S1 core subset) ---
function convertD2Text(node, pageId, report) {
  // Only if value:'payload' + valueType:'msg' (defaults)
  if (node.value !== 'payload' && node.valueType !== 'msg') {
    if (node.value && node.value !== 'payload') {
      return null; // unconverted
    }
  }
  if (node.valueType && node.valueType !== 'msg') {
    return null;
  }
  const { value: format, losses } = rewriteFormat(node.format);
  for (const l of losses) report.losses.push({ id: node.id, what: l });
  const { value: icon, losses: iconLosses } = mapIcon(node.icon);
  for (const l of iconLosses) report.losses.push({ id: node.id, what: l });
  // Layout/style/font/color → best-effort align/size
  const align = node.layout === 'center' ? 'center' : node.layout === 'right' ? 'right' : 'left';
  const size = node.fontSize === 'large' ? 'lg' : node.fontSize === 'small' ? 'sm' : 'md';
  if (node.color) report.losses.push({ id: node.id, what: 'color not migrated (token-only)' });
  if (node.style) report.losses.push({ id: node.id, what: 'style not migrated' });
  return {
    type: 'tessera-text',
    page: pageId,
    label: node.label || node.name || '',
    format,
    markdown: false,
    align,
    size,
    uiIcon: icon,
    _target: 'text',
  };
}

function convertD2Markdown(node, pageId, report) {
  if (node.value !== 'payload' && node.valueType !== 'msg') {
    if (node.value && node.value !== 'payload') return null;
  }
  if (node.valueType && node.valueType !== 'msg') return null;
  const { value: format, losses } = rewriteFormat(node.format);
  for (const l of losses) report.losses.push({ id: node.id, what: l });
  return {
    type: 'tessera-text',
    page: pageId,
    label: node.label || node.name || '',
    format,
    markdown: true,
    _target: 'text',
  };
}

function convertD2Button(node, pageId, report) {
  const { value: icon, losses } = mapIcon(node.icon);
  for (const l of losses) report.losses.push({ id: node.id, what: l });
  if (node.emulateClick) report.losses.push({ id: node.id, what: 'emulateClick not migrated' });
  if (node.pointerdownPayload || node.pointerupPayload) {
    report.losses.push({ id: node.id, what: 'pointerdown/up payloads not migrated' });
  }
  // Typed values: unsupported types → unconverted
  const unsupported = ['flow', 'global', 'env', 'jsonata'];
  if (unsupported.includes(node.payloadType) || unsupported.includes(node.topicType)) {
    return null;
  }
  return {
    type: 'tessera-button',
    page: pageId,
    label: node.label || node.name || '',
    payload: node.payload ?? 'clicked',
    payloadType: node.payloadType || 'str',
    topic: node.topic || '',
    topicType: node.topicType || 'str',
    uiIcon: icon,
    _target: 'button',
  };
}

function convertD2Chart(node, pageId, report) {
  const chartType = node.chartType || 'line';
  let target;
  let extra = {};
  if (chartType === 'line' || chartType === 'area') {
    target = 'chart';
    if (chartType === 'area') report.losses.push({ id: node.id, what: 'area rendered as line' });
  } else if (chartType === 'bar') {
    target = 'bar';
  } else if (chartType === 'pie') {
    target = 'pie';
    extra.donut = false;
  } else if (chartType === 'doughnut') {
    target = 'pie';
    extra.donut = true;
  } else {
    return null; // scatter, histogram → unconverted
  }
  // removeOlder → window (seconds)
  let window = 300;
  if (node.removeOlder && node.removeOlderUnit) {
    const mult = { seconds: 1, minutes: 60, hours: 3600, days: 86400 };
    const u = mult[node.removeOlderUnit];
    if (u) window = Number(node.removeOlder) * u;
  }
  if (node.category && node.category !== 'topic') {
    report.losses.push({ id: node.id, what: `category "${node.category}" → topic (series-by-topic)` });
  }
  return {
    type: `tessera-${target}`,
    page: pageId,
    label: node.label || node.name || '',
    unit: node.unit || '',
    window,
    ...extra,
    _target: target,
  };
}

function convertD2Gauge(node, pageId, report) {
  const gtype = node.gtype || 'gauge_half';
  let target;
  let extra = {};
  if (gtype === 'gauge_half' || gtype === 'gauge-34') {
    target = 'gauge';
  } else if (gtype === 'gauge-tile') {
    target = 'stat';
  } else if (gtype === 'gauge-tank' || gtype === 'gauge-battery') {
    target = 'progress';
    extra.orientation = 'vertical';
  } else {
    return null;
  }
  if (node.segments && node.segments.length) {
    report.losses.push({ id: node.id, what: 'segments not migrated' });
  }
  return {
    type: `tessera-${target}`,
    page: pageId,
    label: node.title || node.name || '',
    unit: node.units || '',
    min: node.min ?? 0,
    max: node.max ?? 100,
    ...extra,
    _target: target,
  };
}

// --- Main conversion ---
function convert(input, options = {}) {
  const from = options.from || 'auto';
  const path = options.path || 'tessera';
  const title = options.title || 'Tessera';

  const nodes = Array.isArray(input) ? input : [];
  const report = {
    converted: 0,
    keptUnconverted: 0,
    spacersRemoved: 0,
    groupsDissolved: 0,
    pagesGenerated: 0,
    baseGenerated: 0,
    nodes: [],
    losses: [],
  };

  // Detect dialect
  const detected = detectDialect(nodes);
  if (detected === 'none') {
    return { flows: null, report, exitCode: 1, error: 'no Dashboard 1/2 nodes found' };
  }
  if (detected === 'mixed' && from === 'auto') {
    return {
      flows: null,
      report,
      exitCode: 1,
      error: 'mixed Dashboard 1 and 2 nodes found; specify --from d1 or --from d2',
    };
  }

  const dialect = from === 'auto' ? detected : from;
  if (dialect !== 'd2') {
    return { flows: null, report, exitCode: 1, error: `dialect "${dialect}" not implemented in this slice` };
  }

  // S1: D2 core only
  const output = [];
  const existingIds = new Set(nodes.map((n) => n.id).filter(Boolean));
  const commentIds = new Set();

  function uniqueCommentId(base) {
    let id = base;
    let n = 2;
    while (existingIds.has(id) || commentIds.has(id)) {
      id = `${base}_${n++}`;
    }
    commentIds.add(id);
    return id;
  }

  // Collect D2 nodes by role
  const bases = [];
  const pages = [];
  const groups = [];
  const widgets = [];
  const spacers = [];
  const otherD2 = [];

  for (const n of nodes) {
    const t = n.type;
    if (!t) continue;
    if (t === 'ui-base') bases.push(n);
    else if (t === 'ui-page') pages.push(n);
    else if (t === 'ui-group') groups.push(n);
    else if (t === 'ui-spacer') spacers.push(n);
    else if (/^ui-/.test(t)) widgets.push(n);
    else if (t === 'ui-theme' || t === 'ui-link') otherD2.push(n);
  }

  // Spacers: removed + reported
  for (const s of spacers) {
    report.spacersRemoved++;
    report.nodes.push({ id: s.id, type: s.type, action: 'removed', reason: 'spacer (no ports)' });
  }

  // Base: convert first (or synthesize)
  let baseId;
  if (bases.length > 0) {
    const b = bases[0];
    baseId = b.id;
    output.push({
      id: b.id,
      type: 'tessera-base',
      title: b.name || title,
      path,
      theme: 'dark',
      nav: 'topbar',
      gridCols: 12,
      rowHeight: 104,
    });
    report.baseGenerated = 1;
    report.converted++;
    report.nodes.push({ id: b.id, type: 'ui-base', action: 'converted', reason: '' });
    if (b.theme || b.style) {
      report.losses.push({ id: b.id, what: 'theme/style not migrated (defaults to dark)' });
    }
    for (let i = 1; i < bases.length; i++) {
      report.nodes.push({ id: bases[i].id, type: 'ui-base', action: 'kept', reason: 'duplicate base' });
      output.push(cloneDeep(bases[i]));
      report.keptUnconverted++;
    }
  } else {
    baseId = uniqueCommentId('cvb_base');
    output.push({
      id: baseId,
      type: 'tessera-base',
      title,
      path,
      theme: 'dark',
      nav: 'topbar',
      gridCols: 12,
      rowHeight: 104,
    });
    report.baseGenerated = 1;
  }

  // Pages: map ui-page → tessera-page
  const pageMap = new Map(); // ui-page id → tessera-page id
  const usedPaths = new Set();
  for (const p of pages) {
    let pagePath = slugify(p.path || p.name);
    if (usedPaths.has(pagePath)) {
      let n = 2;
      while (usedPaths.has(`${pagePath}-${n}`)) n++;
      pagePath = `${pagePath}-${n}`;
    }
    usedPaths.add(pagePath);
    const pageId = p.id;
    pageMap.set(p.id, pageId);
    const pageNode = {
      id: pageId,
      type: 'tessera-page',
      base: baseId,
      title: p.name || 'Page',
      path: pagePath,
      order: p.order ?? 0,
      layout: 'grid',
      regions: {},
    };
    if (p.layout && p.layout !== 'grid') {
      report.losses.push({ id: p.id, what: `layout "${p.layout}" → grid` });
    }
    if (p.visible === 'false' || p.visible === false) {
      report.losses.push({ id: p.id, what: 'page hidden (visible:false)' });
    }
    if (p.theme) {
      report.losses.push({ id: p.id, what: 'page theme ref dropped' });
    }
    output.push(pageNode);
    report.pagesGenerated++;
    report.converted++;
    report.nodes.push({ id: p.id, type: 'ui-page', action: 'converted', reason: '' });
  }

  // Groups: dissolve, collect widgets per group
  const widgetsByGroup = new Map();
  const groupToPage = new Map(); // group id → page id
  for (const g of groups) {
    report.groupsDissolved++;
    report.nodes.push({ id: g.id, type: 'ui-group', action: 'dissolved', reason: '' });
    widgetsByGroup.set(g.id, []);
    groupToPage.set(g.id, pageMap.get(g.page));
  }
  for (const g of groups) {
    if (g.height) {
      report.losses.push({ id: g.id, what: 'group height ignored' });
    }
  }

  // Widgets: convert D2 core subset
  const convertedWidgets = [];
  for (const w of widgets) {
    const pageId = groupToPage.get(w.g || w.group);
    if (!pageId) {
      // Widget's group not found → keep + mark
      output.push(cloneDeep(w));
      const cid = uniqueCommentId(`cvm_${w.id}`);
      output.push({
        id: cid,
        type: 'comment',
        z: w.z,
        name: `NOT CONVERTED: ${w.type} (${w.name || w.label || ''})`,
        info: `group "${w.group}" not found\nOriginal node kept unchanged. See the Tessera converter report on this tab.`,
        x: w.x,
        y: (w.y || 0) - 40,
        wires: [],
      });
      report.keptUnconverted++;
      report.nodes.push({ id: w.id, type: w.type, action: 'kept', reason: 'group not found' });
      continue;
    }

    let converted = null;
    const t = w.type;
    if (t === 'ui-text') {
      converted = convertD2Text(w, pageId, report);
    } else if (t === 'ui-markdown') {
      converted = convertD2Markdown(w, pageId, report);
    } else if (t === 'ui-button') {
      converted = convertD2Button(w, pageId, report);
    } else if (t === 'ui-chart') {
      converted = convertD2Chart(w, pageId, report);
    } else if (t === 'ui-gauge') {
      converted = convertD2Gauge(w, pageId, report);
    }

    if (converted) {
      // Keep id, z, x, y, wires, g/group; rewrite type + config
      const out = cloneDeep(w);
      for (const k of Object.keys(out)) {
        if (!['id', 'z', 'x', 'y', 'wires', 'name', 'type', 'g', 'group'].includes(k)) {
          delete out[k];
        }
      }
      Object.assign(out, converted);
      out.name = w.name || '';
      convertedWidgets.push(out);
      report.converted++;
      report.nodes.push({ id: w.id, type: w.type, action: 'converted', reason: '' });
    } else {
      // Unconverted: keep verbatim + marker comment
      output.push(cloneDeep(w));
      const reason = `D2 widget "${t}" not in S1 core subset`;
      const cid = uniqueCommentId(`cvm_${w.id}`);
      output.push({
        id: cid,
        type: 'comment',
        z: w.z,
        name: `NOT CONVERTED: ${w.type} (${w.name || w.label || ''})`,
        info: `${reason}\nOriginal node kept unchanged. See the Tessera converter report on this tab.`,
        x: w.x,
        y: (w.y || 0) - 40,
        wires: [],
      });
      report.keptUnconverted++;
      report.nodes.push({ id: w.id, type: w.type, action: 'kept', reason });
    }
  }

  // Other D2 config nodes (ui-theme, ui-link): keep + note
  for (const o of otherD2) {
    output.push(cloneDeep(o));
    report.nodes.push({ id: o.id, type: o.type, action: 'kept', reason: 'orphaned config node' });
    report.keptUnconverted++;
  }

  // Geometry packing per page
  const widgetsPerPage = new Map();
  for (const w of convertedWidgets) {
    const gid = w.g || w.group; // original group id
    if (!widgetsPerPage.has(w.page)) widgetsPerPage.set(w.page, new Map());
    const pageMap2 = widgetsPerPage.get(w.page);
    if (!pageMap2.has(gid)) pageMap2.set(gid, []);
    pageMap2.get(gid).push(w);
  }

  for (const [pageId, groupWidgets] of widgetsPerPage) {
    const pageGroups = groups.filter((g) => groupWidgets.has(g.id)).map((g, idx) => ({ ...g, _idx: idx }));
    const placed = packPage(pageGroups, groupWidgets, CATALOG_SIZE);
    for (const p of placed) {
      const w = p.node;
      w.col = p.col;
      w.row = p.row;
      w.width = p.width;
      w.height = p.height;
      w.order = p.order;
      w.region = 'main';
      delete w.group;
      delete w.g;
      delete w._target;
      delete w._idx;
      output.push(w);
    }
  }

  // Non-dashboard nodes: pass through byte-identical
  for (const n of nodes) {
    const t = n.type;
    if (!t) continue;
    const isDashboard = /^ui-/.test(t) || /^ui_/.test(t);
    if (!isDashboard) {
      output.push(cloneDeep(n));
    }
  }

  // Summary comment per tab that had conversion/marking
  const tabs = new Set();
  for (const entry of report.nodes) {
    const node = nodes.find((n) => n.id === entry.id);
    if (node && node.z) tabs.add(node.z);
  }
  for (const z of tabs) {
    const cid = uniqueCommentId(`cvr_${z}`);
    const info = buildReportMarkdown(report);
    output.push({
      id: cid,
      type: 'comment',
      z,
      name: 'Tessera converter report',
      info,
      x: 100,
      y: 50,
      wires: [],
    });
  }

  // Exit code: 0 = full, 2 = partial
  const exitCode = report.keptUnconverted > 0 ? 2 : 0;

  return { flows: output, report, exitCode };
}

function buildReportMarkdown(report) {
  const lines = [];
  lines.push('# Tessera converter report');
  lines.push('');
  lines.push('## Counts');
  lines.push(`- Converted: ${report.converted}`);
  lines.push(`- Kept unconverted: ${report.keptUnconverted}`);
  lines.push(`- Spacers removed: ${report.spacersRemoved}`);
  lines.push(`- Groups dissolved: ${report.groupsDissolved}`);
  lines.push(`- Pages generated: ${report.pagesGenerated}`);
  lines.push(`- Base generated: ${report.baseGenerated}`);
  lines.push('');
  lines.push('## Nodes');
  lines.push('| id | type | action | reason |');
  lines.push('|---|---|---|---|');
  for (const n of report.nodes) {
    lines.push(`| ${n.id} | ${n.type} | ${n.action} | ${n.reason || ''} |`);
  }
  if (report.losses.length) {
    lines.push('');
    lines.push('## Lossy properties');
    for (const l of report.losses) {
      lines.push(`- ${l.id}: ${l.what}`);
    }
  }
  lines.push('');
  lines.push('## Notice');
  lines.push('Geometry is approximate (skeleton, not pixel clone). Trim in the builder.');
  lines.push('');
  lines.push('## Next steps');
  lines.push('1. Import the output flow into Node-RED.');
  lines.push('2. Deploy and open `/tessera`.');
  lines.push('3. Verify pages, widgets, wires and the report comments.');
  lines.push('4. Fix in the builder.');
  lines.push('5. Rewrite templates by hand (AngularJS/Vue markup).');
  lines.push('6. Remove leftover source nodes when satisfied.');
  return lines.join('\n');
}

module.exports = { convert, detectDialect, buildReportMarkdown };
