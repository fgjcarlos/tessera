// Portable page templates and reusable selection/section blocks. This module has no editor or persistence side effects.
import { CATALOG, FIELDS } from './catalog.js';
import { REGIONS, template, regionFor } from './regions.js';
import { WIDGET_TYPE, PAGE_LAYOUTS, LIMITS, DEVICES, cleanHideOn } from './rules.js';
import { membersOf } from './members.js';
import { cleanGap, cleanGrid } from './grid.js';
import { FIELD_TYPES as FORM_FIELD_TYPES } from './form.js';
import { convert, rowsIn } from './grid-convert.js';

export const USER_TEMPLATE_SCHEMA = 'tessera-user-template';
export const USER_TEMPLATE_VERSION = 1;
const MAX_JSON_LENGTH = 1_000_000;
const OMITTED_SOURCE = ['template'];
const FIELD_TYPES = new Set([
  'text',
  'image', // an image field is a text value (a URL): portable, and src is still dropped by portableProps below
  'number',
  'toggle',
  'icon',
  'segmented',
  'select',
  'swatch',
  'options',
  'states',
  'limits',
  'formfields',
  'columns',
  'payload',
]);
const PAYLOAD_TYPES = new Set(['str', 'num', 'bool', 'json', 'date']);
const EXTENSION_SOURCE_KEYS = new Set(['template', 'script', 'code', 'source', 'javascript', 'html']);
const SOURCE_KEYS = new Set([...EXTENSION_SOURCE_KEYS, 'topic', 'locked']); // as the editor's TEMPLATE_SOURCE_KEYS
// Media endpoints belong to the flow, not the template (S8): dropped, and the embed sandbox goes back to the catalog defaults.
const MEDIA_TYPES = new Set(['image', 'camera', 'embed']);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const entryOf = (type) => (own(CATALOG, type) ? CATALOG[type] : undefined);
const fail = (message) => {
  throw new TypeError(`Invalid Tessera template: ${message}`);
};

/** Capture all placeable widgets on a page, recording the dashboard `grid` ({ cols, rowHeight }) their geometry is in. */
export function capturePage({ layout, widgets, grid }) {
  if (!PAGE_LAYOUTS.includes(layout)) fail('unknown page layout');
  return capture('page', layout, sourceItems(widgets, layout, grid), grid);
}

/** Capture a selection; selecting a section also includes its geometrically-contained members (the shared placement rule). */
export function captureBlock(widgets, selectedIds, grid) {
  if (!Array.isArray(selectedIds) || !selectedIds.length) fail('a block needs a selection');
  const selected = new Set(selectedIds);
  const items = sourceItems(widgets, null, grid);
  for (const id of selectedIds) {
    const section = items.find((item) => item.id === id && item.type === 'section');
    if (section) for (const member of sectionMembers(items, section)) selected.add(member.id);
  }
  const picked = items.filter((item) => selected.has(item.id));
  if (picked.length !== selected.size) fail('selection contains an unknown or unplaceable widget');
  return capture('block', null, picked, grid);
}

/**
 * Validate an untrusted JSON-compatible value and return a fresh, normalized portable object.
 * `structural` skips the checks that depend on this editor's catalog (known type, props); the document shape,
 * safe-JSON guard, source-key ban and media sanitization (S8) still apply. Used to keep unavailable saved entries.
 */
export function validateTemplate(value, structural = false) {
  if (!plain(value) || !exactKeys(value, ['schema', 'version', 'kind', 'layout', 'grid', 'items']))
    fail('invalid document shape');
  if (value.schema !== USER_TEMPLATE_SCHEMA || value.version !== USER_TEMPLATE_VERSION)
    fail('unsupported schema version');
  if (!['page', 'block'].includes(value.kind)) fail('unknown template kind');
  if (value.kind === 'page' ? !PAGE_LAYOUTS.includes(value.layout) : value.layout !== null) fail('invalid layout');
  const grid = checkedGrid(value.grid);
  if (!Array.isArray(value.items) || !value.items.length || value.items.length > 500) fail('invalid item list');
  assertSafeJson(value);
  if (JSON.stringify(value).length > MAX_JSON_LENGTH) fail('document is too large');
  const ids = new Set();
  const items = value.items.map((item) => {
    if (!plain(item)) fail('item must be an object');
    const allowed = [
      'id',
      'type',
      'width',
      'height',
      'order',
      'region',
      'col',
      'row',
      'hideOn',
      'phoneOrder',
      'phoneHeight',
      'props',
      'section',
    ];
    if (item.type === 'template') allowed.push('sourceOmitted', 'omittedProps');
    if (
      !exactKeys(item, allowed) ||
      ![
        'id',
        'type',
        'width',
        'height',
        'order',
        'region',
        'col',
        'row',
        'hideOn',
        'phoneOrder',
        'phoneHeight',
        'props',
      ].every((k) => own(item, k))
    )
      fail('invalid item shape');
    if (typeof item.id !== 'string' || !/^i\d+$/.test(item.id) || ids.has(item.id))
      fail('invalid or duplicate local id');
    ids.add(item.id);
    if (structural) {
      if (typeof item.type !== 'string' || !WIDGET_TYPE.test(item.type)) fail('invalid widget type');
    } else {
      const entry = entryOf(item.type);
      if (!entry || entry.placement === 'none') fail(`widget type cannot be placed: ${item.type}`);
    }
    if (
      !integerIn(item.width, LIMITS.width) ||
      !integerIn(item.height, LIMITS.height) ||
      !integerIn(item.order, LIMITS.order)
    )
      fail('invalid widget size or order');
    if (!own(REGIONS, item.region)) fail('unknown region');
    if (value.kind === 'page' && !template(value.layout).stack.includes(item.region))
      fail('region is not in page layout');
    for (const cell of ['col', 'row'])
      if (item[cell] !== null && !integerIn(item[cell], LIMITS[cell])) fail(`invalid ${cell}`);
    if (item.col !== null && item.col + item.width > grid.cols) fail('placed widget exceeds the grid columns');
    if (REGIONS[item.region].kind === 'stack' && (item.col !== null || item.row !== null))
      fail('stack widgets cannot have grid cells');
    if (item.type === 'section' && REGIONS[item.region].kind !== 'grid') fail('sections require a grid region');
    if (!Array.isArray(item.hideOn) || item.hideOn.some((device) => !DEVICES.includes(device))) fail('invalid hideOn');
    if (new Set(item.hideOn).size !== item.hideOn.length) fail('duplicate hideOn device');
    if (item.phoneOrder !== null && !integerIn(item.phoneOrder, LIMITS.phoneOrder)) fail('invalid phoneOrder');
    if (item.phoneHeight !== null && !integerIn(item.phoneHeight, LIMITS.phoneHeight)) fail('invalid phoneHeight');
    if (!plain(item.props)) fail('props must be an object');
    if (structural) {
      if (Object.keys(item.props).some((key) => SOURCE_KEYS.has(key))) fail('props contain executable source');
    } else validateProps(item.type, item.props);
    if (item.type === 'template') {
      if (
        item.sourceOmitted !== true ||
        !Array.isArray(item.omittedProps) ||
        item.omittedProps.length !== 1 ||
        item.omittedProps[0] !== 'template'
      )
        fail('custom-code placeholder must declare omitted source');
    }
    return { ...clone(item), props: portableProps(item.type, clone(item.props)), hideOn: cleanHideOn(item.hideOn) };
  });
  for (const item of items) {
    if (item.section === undefined) continue;
    const section = items.find((candidate) => candidate.id === item.section && candidate.type === 'section');
    if (item.type === 'section' || !section || section.region !== item.region || !contains(section, item))
      fail('invalid section membership');
  }
  return {
    schema: USER_TEMPLATE_SCHEMA,
    version: USER_TEMPLATE_VERSION,
    kind: value.kind,
    layout: value.layout,
    grid,
    items,
  };
}

/** JSON serialization always validates before bytes leave the model. */
export function serializeTemplate(value, structural = false) {
  const json = JSON.stringify(validateTemplate(value, structural));
  if (json.length > MAX_JSON_LENGTH) fail('document is too large');
  return json;
}

/** Parse and validate imported JSON without mutating caller state. */
export function parseTemplate(json) {
  if (typeof json !== 'string' || json.length > MAX_JSON_LENGTH) fail('invalid or oversized JSON');
  let value;
  try {
    value = JSON.parse(json);
  } catch {
    fail('malformed JSON');
  }
  return validateTemplate(value);
}

/**
 * Instantiate with integration-owned ids; local membership references are remapped to those new ids.
 * Geometry is converted from the document's grid to `to` (default: kept as is), as the clipboard does.
 */
export function instantiateTemplate(value, makeId, to = null) {
  const doc = validateTemplate(value);
  const target = to ? checkedGrid(to) : doc.grid;
  const same = target.cols === doc.grid.cols && target.rowHeight === doc.grid.rowHeight;
  if (typeof makeId !== 'function') fail('an id generator is required');
  const ids = new Map(doc.items.map((item) => [item.id, makeId(item.id)]));
  if ([...ids.values()].some((id) => typeof id !== 'string' || !id) || new Set(ids.values()).size !== ids.size)
    fail('id generator returned invalid or duplicate ids');
  return doc.items.map((source) => {
    const item = same ? source : convert(source, doc.grid, target);
    const placeholder = item.type === 'template';
    const out = {
      id: ids.get(item.id),
      type: placeholder ? 'text' : item.type,
      width: item.width,
      height: item.height,
      order: item.order,
      region: item.region,
      col: item.col,
      row: item.row,
      hideOn: [...item.hideOn],
      phoneOrder: item.phoneOrder,
      phoneHeight: same ? item.phoneHeight : rowsIn(item.phoneHeight, doc.grid, target),
      props: placeholder ? { label: 'Custom template code was not included' } : clone(item.props),
      ...(item.section ? { section: ids.get(item.section) } : {}),
      ...(placeholder ? { sourceType: 'template', placeholder: true, omittedProps: [...item.omittedProps] } : {}),
    };
    return out;
  });
}

/** `source`: widgets already through sourceItems. Section membership is not stored: it is geometric (#185). */
function capture(kind, layout, source, grid) {
  if (!source.length) fail('no placeable widgets to capture');
  const local = new Map(source.map((item, index) => [item.id, `i${index}`]));
  const items = source.map((item) => {
    const props = {};
    for (const [key, value] of Object.entries(item.props)) {
      if (key === 'topic' || key === 'locked' || (item.type === 'template' && key === 'template')) continue;
      props[key] = clone(value);
    }
    validateProps(item.type, props);
    return {
      id: local.get(item.id),
      type: item.type,
      width: item.width,
      height: item.height,
      order: item.order,
      region: item.region,
      col: item.col,
      row: item.row,
      hideOn: item.hideOn,
      phoneOrder: item.phoneOrder,
      phoneHeight: item.phoneHeight,
      props: portableProps(item.type, props),
      ...(item.type === 'template' ? { sourceOmitted: true, omittedProps: [...OMITTED_SOURCE] } : {}),
    };
  });
  return validateTemplate({ schema: USER_TEMPLATE_SCHEMA, version: USER_TEMPLATE_VERSION, kind, layout, grid, items });
}

/**
 * The grid object as the dashboard config cleans it ({ cols, rowHeight, gap? }, same bounds); anything else is invalid.
 * `gap` (#390) is optional: Normal ('' or absent) is left out, so those documents stay readable by older versions.
 */
function checkedGrid(value) {
  if (
    !plain(value) ||
    !exactKeys(value, ['cols', 'rowHeight', 'gap']) ||
    !own(value, 'cols') ||
    !own(value, 'rowHeight')
  )
    fail('invalid grid');
  const clean = cleanGrid(value.cols, value.rowHeight);
  const gap = own(value, 'gap') ? value.gap : '';
  if (clean.cols !== value.cols || clean.rowHeight !== value.rowHeight || cleanGap(gap) !== gap) fail('invalid grid');
  return gap ? { ...clean, gap } : clean;
}

/** Widgets as the builder shows them: regions the layout lacks fall back (`regionFor`), stack regions keep no cells, placed widgets fit the grid. */
function sourceItems(widgets, layout, grid) {
  if (!Array.isArray(widgets)) fail('widgets must be an array');
  const { cols } = checkedGrid(grid);
  const ids = new Set();
  return widgets.map((widget) => {
    if (!plain(widget) || typeof widget.id !== 'string' || ids.has(widget.id))
      fail('invalid or duplicate source widget id');
    ids.add(widget.id);
    const entry = entryOf(widget.type);
    if (!entry || entry.placement === 'none') fail(`widget type cannot be placed: ${widget.type}`);
    const region = widget.region ?? 'main';
    const g = {
      id: widget.id,
      type: widget.type,
      width: widget.width,
      height: widget.height,
      order: widget.order ?? 0,
      region: layout ? regionFor(region, layout) : own(REGIONS, region) ? region : 'main', // a block has no layout: only unknown regions fall back
      col: widget.col ?? null,
      row: widget.row ?? null,
      hideOn: cleanHideOn(widget.hideOn ?? []),
      phoneOrder: widget.phoneOrder ?? null,
      phoneHeight: widget.phoneHeight ?? null,
      props: widget.props ?? {},
    };
    if (!plain(g.props)) fail('widget props must be a plain object');
    if (REGIONS[g.region].kind === 'stack') g.col = g.row = null;
    else if (integerIn(g.col, LIMITS.col) && integerIn(g.width, LIMITS.width)) {
      g.width = Math.min(g.width, cols); // a width past the grid renders as the whole row (placement.js `width`)
      g.col = Math.min(g.col, cols - g.width);
    }
    if (
      !integerIn(g.width, LIMITS.width) ||
      !integerIn(g.height, LIMITS.height) ||
      !integerIn(g.order, LIMITS.order) ||
      !own(REGIONS, g.region) ||
      (g.type === 'section' && REGIONS[g.region].kind !== 'grid') ||
      (g.phoneOrder !== null && !integerIn(g.phoneOrder, LIMITS.phoneOrder)) ||
      (g.phoneHeight !== null && !integerIn(g.phoneHeight, LIMITS.phoneHeight))
    )
      fail('invalid source widget geometry');
    return g;
  });
}

function validateProps(type, props) {
  const entry = entryOf(type);
  const fields = own(FIELDS, type) ? FIELDS[type] : [];
  if (entry.extension && !fields.length) fail(`extension has no supported field metadata: ${type}`);
  const metadata = new Map();
  for (const field of fields) {
    if (!portableField(entry, field)) continue;
    metadata.set(field.key, field);
  }
  const declared = new Set(fields.map((field) => field.key));
  for (const [key, value] of Object.entries(entry.props ?? {})) {
    if (metadata.has(key) || declared.has(key)) continue;
    if (entry.extension) continue;
    const type =
      typeof value === 'string'
        ? 'text'
        : typeof value === 'number'
          ? 'number'
          : typeof value === 'boolean'
            ? 'toggle'
            : null;
    if (type) metadata.set(key, { key, type, defaultValue: value });
  }
  if (metadata.get('payload')?.type === 'payload')
    metadata.set('payloadType', { key: 'payloadType', type: 'payloadType' });
  for (const [key, value] of Object.entries(props)) {
    const field = metadata.get(key);
    if (!field) fail(`unsupported prop for ${type}: ${key}`);
    if (!safeJson(value)) fail(`unsafe prop: ${key}`);
    if (key === 'payloadType') {
      if (typeof value !== 'string' || !PAYLOAD_TYPES.has(value)) fail('invalid payloadType');
    } else if (field.type === 'payload') {
      validatePayload(value, props.payloadType ?? 'str');
    } else if (!validFieldValue(field, value)) fail(`invalid ${field.type} value for ${key}`);
  }
  if (own(props, 'payloadType') && !own(props, 'payload')) fail('payloadType requires payload');
}

function portableProps(type, props) {
  if (!MEDIA_TYPES.has(type)) return props;
  delete props.src;
  if (type === 'embed')
    for (const key of Object.keys(props)) if (/^allow[A-Z]/.test(key)) props[key] = CATALOG.embed.props[key];
  return props;
}

function portableField(entry, field) {
  return (
    field.key !== 'topic' && FIELD_TYPES.has(field.type) && !(entry.extension && EXTENSION_SOURCE_KEYS.has(field.key))
  );
}

function validFieldValue(field, value) {
  switch (field.type) {
    case 'text':
    case 'icon':
    case 'image':
      return typeof value === 'string';
    case 'number': {
      if (value === '') return !!(field.optional || field.defaultValue === '');
      const number =
        typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
      return (
        Number.isFinite(number) &&
        (field.min === undefined || number >= field.min) &&
        (field.max === undefined || number <= field.max)
      );
    }
    case 'toggle':
      return typeof value === 'boolean';
    case 'select':
    case 'segmented':
    case 'swatch':
      return (
        typeof value === 'string' &&
        (!field.options || field.options.some((option) => (option.value ?? option) === value))
      );
    case 'options':
      return Array.isArray(value) && value.every(validOption);
    case 'states':
      return Array.isArray(value) && value.every(validState);
    case 'limits':
      return Array.isArray(value) && value.every(validLimit);
    case 'formfields':
      return Array.isArray(value) && value.every(validFormField);
    case 'columns':
      return Array.isArray(value) && value.every(validColumn);
    case 'payload':
      return true;
    default:
      return false;
  }
}

function validatePayload(value, type) {
  if (!PAYLOAD_TYPES.has(type)) fail('invalid payloadType');
  const valid = {
    str: (v) => typeof v === 'string',
    num: (v) =>
      (typeof v === 'number' && Number.isFinite(v)) ||
      (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))),
    bool: (v) => typeof v === 'boolean' || v === 'true' || v === 'false',
    json: () => true,
    date: (v) => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)),
  }[type];
  if (!valid(value)) fail(`invalid ${type} payload`);
}

function validOption(value) {
  if (['string', 'number', 'boolean'].includes(typeof value))
    return typeof value !== 'number' || Number.isFinite(value);
  return (
    plain(value) &&
    (value.label === undefined || typeof value.label === 'string') &&
    ['string', 'number', 'boolean'].includes(typeof value.value) &&
    (typeof value.value !== 'number' || Number.isFinite(value.value)) &&
    Object.keys(value).every((key) => ['label', 'value', 'type'].includes(key)) &&
    (value.type === undefined || PAYLOAD_TYPES.has(value.type))
  );
}
function validState(value) {
  return (
    plain(value) &&
    ['string', 'number', 'boolean'].includes(typeof value.value) &&
    value.value !== '' &&
    ['label', 'color', 'icon'].every((key) => value[key] === undefined || typeof value[key] === 'string') &&
    (value.blink === undefined || typeof value.blink === 'boolean' || value.blink === 'true') &&
    Object.keys(value).every((key) => ['value', 'label', 'color', 'icon', 'blink'].includes(key))
  );
}
function validLimit(value) {
  return (
    plain(value) &&
    (value.value === '' || (typeof value.value === 'number' && Number.isFinite(value.value))) &&
    ['label', 'color', 'axis'].every((key) => value[key] === undefined || typeof value[key] === 'string') &&
    Object.keys(value).every((key) => ['value', 'label', 'color', 'axis'].includes(key))
  );
}
function validFormField(value) {
  const keys = [
    'key',
    'label',
    'type',
    'required',
    'options',
    'min',
    'max',
    'step',
    'value',
    'placeholder',
    'pattern',
    'patternMessage',
  ];
  if (
    !plain(value) ||
    typeof value.key !== 'string' ||
    !FORM_FIELD_TYPES.includes(value.type) ||
    (value.label !== undefined && typeof value.label !== 'string') ||
    (value.required !== undefined && typeof value.required !== 'boolean') ||
    (value.options !== undefined &&
      typeof value.options !== 'string' &&
      (!Array.isArray(value.options) || !value.options.every(validOption))) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    return false;
  if (value.min !== undefined || value.max !== undefined || value.step !== undefined) {
    if (
      value.type !== 'number' ||
      ['min', 'max', 'step'].some((key) => value[key] !== undefined && value[key] !== '' && !validNumber(value[key]))
    )
      return false;
  }
  if (
    value.value !== undefined &&
    value.value !== null &&
    !{
      text: (v) => typeof v === 'string',
      number: validNumber,
      select: (v) => ['string', 'number', 'boolean'].includes(typeof v),
      date: (v) => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)),
      toggle: (v) => typeof v === 'boolean' || v === 'true' || v === 'false',
    }[value.type](value.value)
  )
    return false;
  if (
    ['placeholder', 'pattern', 'patternMessage'].some(
      (key) => value[key] !== undefined && typeof value[key] !== 'string',
    )
  )
    return false;
  return true;
}
function validNumber(value) {
  return (
    (typeof value === 'number' && Number.isFinite(value)) ||
    (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)))
  );
}
function validColumn(value) {
  return (
    plain(value) &&
    typeof value.key === 'string' &&
    Object.keys(value).every((key) => ['key', 'title', 'format', 'align', 'width'].includes(key)) &&
    ['title', 'format', 'align'].every((key) => value[key] === undefined || typeof value[key] === 'string') &&
    (value.width === undefined || (typeof value.width === 'number' && Number.isFinite(value.width)))
  );
}

function placementItem(item) {
  return { id: item.id, col: item.col, row: item.row, w: item.width, h: item.height, section: item.type === 'section' };
}
function sectionMembers(items, section) {
  if (section.col === null || section.row === null) return [];
  return membersOf(
    items.filter((item) => item.region === section.region && item.col !== null && item.row !== null).map(placementItem),
    placementItem(section),
  );
}
function contains(section, item) {
  return (
    section.col !== null &&
    section.row !== null &&
    item.col !== null &&
    item.row !== null &&
    item.col >= section.col &&
    item.row >= section.row &&
    item.col + item.width <= section.col + section.width &&
    item.row + item.height <= section.row + section.height
  );
}
function integerIn(value, [min, max]) {
  return Number.isInteger(value) && value >= min && value <= max;
}
function plain(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
function exactKeys(value, keys) {
  return Object.keys(value).every((key) => keys.includes(key));
}
function assertSafeJson(value, depth = 0) {
  if (depth > 20) fail('document is too deeply nested');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail('non-finite number');
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) assertSafeJson(item, depth + 1);
    return;
  }
  if (!plain(value)) fail('document contains a non-JSON object');
  for (const [key, item] of Object.entries(value)) {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) fail(`unsafe key: ${key}`);
    assertSafeJson(item, depth + 1);
  }
}
function safeJson(value) {
  try {
    assertSafeJson(value);
    return JSON.stringify(value).length <= MAX_JSON_LENGTH;
  } catch {
    return false;
  }
}
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
