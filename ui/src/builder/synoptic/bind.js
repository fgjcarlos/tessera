// The binding panel's logic (#114 U6): pure, over plain items, so the node tests run it as is. Builder chunk only.
// Every mutator changes the object it is given in place (the panel calls them inside `onchange`, which is one undo step);
// `check` is the gate: an edit is tried on a copy and refused with the shared schema's own message if cleanDiagram would
// reject the result, so the panel never hands the draft something Apply would refuse.
import { t } from '../../lib/i18n.js';
import { LIMITS, PART_BINDS, cleanDiagram } from '../../lib/synoptic-schema.js';
import { clickOf, evalItem, linkOf } from '../../lib/synoptic.js';

// Not exported by the schema; test/synoptic-bind.test.js keeps them in step with it.
export const OPS = [
  ['eq', '='],
  ['ne', '≠'],
  ['gt', '>'],
  ['ge', '≥'],
  ['lt', '<'],
  ['le', '≤'],
];
export const COLORS = ['normal', 'ok', 'warn', 'alarm', 'alarm-1', 'alarm-2', 'alarm-3', 'alarm-4', 'muted', 'accent'];
export const ACTIONS = ['set', 'toggle', 'pulse', 'goto'];
export const ACTION_NAMES = { set: 'Set', toggle: 'Toggle', pulse: 'Pulse', goto: 'Go to page' };
export const CLICKS = [
  ['auto', 'Auto'],
  ['faceplate', 'Faceplate'],
  ['command', 'Command'],
  ['page', 'Go to page'],
  ['none', 'None'],
];
/** The click options of an item: a symbol has them all, a block (text, value, button, image) only a link (S5). */
export const clicksOf = (item) =>
  item.type === 'symbol' ? CLICKS : CLICKS.filter(([v]) => v === 'auto' || v === 'page');

// A value block's rules follow its tag (#381): a number tag gets every operator, a text one = and ≠.
const FIXED = { pipe: ['flow', 'number'], value: ['value', 'any'], text: ['text', 'text'] };
// The bindable properties of an element of an imported SVG (#115). `any`: a colour rule compares whatever the tag holds
// (a number, a boolean or a state text), see `ruleType`.
const PART_TYPE = { fill: 'any', stroke: 'any', show: 'boolean', text: 'text', rotate: 'number', level: 'number' };
const STATE = ['manual', 'locked']; // optional booleans of any symbol (state signature, #113)

/** What an item can bind: a symbol's manifest props plus manual/locked; the fixed one of a pipe, value or text; the six of an
 * element of an SVG image (a `part`, see `partItem`); else none. */
export function bindable(item, manifest) {
  if (item.type === 'part') return PART_BINDS.map((name) => ({ name, type: PART_TYPE[name] }));
  if (item.type === 'symbol') {
    const props = [...(manifest?.props ?? [])];
    for (const name of STATE) if (!props.some((p) => p.name === name)) props.push({ name, type: 'boolean' });
    return props;
  }
  return FIXED[item.type] ? [{ name: FIXED[item.type][0], type: FIXED[item.type][1] }] : [];
}

export const acceptsCmd = (item) => item.type === 'symbol' || item.type === 'command' || item.type === 'part';

const clone = (v) => JSON.parse(JSON.stringify(v));
// A part is not an item: it is checked inside an SVG image of the same id, so the schema's own messages apply to it.
const asItem = (item) =>
  item.type === 'part'
    ? {
        id: item.id,
        type: 'image',
        src: 'media/x.svg',
        x: 0,
        y: 0,
        w: 1,
        h: 1,
        parts: { [item.part]: { bind: item.bind, cmd: item.cmd } },
      }
    : item;
export const itemError = (item) => cleanDiagram({ v: 1, items: [asItem(item)] }).error ?? '';

/**
 * The element `part` of the SVG image `img` as the binding panel sees it: `{ id, type: 'part', part, bind, cmd }`, `bind`
 * and `cmd` being the part's own (so the panel's edits change them in place). The panel's edits are applied to this object
 * and `writePart` puts the result back.
 */
export const partItem = (img, part) => ({
  id: img.id,
  type: 'part',
  part,
  bind: img.parts?.[part]?.bind,
  cmd: img.parts?.[part]?.cmd,
});

/** What the panel did to `view` (a `partItem`) goes back into `img.parts[view.part]`; a part left with nothing is removed. */
export function writePart(img, view) {
  const part = {};
  if (view.bind && Object.keys(view.bind).length) part.bind = view.bind;
  if (view.cmd) part.cmd = view.cmd;
  if (Object.keys(part).length) (img.parts ??= {})[view.part] = part;
  else if (img.parts) {
    delete img.parts[view.part];
    if (!Object.keys(img.parts).length) delete img.parts;
  }
}

/** '' when `fn` applied to a copy of `item` is accepted by the schema, else why not. An item that was already invalid
 * for another reason is not blamed on this edit. */
export function check(item, fn) {
  const probe = clone(item);
  fn(probe);
  return itemError(item) ? '' : itemError(probe);
}

/** The `meta.unit` of a known tag, if any. */
export const unitOf = (tags, name) => tags?.find((t) => t.name === name)?.meta?.unit || '';

// ------------------------------------------------------------------------------------------ bindings

/** A new binding for a property of this type: a number gets the usual 0–100 span, the rest just the tag. */
export const defaultBinding = (type, tag = '') => (type === 'number' ? { tag, span: [0, 100] } : { tag });

/** Bind (or re-bind) `prop` to `tag`; the tag's unit goes into `fmt.unit` when that is empty. */
export function setTag(item, prop, type, tag, unit = '') {
  item.bind ??= {};
  item.bind[prop] ??= defaultBinding(type);
  const b = item.bind[prop]; // read back: `??=` returns the raw value, and the draft's reactive proxy would not see changes to it
  b.tag = tag;
  if (unit && !b.fmt?.unit) b.fmt = { ...b.fmt, unit };
}

export function removeBinding(item, prop) {
  delete item.bind?.[prop];
  if (item.bind && !Object.keys(item.bind).length) delete item.bind;
}

/** k and off: the default (1, 0) is not stored; anything else is written as given (the schema judges it). */
export function setScale(b, key, n) {
  if (n === (key === 'k' ? 1 : 0)) delete b[key];
  else b[key] = n;
}

export function setSpan(b, i, n) {
  const span = [...(b.span ?? [0, 1])];
  span[i] = n;
  b.span = span;
}

/** `fmt.dec` / `fmt.unit`: empty clears it, and an empty fmt is not stored. */
export function setFmt(b, key, v) {
  const f = { ...b.fmt };
  if (v === '' || v === undefined) delete f[key];
  else f[key] = v;
  if (Object.keys(f).length) b.fmt = f;
  else delete b.fmt;
}

// ------------------------------------------------------------------------------------------ rules

const isElse = (r) => !r.op;

/**
 * A rule to start from, by property type. A number starts at the middle of the span; without one (a Value block, an
 * imported SVG's fill/stroke) at `x`, the value the binding shows now (scaled), else 0 (#390).
 */
export function defaultRule(type, b, x) {
  if (type === 'boolean') return { op: 'eq', v: true, set: { color: 'alarm' } };
  if (type === 'number') {
    const v = b.span ? (b.span[0] + b.span[1]) / 2 : Number.isFinite(x) ? x : 0;
    return { op: 'ge', v: +v.toPrecision(6), set: { color: 'warn' } };
  }
  return { op: 'eq', v: '', set: { color: 'warn' } };
}

/** Add a rule before the closing "else" (which always stays last; `x` as in defaultRule). False at the limit. */
export function addRule(b, type, x) {
  b.rules ??= [];
  const rules = b.rules; // read back (see setTag): a splice on the raw array leaves the reactive array's length stale
  if (rules.length >= LIMITS.rules) return false;
  rules.splice(rules.length && isElse(rules.at(-1)) ? rules.length - 1 : rules.length, 0, defaultRule(type, b, x));
  return true;
}

/** The closing "else": one at most, last. False when there is one or no room. */
export function addElse(b) {
  b.rules ??= [];
  const rules = b.rules;
  if (rules.length >= LIMITS.rules || rules.some(isElse)) return false;
  rules.push({ set: { color: 'normal' } });
  return true;
}

export function removeRule(b, i) {
  b.rules?.splice(i, 1);
  if (!b.rules?.length) delete b.rules;
}

/** Move a rule one place (`dir` -1 up, +1 down). An "else" does not move and nothing passes it. */
export function moveRule(b, i, dir) {
  const rules = b.rules ?? [];
  const j = i + dir;
  if (j < 0 || j >= rules.length || isElse(rules[i]) || isElse(rules[j])) return false;
  [rules[i], rules[j]] = [rules[j], rules[i]];
  return true;
}

/** `set.color|blink|hide|text`: a falsy value clears the effect. */
export function setEffect(rule, key, v) {
  rule.set ??= {};
  if (v === false || v === '' || v === undefined) delete rule.set[key];
  else rule.set[key] = v;
}

/** The type a rule compares as: the property's (`any`: that of the tag, else a number; a number saved as text is a number
 * unless the tag is text, #381), except that a boolean tag (or a rule already on a boolean) on a numeric property, such as
 * a pipe's `flow`, takes boolean rules. */
export function ruleType(type, tags, b, rule) {
  if (type === 'any') {
    const kind = tags?.find((x) => x.name === b.tag)?.type;
    const v = rule?.v;
    const text = typeof v === 'string' && (t === 'string' || (v.trim() && !isFinite(v)));
    return kind === 'boolean' || typeof v === 'boolean' ? 'boolean' : kind === 'string' || text ? 'text' : 'number';
  }
  if (type !== 'number') return type;
  return typeof rule?.v === 'boolean' || tags?.find((t) => t.name === b.tag)?.type === 'boolean' ? 'boolean' : type;
}

/** What a rule compares with, from the field's text and the property type (NaN is left for the schema to refuse). */
export const ruleValue = (type, raw) => (type === 'boolean' ? raw === 'true' : type === 'number' ? Number(raw) : raw);

// ------------------------------------------------------------------------------------------ live preview

/**
 * One binding against the live raw value of its tag (`q` its quality) → `{ bad, x, n, text, index }`: the engine's own
 * answer (evalItem: scale, span, format) and `index`, the rule that applies now (-1 for none). The rule is found by
 * running the engine on a copy whose rules are tagged with their position, so the preview can't drift from the viewer.
 */
export function matchNow(b, raw, q) {
  const tags = { [b.tag]: { v: raw, q } };
  const marked = { ...b, rules: (b.rules ?? []).map((r, i) => ({ ...r, set: { text: String(i) } })) };
  const hit = evalItem({ bind: { p: marked } }, tags).props.p;
  const { bad, x, n, text } = evalItem({ bind: { p: b } }, tags).props.p;
  return { bad, x, n, text, index: hit.ruleText ? +hit.text : -1 };
}

/**
 * The range bar of a numeric binding: the span cut at the rules' thresholds, each part with the rule that wins there
 * (`rule` -1: none), as fractions `a`–`b` of the bar and `from`–`to` in the value's units. Parts are found by asking the
 * engine at the middle of each stretch, so overlapping rules and the "else" come out as the viewer applies them.
 */
export function rangeSegments(b) {
  const [min, max] = b.span ?? [0, 1];
  if (!(min < max)) return [];
  const cuts = [...new Set((b.rules ?? []).map((r) => r.v).filter((v) => typeof v === 'number' && v > min && v < max))];
  const edges = [min, ...cuts.sort((p, q) => p - q), max];
  const segs = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const [from, to] = [edges[i], edges[i + 1]];
    const rule = matchNow({ tag: 'x', rules: b.rules }, (from + to) / 2).index;
    if (segs.length && segs.at(-1).rule === rule) segs.at(-1).to = to;
    else segs.push({ from, to, rule });
  }
  return segs.map((s) => ({
    ...s,
    a: (s.from - min) / (max - min),
    b: (s.to - min) / (max - min),
    color: b.rules?.[s.rule]?.set?.color,
  }));
}

// ------------------------------------------------------------------------------------------ command

/** The Click select's value for the item: `page` for a link, else its action (`auto` when unset). */
export const clickKind = (item) => (item.click?.page !== undefined ? 'page' : (item.click ?? 'auto'));

/** Sets what a click does; `auto` is the default and is not stored; `page` links to the page with that id. */
export function setClick(item, click, page) {
  if (click === 'auto') delete item.click;
  else item.click = click === 'page' ? { page } : click;
}

/** One line on what a click does for this item, so Auto is not a mystery (the viewer decides with `clickOf`). */
export function clickHint(item, pages) {
  if (clickKind(item) === 'page') {
    const to = linkOf(item, pages);
    return to
      ? t('Goes to the page “{name}”', { name: to.title })
      : t('That page does not exist (deleted or not deployed): a click does nothing');
  }
  const c = item.click ?? 'auto';
  if (c === 'faceplate') return t('Opens its faceplate: values, a trend and the command');
  if (c === 'none') return t('None: a click does nothing');
  if (c === 'command')
    return item.cmd ? t('Command: sends its command') : t('Command: there is no command yet, so a click does nothing');
  const to = clickOf({ ...item, click: undefined });
  return to === 'command'
    ? t('Auto: sends its command (no bound tags)')
    : to === 'faceplate'
      ? t(
          item.cmd
            ? 'Auto: opens its faceplate, with its command inside'
            : 'Auto: opens its faceplate (it has bound tags)',
        )
      : t('Auto: does nothing (no tags bound, no command)');
}

/** A command to start with: toggling `tag` (see guessTag) if there is one, else a pulse. */
export const defaultCmd = (tag) => (tag ? { action: 'toggle', tag } : { action: 'pulse', value: true, ms: 500 });

/** The tag of the first bound boolean property of the item, to suggest for a toggle. */
export function guessTag(item, props) {
  const p = props.find((q) => q.type === 'boolean' && item.bind?.[q.name]);
  return p && item.bind[p.name].tag;
}

/** Does the command send a number? Only then has its wait a tolerance (#479). */
export const sendsNumber = (cmd) => cmd?.action === 'set' && (cmd.ask === 'number' || typeof cmd.value === 'number');

/** `cmd` without the keys of the wait (#479) that do not apply to it. */
export function fitCmd(cmd) {
  const out = { ...cmd };
  if (out.action !== 'set' && out.action !== 'toggle') delete out.stateTag;
  if (!sendsNumber(out)) delete out.tolerance;
  return out;
}

/** `cmd` switched to `action`: what carries over (tag, confirm, roles, the wait) stays, the rest starts from the action's defaults.
 * A toggle takes `guess` when there is no tag; a goto starts with no page (the schema will ask for one). */
export function cmdAction(cmd, action, guess) {
  const out = { action };
  const tag = cmd?.tag ?? (action === 'toggle' ? guess : undefined);
  if (tag && action !== 'goto') out.tag = tag;
  if (cmd?.confirm) out.confirm = cmd.confirm;
  if (cmd?.roles) out.roles = cmd.roles;
  if (cmd?.stateTag) out.stateTag = cmd.stateTag;
  if (cmd?.tolerance !== undefined) out.tolerance = cmd.tolerance;
  if (action === 'set') {
    if (cmd?.ask) Object.assign(out, { ask: cmd.ask, min: cmd.min, max: cmd.max });
    else out.value = cmd?.value ?? true;
  } else if (action === 'pulse') Object.assign(out, { value: cmd?.value ?? true, ms: cmd?.ms ?? 500 });
  else if (action === 'goto') out.page = cmd?.page ?? '';
  return fitCmd(out);
}

/** A copy of `cmd` with `key` set; empty clears it. */
export function cmdSet(cmd, key, v) {
  const out = { ...cmd, [key]: v };
  if (v === '' || v === undefined) delete out[key];
  return out;
}

/** The Roles field of a command → `cmd.roles`: empty clears it, text that names no role (', ,') is `['']`: nobody. */
export function parseRoles(text) {
  if (!text.trim()) return undefined;
  const names = text
    .split(',')
    .map((r) => r.trim())
    .filter(Boolean);
  return names.length ? names : [''];
}

/** `cmd.roles` as the field's text (a diagram written by hand may have text already); a list that names nobody shows as ',' so that committing it keeps nobody. */
export const rolesText = (roles) =>
  Array.isArray(roles) && roles.length ? roles.filter(Boolean).join(', ') || ',' : String(roles ?? '');

/** `set` asking the operator for a number (with bounds) or sending a fixed value. */
export function cmdAsk(cmd, on) {
  const { ask, min, max, value, ...rest } = cmd;
  return on ? { ...rest, ask: 'number', min: min ?? 0, max: max ?? 100 } : { ...rest, value: value ?? true };
}

/** A command's fixed value from the field's text: true/false, a number, else the text. */
export const parseScalar = (raw) =>
  raw === 'true'
    ? true
    : raw === 'false'
      ? false
      : raw.trim() !== '' && Number.isFinite(Number(raw))
        ? Number(raw)
        : raw;
