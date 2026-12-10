// Imported SVG (#115, DESIGN.md "HMI: sinópticos"): an `image` item of a synoptic whose `src` is an SVG of the media library
// may bind elements of the file by id (`parts`), with the same engine as symbols. Pure functions over the text the runtime's
// sanitiser produced (nodes/lib/svg-sanitize.js): the lazy chunk SynopticSvg.svelte draws it, the builder lists its elements.
// No window/document here (the docs render the synoptic on the server).
import { colorVar, evalItem } from './synoptic.js';

/**
 * What a part's bindings do to its element, from the tag state → `{ fill, stroke, display, text, rotate, level, blink,
 * state }`. `fill` and `stroke` are the CSS colour of the rule that applies (a token's variable; the neutral one while the
 * data is bad; `undefined`: the drawing keeps its own). `display` is `none` (a rule hides it, or `show` is off or has no
 * data), `inline` (`show` is on: it beats a `display:none` of the file, so a hidden layer can be switched on) or
 * `undefined`. `text` is the formatted value or the rule's text, `rotate` degrees (the scaled value), `level` 0–1 by the
 * span, `blink` (never on a bad or stale value) and `state` `bad`, `stale` or ''.
 */
export function partFx(part, tags) {
  const r = evalItem(part, tags);
  const { fill, stroke, show, text, rotate, level } = r.props;
  const col = (p) => (p ? (p.bad ? 'var(--faint)' : colorVar(p.color)) : undefined);
  const shown = show ? !show.bad && show.on : undefined;
  return {
    fill: col(fill),
    stroke: col(stroke),
    display: r.hide || shown === false ? 'none' : shown ? 'inline' : undefined,
    text: text?.text,
    rotate: rotate && !rotate.bad && typeof rotate.x === 'number' ? rotate.x : undefined,
    level: level && !level.bad ? level.n : undefined,
    blink: !!r.blink && !r.bad && !r.stale,
    state: r.bad ? 'bad' : r.stale ? 'stale' : '',
  };
}

/**
 * The elements of sanitised SVG text that have an `id`, in document order: `[{ id, tag, depth }]`, `depth` counting the
 * ancestors that have one too (the tree the editor shows). Safe on that text only: it escapes `<`, `>` and `"` everywhere,
 * so a tag is exactly `<name …>` and text cannot fake one.
 */
export function svgParts(text) {
  const out = [];
  const seen = new Set(); // an id twice (not valid SVG): the first element is the one a lookup finds
  const open = []; // for each open element: does it have an id?
  for (const [, close, tag, attrs, self] of String(text ?? '').matchAll(/<(\/?)([A-Za-z][\w:.-]*)([^<>]*?)(\/?)>/g)) {
    if (close) {
      open.pop();
      continue;
    }
    const id = /\sid="([^"]*)"/.exec(attrs)?.[1];
    const first = id && !seen.has(id) && seen.add(id);
    if (first) out.push({ id, tag, depth: open.filter(Boolean).length });
    if (!self) open.push(!!first);
  }
  return out;
}

/** The size of sanitised SVG text as `[w, h]`: its width and height, else its viewBox; `null` when it has neither. */
export function svgSize(text) {
  const open = /^<svg\b([^<>]*)>/.exec(text ?? '');
  if (!open) return null;
  const n = (k) => +new RegExp(`\\s${k}="([0-9.]+)(?:px)?"`).exec(open[1])?.[1];
  const vb = /\sviewBox="([^"]*)"/
    .exec(open[1])?.[1]
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (n('width') > 0 && n('height') > 0) return [n('width'), n('height')];
  return vb?.length === 4 && vb[2] > 0 && vb[3] > 0 ? [vb[2], vb[3]] : null;
}

const texts = new Map();
/** The sanitised SVG text served at `url` (the dashboard's /media/<name>), once per page; `fresh` asks again (the editor). A failure is not cached. */
export function loadSvgText(url, fresh = false) {
  if (fresh || !texts.has(url))
    texts.set(
      url,
      fetch(url).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`)))),
    );
  return texts.get(url).catch((e) => (texts.delete(url), Promise.reject(e)));
}

const num = (n) => (typeof n === 'number' && Number.isFinite(n) ? n : 0);

// One tag of the inlined file: no class or data-part (the file must not pick up the dashboard's styles or the symbols'
// motion), and every id and local reference carries the prefix. The sanitiser escapes quotes in values, so the three
// shapes below (id="", href="#", url(#)) are all there is; the browser reads them loosely, so so does this: any case of
// `url`, white space (a tab, a new line) before the `#` of an href and between the quote and the `#` of a url().
const scope = (tag, p) =>
  tag
    .replace(/\s(?:class|data-part)="[^"]*"/g, '')
    .replace(/(\sid=")([^"]*")/, (_, a, b) => a + p + b)
    .replace(/(\shref="\s*#)([^"]*")/, (_, a, b) => a + p + b)
    .replace(/(url\(\s*(?:&quot;|')?\s*#)([^'")&\s]*)/gi, (_, a, b) => a + p + b);

/**
 * Sanitised SVG text → the markup to draw it inside the diagram: the root `<svg>` placed in `box` (`{ x, y, w, h }`, numbers
 * of the stored item), with the file's `viewBox` (made from its width and height when it has none), ids scoped by `prefix`
 * (two imports of one file, or two synoptics, never share an id). `''` when the text is not an `<svg>`.
 */
export function inlineSvg(text, box, prefix) {
  const open = /^<svg\b([^<>]*)>/.exec(text ?? '');
  if (!open) return '';
  let a = open[1];
  const size = (k) => +new RegExp(`\\s${k}="([0-9.]+)(?:px)?"`).exec(a)?.[1];
  const [vw, vh] = [size('width'), size('height')];
  a = a.replace(/\s(?:x|y|width|height)="[^"]*"/g, '');
  if (!/\sviewBox="/.test(a) && vw > 0 && vh > 0) a += ` viewBox="0 0 ${vw} ${vh}"`;
  const head = `<svg${a} x="${num(box.x)}" y="${num(box.y)}" width="${num(box.w)}" height="${num(box.h)}">`;
  return (head + text.slice(open[0].length)).replace(/<[A-Za-z][^<>]*>/g, (t) => scope(t, prefix));
}
