'use strict';
// Synoptic diagrams (#112, DESIGN.md "HMI: sinópticos" §3–§5): `cleanDiagram` validates schema v1 and the FIXED limits.
// A diagram that is invalid or over a limit is rejected whole, never trimmed: half a P&ID looks like a normal plant.
// Only the media name rule comes from ./media (Node-side), so the builder (#114) needs it moved to a shared module to reuse this.
// shortcut: a hand-written CommonJS module here; when the builder needs it, move it to ui/src/lib and add it to build-shared.

const { NAME_RE } = require('./media');

const LIMITS = {
  bytes: 256 * 1024,
  items: 500,
  bindings: 8,
  rules: 16,
  points: 64,
  tags: 500,
  canvas: 10000,
  text: 200,
};
const PULSE_MAX_MS = 10000;
const ID = /^[a-z][a-z0-9_-]{0,31}$/;
const NAME = /^[a-z][a-z0-9-]*$/; // symbol and port names, bindable properties
const SYM = /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/; // <pack>/<name>
const isMedia = (v) => typeof v === 'string' && v.startsWith('media/') && NAME_RE.test(v.slice(6)); // media/<name> of the library (#108)
const TYPES = ['symbol', 'pipe', 'text', 'value', 'command', 'image'];
const KINDS = ['pipe', 'belt', 'signal'];
const THEMES = ['isa101', 'classic'];
const OPS = ['eq', 'ne', 'gt', 'ge', 'lt', 'le'];
const COLORS = ['normal', 'ok', 'warn', 'alarm', 'alarm-1', 'alarm-2', 'alarm-3', 'alarm-4', 'muted', 'accent'];
const ACTIONS = ['set', 'toggle', 'pulse', 'goto'];
const FIXED_BINDS = { pipe: ['flow'], value: ['value'], text: ['text'], command: [], image: [] };

class DiagramError extends Error {}
const fail = (m) => {
  throw new DiagramError(m);
};

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v, at) => (typeof v === 'number' && Number.isFinite(v) ? v : fail(`${at} must be a number`));
const size = (v, at) =>
  num(v, at) > 0 && v <= LIMITS.canvas ? v : fail(`${at} must be between 0 and ${LIMITS.canvas}`);
const oneOf = (v, list, at) => (list.includes(v) ? v : fail(`${at} must be one of ${list.join(', ')}`));

function str(v, at, max = LIMITS.text) {
  if (typeof v !== 'string') fail(`${at} must be text`);
  if (v.length > max) fail(`text too long in ${at}: ${v.length} characters, limit ${max}`);
  return v;
}

const tagName = (v, at) => str(v, at, 200).trim() || fail(`${at} must not be empty`);

// A fixed value: what a rule compares with and what a command sends.
const scalar = (v, at) => (typeof v === 'boolean' ? v : typeof v === 'number' ? num(v, at) : str(v, at));

function cleanRule(r, at) {
  if (!isObj(r)) fail(`${at} must be an object`);
  const out = {};
  if (r.op !== undefined) {
    out.op = oneOf(r.op, OPS, `${at}.op`);
    out.v = scalar(r.v, `${at}.v`);
  }
  if (!isObj(r.set)) fail(`${at}.set must be an object`);
  const set = {};
  if (r.set.color !== undefined) set.color = oneOf(r.set.color, COLORS, `${at}.set.color`);
  for (const k of ['blink', 'hide'])
    if (r.set[k] !== undefined)
      set[k] = typeof r.set[k] === 'boolean' ? r.set[k] : fail(`${at}.set.${k} must be true or false`);
  if (r.set.text !== undefined) set.text = str(r.set.text, `${at}.set.text`);
  out.set = set;
  return out;
}

function cleanBinding(b, at, tags) {
  if (!isObj(b)) fail(`${at} must be an object`);
  const out = { tag: tagName(b.tag, `${at}.tag`) };
  tags.add(out.tag);
  for (const k of ['k', 'off']) if (b[k] !== undefined) out[k] = num(b[k], `${at}.${k}`);
  if (b.span !== undefined) {
    if (!Array.isArray(b.span) || b.span.length !== 2) fail(`${at}.span must be [min, max]`);
    out.span = b.span.map((n) => num(n, `${at}.span`));
    if (out.span[0] >= out.span[1]) fail(`${at}.span needs min below max`);
  }
  if (b.rules !== undefined) {
    if (!Array.isArray(b.rules)) fail(`${at}.rules must be a list`);
    if (b.rules.length > LIMITS.rules) fail(`too many rules in ${at}: ${b.rules.length}, limit ${LIMITS.rules}`);
    out.rules = b.rules.map((r, i) => cleanRule(r, `${at}.rules[${i}]`));
  }
  if (b.fmt !== undefined) {
    if (!isObj(b.fmt)) fail(`${at}.fmt must be an object`);
    out.fmt = {};
    if (b.fmt.dec !== undefined)
      out.fmt.dec =
        Number.isInteger(b.fmt.dec) && b.fmt.dec >= 0 && b.fmt.dec <= 10
          ? b.fmt.dec
          : fail(`${at}.fmt.dec must be a whole number from 0 to 10`);
    if (b.fmt.unit !== undefined) out.fmt.unit = str(b.fmt.unit, `${at}.fmt.unit`);
  }
  return out;
}

// DESIGN.md §4. `roles` is reserved for #84 and ignored here, so it is kept only when it looks like a list of names.
function cleanCmd(c, at, tags) {
  if (!isObj(c)) fail(`${at} must be an object`);
  const out = { action: oneOf(c.action, ACTIONS, `${at}.action`) };
  if (c.tag !== undefined) {
    out.tag = tagName(c.tag, `${at}.tag`);
    tags.add(out.tag);
  }
  if (c.confirm !== undefined) out.confirm = str(c.confirm, `${at}.confirm`);
  if (Array.isArray(c.roles) && c.roles.length <= 16 && c.roles.every((r) => typeof r === 'string' && r.length <= 50))
    out.roles = [...c.roles];
  if (out.action === 'toggle' && !out.tag) fail(`${at}.tag is required for toggle`);
  if (out.action === 'goto') out.page = str(c.page, `${at}.page`).trim() || fail(`${at}.page must not be empty`);
  if (out.action === 'set') {
    if (c.ask !== undefined) {
      out.ask = c.ask === 'number' ? 'number' : fail(`${at}.ask must be "number"`);
      for (const k of ['min', 'max']) out[k] = num(c[k], `${at}.${k}`); // both bounds: the operator types a number the runtime must check
      if (out.min > out.max) fail(`${at}.min must not be above max`);
    } else out.value = scalar(c.value, `${at}.value`); // a set needs a value
  }
  if (out.action === 'pulse') {
    out.value = c.value === undefined ? true : scalar(c.value, `${at}.value`);
    out.ms = c.ms === undefined ? 500 : c.ms;
    if (!Number.isInteger(out.ms) || out.ms < 1 || out.ms > PULSE_MAX_MS)
      fail(`${at}.ms must be a whole number from 1 to ${PULSE_MAX_MS}`);
  }
  return out;
}

function cleanItem(it, i, tags) {
  if (!isObj(it)) fail(`items[${i}] must be an object`);
  if (typeof it.id !== 'string' || !ID.test(it.id)) fail(`items[${i}].id must match [a-z][a-z0-9_-]{0,31}`);
  const at = `item ${it.id}`;
  const type = oneOf(it.type, TYPES, `${at}: type`);
  const out = { id: it.id, type };
  const xy = () => {
    out.x = num(it.x, `${at}: x`);
    out.y = num(it.y, `${at}: y`);
  };
  const wh = () => {
    out.w = size(it.w, `${at}: w`);
    out.h = size(it.h, `${at}: h`);
  };
  if (type === 'symbol') {
    if (typeof it.sym !== 'string' || !SYM.test(it.sym)) fail(`${at}: sym must be <pack>/<name>, e.g. core/tank`);
    out.sym = it.sym;
    xy();
    wh();
    if (it.rot !== undefined) out.rot = num(it.rot, `${at}: rot`);
  } else if (type === 'pipe') {
    out.kind = it.kind === undefined ? 'pipe' : oneOf(it.kind, KINDS, `${at}: kind`);
    if (!Array.isArray(it.pts) || it.pts.length < 2) fail(`${at}: pts must be a list of at least 2 points [x, y]`);
    if (it.pts.length > LIMITS.points) fail(`too many points in ${at}: ${it.pts.length}, limit ${LIMITS.points}`);
    out.pts = it.pts.map((p) =>
      Array.isArray(p) && p.length === 2
        ? [num(p[0], `${at}: pts`), num(p[1], `${at}: pts`)]
        : fail(`${at}: pts must be points [x, y]`),
    );
    for (const k of ['from', 'to'])
      if (it[k] !== undefined) {
        const ok = Array.isArray(it[k]) && it[k].length === 2 && ID.test(it[k][0]) && NAME.test(it[k][1]);
        out[k] = ok ? [...it[k]] : fail(`${at}: ${k} must be [item id, port]`);
      }
  } else {
    xy();
    if (type === 'text') out.text = str(it.text, at);
    if (type === 'command' && it.label !== undefined) out.label = str(it.label, `${at} label`);
    if (type === 'image') {
      if (!isMedia(it.src)) fail(`${at}: src must be media/<name>`);
      out.src = it.src;
      wh();
    }
  }
  if (it.bind !== undefined) {
    if (!isObj(it.bind)) fail(`${at}: bind must be an object`);
    const props = Object.keys(it.bind);
    if (props.length > LIMITS.bindings) fail(`too many bindings in ${at}: ${props.length}, limit ${LIMITS.bindings}`);
    out.bind = {};
    for (const p of props) {
      const fixed = FIXED_BINDS[type];
      if (fixed ? !fixed.includes(p) : !NAME.test(p))
        fail(
          fixed
            ? `${at}: a ${type} ${fixed.length ? `binds only ${fixed.join(', ')}` : 'has no bindings'}`
            : `${at}: bind property "${p.slice(0, 40)}" is not a valid name`,
        );
      out.bind[p] = cleanBinding(it.bind[p], `${at} bind.${p}`, tags);
    }
  }
  if (it.cmd !== undefined) {
    if (type !== 'symbol' && type !== 'command') fail(`${at}: cmd is only for symbols and commands`);
    out.cmd = cleanCmd(it.cmd, `${at} cmd`, tags);
  }
  return out;
}

function cleanCanvas(c = {}) {
  if (!isObj(c)) fail('canvas must be an object');
  const out = { w: c.w === undefined ? 1200 : num(c.w, 'canvas.w'), h: c.h === undefined ? 700 : num(c.h, 'canvas.h') };
  if (out.w > LIMITS.canvas || out.h > LIMITS.canvas)
    fail(`canvas too large: ${out.w} × ${out.h}, limit ${LIMITS.canvas} × ${LIMITS.canvas}`);
  if (out.w <= 0 || out.h <= 0) fail('canvas.w and canvas.h must be above 0');
  out.grid = c.grid === undefined ? 10 : c.grid;
  if (!Number.isInteger(out.grid) || out.grid < 1 || out.grid > 100)
    fail('canvas.grid must be a whole number from 1 to 100');
  if (c.bg !== undefined && c.bg !== '') out.bg = isMedia(c.bg) ? c.bg : fail('canvas.bg must be media/<name>');
  out.theme = c.theme === undefined ? 'isa101' : oneOf(c.theme, THEMES, 'canvas.theme');
  return out;
}

/**
 * The config `diagram` of a synoptic → `{ diagram, tags }` (the clean diagram: known keys only, defaults filled, and the
 * distinct tags of its bindings and commands) or `{ error }` with the reason. Never throws. A new node (undefined, null
 * or {}) is the empty diagram. The size limit is measured on the diagram as stored, before cleaning.
 */
function cleanDiagram(raw) {
  try {
    if (raw === undefined || raw === null || (isObj(raw) && !Object.keys(raw).length)) raw = { v: 1 };
    else if (!isObj(raw)) fail('diagram must be an object');
    const bytes = new TextEncoder().encode(JSON.stringify(raw)).length;
    if (bytes > LIMITS.bytes) fail(`diagram too large: ${Math.ceil(bytes / 1024)} KB, limit ${LIMITS.bytes / 1024} KB`);
    if (raw.v !== 1) fail('diagram.v must be 1');
    const list = raw.items === undefined ? [] : raw.items;
    if (!Array.isArray(list)) fail('items must be a list');
    if (list.length > LIMITS.items) fail(`too many items: ${list.length}, limit ${LIMITS.items}`);
    const tags = new Set();
    const ids = new Set();
    const items = list.map((it, i) => {
      const clean = cleanItem(it, i, tags);
      if (ids.has(clean.id)) fail(`duplicate id ${clean.id}`);
      ids.add(clean.id);
      return clean;
    });
    if (tags.size > LIMITS.tags) fail(`too many tags: ${tags.size}, limit ${LIMITS.tags}`);
    return { diagram: { v: 1, canvas: cleanCanvas(raw.canvas), items }, tags: [...tags] };
  } catch (err) {
    return { error: err instanceof DiagramError ? err.message : `invalid diagram: ${err.message}` };
  }
}

module.exports = { cleanDiagram, LIMITS };
