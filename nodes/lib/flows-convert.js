'use strict';

// Converter: Dashboard 1/2 flows.json → Tessera skeleton (#309).
// Pure logic, no I/O. D2: S1 core (ui-base, ui-page, ui-group, ui-spacer, ui-text, ui-markdown, ui-button, ui-chart,
// ui-gauge) and S2 breadth (switch, slider, number/text input, dropdown, form, table, notification, progress, gauge
// tank/battery, chart area). D1 (S3, #400): ui_base/ui_tab/ui_group/ui_spacer and the D1_WIDGETS table, on the same
// engine; the per-dialect differences are in DIALECTS.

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
  switch: [3, 1],
  slider: [3, 1],
  input: [3, 1],
  color: [3, 1],
  datetime: [3, 1],
  dropdown: [3, 1],
  form: [6, 4],
  table: [12, 4],
  progressV: [2, 3], // vertical progress (tank/battery), catalog.js
  template: [6, 3],
  segmented: [3, 1],
  segmentedV: [3, 3], // vertical list (radio group with one column): about 3 rows for up to 6 options
  'file-input': [4, 2],
};

// Per-dialect node types and geometry. `rowScale`: Tessera rows per source height unit (D1 rows are 48 px, Tessera's
// 104 px; D2's pixel row height is unverified, so it stays 1:1).
const DIALECTS = {
  d1: {
    base: 'ui_base',
    page: 'ui_tab',
    group: 'ui_group',
    spacer: 'ui_spacer',
    widget: /^ui_/,
    other: /^ui-/,
    otherName: 'd2',
    groupPage: 'tab',
    rowScale: 48 / 104,
  },
  d2: {
    base: 'ui-base',
    page: 'ui-page',
    group: 'ui-group',
    spacer: 'ui-spacer',
    widget: /^ui-/,
    other: /^ui_/,
    otherName: 'd1',
    groupPage: 'page',
    rowScale: 1,
  },
};

// --- Dialect detection ---
function detectDialect(nodes) {
  let d1 = false;
  let d2 = false;
  for (const n of nodes) {
    if (!n || typeof n !== 'object') continue;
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
// Target grid: 12 columns, rowHeight 104 px. Heights: `rowScale` per dialect (D1 48/104, D2 1:1 approximation).
// FIX: -1 or missing order sorts LAST (note §3.4 line 69).
function packPage(groups, widgetsByGroup, catalogSize, rowScale = 1) {
  const placed = [];
  let cursorCol = 0;
  let cursorRow = 0;
  let bandHeight = 0;

  // Sort groups by order (stable; -1 or missing sorts last)
  const sortedGroups = [...groups].sort((a, b) => {
    const ao = a.order === -1 || a.order == null ? 1e9 : a.order;
    const bo = b.order === -1 || b.order == null ? 1e9 : b.order;
    if (ao !== bo) return ao - bo;
    return (a._idx || 0) - (b._idx || 0);
  });

  for (const group of sortedGroups) {
    // FIX: coerce group width to integer
    const rawWidth = Number(group.width);
    const gw = clamp(Number.isFinite(rawWidth) && rawWidth > 0 ? Math.round(rawWidth) : 6, 1, 12);
    if (cursorCol + gw > 12) {
      cursorCol = 0;
      cursorRow += bandHeight;
      bandHeight = 0;
    }
    const groupCol = cursorCol;
    const groupRow = cursorRow;

    // Widgets within group - FIX: use _idx for deterministic tie-break
    const widgets = (widgetsByGroup.get(group.id) || []).sort((a, b) => {
      const ao = a.order === -1 || a.order == null ? 1e9 : a.order;
      const bo = b.order === -1 || b.order == null ? 1e9 : b.order;
      if (ao !== bo) return ao - bo;
      return (a._idx || 0) - (b._idx || 0);
    });

    let gc = 0;
    let gr = 0;
    let rowMax = 0;

    for (const w of widgets) {
      const target = catalogSize[w._target] || [3, 1];
      // FIX: preserve source width/height if present, else use catalog defaults
      let ww, wh;
      if (w._sourceWidth > 0) {
        ww = clamp(Math.round(w._sourceWidth), 1, gw);
      } else {
        ww = gw; // auto = group width
      }
      if (w._sourceHeight > 0) {
        wh = Math.max(1, Math.round(w._sourceHeight * rowScale));
      } else {
        wh = target[1];
      }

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
        // FIX: order assigned later in global row-major pass
        _groupOrder: sortedGroups.indexOf(group),
        _innerOrder: widgets.indexOf(w),
      });

      gc += ww;
      rowMax = Math.max(rowMax, wh);
    }

    bandHeight = Math.max(bandHeight, Math.max(1, gr + rowMax));
    cursorCol += gw;
  }

  // FIX: assign global row-major order across the whole page (note §3.4 step 5)
  placed.sort((a, b) => {
    if (a.row !== b.row) return a.row - b.row;
    return a.col - b.col;
  });
  for (let i = 0; i < placed.length; i++) {
    placed[i].order = i;
  }

  return placed;
}

// --- Format rewrite for text widgets ---
// FIX: {{msg.payload.x}} → {{payload.x}} (not {{x}})
function rewriteFormat(fmt) {
  if (!fmt) return { value: '', losses: [] };
  const losses = [];
  let out = String(fmt);
  // Strip Angular/Vue filters first (| number, | number:1, | date('x')) so the payload rewrites below see clean tags
  const stripped = out.replace(/\s*\|\s*\w+(?::[^}|]*)?(\([^)]*\))?\s*(?=\}\}|\|)/g, '');
  if (stripped !== out) {
    out = stripped;
    losses.push('filter stripped');
  }
  // {{msg.payload}} alone → '' (Tessera default renders raw value)
  if (out.trim() === '{{msg.payload}}') return { value: '', losses };
  // {{msg.payload.x}} → {{payload.x}}, {{msg.payload}} → {{payload}}
  out = out.replace(/\{\{\s*msg\.payload((?:\.[^}\s]+)?)\s*\}\}/g, '{{payload$1}}');
  // FIX: report any remaining non-payload {{…}} even when unchanged
  if (/\{\{msg\.[^}]*\}\}/.test(out)) {
    losses.push('template syntax may need review');
  }
  return { value: out, losses };
}

// --- Icon best-effort map (Material/MDI → Lucide) ---
// FIX: use Object.hasOwn to avoid prototype chain issues
const ICON_MAP = Object.create(null);
Object.assign(ICON_MAP, {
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
  paperclip: 'paperclip', // upstream file input default
});

function mapIcon(icon) {
  if (!icon) return { value: '', losses: [] };
  if (Object.hasOwn(ICON_MAP, icon)) return { value: ICON_MAP[icon], losses: [] };
  return { value: '', losses: [`icon "${icon}" not mapped`] };
}

// --- D2 widget converters (S1 core subset) ---
// FIX: value rule requires BOTH value:'payload' AND valueType:'msg'
function checkValueRule(node) {
  return node.value === 'payload' && node.valueType === 'msg';
}

function convertD2Text(node, pageId, report) {
  // Only if value:'payload' + valueType:'msg' (defaults)
  if (!checkValueRule(node)) {
    return null; // unconverted
  }
  const { value: format, losses } = rewriteFormat(node.format);
  for (const l of losses) report.losses.push({ id: node.id, what: l });
  const { value: icon, losses: iconLosses } = mapIcon(node.icon);
  for (const l of iconLosses) report.losses.push({ id: node.id, what: l });
  // FIX: parse row-* layout and numeric fontSize
  let align = 'left';
  if (node.layout === 'row-center') align = 'center';
  else if (node.layout === 'row-right') align = 'right';
  let size = 'md';
  const fs = Number(node.fontSize);
  if (Number.isFinite(fs)) {
    if (fs >= 24) size = 'lg';
    else if (fs <= 12) size = 'sm';
  }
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

// FIX: ui-markdown reads content (not format), and it's static (no value rule)
function convertD2Markdown(node, pageId, report) {
  // Markdown content is static, stored in node.content
  const content = node.content || '';
  return {
    type: 'tessera-text',
    page: pageId,
    label: node.label || node.name || '',
    format: content,
    markdown: true,
    _target: 'text',
  };
}

function convertD2Button(node, pageId, report) {
  // Typed values: unsupported types → unconverted (checked first: an unconverted node records no losses)
  const unsupported = ['flow', 'global', 'env', 'jsonata'];
  if (unsupported.includes(node.payloadType) || unsupported.includes(node.topicType)) {
    return null;
  }
  const { value: icon, losses } = mapIcon(node.icon);
  for (const l of losses) report.losses.push({ id: node.id, what: l });
  if (node.emulateClick) report.losses.push({ id: node.id, what: 'emulateClick not migrated' });
  if (node.pointerdownPayload || node.pointerupPayload) {
    report.losses.push({ id: node.id, what: 'pointerdown/up payloads not migrated' });
  }
  // FIX: copy payload verbatim (default ''), don't fabricate 'clicked'
  // FIX: tessera-button has no topicType field, so don't copy it
  return {
    type: 'tessera-button',
    page: pageId,
    label: node.label || node.name || '',
    payload: node.payload || '',
    payloadType: node.payloadType || 'str',
    topic: node.topic || '',
    uiIcon: icon,
    _target: 'button',
  };
}

// removeOlder × removeOlderUnit (a seconds multiplier string) → window seconds; absent = default 300; not numeric =
// default + loss. Same in both dialects.
function chartWindow(node, report) {
  if (node.removeOlder && node.removeOlderUnit) {
    const count = Number(node.removeOlder);
    const unitSeconds = Number(node.removeOlderUnit);
    if (Number.isFinite(count) && Number.isFinite(unitSeconds) && unitSeconds > 0) return count * unitSeconds;
    report.losses.push({ id: node.id, what: 'removeOlder/unit not numeric, using default window' });
  }
  return 300;
}

// ymin/ymax → the fixed ends of the line chart's Y axis (#449). Same fields in both dialects; bar and pie have no fixed range.
function chartRange(node, target, report) {
  const out = {};
  for (const [from, to] of [
    ['ymin', 'min'],
    ['ymax', 'max'],
  ]) {
    const v = node[from];
    if (v === undefined || v === null || v === '') continue;
    if (target !== 'chart')
      report.losses.push({ id: node.id, what: `${from} not migrated (no fixed range on this widget)` });
    else if (Number.isFinite(Number(v))) out[to] = Number(v);
    else report.losses.push({ id: node.id, what: `${from} not numeric, left automatic` });
  }
  return out;
}

function convertD2Chart(node, pageId, report) {
  const chartType = node.chartType || 'line';
  let target;
  let extra = {};
  if (chartType === 'line' || chartType === 'area') {
    target = 'chart';
  } else if (chartType === 'bar') {
    target = 'bar';
  } else if (chartType === 'pie') {
    target = 'pie';
    extra.donut = false;
  } else if (chartType === 'doughnut') {
    target = 'pie';
    extra.donut = true;
  } else {
    return null; // scatter/histogram: unconverted
  }
  // Only tessera-chart has a time window; bar and pie drop removeOlder (reported as a loss).
  const window = target === 'chart' ? chartWindow(node, report) : undefined;
  if (target !== 'chart' && node.removeOlder)
    report.losses.push({ id: node.id, what: 'removeOlder/unit not migrated (no time window on this widget)' });
  if (chartType === 'area') report.losses.push({ id: node.id, what: 'area reported as line' });
  // Tessera plots `tags`; it has no series-by-topic (399-mapping.md, correction 5). Upstream default category: 'topic'.
  report.losses.push({
    id: node.id,
    what: `category "${node.category || 'topic'}": series-by-topic not supported (Tessera plots tags)`,
  });
  return {
    type: `tessera-${target}`,
    page: pageId,
    label: node.label || node.name || '',
    unit: node.unit || '',
    ...chartRange(node, target, report),
    ...(window !== undefined ? { window } : {}),
    ...extra,
    _target: target,
  };
}

// Upstream ui-gauge defaults (399-mapping.md): 0–10 for half/34/tile, 0–100 for tank/battery.
function convertD2Gauge(node, pageId, report) {
  const gtype = node.gtype || 'gauge-half';
  let target;
  let defaultMax = 10;
  if (gtype === 'gauge-half' || gtype === 'gauge_half' || gtype === 'gauge-34') {
    target = 'gauge';
  } else if (gtype === 'gauge-tile') {
    target = 'stat';
  } else if (gtype === 'gauge-tank' || gtype === 'gauge-battery') {
    target = 'progressV';
    defaultMax = 100;
  } else {
    return null; // unconverted
  }
  if (node.segments && node.segments.length) {
    report.losses.push({ id: node.id, what: 'segments not migrated' });
  }
  if (gtype === 'gauge-battery') {
    report.losses.push({ id: node.id, what: 'battery shape reported as a vertical progress bar' });
  }
  return {
    type: target === 'progressV' ? 'tessera-progress' : `tessera-${target}`,
    page: pageId,
    label: node.title || node.name || '',
    unit: node.units || '',
    min: numOr(node.min, 0),
    max: numOr(node.max, defaultMax),
    ...(target === 'progressV' ? { orientation: 'vertical' } : {}),
    _target: target,
  };
}

// --- D2 breadth widgets (S2) ---
// Each entry: `reason(node)` returns why the node cannot convert (null = convertible), `convert` builds the target.
// The widget dispatch, isConvertibleD2Core (group dissolution) and getUnconvertedReason all read this one table, so
// they cannot disagree. Losses are recorded only once the node is known to convert.
const UNSUPPORTED_TYPED = ['flow', 'global', 'env', 'jsonata'];
// Upstream stores booleans as true/'true' (and 'always' for thumbLabel); absent = not on.
const isOn = (v) => v === true || v === 'true' || v === 'always';
const isOff = (v) => v === false || v === 'false';
// Number, or the upstream default when the source field is absent/empty/not numeric.
const numOr = (v, d) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? d : Number(v));
const loss = (report, node, what) => report.losses.push({ id: node.id, what });

const badTopicType = (node) =>
  UNSUPPORTED_TYPED.includes(node.topicType) ? `unsupported topicType "${node.topicType}"` : null;

// topic: copied when it is a string; a msg.<prop> topic has no Tessera equivalent (it sends the configured topic).
function d2Topic(node, report) {
  if (node.topicType === 'msg') {
    loss(
      report,
      node,
      `topic is msg.${node.topic || 'topic'} upstream; Tessera sends the configured topic (not migrated)`,
    );
    return '';
  }
  return node.topic || '';
}

// Fields every input-like widget shares.
function d2Common(node, pageId, report, target) {
  return {
    page: pageId,
    label: node.label || node.name || '',
    topic: d2Topic(node, report),
    passthru: node.passthru === true || node.passthru === 'true',
    _target: target,
  };
}

// Tessera sends on enter only: report the other upstream triggers. A textarea never sends on enter, there or here: it
// sends when it is left (#457).
function reportSendOn(node, report) {
  if (node.mode === 'textarea') {
    if (node.sendOnBlur === false || isOn(node.sendOnDelay)) {
      loss(report, node, 'sendOnBlur/sendOnDelay/delay not migrated (Tessera sends when the field is left)');
    }
    return;
  }
  if (node.sendOnBlur !== false || isOn(node.sendOnDelay) || node.sendOnEnter === false) {
    loss(report, node, 'sendOnBlur/sendOnDelay/delay not migrated (Tessera sends on enter)');
  }
}

function switchReason(node) {
  const on = node.onvalue ?? true;
  const off = node.offvalue ?? false;
  const onOk = (node.onvalueType ?? 'bool') === 'bool' && (on === true || on === 'true');
  const offOk = (node.offvalueType ?? 'bool') === 'bool' && (off === false || off === 'false');
  if (!onOk || !offOk) return 'custom on/off values need a change node (only bool true/false converts)';
  return badTopicType(node);
}

function convertD2Switch(node, pageId, report) {
  if (isOn(node.decouple)) loss(report, node, 'decouple not migrated');
  if (node.onicon || node.officon || node.oncolor || node.offcolor) {
    loss(report, node, 'on/off icons and colours not migrated');
  }
  const { value: uiIcon, losses } = mapIcon(node.icon);
  for (const l of losses) loss(report, node, l);
  return { type: 'tessera-switch', ...d2Common(node, pageId, report, 'switch'), uiIcon };
}

function convertD2Slider(node, pageId, report) {
  if (isOn(node.showTicks) || isOn(node.thumbLabel) || isOn(node.showTextField)) {
    loss(report, node, 'ticks / thumb label / text field not migrated');
  }
  return {
    type: 'tessera-slider',
    ...d2Common(node, pageId, report, 'slider'),
    min: numOr(node.min, 0),
    max: numOr(node.max, 10),
    step: numOr(node.step, 1),
    unit: '',
    // 'all' (the upstream default) also emits while dragging (#457)
    sendOn: (node.outs || 'all') === 'all' ? 'drag' : 'release',
  };
}

function convertD2NumberInput(node, pageId, report) {
  reportSendOn(node, report);
  const { value: uiIcon, losses } = mapIcon(node.icon);
  for (const l of losses) loss(report, node, l);
  return {
    type: 'tessera-input',
    ...d2Common(node, pageId, report, 'input'),
    mode: 'number',
    min: numOr(node.min, 0),
    max: numOr(node.max, 10),
    step: numOr(node.step, 1),
    sendOn: 'enter',
    uiIcon,
  };
}

// ui-text-input modes → target widget (+ target mode)
const TEXT_INPUT_MODES = {
  text: ['input', 'text'],
  textarea: ['input', 'multiline'],
  password: ['input', 'password'],
  number: ['input', 'number'],
  email: ['input', 'text', 'email mode → text (no validation)'],
  tel: ['input', 'text', 'tel mode → text (no validation)'],
  color: ['color', null],
  date: ['datetime', 'date'],
  time: ['datetime', 'time'],
  'datetime-local': ['datetime', 'datetime'],
};

function textInputReason(node) {
  const mode = node.mode ?? 'text';
  if (!Object.hasOwn(TEXT_INPUT_MODES, mode)) return `mode "${mode}" has no Tessera widget`;
  return badTopicType(node);
}

function convertD2TextInput(node, pageId, report) {
  const [target, mode, modeLoss] = TEXT_INPUT_MODES[node.mode ?? 'text'];
  if (modeLoss) loss(report, node, modeLoss);
  reportSendOn(node, report);
  const { value: uiIcon, losses } = mapIcon(node.icon);
  for (const l of losses) loss(report, node, l);
  const out = { type: `tessera-${target}`, ...d2Common(node, pageId, report, target), uiIcon };
  if (mode) out.mode = mode;
  if (target === 'input') out.sendOn = 'enter';
  return out;
}

const OPTION_TYPES = ['str', 'num', 'bool'];

function convertD2Dropdown(node, pageId, report) {
  const options = (Array.isArray(node.options) ? node.options : [])
    .filter((o) => o && typeof o === 'object')
    .map((o) => ({
      label: o.label === undefined || o.label === '' ? String(o.value ?? '') : String(o.label),
      value: o.value ?? '',
      type: OPTION_TYPES.includes(o.type) ? o.type : 'str',
    }));
  if (isOn(node.chips)) loss(report, node, 'chips not migrated');
  if (isOn(node.clearable)) loss(report, node, 'clearable not migrated');
  if (isOn(node.typeIsComboBox)) loss(report, node, 'combo box (free typing) not migrated');
  if (node.payload) loss(report, node, 'initial payload not migrated');
  if (isOn(node.multiple) && node.msgTrigger !== 'onClose') {
    loss(report, node, 'multiple selection: sent once, when the list closes, not at each choice');
  }
  const { value: uiIcon, losses } = mapIcon(node.icon);
  for (const l of losses) loss(report, node, l);
  return {
    type: 'tessera-dropdown',
    ...d2Common(node, pageId, report, 'dropdown'),
    options,
    multiple: isOn(node.multiple),
    uiIcon,
  };
}

// ui-form field type → Tessera form field type (null = no mapping). The note stored options as {value,...}; verified
// upstream is {key,label,type,required,rows} (399-mapping.md).
const FORM_TYPES = {
  text: 'text',
  multiline: 'multiline',
  email: 'text',
  password: 'password',
  number: 'number',
  checkbox: 'toggle',
  switch: 'toggle',
  date: 'date',
  dropdown: 'select',
  multiselect: 'select',
};
const CHOICE_TYPES = ['dropdown', 'multiselect'];
const FORM_FIELD_LOSS = {
  email: 'email → text (no validation)',
};

// Choices of a dropdown field: upstream ui_form.html saves `dropdownOptions` as one flat entry per choice,
// { dropdown: <field key>, value, label }. No readable choice means the whole form stays unconverted.
function dropdownChoices(node, key) {
  const d = node.dropdownOptions;
  const list = Array.isArray(d) ? d.filter((x) => x && typeof x === 'object' && x.dropdown === key) : null;
  if (!Array.isArray(list)) return [];
  return list
    .map((o) => (o && typeof o === 'object' ? { value: o.value, label: o.label } : { value: o, label: undefined }))
    .filter((o) => o.value !== undefined && o.value !== null && o.value !== '')
    .map((o) =>
      o.label === undefined || o.label === '' || String(o.label) === String(o.value)
        ? String(o.value)
        : { label: String(o.label), value: o.value },
    );
}

function formReason(node) {
  const opts = Array.isArray(node.options) ? node.options : [];
  for (const f of opts) {
    const key = f && typeof f.key === 'string' ? f.key.trim() : '';
    if (!key) return 'a form field has no key';
    if (!Object.hasOwn(FORM_TYPES, f.type)) return `form field "${key}" type "${f.type}" has no Tessera field type`;
    if (CHOICE_TYPES.includes(f.type) && !dropdownChoices(node, key).length) {
      return `form field "${key}" is a ${f.type} whose choices cannot be read`;
    }
  }
  return badTopicType(node);
}

function convertD2Form(node, pageId, report) {
  const formValue = node.formValue && typeof node.formValue === 'object' ? node.formValue : {};
  const fields = (Array.isArray(node.options) ? node.options : []).map((f) => {
    const key = f.key.trim();
    const out = {
      key,
      label: f.label ? String(f.label) : key,
      type: FORM_TYPES[f.type],
      required: f.required === true || f.required === 'true',
    };
    if (FORM_FIELD_LOSS[f.type]) loss(report, node, `field "${key}": ${FORM_FIELD_LOSS[f.type]}`);
    if (out.type === 'select') out.options = dropdownChoices(node, key);
    if (f.type === 'multiselect') out.multiple = true;
    if (out.type === 'multiline') out.rows = numOr(f.rows, 3);
    if (formValue[key] !== undefined && formValue[key] !== null) {
      if (out.type !== 'password') out.value = formValue[key];
      else if (formValue[key] !== '') loss(report, node, `field "${key}": the default of a password is not kept`);
    }
    return out;
  });
  const { value: uiIcon, losses } = mapIcon(node.icon);
  for (const l of losses) loss(report, node, l);
  return {
    type: 'tessera-form',
    ...d2Common(node, pageId, report, 'form'),
    fields,
    submitLabel: node.submit ?? 'submit',
    cancelLabel: node.cancel ?? 'cancel',
    resetOnSubmit: node.resetOnSubmit === undefined ? true : isOn(node.resetOnSubmit),
    uiIcon,
  };
}

// --- ui-table ---
const TABLE_FORMATS = ['text', 'number', 'date', 'badge']; // nodes/data.html column formats
const ALIGNS = ['left', 'center', 'right'];

function convertD2Table(node, pageId, report) {
  const columns = [];
  // autocols (default true) → [] = Tessera derives the columns from the rows
  if (node.autocols === false || node.autocols === 'false') {
    for (const c of Array.isArray(node.columns) ? node.columns : []) {
      const key = c && typeof c.key === 'string' ? c.key.trim() : '';
      if (!key) {
        loss(report, node, `column "${(c && c.title) || ''}" without a key dropped`);
        continue;
      }
      const col = { key, title: c.title ? String(c.title) : key };
      if (c.keyType !== undefined && c.keyType !== 'key') {
        loss(report, node, `column "${key}": keyType "${c.keyType}" copied as a plain key`);
      }
      if (TABLE_FORMATS.includes(c.type)) col.format = c.type;
      else if (c.type) loss(report, node, `column "${key}": type "${c.type}" not migrated (shown as text)`);
      if (ALIGNS.includes(c.align)) col.align = c.align;
      else if (c.align) loss(report, node, `column "${key}": align "${c.align}" not migrated`);
      const w = Number(c.width);
      if (Number.isFinite(w) && w > 0 && c.width !== '') col.width = w;
      else if (c.width !== undefined && c.width !== '')
        loss(report, node, `column "${key}": width "${c.width}" not migrated`);
      columns.push(col);
    }
  }
  const sel = node.selectionType ?? 'none';
  if (sel === 'checkbox') loss(report, node, 'checkbox selection not migrated');
  // D2 uses the key only when it appends, its default action. There a row that comes again replaces the whole row
  const rowKey = node.action !== 'replace' && typeof node.uniqueKey === 'string' ? node.uniqueKey.trim() : '';
  if (rowKey)
    loss(
      report,
      node,
      `uniqueKey "${rowKey}" kept as the Row key: a row that comes again keeps the properties the message does not have, and a row without the key is an error`,
    );
  const { value: uiIcon, losses } = mapIcon(node.icon);
  for (const l of losses) loss(report, node, l);
  return {
    type: 'tessera-table',
    page: pageId,
    label: node.label || node.name || '',
    columns,
    mode: rowKey ? 'update' : node.action === 'append' ? 'append' : 'replace',
    ...(rowKey && { rowKey }),
    maxRows: numOr(node.maxrows, 0) > 0 ? Math.round(Number(node.maxrows)) : 500,
    search: !(node.showSearch === false || node.showSearch === 'false'),
    clickable: sel === 'click',
    uiIcon,
    _target: 'table',
  };
}

// --- ui-notification (off-grid: no page, region or geometry) ---
const NOTE_POSITIONS = ['top-right', 'top-left', 'top-center', 'bottom-right', 'bottom-left', 'bottom-center'];

function notificationReason(node) {
  return isOn(node.showInput) ? 'showInput (text input in the notification) has no Tessera equivalent' : null;
}

function convertD2Notification(node, pageId, report) {
  loss(report, node, 'off-grid: the notification has no page/placement in Tessera (it is global)');
  let position = String(node.position ?? 'top right')
    .trim()
    .replace(/\s+/g, '-');
  if (!NOTE_POSITIONS.includes(position)) {
    loss(report, node, `position "${node.position}" has no Tessera value (using top-right)`);
    position = 'top-right';
  }
  const t = numOr(node.displayTime, 3);
  if (node.displayTime !== undefined && node.displayTime !== '' && !Number.isFinite(Number(node.displayTime))) {
    loss(report, node, `displayTime "${node.displayTime}" is not a number (using 3)`);
  }
  const out = { type: 'tessera-notification', kind: 'toast', timeout: Math.max(0, t), position };
  if (isOn(node.allowConfirm)) {
    out.kind = 'dialog';
    out.okLabel = node.confirmText || 'OK';
  }
  if (isOn(node.allowDismiss) || node.dismissText) loss(report, node, 'allowDismiss/dismissText not migrated');
  if (node.colorDefault === false && node.color) loss(report, node, 'color not migrated (token-only)');
  return out;
}

// --- ui-progress ---
function convertD2Progress(node, pageId, report) {
  if (node.color) loss(report, node, 'color not migrated (token-only)');
  const { value: uiIcon, losses } = mapIcon(node.icon);
  for (const l of losses) loss(report, node, l);
  return {
    type: 'tessera-progress',
    page: pageId,
    label: node.label || node.name || '',
    unit: '',
    min: numOr(node.min, 0),
    max: numOr(node.max, 100),
    orientation: 'horizontal',
    uiIcon,
    _target: 'progress',
  };
}

// --- D2 long tail (S4, #401): radio/button group → segmented, file input, audio ---
// Options of a radio group (`type`) or button group (`valueType`). Both editors store the value already typed; D2 emits
// the plain option value, which is what tessera-segmented emits, so the payload needs no loss line.
function segmentedOptions(node, typeKey) {
  return (Array.isArray(node.options) ? node.options : []).map((o) => {
    const src = o && typeof o === 'object' ? o : { value: o };
    return { label: String(src.label ?? ''), value: src.value, type: src[typeKey] ?? 'str', src };
  });
}

// tessera-segmented takes 2 to 6 options of type str/num/bool with a value (its runtime drops the rest).
const segmentedReason = (typeKey) => (node) => {
  const opts = segmentedOptions(node, typeKey);
  if (opts.length < 2 || opts.length > 6) {
    return `${opts.length} option${opts.length === 1 ? '' : 's'}: Tessera segmented takes 2 to 6`;
  }
  for (const o of opts) {
    const who = `option "${o.label || o.value}"`;
    if (!SEG_TYPES.includes(o.type)) {
      return `${who}: ${typeKey} "${o.type}" has no Tessera option type (str, num or bool)`;
    }
    if (o.value === undefined || o.value === null || o.value === '') {
      return `${who}: empty value (Tessera drops options without a value)`;
    }
    if (o.type === 'num' && (typeof o.value === 'boolean' || !Number.isFinite(Number(o.value)))) {
      return `${who}: value "${o.value}" is not a number`;
    }
    if (o.type === 'bool' && ![true, false, 'true', 'false'].includes(o.value)) {
      return `${who}: value "${o.value}" is not true or false`;
    }
  }
  return badTopicType(node);
};
const SEG_TYPES = ['str', 'num', 'bool'];

function segmentedBase(node, pageId, report, typeKey) {
  return {
    type: 'tessera-segmented',
    ...d2Common(node, pageId, report, 'segmented'),
    options: segmentedOptions(node, typeKey).map(({ label, value, type }) => ({ label, value, type })),
    orientation: 'horizontal',
  };
}

// Radio group: one column is a vertical list, which reads closest as a vertical segmented control (and gets its own
// taller catalog size); several columns become one horizontal row.
function convertD2Radio(node, pageId, report) {
  const out = segmentedBase(node, pageId, report, 'type');
  const columns = numOr(node.columns, 1);
  if (columns > 1)
    loss(report, node, `columns ${columns}: the option grid is not migrated (shown as one horizontal row)`);
  else Object.assign(out, { orientation: 'vertical', _target: 'segmentedV' });
  return out;
}

function convertD2ButtonGroup(node, pageId, report) {
  const out = segmentedBase(node, pageId, report, 'valueType');
  const opts = segmentedOptions(node, 'valueType');
  if (opts.some((o) => o.src.icon)) {
    loss(report, node, 'option icons not migrated (Tessera has one icon for the whole widget)');
  }
  if (node.useThemeColors === false && opts.some((o) => o.src.color)) {
    loss(report, node, 'option colours not migrated (token-only)');
  }
  if (node.rounded === false) loss(report, node, 'rounded false: square corners not migrated');
  return out;
}

// Extensions tessera-file-input can check (mirrors the TYPES table of nodes/lib/upload.js; a test checks upload.js accepts every one).
const FILE_EXTENSIONS = [
  'csv',
  'tsv',
  'txt',
  'log',
  'json',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'pdf',
  'zip',
  'xlsx',
  'docx',
];
const FILE_DEFAULT = '.csv,.txt,.json,.pdf,.png,.jpg';

const fileInputReason = (node) =>
  isOn(node.allowMultiple)
    ? 'allowMultiple: several files per upload has no Tessera equivalent (one file per upload)'
    : badTopicType(node);

// D2 sends the file data (msg.payload) and msg.file {name,size,type}; Tessera saves the upload and sends the file's
// location, so downstream nodes change: always reported.
function convertD2FileInput(node, pageId, report) {
  loss(
    report,
    node,
    "output is the saved file's { path, size, type, name } in msg.payload, not the file data (msg.payload buffer and msg.file): downstream nodes must read the file at msg.payload.path",
  );
  const tokens = String(node.accept ?? '')
    .split(/[\s,]+/)
    .filter(Boolean);
  const exts = [];
  for (const t of tokens) {
    const ext = t.toLowerCase();
    if (/^\.[a-z0-9]+$/.test(ext) && FILE_EXTENSIONS.includes(ext.slice(1))) {
      if (!exts.includes(ext)) exts.push(ext);
    } else {
      const why = ext.startsWith('.') ? 'Tessera cannot check that extension' : 'Tessera accepts file extensions only';
      loss(report, node, `accept "${t}" not migrated (${why})`);
    }
  }
  if (!tokens.length) {
    loss(report, node, `accept empty (any file): Tessera accepts only its default extensions (${FILE_DEFAULT})`);
  } else if (!exts.length) {
    loss(report, node, `no usable accept entry: Tessera default extensions (${FILE_DEFAULT})`);
  }
  const { value: uiIcon, losses } = mapIcon(node.icon);
  for (const l of losses) loss(report, node, l);
  return {
    type: 'tessera-file-input',
    page: pageId,
    label: node.label || node.name || '',
    topic: d2Topic(node, report),
    uiIcon,
    ...(exts.length ? { extensions: exts.join(',') } : {}),
    _target: 'file-input',
  };
}

// Audio (D-1): never converted. D1 is text-to-speech only; D2 plays a file only on msg.playback 'play' (or speaks).
const AUDIO_TTS = 'text-to-speech has no Tessera equivalent (tessera-audio plays tones or URLs)';
const AUDIO_SRC =
  "plays only on msg.playback 'play'; tessera-audio plays on arrival — replace by hand with tessera-audio";
const neverConverts = () => null; // `reason` is always set, so the dispatch never gets here

const D2_BREADTH = {
  'ui-switch': { reason: switchReason, convert: convertD2Switch },
  'ui-slider': { reason: badTopicType, convert: convertD2Slider },
  'ui-number-input': { reason: badTopicType, convert: convertD2NumberInput },
  'ui-text-input': { reason: textInputReason, convert: convertD2TextInput },
  'ui-dropdown': { reason: badTopicType, convert: convertD2Dropdown },
  'ui-form': { reason: formReason, convert: convertD2Form },
  'ui-table': { reason: () => null, convert: convertD2Table },
  'ui-progress': { reason: () => null, convert: convertD2Progress },
  'ui-notification': { reason: notificationReason, convert: convertD2Notification, offGrid: true },
  'ui-radio-group': { reason: segmentedReason('type'), convert: convertD2Radio },
  'ui-button-group': { reason: segmentedReason('valueType'), convert: convertD2ButtonGroup },
  'ui-file-input': { reason: fileInputReason, convert: convertD2FileInput },
  'ui-audio': { reason: (node) => (node.mode === 'tts' ? AUDIO_TTS : AUDIO_SRC), convert: neverConverts },
};

// --- D1 widgets (S3, #400; field map in odd/tasks/400-mapping.md) ---
const D1_TEXT_ALIGN = { 'row-center': 'center', 'col-center': 'center', 'row-right': 'right' };

function convertD1Text(node, pageId, report) {
  const { value: format, losses } = rewriteFormat(node.format);
  for (const l of losses) loss(report, node, l);
  if (node.color) loss(report, node, 'color not migrated (token-only)');
  if (isOn(node.style)) loss(report, node, 'style not migrated');
  if (node.font) loss(report, node, 'font not migrated');
  const fs = numOr(node.fontSize, 16);
  return {
    type: 'tessera-text',
    page: pageId,
    label: node.label || node.name || '',
    format,
    markdown: false,
    align: D1_TEXT_ALIGN[node.layout] || 'left',
    size: fs >= 24 ? 'lg' : fs <= 12 ? 'sm' : 'md',
    _target: 'text',
  };
}

const D1_GAUGE_COLORS = '#00b500,#e6e600,#ca3838'; // upstream default sector colours, green → yellow → red
const D1_GAUGE_TARGETS = { gage: 'gauge', donut: 'pie', wave: 'progress' };

function d1GaugeReason(node) {
  const gtype = node.gtype || 'gage';
  if (gtype === 'compass') return 'compass gauge has no Tessera equivalent';
  return Object.hasOwn(D1_GAUGE_TARGETS, gtype) ? null : `gtype "${gtype}" has no Tessera widget`;
}

function convertD1Gauge(node, pageId, report) {
  const gtype = node.gtype || 'gage';
  const out = {
    type: `tessera-${D1_GAUGE_TARGETS[gtype]}`,
    page: pageId,
    label: node.title || node.name || '',
    unit: node.label || '',
  };
  if (node.format && node.format !== '{{value}}') loss(report, node, 'format not migrated');
  const colors = Array.isArray(node.colors) ? node.colors.join(',').toLowerCase() : D1_GAUGE_COLORS;
  if (colors !== D1_GAUGE_COLORS) loss(report, node, 'sector colours not migrated (Tessera zones use fixed colours)');
  const [seg1, seg2] = [numOr(node.seg1, null), numOr(node.seg2, null)];
  if (gtype === 'gage') {
    Object.assign(out, { min: numOr(node.min, 0), max: numOr(node.max, 10), _target: 'gauge' });
    if (seg1 !== null) out.warn = seg1;
    if (seg2 !== null) out.alarm = seg2;
  } else {
    if (gtype === 'donut') {
      Object.assign(out, { donut: true, _target: 'pie' });
      loss(report, node, 'donut gauge shown as a pie: min/max not migrated');
    } else {
      Object.assign(out, { min: numOr(node.min, 0), max: numOr(node.max, 10), orientation: 'vertical' });
      out._target = 'progressV';
    }
    if (seg1 !== null || seg2 !== null) loss(report, node, 'sectors (seg1/seg2) not migrated');
  }
  return out;
}

// upstream chartType → [target, extra fields]; radar and polar-area have no Tessera chart
const D1_CHARTS = {
  line: ['chart', {}],
  bar: ['bar', {}],
  horizontalBar: ['bar', { orientation: 'horizontal' }],
  pie: ['pie', { donut: false }],
};
const d1ChartReason = (node) => {
  const t = node.chartType || 'line';
  return Object.hasOwn(D1_CHARTS, t) ? null : `chartType "${t}" has no Tessera widget`;
};

function convertD1Chart(node, pageId, report) {
  const [target, extra] = D1_CHARTS[node.chartType || 'line'];
  if (isOn(node.legend)) loss(report, node, 'legend not migrated');
  if (node.xformat && node.xformat !== 'HH:mm:ss') loss(report, node, `xformat "${node.xformat}" not migrated`);
  if (node.interpolate && node.interpolate !== 'linear') {
    loss(report, node, `interpolate "${node.interpolate}" not migrated`);
  }
  const set = (v) => v !== undefined && v !== null && v !== '';
  const out = {
    type: `tessera-${target}`,
    page: pageId,
    label: node.label || node.name || '',
    ...chartRange(node, target, report),
    ...extra,
    _target: target,
  };
  // Only tessera-chart has a time window; bar and pie drop removeOlder (reported as a loss).
  if (target === 'chart') out.window = chartWindow(node, report);
  else if (set(node.removeOlder)) loss(report, node, 'removeOlder/unit not migrated (no time window on this widget)');
  return out;
}

// Only the local scope converts: a global template is injected site-wide, outside any widget.
const d1TemplateReason = (node) =>
  node.templateScope === 'global'
    ? 'global-scope template (injected into the whole page, outside any widget) cannot be converted; move its CSS to the dashboard Custom CSS setting'
    : null;

function convertD1Template(node, pageId, report) {
  loss(report, node, 'AngularJS markup must be rewritten by hand');
  if (isOn(node.fwdInMessages)) {
    loss(report, node, 'fwdInMessages not migrated (Tessera templates send their own messages)');
  }
  return { type: 'tessera-template', page: pageId, template: node.format || '', format: 'html', _target: 'template' };
}

// --- D1 controls (T3). The D2 converters are reused where D1 has the same fields. ---
const d1ButtonReason = (node) =>
  UNSUPPORTED_TYPED.includes(node.payloadType) ? `unsupported payloadType "${node.payloadType}"` : badTopicType(node);

function convertD1Button(node, pageId, report) {
  const topic = d2Topic(node, report); // D1's default topic is msg.topic: reported, not copied
  const { value: uiIcon, losses } = mapIcon(node.icon);
  for (const l of losses) loss(report, node, l);
  if (node.color || node.bgcolor) loss(report, node, 'colours not migrated (token-only)');
  if (isOn(node.passthru)) loss(report, node, 'passthru not migrated');
  if (node.tooltip) loss(report, node, 'tooltip not migrated');
  return {
    type: 'tessera-button',
    page: pageId,
    label: node.label || node.name || '',
    payload: node.payload ?? '',
    payloadType: node.payloadType || 'str',
    topic,
    uiIcon,
    _target: 'button',
  };
}

function convertD1Numeric(node, pageId, report) {
  const common = d2Common(node, pageId, report, 'input');
  if (isOn(node.wrap)) loss(report, node, 'wrap not migrated');
  if (node.format && node.format !== '{{value}}') loss(report, node, 'format not migrated');
  return {
    type: 'tessera-input',
    ...common,
    mode: 'number',
    min: numOr(node.min, 0),
    max: numOr(node.max, 10),
    step: numOr(node.step, 1),
    sendOn: 'enter',
  };
}

// D1 has no sendOnDelay: its `delay` (ms) is the send-while-typing trigger, which the shared D2 report covers.
const convertD1TextInput = (node, pageId, report) =>
  convertD2TextInput({ ...node, sendOnDelay: numOr(node.delay, 0) > 0 }, pageId, report);

const convertD1Dropdown = (node, pageId, report) => ({
  ...convertD2Dropdown({ ...node, msgTrigger: 'onClose' }, pageId, report), // D1 sends when the list closes
  placeholder: node.place ?? '',
});

function convertD1DatePicker(node, pageId, report) {
  const common = d2Common(node, pageId, report, 'datetime');
  loss(report, node, 'output is epoch milliseconds in D1; Tessera sends YYYY-MM-DD (msg.timestamp carries the number)');
  return { type: 'tessera-datetime', ...common, mode: 'date' };
}

function convertD1Colour(node, pageId, report) {
  const common = d2Common(node, pageId, report, 'color');
  if (node.outformat === 'object') {
    loss(report, node, 'outformat "object" not migrated (Tessera sends a #rrggbb string)');
  }
  if (node.format && node.format !== 'hex') {
    loss(report, node, `format "${node.format}" not migrated (Tessera sends #rrggbb)`);
  }
  return { type: 'tessera-color', ...common };
}

// --- D1 form, toast and table (T4) ---
// D1 form fields are keyed by `value` (D2: `key`), and an empty formValue entry is a placeholder, not a default.
const d1FormAsD2 = (node) => ({
  ...node,
  options: (Array.isArray(node.options) ? node.options : []).map((f) =>
    f && typeof f === 'object' ? { ...f, key: f.value } : f,
  ),
  formValue: Object.fromEntries(
    Object.entries(node.formValue && typeof node.formValue === 'object' ? node.formValue : {}).filter(
      ([, v]) => v !== '',
    ),
  ),
});

// A D1 form has no dropdown field type (D2's would need its own choices list).
function d1FormReason(node) {
  const opts = Array.isArray(node.options) ? node.options : [];
  const dd = opts.find((f) => f && f.type === 'dropdown');
  if (dd) return `form field "${dd.value}" type "dropdown" has no Tessera field type`;
  return formReason(d1FormAsD2(node));
}

const D1_TOAST_CORNERS = ['top right', 'top left', 'bottom right', 'bottom left'];

function d1ToastReason(node) {
  const pos = node.position ?? 'top right';
  if (pos === 'prompt') return 'prompt dialog (takes typed input) has no Tessera equivalent';
  return pos === 'dialog' || D1_TOAST_CORNERS.includes(pos) ? null : `position "${pos}" has no Tessera equivalent`;
}

function convertD1Toast(node, pageId, report) {
  loss(report, node, 'off-grid: the notification has no page/placement in Tessera (it is global)');
  if (node.displayTime !== undefined && node.displayTime !== '' && !Number.isFinite(Number(node.displayTime))) {
    loss(report, node, `displayTime "${node.displayTime}" is not a number (using 3)`);
  }
  if (node.highlight) loss(report, node, 'highlight colour not migrated');
  if (isOn(node.raw)) loss(report, node, 'raw HTML not migrated');
  if (node.sendall === false || node.sendall === 'false') {
    loss(report, node, 'sendall false (only the originating client): use msg._client');
  }
  if (node.topic) loss(report, node, 'topic (toast title) not migrated');
  const out = { type: 'tessera-notification', kind: 'toast', timeout: Math.max(0, numOr(node.displayTime, 3)) };
  if (node.position === 'dialog') {
    out.kind = 'dialog';
    out.okLabel = node.ok || 'OK';
    out.cancelLabel = node.cancel || ''; // empty hides the button; explicit so the editor does not fill in 'Cancel'
  } else {
    out.position = String(node.position ?? 'top right').replace(' ', '-');
  }
  return out;
}

// Tabulator formatters have no Tessera counterpart (its formats are text, number, date, badge): only plaintext is exact.
function convertD1Table(node, pageId, report) {
  const columns = [];
  for (const c of Array.isArray(node.columns) ? node.columns : []) {
    const key = c && typeof c.field === 'string' ? c.field.trim() : '';
    if (!key) {
      loss(report, node, `column "${(c && c.title) || ''}" without a field dropped`);
      continue;
    }
    const col = { key, title: c.title ? String(c.title) : key };
    if (c.formatter && c.formatter !== 'plaintext') {
      loss(report, node, `column "${key}": formatter "${c.formatter}" not migrated (shown as text)`);
    }
    if (ALIGNS.includes(c.align)) col.align = c.align;
    else if (c.align) loss(report, node, `column "${key}": align "${c.align}" not migrated`);
    const w = Number(c.width);
    if (Number.isFinite(w) && w > 0 && c.width !== '') col.width = w;
    else if (c.width !== undefined && c.width !== '')
      loss(report, node, `column "${key}": width "${c.width}" not migrated`);
    columns.push(col);
  }
  return {
    type: 'tessera-table',
    page: pageId,
    label: node.label || node.name || '',
    columns,
    mode: 'replace',
    maxRows: 500,
    clickable: isOn(node.cts) || numOr(node.outputs, 0) > 0,
    _target: 'table',
  };
}

// Same shape as D2_BREADTH: `reason(node)` null = convertible; `offGrid` = no page/geometry.
const D1_WIDGETS = {
  ui_text: { reason: () => null, convert: convertD1Text },
  ui_gauge: { reason: d1GaugeReason, convert: convertD1Gauge },
  ui_chart: { reason: d1ChartReason, convert: convertD1Chart },
  ui_template: { reason: d1TemplateReason, convert: convertD1Template },
  ui_button: { reason: d1ButtonReason, convert: convertD1Button },
  ui_switch: { reason: switchReason, convert: convertD2Switch },
  ui_slider: { reason: badTopicType, convert: convertD2Slider },
  ui_numeric: { reason: badTopicType, convert: convertD1Numeric },
  ui_text_input: { reason: textInputReason, convert: convertD1TextInput },
  ui_dropdown: { reason: badTopicType, convert: convertD1Dropdown },
  ui_date_picker: { reason: badTopicType, convert: convertD1DatePicker },
  ui_colour_picker: { reason: badTopicType, convert: convertD1Colour },
  ui_form: { reason: d1FormReason, convert: (node, pageId, report) => convertD2Form(d1FormAsD2(node), pageId, report) },
  ui_toast: { reason: d1ToastReason, convert: convertD1Toast, offGrid: true },
  ui_table: { reason: () => null, convert: convertD1Table },
  ui_audio: { reason: () => `D1 widget "ui_audio" has no Tessera equivalent: ${AUDIO_TTS}`, convert: neverConverts },
};

// Widget table entry of either dialect (their type names never collide).
const tableEntry = (t) =>
  Object.hasOwn(D1_WIDGETS, t) ? D1_WIDGETS[t] : Object.hasOwn(D2_BREADTH, t) ? D2_BREADTH[t] : undefined;

// Dispatch for the table widgets: null when unconvertible (nothing recorded).
function convertFromTable(node, pageId, report) {
  const e = tableEntry(node.type);
  return e && !e.reason(node) ? e.convert(node, pageId, report) : null;
}

// ui_base theme (D-3): dark/light as such, unset = D1's light default, anything else light + loss.
function d1Theme(b, report) {
  const name = b.theme && b.theme.name;
  if (name === 'dark' || name === 'theme-dark') return 'dark';
  if (!name || name === 'light' || name === 'theme-light') return 'light';
  loss(report, b, `theme "${name}" not migrated (using light)`);
  return 'light';
}

// --- Main conversion ---
function convert(input, options = {}) {
  // FIX: guard non-object elements
  if (!Array.isArray(input)) {
    return { flows: null, report: emptyReport(), exitCode: 1, error: 'input must be an array' };
  }
  for (let i = 0; i < input.length; i++) {
    if (input[i] != null && typeof input[i] !== 'object') {
      return { flows: null, report: emptyReport(), exitCode: 1, error: `element ${i} is not an object` };
    }
  }

  const from = options.from || 'auto';
  const path = options.path || 'tessera';
  const title = options.title || 'Tessera';
  const sections = options.sections === true;

  const nodes = input.filter((n) => n != null && typeof n === 'object');
  const report = emptyReport();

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
      error:
        'mixed Dashboard 1 and 2 nodes found; specify --from d1 or --from d2 ' +
        '(a mixed flow can be converted once per dialect: run it with --from d1 and again with --from d2)',
    };
  }

  const dialect = from === 'auto' ? detected : from;
  if (!Object.hasOwn(DIALECTS, dialect)) {
    return { flows: null, report, exitCode: 1, error: `unknown dialect "${dialect}" (use auto, d1 or d2)` };
  }
  const dlg = DIALECTS[dialect];
  const d1 = dialect === 'd1';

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

  // Collect the dialect's nodes by role
  const bases = [];
  const pages = [];
  const groups = [];
  const widgets = [];
  const spacers = [];
  const otherD2 = []; // ui-theme, ui-link
  const otherDialect = []; // the other dialect's nodes

  for (const n of nodes) {
    const t = n.type;
    if (!t || t === '') {
      // FIX: pass through typeless nodes (note §3.2 byte-identical)
      continue; // will be handled in pass-through
    }
    if (t === dlg.base) bases.push(n);
    else if (t === dlg.page) pages.push(n);
    else if (t === dlg.group) groups.push(n);
    else if (t === dlg.spacer) spacers.push(n);
    else if (!d1 && (t === 'ui-theme' || t === 'ui-link')) otherD2.push(n);
    else if (dlg.widget.test(t)) widgets.push(n);
    else if (dlg.other.test(t)) otherDialect.push(n);
  }

  // Spacers: removed + reported
  for (const s of spacers) {
    report.spacersRemoved++;
    report.nodes.push({ id: s.id, type: s.type, action: 'removed', reason: 'spacer (no ports)' });
  }

  // Base: convert first (or synthesize)
  let baseId;
  const baseMap = new Map(); // ui-base id → tessera-base id
  if (bases.length > 0) {
    const b = bases[0];
    baseId = b.id;
    baseMap.set(b.id, b.id);
    output.push({
      id: b.id,
      type: 'tessera-base',
      title: (d1 ? b.site && b.site.name : b.name) || title,
      path,
      theme: d1 ? d1Theme(b, report) : 'dark',
      nav: 'topbar',
      gridCols: 12,
      rowHeight: 104,
    });
    report.baseConverted = 1;
    report.converted++;
    report.nodes.push({ id: b.id, type: b.type, action: 'converted', reason: '' });
    if (!d1 && (b.theme || b.style)) {
      report.losses.push({ id: b.id, what: 'theme/style not migrated (defaults to dark)' });
    }
    // FIX: duplicate bases kept + marked + reported
    for (let i = 1; i < bases.length; i++) {
      const dup = bases[i];
      // Map duplicate bases so pages can reference them via page.ui
      baseMap.set(dup.id, dup.id);
      output.push(cloneDeep(dup));
      const cid = uniqueCommentId(`cvm_${dup.id}`);
      output.push({
        id: cid,
        type: 'comment',
        z: dup.z,
        name: `NOT CONVERTED: ${dup.type} (${dup.name || ''})`,
        info: `duplicate base\nOriginal node kept unchanged. See the Tessera converter report on this tab.`,
        x: dup.x,
        y: (dup.y || 0) - 40,
        wires: [],
      });
      report.keptUnconverted++;
      report.nodes.push({ id: dup.id, type: dup.type, action: 'kept', reason: 'duplicate base' });
    }
  } else {
    baseId = uniqueCommentId('cvb_base');
    baseMap.set('synthetic', baseId);
    output.push({
      id: baseId,
      type: 'tessera-base',
      title,
      path,
      theme: d1 ? 'light' : 'dark', // D1's default theme is light
      nav: 'topbar',
      gridCols: 12,
      rowHeight: 104,
    });
    report.baseGenerated = 1;
  }

  // Pages: map ui-page → tessera-page
  // FIX: honor page.ui for multi-base
  const pageMap = new Map(); // ui-page id → tessera-page id
  const usedPaths = new Set();
  for (const p of pages) {
    let pagePath = slugify(p.path && p.path !== -1 ? p.path : p.name);
    if (usedPaths.has(pagePath)) {
      let n = 2;
      while (usedPaths.has(`${pagePath}-${n}`)) n++;
      pagePath = `${pagePath}-${n}`;
    }
    usedPaths.add(pagePath);
    const pageId = p.id;
    pageMap.set(p.id, pageId);
    // FIX: honor page.ui to pick the right base
    const targetBaseId = baseMap.get(p.ui) || baseId;
    const pageNode = {
      id: pageId,
      type: 'tessera-page',
      base: targetBaseId,
      title: p.name || 'Page',
      path: pagePath,
      order: p.order ?? 0,
      layout: 'grid',
      regions: {},
    };
    if (p.layout && p.layout !== 'grid') {
      report.losses.push({ id: p.id, what: `layout "${p.layout}" → grid` });
    }
    if (p.theme) {
      report.losses.push({ id: p.id, what: 'page theme ref dropped' });
    }
    if (d1) {
      if (p.icon) loss(report, p, `icon "${p.icon}" not migrated`);
    }
    // Both dashboards still open a hidden page; Tessera does not.
    if (d1 ? isOn(p.hidden) : isOff(p.visible)) {
      pageNode.startHidden = true;
      loss(report, p, 'page starts hidden: it opens only after a message to tessera-screens shows it');
    }
    if (isOn(p.disabled)) loss(report, p, 'disabled not migrated');
    output.push(pageNode);
    report.pagesGenerated++;
    report.converted++;
    report.nodes.push({ id: p.id, type: p.type, action: 'converted', reason: '' });
  }

  // Groups: DESIGN AMENDMENT — dissolve only if ALL widgets convert
  // First pass: identify which groups have all widgets convertible
  const groupWidgets = new Map(); // group id → [widget nodes]
  for (const g of groups) {
    groupWidgets.set(g.id, []);
  }
  for (const w of widgets) {
    const gid = w.g || w.group;
    if (groupWidgets.has(gid)) {
      groupWidgets.get(gid).push(w);
    }
  }

  const groupsToDissolve = new Set();
  const groupsToKeep = new Set();
  for (const g of groups) {
    const wg = groupWidgets.get(g.id) || [];
    const allConvertible = wg.every((w) => isConvertible(w));
    if (allConvertible) {
      groupsToDissolve.add(g.id);
    } else {
      groupsToKeep.add(g.id);
    }
  }

  // D1 group losses (D-1, D-5): over-wide groups are clamped, hidden/disabled/title flags are not migrated
  if (d1) {
    for (const g of groups) {
      if (Number(g.width) > 12) loss(report, g, `group width ${Number(g.width)} clamped to 12`);
      if (g.disp === false || g.disp === 'false') loss(report, g, 'group title hidden');
      if (isOn(g.hidden) || isOn(g.disabled)) loss(report, g, 'hidden/disabled not migrated');
    }
  }

  // Dissolved groups: report with widget count
  for (const g of groups) {
    if (groupsToDissolve.has(g.id)) {
      const wg = groupWidgets.get(g.id) || [];
      report.groupsDissolved++;
      report.nodes.push({ id: g.id, type: g.type, action: 'dissolved', reason: `${wg.length} widgets` });
      if (g.height) {
        report.losses.push({ id: g.id, what: 'group height ignored' });
      }
    } else if (groupsToKeep.has(g.id)) {
      // Kept verbatim
      output.push(cloneDeep(g));
      report.nodes.push({
        id: g.id,
        type: g.type,
        action: 'kept',
        reason: 'group kept: referenced by unconverted nodes',
      });
      report.keptUnconverted++;
    }
  }

  // Map group → page
  const groupToPage = new Map();
  for (const g of groups) {
    groupToPage.set(g.id, pageMap.get(g[dlg.groupPage]));
  }

  // Widgets
  const convertedWidgets = [];
  for (const w of widgets) {
    const gid = w.g || w.group;
    const offGrid = Boolean(tableEntry(w.type) && tableEntry(w.type).offGrid);
    const pageId = groupToPage.get(gid);
    if (!pageId && !offGrid) {
      // Widget's group not found → keep + mark. A D1 node that cannot convert anyway (ui_ui_control, ui_event…)
      // has no group: say why it is kept instead.
      const noGroupReason = d1 && !isConvertible(w) ? getUnconvertedReason(w) : 'group not found';
      output.push(cloneDeep(w));
      const cid = uniqueCommentId(`cvm_${w.id}`);
      output.push({
        id: cid,
        type: 'comment',
        z: w.z,
        name: `NOT CONVERTED: ${w.type} (${w.name || w.label || ''})`,
        info: `${d1 ? noGroupReason : `group "${gid}" not found`}\nOriginal node kept unchanged. See the Tessera converter report on this tab.`,
        x: w.x,
        y: (w.y || 0) - 40,
        wires: [],
      });
      report.keptUnconverted++;
      report.nodes.push({ id: w.id, type: w.type, action: 'kept', reason: noGroupReason });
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
    } else if (tableEntry(t)) {
      converted = convertFromTable(w, pageId, report);
    }

    if (converted && offGrid) {
      // Off-grid (notification): no page, region or geometry
      output.push({
        id: w.id,
        z: w.z,
        x: w.x,
        y: w.y,
        wires: cloneDeep(w.wires || []),
        name: w.name || '',
        ...converted,
      });
      report.converted++;
      report.nodes.push({ id: w.id, type: w.type, action: 'converted', reason: '' });
    } else if (converted) {
      // FIX: preserve id, z, x, y, wires, width, height, order for geometry packing
      const out = {
        id: w.id,
        z: w.z,
        x: w.x,
        y: w.y,
        wires: cloneDeep(w.wires || []),
        name: w.name || '',
        _sourceWidth: w.width,
        _sourceHeight: w.height,
        _sourceOrder: w.order,
        _idx: widgets.indexOf(w),
        _target: converted._target,
      };
      // Every converted grid widget is packed on its page, whether its group is dissolved or kept (a kept group only
      // holds the unconverted nodes; a Tessera widget with just g/group would not render).
      out._groupForPacking = gid;
      Object.assign(out, converted);
      out.name = w.name || '';
      convertedWidgets.push(out);
      report.converted++;
      report.nodes.push({ id: w.id, type: w.type, action: 'converted', reason: '' });
    } else {
      // Unconverted: keep verbatim + marker comment
      output.push(cloneDeep(w));
      const reason = getUnconvertedReason(w);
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

  // Other D2 config nodes (ui-theme, ui-link): an unregistered type stops Node-RED starting any flow, so one that no
  // remaining node references is removed + reported; a referenced one is kept + marked.
  // Kept set is a fixpoint: a config node only another kept config node references is kept too (order-independent).
  const refs = (n, id) =>
    Object.entries(n).some(([k, v]) => k !== 'id' && (v === id || (Array.isArray(v) && v.includes(id))));
  const passThrough = nodes.filter((n) => !/^ui[-_]/.test(n.type || ''));
  const holders = [...output, ...otherDialect, ...passThrough];
  const keptConfig = new Set();
  for (let grew = true; grew;) {
    grew = false;
    for (const o of otherD2) {
      if (keptConfig.has(o.id)) continue;
      if (holders.some((n) => refs(n, o.id)) || otherD2.some((c) => keptConfig.has(c.id) && refs(c, o.id))) {
        keptConfig.add(o.id);
        grew = true;
      }
    }
  }
  for (const o of otherD2) {
    if (!keptConfig.has(o.id)) {
      report.configRemoved++;
      report.nodes.push({ id: o.id, type: o.type, action: 'removed', reason: 'unreferenced config node' });
      continue;
    }
    output.push(cloneDeep(o));
    const cid = uniqueCommentId(`cvm_${o.id}`);
    output.push({
      id: cid,
      type: 'comment',
      z: o.z,
      name: `NOT CONVERTED: ${o.type} (${o.name || ''})`,
      info: `config node still referenced\nOriginal node kept unchanged. See the Tessera converter report on this tab.`,
      x: o.x,
      y: (o.y || 0) - 40,
      wires: [],
    });
    report.nodes.push({ id: o.id, type: o.type, action: 'kept', reason: 'config node still referenced' });
    report.keptUnconverted++;
  }

  // Other dialect nodes: keep + mark + note
  for (const o of otherDialect) {
    output.push(cloneDeep(o));
    const cid = uniqueCommentId(`cvm_${o.id}`);
    output.push({
      id: cid,
      type: 'comment',
      z: o.z,
      name: `NOT CONVERTED: ${o.type} (${o.name || ''})`,
      info: `other dashboard dialect; run again with --from ${dlg.otherName}\nOriginal node kept unchanged. See the Tessera converter report on this tab.`,
      x: o.x,
      y: (o.y || 0) - 40,
      wires: [],
    });
    report.nodes.push({
      id: o.id,
      type: o.type,
      action: 'kept',
      reason: `other dashboard dialect; run again with --from ${dlg.otherName}`,
    });
    report.keptUnconverted++;
  }

  // Geometry packing per page (only for widgets in dissolved groups)
  const widgetsPerPage = new Map();
  for (const w of convertedWidgets) {
    const gid = w._groupForPacking;
    if (!widgetsPerPage.has(w.page)) widgetsPerPage.set(w.page, new Map());
    const pageMap2 = widgetsPerPage.get(w.page);
    if (!pageMap2.has(gid)) pageMap2.set(gid, []);
    pageMap2.get(gid).push(w);
  }

  for (const [pageId, groupWidgetsMap] of widgetsPerPage) {
    const pageGroups = groups.filter((g) => groupWidgetsMap.has(g.id)).map((g, idx) => ({ ...g, _idx: idx }));
    const placed = packPage(pageGroups, groupWidgetsMap, CATALOG_SIZE, dlg.rowScale);
    const frames = new Map(); // dissolved group id → bounding box of its packed widgets (--sections)
    for (const p of placed) {
      const w = p.node;
      const gid = w._groupForPacking;
      if (sections && groupsToDissolve.has(gid)) {
        const f = frames.get(gid) || { first: w, col: p.col, row: p.row, right: 0, bottom: 0 };
        f.col = Math.min(f.col, p.col);
        f.row = Math.min(f.row, p.row);
        f.right = Math.max(f.right, p.col + p.width);
        f.bottom = Math.max(f.bottom, p.row + p.height);
        frames.set(gid, f);
      }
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
      delete w._sourceWidth;
      delete w._sourceHeight;
      delete w._sourceOrder;
      delete w._groupForPacking;
      delete w._groupOrder;
      delete w._innerOrder;
      output.push(w);
    }

    // --sections: a frame per named group, exactly the box of its widgets (a section frames the widgets whose whole
    // rectangle lies inside it, ui/src/lib/members.js). A hidden group title gives a section without a label.
    if (frames.size) {
      const frameNodes = [];
      for (const g of pageGroups) {
        const f = frames.get(g.id);
        if (!f || !String(g.name ?? '').trim()) continue;
        const id = uniqueCommentId(`cvs_${g.id}`);
        frameNodes.push({
          id,
          type: 'tessera-section',
          z: f.first.z,
          x: f.first.x,
          y: (f.first.y || 0) - 40,
          name: '',
          wires: [],
          page: pageId,
          label: isOff(g.showTitle) || isOff(g.disp) ? '' : String(g.name),
          col: f.col,
          row: f.row,
          width: f.right - f.col,
          height: f.bottom - f.row,
          order: 0,
          region: 'main',
        });
        report.nodes.push({
          id,
          type: 'tessera-section',
          action: 'generated',
          reason: `section for group "${g.name}" (${g.id})`,
        });
      }
      // reading order over the widgets and the frames (a frame before the widgets that start in its corner)
      const isFrame = (n) => n.type === 'tessera-section';
      const ordered = [...placed.map((p) => p.node), ...frameNodes].sort(
        (a, b) => a.row - b.row || a.col - b.col || isFrame(b) - isFrame(a),
      );
      ordered.forEach((n, i) => (n.order = i));
      output.push(...frameNodes);
    }
  }

  // Non-dashboard nodes: pass through byte-identical
  // FIX: include typeless/empty-type nodes
  for (const n of nodes) {
    const t = n.type;
    if (!t || t === '') {
      // Pass through typeless nodes
      output.push(cloneDeep(n));
      continue;
    }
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

function emptyReport() {
  return {
    converted: 0,
    keptUnconverted: 0,
    spacersRemoved: 0,
    configRemoved: 0,
    groupsDissolved: 0,
    pagesGenerated: 0,
    baseGenerated: 0,
    baseConverted: 0,
    nodes: [],
    losses: [],
  };
}

// Is this widget (either dialect) convertible? Lockstep with the dispatch in convert() and getUnconvertedReason().
function isConvertible(w) {
  const t = w.type;
  if (Object.hasOwn(D1_WIDGETS, t)) return !D1_WIDGETS[t].reason(w);
  if (Object.hasOwn(D2_BREADTH, t)) return !D2_BREADTH[t].reason(w);
  if (t === 'ui-text') return checkValueRule(w);
  if (t === 'ui-markdown') return true;
  if (t === 'ui-button') {
    const unsupported = ['flow', 'global', 'env', 'jsonata'];
    return !unsupported.includes(w.payloadType) && !unsupported.includes(w.topicType);
  }
  if (t === 'ui-chart') {
    const ct = w.chartType || 'line';
    return ct === 'line' || ct === 'area' || ct === 'bar' || ct === 'pie' || ct === 'doughnut';
  }
  if (t === 'ui-gauge') {
    const gt = w.gtype || 'gauge-half';
    return ['gauge-half', 'gauge_half', 'gauge-34', 'gauge-tile', 'gauge-tank', 'gauge-battery'].includes(gt);
  }
  return false;
}

function getUnconvertedReason(w) {
  const t = w.type;
  if (['ui_ui_control', 'ui-control', 'ui-event'].includes(t))
    return `D${t[2] === '_' ? 1 : 2} widget "${t}" has no Tessera equivalent with the same messages: replace it by hand with tessera-screens`;
  if (Object.hasOwn(D1_WIDGETS, t)) return D1_WIDGETS[t].reason(w) || `D1 widget "${t}" could not be converted`;
  if (/^ui_/.test(t)) return `D1 widget "${t}" has no Tessera equivalent`;
  if (Object.hasOwn(D2_BREADTH, t)) return D2_BREADTH[t].reason(w) || `D2 widget "${t}" could not be converted`;
  if (t === 'ui-text') return 'non-default value/valueType (requires payload+msg)';
  if (t === 'ui-chart') return `chartType "${w.chartType}" not in S1 core`;
  if (t === 'ui-gauge') return `gtype "${w.gtype}" not in S1 core`;
  if (t === 'ui-button') return 'unsupported payloadType/topicType';
  return `D2 widget "${t}" not in S1 core subset`;
}

function buildReportMarkdown(report) {
  const lines = [];
  lines.push('# Tessera converter report');
  lines.push('');
  lines.push('## Counts');
  lines.push(`- Converted: ${report.converted}`);
  lines.push(`- Kept unconverted: ${report.keptUnconverted}`);
  lines.push(`- Spacers removed: ${report.spacersRemoved}`);
  if (report.configRemoved) lines.push(`- Config nodes removed: ${report.configRemoved}`);
  lines.push(`- Groups dissolved: ${report.groupsDissolved}`);
  const sectionCount = report.nodes.filter((n) => n.type === 'tessera-section').length;
  if (sectionCount) lines.push(`- Sections generated: ${sectionCount}`);
  lines.push(`- Pages generated: ${report.pagesGenerated}`);
  if (report.baseConverted) {
    lines.push(`- Base converted: ${report.baseConverted}`);
  }
  if (report.baseGenerated) {
    lines.push(`- Base generated: ${report.baseGenerated}`);
  }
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
