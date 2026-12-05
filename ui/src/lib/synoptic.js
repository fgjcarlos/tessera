// Synoptic binding engine (DESIGN.md "HMI: sinópticos" §3). Pure: a binding and the tag state in, effects out.
// No window/document here (the docs render this module on the server).
import { fmt } from './format.js';

const CMP = {
  eq: (a, b) => a === b,
  ne: (a, b) => a !== b,
  gt: (a, b) => a > b,
  ge: (a, b) => a >= b,
  lt: (a, b) => a < b,
  le: (a, b) => a <= b,
};
const COLORS = ['normal', 'ok', 'warn', 'alarm', 'alarm-1', 'alarm-2', 'alarm-3', 'alarm-4', 'muted', 'accent'];

/** A `set.color` token → its CSS variable (colors only from tokens; `normal` and `alarm-N` are the HMI ones). */
export const colorVar = (token) =>
  COLORS.includes(token)
    ? `var(--${token === 'normal' || token.startsWith('alarm-') ? 'hmi-' : ''}${token})`
    : undefined;

/**
 * One binding `{ tag, k, off, span, rules, fmt }` against `tags` (`{ name: { v, q? } }`) →
 * `{ bad, stale, x, on, n, text, color, blink, hide }`: bad (no data or `bad` quality: no rules, text "—"); a `stale` tag
 * keeps its last value and rules and is only flagged; the scaled value x; `on` (boolean property), `n` (0–1 of a number,
 * by span), `text` (formatted, or the rule's); and the rule's effects.
 */
export function resolve(b, tags) {
  const t = tags?.[b.tag];
  if (!t || t.v === undefined || t.v === null || t.q === 'bad') return { bad: true, on: false, text: '—' };
  let x = t.v;
  if (typeof x === 'number') x = x * (b.k ?? 1) + (b.off ?? 0);
  const out = { bad: false, stale: t.q === 'stale', x, on: typeof x !== 'string' && !!x };
  if (typeof x === 'number') {
    const [min, max] = b.span ?? [0, 1];
    out.n = Math.min(1, Math.max(0, (x - min) / (max - min)));
  }
  const unit = b.fmt?.unit;
  const shown = fmt(x, b.fmt?.dec) + (unit ? (/^[%°]/.test(unit) ? '' : ' ') + unit : '');
  out.text = shown;
  const rule = b.rules?.find((r) => !r.op || CMP[r.op]?.(x, r.v)); // no op: the else
  if (rule) {
    const { color, blink, hide, text } = rule.set ?? {};
    Object.assign(out, { color, blink, hide });
    if (text !== undefined) Object.assign(out, { text: text.replaceAll('{v}', shown), ruleText: true });
  }
  return out;
}

/**
 * An item's bindings → `{ bad, stale, speed, pri, off, color, blink, hide, text, props }`. `props` is each bound property's result;
 * the item is bad if any binding is, else stale if any is; color and blink come from the first binding that sets one,
 * `hide` from any; `text` is the first rule text, else the one of the `value` (or `text`) binding. `speed` (0–1) drives
 * the motion: a bound number (`speed`, else `flow`) by its span, else 1 while running, open or flowing; 0 when stale.
 * State signature (#113): `pri` is the N of an `alarm-N` color (1–4, never on a bad item), `off` is a bound `running` or
 * `open` that is `false` (stopped: a boolean, not just absent), or, on a pipe, a bound `flow` that is not on (a boolean
 * false or a number at 0; no data is not stopped).
 */
export function evalItem(item, tags) {
  const props = {};
  const out = { bad: false, stale: false, props };
  for (const [name, b] of Object.entries(item.bind ?? {})) {
    const r = (props[name] = resolve(b, tags));
    if (r.bad) out.bad = true;
    else if (r.stale) out.stale = true;
    out.color ??= r.color;
    out.blink ??= r.blink;
    out.hide ||= r.hide;
  }
  const own = Object.values(props).find((r) => r.ruleText);
  out.text = (own ?? props.value ?? props.text)?.text;
  if (out.bad) out.stale = false;
  const { speed, flow, running, open } = props;
  const pri = /^alarm-([1-4])$/.exec(out.color);
  if (pri && !out.bad) out.pri = +pri[1];
  out.off =
    [running, open].some((r) => r && !r.bad && r.x === false) ||
    (item.type === 'pipe' && !!flow && !flow.bad && !flow.on);
  out.speed = out.stale ? 0 : ((speed ?? flow)?.n ?? +!!(running?.on || open?.on || flow?.on));
  return out;
}

/**
 * What an item needs from the state signature (rail under the symbol, drawn by the lazy chunk): the first of `alarm`
 * (a priority), `fault` (the `fault` binding is on: octagon badge, solid rail and the word), `locked`, `manual` (the
 * optional bindings of that name), `stale`, `bad`; `undefined` when there is none.
 */
export const signature = (r) =>
  r.pri
    ? 'alarm'
    : r.props.fault?.on
      ? 'fault'
      : r.props.locked?.on
        ? 'locked'
        : r.props.manual?.on
          ? 'manual'
          : r.stale
            ? 'stale'
            : r.bad
              ? 'bad'
              : undefined;

// The class of a symbol in the Tessera look (canvas.theme classic): machinery takes --sy-machine, shapes are neutral, the rest
// (vessels, valves, exchanger, instruments: `process`) the process hue. By name, any pack; `test/synoptic-style.test.js` checks it
// against the manifests (tag `rotating`, category `shapes`).
const KINDS = {
  pump: 'machine',
  motor: 'machine',
  fan: 'machine',
  compressor: 'machine',
  conveyor: 'machine',
  rectangle: 'shape',
  circle: 'shape',
  line: 'shape',
  arrow: 'shape',
};
/** `<pack>/<name>` → `machine`, `shape` or `process` (the rest); `undefined` without a symbol. */
export const kindOf = (sym) => sym && (KINDS[sym.split('/')[1]] ?? 'process');

/** The name an item goes by (aria label, faceplate title): its label, else `<symbol> <id>`. */
export const nameOf = (it) => it.label || `${it.sym?.split('/')[1] ?? it.type} ${it.id}`;

/** The page a link (`click: { page: <id> }`, S5) goes to, found by its id so a renamed path still works; `undefined` for no
 * link or a page that is not in `pages` (deleted or not deployed). */
export const linkOf = (it, pages) => pages?.find((p) => it.click?.page !== undefined && p.id === it.click.page);

/**
 * What a click on an item does (#S4, S5): `command` (sends its command), `faceplate` (opens the symbol's faceplate), `page` (goes to
 * the linked page of `pages`, which wins over everything: a link to a missing page does nothing) or `none`.
 * The item's `click` decides; `auto` (the default, also for an unknown value) opens the faceplate of a symbol with bound
 * tags (its command, if any, is inside it: one click never starts a pump), sends the command of an item with no tags
 * (a button) and leaves the rest alone. Only symbols have a faceplate; `command` needs a command.
 */
export function clickOf(it, pages) {
  const c = it.click;
  if (c?.page !== undefined) return linkOf(it, pages) ? 'page' : 'none'; // an explicit link: never falls back to auto
  if (c === 'none') return 'none';
  if (it.type === 'symbol' && (c === 'faceplate' || (c !== 'command' && Object.keys(it.bind ?? {}).length)))
    return 'faceplate';
  return it.cmd ? 'command' : 'none';
}
