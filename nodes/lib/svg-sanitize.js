'use strict';
// SVG sanitiser for uploads (#108, S3): allowlist of known SVG elements and attributes, no dependencies.
// Media is served from the dashboard origin, so anything executable in an SVG is stored XSS.
// Choices: `data:` hrefs only for raster images, `style` attributes kept but filtered per declaration,
// `<style>` elements dropped entirely, no XML declaration emitted.

const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_DEPTH = 100;
const DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp)(?:;base64)?,/i;

const ALLOWED = new Set(
  (
    'svg g defs symbol use title desc path rect circle ellipse line polyline polygon text tspan textPath ' +
    'image clipPath mask pattern marker linearGradient radialGradient stop filter ' +
    'feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting ' +
    'feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur ' +
    'feImage feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile ' +
    'feTurbulence'
  ).split(' '),
);

// Dropped with their whole subtree, matched case-insensitively: script and foreignObject are S3, animation
// can retarget href or add events, and the metadata elements are editor bookkeeping.
const DROPPED = new Set([
  'script',
  'style',
  'foreignobject',
  'metadata',
  'handler',
  'listener',
  'animate',
  'animatemotion',
  'animatetransform',
  'set',
  'discard',
]);

const ATTRS = new Set(
  (
    'id class style href role lang xml:space ' +
    'x y width height cx cy r rx ry x1 y1 x2 y2 d points transform viewBox preserveAspectRatio pathLength ' +
    'fill fill-opacity fill-rule stroke stroke-width stroke-linecap stroke-linejoin stroke-miterlimit ' +
    'stroke-dasharray stroke-dashoffset stroke-opacity clip-path clip-rule mask opacity color display ' +
    'visibility overflow color-interpolation color-interpolation-filters color-rendering shape-rendering ' +
    'image-rendering text-rendering pointer-events paint-order vector-effect mix-blend-mode isolation ' +
    'enable-background filter ' +
    'font-family font-size font-size-adjust font-weight font-style font-variant font-stretch letter-spacing ' +
    'word-spacing text-anchor text-decoration dominant-baseline alignment-baseline baseline-shift direction ' +
    'unicode-bidi writing-mode kerning dx dy rotate textLength lengthAdjust ' +
    'gradientUnits gradientTransform spreadMethod offset stop-color stop-opacity fx fy fr ' +
    'patternUnits patternContentUnits patternTransform ' +
    'maskUnits maskContentUnits clipPathUnits ' +
    'markerWidth markerHeight markerUnits refX refY orient marker-start marker-mid marker-end ' +
    'filterUnits primitiveUnits stdDeviation in in2 result mode values tableValues slope intercept amplitude ' +
    'exponent operator k1 k2 k3 k4 flood-color flood-opacity lighting-color surfaceScale specularConstant ' +
    'specularExponent diffuseConstant kernelMatrix kernelUnitLength order divisor bias targetX targetY ' +
    'edgeMode preserveAlpha xChannelSelector yChannelSelector radius scale baseFrequency numOctaves seed ' +
    'stitchTiles azimuth elevation pointsAtX pointsAtY pointsAtZ limitingConeAngle'
  ).split(' '),
);

// Attributes whose value may be a URL: only same-document url(#id) survives.
const PAINT = new Set([
  'fill',
  'stroke',
  'filter',
  'clip-path',
  'mask',
  'marker',
  'marker-start',
  'marker-mid',
  'marker-end',
]);

// CSS functions that fetch a resource without `url(`: image-set(), image(), cross-fade(), element() and src(), also with a
// vendor prefix. Not allowed in a style or in any attribute value; `url(#id)` stays the one reference. `var()` is allowed (the
// core symbols colour themselves with `var(--sym-state, …)`) because it can only name a custom property of the page: the
// declarations that would define one (`--x: …`) are dropped, so a file cannot make one hold a URL.
const FETCHES = /(?:image-set|image|cross-fade|element|src)\s*\(/i;

const URL_RE = /url\(\s*(['"]?)([^'")]*)\1\s*\)/gi;
const NAMED = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  colon: ':',
  tab: '\t',
  newline: '\n',
  lpar: '(',
  rpar: ')',
};

function fail(why) {
  throw new Error('malformed SVG: ' + why);
}

// Character references are decoded before validation, so &#x6a;avascript: and &colon; cannot hide a scheme.
function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return '';
      try {
        return String.fromCodePoint(code);
      } catch {
        return '';
      }
    }
    const v = NAMED[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

// The output must stay XML 1.0 well-formed: C0/C1 controls, U+FFFE/U+FFFF and lone surrogates make a parser
// reject the file, so they are dropped (raw or decoded from a numeric reference) before escaping.
const NOT_XML = /[^\t\n\r\u0020-\u007e\u00a0-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu;
const text = (s) => s.replace(NOT_XML, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attr = (s) => text(s).replace(/"/g, '&quot;');

function badScheme(v) {
  const s = v.replace(/[\u0000-\u0020\u007f]/g, '').toLowerCase();
  return s.includes('javascript:') || s.includes('vbscript:') || s.includes('data:text/html');
}

function urlTargets(v) {
  return [...v.matchAll(URL_RE)].map((m) => m[2].replace(/[\s\u0000-\u001f]/g, ''));
}

function okHref(v) {
  const s = v.replace(/[\s\u0000-\u001f]/g, '');
  return s.startsWith('#') || DATA_IMAGE.test(s);
}

function cleanStyle(v) {
  const keep = [];
  for (const decl of v.split(';')) {
    const d = decl.trim();
    if (!d || badScheme(d) || /@import|expression\(|behavior\s*:|-moz-binding/i.test(d)) continue;
    if (FETCHES.test(d) || d.startsWith('--')) continue;
    if (!/^[-a-z]+\s*:/i.test(d) || /[<>]/.test(d)) continue;
    // Fail closed on CSS escapes (u\rl, \75rl) and comments (url/**/()): both decode to url( in the browser.
    if (/\\|\/\*/.test(d)) continue;
    if (!urlTargets(d).every((t) => t.startsWith('#'))) continue;
    keep.push(d);
  }
  return keep.length ? keep.join('; ') : null;
}

function attrText(el) {
  const seen = new Set();
  const parts = [];
  for (const [rawName, rawValue] of el.attrs) {
    const name = rawName.toLowerCase() === 'xlink:href' ? 'href' : rawName;
    if (seen.has(name) || /^on/i.test(rawName)) continue;
    const value = decode(rawValue);
    // The only data-* kept (#112, symbols): the part vocabulary the viewer hooks its CSS to; the value is checked decoded.
    if (name === 'data-part') {
      if (!/^[a-z-]+$/.test(value)) continue;
    } else if (!ATTRS.has(name)) continue;
    let keep = value;
    if (name === 'style') {
      const css = cleanStyle(value);
      if (css === null) continue;
      keep = css;
    } else if (badScheme(value) || FETCHES.test(value) || /\\.*\(/.test(value)) {
      continue;
    } else if (name === 'href') {
      if (!okHref(value)) continue;
    } else if (PAINT.has(name)) {
      if (/\\|\/\*/.test(value) || !urlTargets(value).every((t) => t.startsWith('#'))) continue;
    }
    seen.add(name);
    parts.push(` ${name}="${attr(keep)}"`);
  }
  return parts.join('');
}

function parse(src) {
  const root = { name: null, attrs: [], children: [] };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const addText = (s, literal) => s && top().children.push({ text: literal ? s : decode(s) });
  const n = src.length;
  let i = 0;

  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      addText(src.slice(i));
      break;
    }
    if (lt > i) addText(src.slice(i, lt));
    i = lt;

    if (src.startsWith('<!--', i)) {
      const end = src.indexOf('-->', i + 4);
      if (end < 0) fail('unterminated comment');
      i = end + 3;
      continue;
    }
    if (src.startsWith('<![CDATA[', i)) {
      const end = src.indexOf(']]>', i + 9);
      if (end < 0) fail('unterminated CDATA');
      addText(src.slice(i + 9, end), true); // CDATA is literal text: escaped on output, never markup
      i = end + 3;
      continue;
    }
    if (src.startsWith('<!', i)) fail('unexpected declaration');
    if (src.startsWith('<?', i)) {
      const end = src.indexOf('?>', i + 2);
      if (end < 0) fail('unterminated processing instruction');
      i = end + 2;
      continue;
    }
    if (src.startsWith('</', i)) {
      let j = i + 2;
      const start = j;
      while (j < n && !/[\s>]/.test(src[j])) j++;
      const name = src.slice(start, j);
      while (j < n && /\s/.test(src[j])) j++;
      if (src[j] !== '>') fail('unexpected "' + (src[j] || 'EOF') + '" in closing tag');
      if (stack.length < 2) fail('unexpected closing tag </' + name + '>');
      if (stack.pop().name !== name) fail('mismatched closing tag </' + name + '>');
      i = j + 1;
      continue;
    }

    let j = i + 1;
    const start = j;
    while (j < n && !/[\s/>]/.test(src[j])) j++;
    const name = src.slice(start, j);
    if (!name) fail('empty element name');
    const el = { name, attrs: [], children: [] };
    let selfClose = false;
    for (;;) {
      while (j < n && /\s/.test(src[j])) j++;
      if (j >= n) fail('unexpected end of input in <' + name + '>');
      if (src[j] === '>') {
        j++;
        break;
      }
      if (src[j] === '/') {
        if (src[j + 1] !== '>') fail('unexpected "/" in <' + name + '>');
        selfClose = true;
        j += 2;
        break;
      }
      const an = j;
      while (j < n && !/[\s=/>]/.test(src[j])) j++;
      const aname = src.slice(an, j);
      if (!aname) fail('bad attribute name in <' + name + '>');
      while (j < n && /\s/.test(src[j])) j++;
      if (src[j] !== '=') fail('attribute without value: ' + aname);
      j++;
      while (j < n && /\s/.test(src[j])) j++;
      const quote = src[j];
      if (quote !== '"' && quote !== "'") fail('unquoted attribute value');
      const end = src.indexOf(quote, j + 1);
      if (end < 0) fail('unterminated attribute value');
      el.attrs.push([aname, src.slice(j + 1, end)]);
      j = end + 1;
    }
    top().children.push(el);
    if (!selfClose) {
      stack.push(el);
      if (stack.length > MAX_DEPTH) fail('too deeply nested');
    }
    i = j;
  }

  if (stack.length !== 1) fail('unclosed <' + top().name + '>');
  return root;
}

function render(nodes, out) {
  for (const node of nodes) {
    if (node.text !== undefined) {
      out.push(text(node.text));
      continue;
    }
    if (DROPPED.has(node.name.toLowerCase())) continue;
    // Unknown elements are unwrapped rather than dropped, so an <svg:rect> or a <switch> wrapper in an
    // export keeps its artwork; every child still passes the allowlist.
    if (!ALLOWED.has(node.name)) {
      render(node.children, out);
      continue;
    }
    const inner = [];
    render(node.children, inner);
    out.push(`<${node.name}${attrText(node)}>${inner.join('')}</${node.name}>`);
  }
}

function sanitizeSvg(input) {
  if (typeof input !== 'string' && !Buffer.isBuffer(input)) {
    throw new Error('not an SVG: expected a string or Buffer');
  }
  const src = Buffer.isBuffer(input) ? input.toString('utf8') : input;
  if (!src.trim()) throw new Error('not an SVG: empty input');
  // Rejected before the parser sees them: an internal subset would otherwise be a billion laughs or XXE.
  if (/<!(?:DOCTYPE|ENTITY)/i.test(src)) {
    throw new Error('SVG rejected: DOCTYPE and ENTITY declarations are not allowed');
  }

  const root = parse(src);
  const svg = root.children.find((c) => c.text === undefined);
  if (!svg || svg.name !== 'svg') throw new Error('not an SVG: root element must be <svg>');
  const inner = [];
  render(svg.children, inner);
  return `<svg xmlns="${SVG_NS}"${attrText(svg)}>${inner.join('')}</svg>`;
}

/**
 * The distinct `id` values of sanitised output (what `sanitizeSvg` returned), in document order (#115). Safe on that text
 * only: it escapes `<`, `>`, `&` and `"` everywhere, so a tag is exactly `<name …>` and an attribute value never holds a quote.
 */
function svgIds(svg) {
  const ids = new Set();
  for (const tag of svg.matchAll(/<[A-Za-z][^<>]*>/g)) {
    const id = /\sid="([^"]*)"/.exec(tag[0]);
    if (id)
      ids.add(
        id[1]
          .replace(/&quot;/g, '"')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&amp;/g, '&'),
      );
  }
  return [...ids];
}

module.exports = { sanitizeSvg, svgIds };
