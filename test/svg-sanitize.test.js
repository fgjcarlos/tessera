'use strict';
// Media manager (#108, S3): the SVG sanitiser. Uploaded SVGs are served from the dashboard origin, so
// anything executable in one is stored XSS: allowlist only, no dependencies.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { sanitizeSvg } = require('../nodes/lib/svg-sanitize');

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const doc = (inner, attrs = NS) => `<svg ${attrs}>${inner}</svg>`;
const clean = (inner, attrs) => sanitizeSvg(doc(inner, attrs));
const noMatch = (s, re, label) => assert.doesNotMatch(s, re, label);

// A realistic Inkscape export: namespaced metadata and editor attributes must go, the artwork must stay.
const INKSCAPE = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!-- Created with Inkscape (http://www.inkscape.org/) -->
<svg
   xmlns:dc="http://purl.org/dc/elements/1.1/"
   xmlns:cc="http://creativecommons.org/ns#"
   xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
   xmlns:svg="http://www.w3.org/2000/svg"
   xmlns="http://www.w3.org/2000/svg"
   xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.0.dtd"
   xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"
   width="48" height="48" viewBox="0 0 48 48" version="1.1" id="svg8"
   inkscape:version="1.1 (c68e22c387, 2021-05-23)" sodipodi:docname="logo.svg">
  <sodipodi:namedview id="base" pagecolor="#ffffff" inkscape:zoom="4" />
  <metadata id="metadata5"><rdf:RDF><cc:Work rdf:about=""><dc:format>image/svg+xml</dc:format></cc:Work></rdf:RDF></metadata>
  <defs id="defs2">
    <linearGradient id="grad1" inkscape:collect="always">
      <stop offset="0" style="stop-color:#1b9e77;stop-opacity:1" />
      <stop offset="1" style="stop-color:#d95f02;stop-opacity:1" />
    </linearGradient>
  </defs>
  <g inkscape:label="Capa 1" inkscape:groupmode="layer" id="layer1" transform="translate(0,-4)">
    <path style="fill:url(#grad1);stroke:#000;stroke-width:2" d="M4 4h40v40H4z" id="path1" sodipodi:nodetypes="ccccc" />
    <text x="6" y="30" style="font-size:10px;fill:#fff" id="t1">A &amp; B</text>
  </g>
</svg>`;

test('benign round trip: an Inkscape export keeps its artwork and loses its editor metadata', () => {
  const out = sanitizeSvg(INKSCAPE);
  assert.ok(out.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'), out.slice(0, 60));
  assert.match(out, /viewBox="0 0 48 48"/);
  assert.match(out, /width="48" height="48"/);
  assert.match(out, /d="M4 4h40v40H4z"/);
  assert.match(out, /id="path1"/);
  assert.match(out, /transform="translate\(0,-4\)"/);
  assert.match(out, /style="fill:url\(#grad1\); stroke:#000; stroke-width:2"/);
  assert.match(out, /<linearGradient id="grad1">/);
  assert.match(out, /style="stop-color:#1b9e77; stop-opacity:1"/);
  assert.match(out, /A &amp; B/); // text is escaped once, not twice
  noMatch(out, /inkscape|sodipodi|rdf:|<\?xml|metadata|namedview/i, 'editor metadata and xmlns:ink* are dropped');
  noMatch(out, /xmlns:/i);
  assert.equal(sanitizeSvg(out), out, 'sanitising is idempotent');
});

test('the root must be <svg>; malformed input and DOCTYPE/ENTITY are rejected', () => {
  assert.throws(() => sanitizeSvg('<html><body>hi</body></html>'), /not an SVG: root element must be <svg>/);
  assert.throws(() => sanitizeSvg('<g><rect/></g>'), /not an SVG: root element must be <svg>/);
  assert.throws(() => sanitizeSvg(''), /not an SVG: empty input/);
  assert.throws(() => sanitizeSvg('   \n '), /not an SVG: empty input/);
  assert.throws(() => sanitizeSvg(42), /not an SVG: expected a string or Buffer/);
  assert.throws(() => sanitizeSvg('<svg><g></svg>'), /malformed SVG: mismatched closing tag/);
  assert.throws(() => sanitizeSvg('<svg><g></g>'), /malformed SVG: unclosed <svg>/);
  assert.throws(() => sanitizeSvg('<svg><rect width=1 /></svg>'), /malformed SVG: unquoted attribute value/);
  assert.throws(() => sanitizeSvg('<svg><!-- oops </svg>'), /malformed SVG: unterminated comment/);
  assert.throws(
    () =>
      sanitizeSvg('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg>&xxe;</svg>'),
    /SVG rejected: DOCTYPE and ENTITY declarations are not allowed/,
  );
  assert.throws(() => sanitizeSvg('<!ENTITY lol "lol"><svg/>'), /DOCTYPE and ENTITY declarations are not allowed/);
  assert.throws(() => sanitizeSvg(doc('<g>'.repeat(200) + '</g>'.repeat(200))), /malformed SVG: too deeply nested/);
  assert.ok(sanitizeSvg(Buffer.from(INKSCAPE)).startsWith('<svg '), 'a Buffer is accepted');
});

test('S3: <script> is stripped, with its content, in any case', () => {
  const out = clean('<rect width="1"/><script>alert(1)</script><script xlink:href="//evil/x.js"/>');
  assert.equal(out, '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1"></rect></svg>');
  noMatch(out, /script|alert/i);
  assert.equal(
    clean('<SCRIPT>alert(1)</SCRIPT><rect/>'),
    '<svg xmlns="http://www.w3.org/2000/svg"><rect></rect></svg>',
  );
});

test('S3: every on* attribute is stripped, whatever its case', () => {
  const out = clean('<rect width="1" onload="alert(1)" onclick="alert(2)" OnLoad="alert(3)" ONMOUSEOVER="x"/>');
  assert.equal(out, '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1"></rect></svg>');
  const root = sanitizeSvg(`<svg ${NS} onload="alert(1)"><g/></svg>`);
  noMatch(root, /on[a-z]+=/i);
});

test('S3: javascript: hrefs are stripped, plain, entity-encoded or obfuscated', () => {
  const hrefs = [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    ' javascript:alert(1)',
    'java\tscript:alert(1)',
    '&#x6a;avascript:alert(1)',
    '&#106;avascript&colon;alert(1)',
    'vbscript:msgbox(1)',
    'data:text/html,<b>x</b>',
  ];
  for (const href of hrefs) {
    const out = clean(`<image href="${href}"/><use href="${href}"/>`);
    noMatch(out, /javascript|vbscript|data:text|&#x6a;|&#106;/i, href);
    noMatch(out, /href=/, href);
  }
});

test('S3: external href/xlink:href go, same-document fragments stay', () => {
  for (const href of ['http://evil/x.svg#a', 'https://evil/x.svg', '//evil/x.svg#a', '/local.svg#a', '../x.svg']) {
    const out = clean(`<use href="${href}"/><use xlink:href="${href}"/>`);
    noMatch(out, /evil|local\.svg|x\.svg|href=/, href);
  }
  assert.match(clean('<use xlink:href="#icon"/>'), /<use href="#icon"><\/use>/);
  assert.match(clean('<use href="#icon"/>'), /<use href="#icon"><\/use>/);
  assert.match(clean('<use href="  #icon  "/>'), /<use href="  #icon  "><\/use>/);
});

test('S3: data: images are kept for raster types only', () => {
  const png = clean('<image href="data:image/png;base64,iVBORw0KGgo="/>');
  assert.match(png, /href="data:image\/png;base64,iVBORw0KGgo="/);
  for (const href of [
    'data:image/svg+xml;base64,PHN2Zy8+',
    'data:image/svg+xml,<svg/>',
    'DATA:IMAGE/SVG+XML;base64,PHN2Zy8+',
    'data:text/html,<script>alert(1)</script>',
  ]) {
    noMatch(clean(`<image href="${href}"/>`), /href=|svg\+xml|text\/html/i, href);
  }
});

test('S3: <foreignObject> is removed with its subtree', () => {
  const out = clean(
    '<foreignObject width="10" height="10"><iframe src="//evil"/><body>x</body></foreignObject><rect/>',
  );
  assert.equal(out, '<svg xmlns="http://www.w3.org/2000/svg"><rect></rect></svg>');
  noMatch(out, /foreignObject|iframe|body|evil/i);
  assert.equal(
    clean('<ForeignObject><b/></ForeignObject><rect/>'),
    '<svg xmlns="http://www.w3.org/2000/svg"><rect></rect></svg>',
  );
});

test('S3: animation is dropped, so it cannot retarget href or add events', () => {
  const out = clean(
    '<rect><animate attributeName="href" to="javascript:alert(1)"/>' +
      '<set attributeName="onload" to="alert(1)"/>' +
      '<animateTransform attributeName="transform" type="rotate" to="90"/></rect>',
  );
  noMatch(out, /animate|set |javascript|onload|attributeName/i);
});

test('CDATA cannot smuggle markup back in', () => {
  const out = clean('<desc><![CDATA[<script>alert(1)</script>]]></desc>');
  assert.equal(out, '<svg xmlns="http://www.w3.org/2000/svg"><desc>&lt;script&gt;alert(1)&lt;/script&gt;</desc></svg>');
  noMatch(out, /<script/i);
});

test('CSS: <style> elements are dropped entirely', () => {
  const out = clean(
    '<style>@import url(http://evil/x.css); rect{fill:url(http://evil/a.svg#b)}</style><rect class="r"/>',
  );
  assert.equal(out, '<svg xmlns="http://www.w3.org/2000/svg"><rect class="r"></rect></svg>');
  noMatch(out, /evil|@import|style=/);
});

test('CSS: style attributes are filtered declaration by declaration', () => {
  const out = clean(
    '<rect style="fill:#fff;background:url(javascript:alert(1));stroke:url(http://evil/s.svg#g);' +
      "width:expression(alert(1));behavior:url(x.htc);d:path('M0 0')\"/>",
  );
  assert.equal(out, `<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:#fff; d:path('M0 0')"></rect></svg>`);
  assert.match(clean('<rect style="fill:url(#g);stroke:#000"/>'), /style="fill:url\(#g\); stroke:#000"/);
  noMatch(clean('<rect style="fill:#fff;"/>'), /;/, 'no trailing separator');
});

test('S3 regression: CSS escapes and comments cannot hide an external url() in style', () => {
  // Chromium decodes u\rl -> url( and \75rl -> url( and ignores the /* */ comment.
  const declarations = ['fill:u\\rl(//evil/x.svg#g)', 'fill:\\75rl(//evil/x.svg#g)', 'fill:url/**/(//evil/x.svg#g)'];
  for (const decl of declarations) {
    const out = clean(`<rect style="opacity:0.5;${decl};stroke:#000"/>`);
    noMatch(out, /evil|url\(/i, decl);
    assert.match(out, /style="opacity:0\.5; stroke:#000"/, 'benign declarations survive: ' + decl);
  }
  for (const value of ['u\\rl(//evil/x.svg#g)', '\\75rl(//evil/x.svg#g)', 'url/**/(//evil/x.svg#g)']) {
    const out = clean(`<rect fill="${value}" stroke="#000"/>`);
    noMatch(out, /evil|url\(|fill=/i, value);
    assert.match(out, /stroke="#000"/, 'the other attribute survives: ' + value);
  }
});

test('S3 regression: XML-invalid codepoints do not reach the output', () => {
  const decoded = clean('<text>&#xFFFE;&#xFFFF;x</text>');
  noMatch(decoded, /[\ufffe\uffff]/u);
  assert.match(decoded, />x</, 'the text around them survives');
  const raw = sanitizeSvg(doc('<text>a\u007Fb\u0001c</text>'));
  noMatch(raw, /[\u0001\u007f]/);
  assert.match(raw, />abc</);
  const attrs = sanitizeSvg(doc('<rect id="a\u007Fb&#xFFFE;c" fill="#fff"/>'));
  noMatch(attrs, /[\u007f\ufffe]/u);
  assert.match(attrs, /id="abc" fill="#fff"/);
});

test('paint attributes may only reference same-document url(#id)', () => {
  const ok = clean('<rect fill="url(#g)" filter="url(#f)" clip-path="url(\'#c\')" stroke="currentColor"/>');
  assert.match(ok, /fill="url\(#g\)"/);
  assert.match(ok, /filter="url\(#f\)"/);
  assert.match(ok, /clip-path="url\('#c'\)"/);
  for (const attr of ['fill', 'stroke', 'filter', 'clip-path', 'mask', 'marker-start', 'marker-end']) {
    const out = clean(`<rect ${attr}="url(http://evil/x.svg#a)"/>`);
    noMatch(out, /evil/, attr);
  }
  assert.match(clean('<rect fill="none" stroke="#123456"/>'), /fill="none" stroke="#123456"/);
});

test('unknown elements are unwrapped, unknown attributes and namespaces dropped, roots namespaced', () => {
  const out = sanitizeSvg(
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:foo="http://evil"><foo:thing foo:bar="1"><switch><g><rect/></g></switch></foo:thing></svg>',
  );
  assert.equal(out, '<svg xmlns="http://www.w3.org/2000/svg"><g><rect></rect></g></svg>');
  assert.match(sanitizeSvg('<svg><rect/></svg>'), /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg">/);
  assert.match(
    sanitizeSvg('<svg xmlns="http://evil"><rect/></svg>'),
    /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg">/,
  );
  assert.equal(sanitizeSvg('<svg><rect></rect></svg>'), '<svg xmlns="http://www.w3.org/2000/svg"><rect></rect></svg>');
});

test('comments and processing instructions are dropped', () => {
  const out = sanitizeSvg('<?xml version="1.0"?><?xml-stylesheet href="//evil/x.css"?><svg><!-- hi --><rect/></svg>');
  assert.equal(out, '<svg xmlns="http://www.w3.org/2000/svg"><rect></rect></svg>');
  noMatch(out, /evil|<!--|<\?/);
});

test('S8: data-part is kept when its value is [a-z-]+, every other data-* attribute is dropped', () => {
  assert.equal(
    clean('<g data-part="body"/><rect data-part="level"/><path data-part="flow-dash"/>'),
    '<svg xmlns="http://www.w3.org/2000/svg"><g data-part="body"></g><rect data-part="level"></rect><path data-part="flow-dash"></path></svg>',
  );
  assert.equal(
    clean('<rect data-foo="x" data-part="rotor" data-parts="y" data-Part="z"/>').match(/<rect[^>]*>/)[0],
    '<rect data-part="rotor">',
  );
  assert.equal(
    sanitizeSvg(`<svg ${NS} data-part="body" data-id="1"/>`),
    '<svg xmlns="http://www.w3.org/2000/svg" data-part="body"></svg>',
  );
  assert.equal(
    clean('<rect data-foo="body" data-x-y="1"/>'),
    '<svg xmlns="http://www.w3.org/2000/svg"><rect></rect></svg>',
  );
  assert.equal(sanitizeSvg(sanitizeSvg(doc('<g data-part="value"/>'))), sanitizeSvg(doc('<g data-part="value"/>')));
});

test('S8: data-part values outside [a-z-]+ are dropped', () => {
  const bad = [
    '',
    ' ',
    'bo dy',
    ' body',
    'body ',
    'body\n',
    'Body',
    'BODY',
    'body1',
    'bo_dy',
    'x"onload="alert(1)',
    "x'y",
    'javascript:alert(1)',
    '&#x6a;avascript:alert(1)',
    'a&#32;b',
    '&quot;',
    '&lt;b&gt;',
    '<b>',
    'a/b',
    'a;b',
    'bödy',
  ];
  for (const v of bad) {
    const out = clean(`<rect data-part="${v.replace(/"/g, '&quot;')}" fill="#fff"/>`);
    assert.equal(out, '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="#fff"></rect></svg>', JSON.stringify(v));
  }
});

test('S8 preserve: data-part does not loosen anything else on the same element', () => {
  const out = clean(
    '<rect data-part="body" onload="alert(1)" onclick="alert(2)" href="javascript:alert(1)" fill="url(http://evil/x.svg#a)" ' +
      'style="fill:#fff;background:url(javascript:alert(1))" data-evil="1" width="1"/>' +
      '<use data-part="flow" xlink:href="http://evil/x.svg#a"/>' +
      '<image data-part="value" href="data:text/html,<b>x</b>"/>' +
      '<script data-part="body">alert(1)</script>' +
      '<foreignObject data-part="body"><iframe src="//evil"/></foreignObject>' +
      '<animate data-part="body" attributeName="href" to="javascript:alert(1)"/>',
  );
  assert.equal(
    out,
    '<svg xmlns="http://www.w3.org/2000/svg"><rect data-part="body" style="fill:#fff" width="1"></rect><use data-part="flow"></use><image data-part="value"></image></svg>',
  );
  noMatch(out, /script|alert|evil|on[a-z]+=|data-evil|foreignObject|animate/i);
  const root = sanitizeSvg(`<svg ${NS} data-part="body" onload="alert(1)"><g/></svg>`);
  assert.equal(root, '<svg xmlns="http://www.w3.org/2000/svg" data-part="body"><g></g></svg>');
});

// #115 (S9): an imported SVG is inlined in the dashboard page (not shown as an <img>), so what the sanitiser lets through
// runs with the page's privileges. Whatever hostile input goes in, the output must be inert markup.
function assertInlinable(out, label) {
  const at = `${label}: ${out}`;
  noMatch(out, /<\s*(?:script|foreignObject|iframe|embed|object|style|animate|set|a|meta|link|base)\b/i, at);
  noMatch(out, /\son[a-z]+\s*=/i, at);
  noMatch(
    out,
    /xml:base|xmlns:xlink|javascript:|vbscript:|data:text|expression\(|@import|-moz-binding|behavior\s*:/i,
    at,
  );
  for (const m of out.matchAll(/\s(?:xlink:)?href="([^"]*)"/g))
    assert.match(m[1].trim(), /^(?:#|data:image\/(?:png|jpe?g|gif|webp)[;,])/i, `${at} (href ${m[1]})`);
  for (const m of out.matchAll(/url\(\s*(?:&quot;|')?\s*([^'")&\s]*)/gi))
    assert.match(m[1], /^#/, `${at} (url ${m[1]})`);
  assert.equal(sanitizeSvg(out), out, `${label}: sanitising twice changes it`); // the media route can serve what is stored
}

test('S9: inlinable output: no script, handlers, foreignObject, external href, hostile style or xml:base', () => {
  const hostile = {
    script: '<script>alert(1)</script><SCRIPT>alert(1)</SCRIPT><svg:script>alert(1)</svg:script>',
    handlers: '<rect onclick="a()" onmouseover="a()" ONLOAD="a()" fill="#fff"/><g onfocusin="a()"/>',
    foreign: '<foreignObject><body onload="a()"><script>a()</script></body></foreignObject>',
    foreignCase: '<FOREIGNOBJECT><iframe src="//evil"/></FOREIGNOBJECT>',
    useExternal:
      '<use href="http://evil/x.svg#a"/><use xlink:href="//evil/x.svg#a"/><use href="file:///etc/passwd#a"/>',
    useData:
      '<use href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="/><use href="data:text/html,<script>a()</script>"/>',
    imageExternal: '<image href="https://evil/p.png"/><image xlink:href="//evil/p.png"/><image href="javascript:a()"/>',
    anchors:
      '<a href="javascript:a()"><text>x</text></a><a xlink:href="https://evil"><rect/></a><a href="#ok"><rect/></a>',
    xmlBase: '<g xml:base="http://evil/"><use href="a.svg#x"/></g><rect xml:base="//evil/"/>',
    styleUrl: '<rect style="fill:url(http://evil/x#a);background:url(//evil/p.png)"/>',
    styleHostile:
      '<rect style="width:expression(a());behavior:url(x.htc);-moz-binding:url(x.xml#b);fill:red"/><rect style="@import url(//evil)"/>',
    styleElement: '<style>@import url(//evil/x.css); rect{fill:url(//evil/p)}</style><defs><style>*{}</style></defs>',
    styleEscape: '<rect style="fill:u\\72l(//evil/x)"/><rect style="fill:url/**/(//evil/x)"/>',
    paintUrl:
      '<rect fill="url(http://evil/x#a)" stroke="url(//evil/x)" filter="url(https://evil/f)" mask="url(x.svg#m)"/>',
    animation:
      '<rect><animate attributeName="href" to="javascript:a()"/><set attributeName="onclick" to="a()"/></rect><animateTransform/>',
    titleBreakout: '<title><img src="x" onerror="a()"/></title><desc></desc><script>a()</script>',
    cdata: '<text><![CDATA[</text><script>a()</script>]]></text>',
    entities: '<use href="&#x6a;avascript:a()"/><use href="jav&#x61;script&colon;a()"/><a href="&#106;avascript:a()"/>',
    unknownWrappers:
      '<switch><iframe src="//evil"/><embed src="//evil"/><object data="//evil"/></switch><img src="x" onerror="a()"/>',
  };
  for (const [label, inner] of Object.entries(hostile)) assertInlinable(clean(inner), label);
  assert.throws(
    () => clean('<img src=x onerror=a()/>'),
    /malformed SVG/,
    'unquoted attributes are refused, not guessed',
  );
  // what is legitimate still comes through: local references and raster data URIs
  const ok = clean(
    '<defs><linearGradient id="g"/><clipPath id="c"/></defs><use href="#g"/><rect fill="url(#g)" style="clip-path:url(#c)"/>' +
      '<image href="data:image/png;base64,iVBORw0KGgo="/>',
  );
  assertInlinable(ok, 'legitimate');
  assert.match(ok, /<use href="#g">/);
  assert.match(ok, /fill="url\(#g\)"/);
  assert.match(ok, /href="data:image\/png;base64,iVBORw0KGgo="/);
});

test('S9: xml:base, xmlns:xlink and every namespaced attribute but xml:space are dropped; ids stay for binding', () => {
  const out = sanitizeSvg(
    `<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink" xml:base="http://evil/" xml:space="preserve" id="root">` +
      '<g id="tank-1" xml:base="//evil/" inkscape:label="x"><rect id="body" x="0" y="0" width="1" height="1"/></g></svg>',
  );
  assert.equal(
    out,
    '<svg xmlns="http://www.w3.org/2000/svg" xml:space="preserve" id="root"><g id="tank-1"><rect id="body" x="0" y="0" width="1" height="1"></rect></g></svg>',
  );
});

test('S9: svgIds lists the ids of sanitised output, in document order, and text content cannot fake one', () => {
  const { svgIds } = require('../nodes/lib/svg-sanitize');
  const out = sanitizeSvg(
    doc(
      '<g id="a"><rect id="b"/></g><text id="t">x id="fake" &lt;g id="fake2"&gt;</text><path d="M0 0" id="c" fill="red"/>',
    ),
  );
  assert.deepEqual(svgIds(out), ['a', 'b', 't', 'c']);
  assert.deepEqual(svgIds(sanitizeSvg(doc('<rect/>'))), []);
  assert.deepEqual(svgIds(sanitizeSvg(doc('<rect id="a"/><rect id="a"/>'))), ['a'], 'duplicates once');
  assert.deepEqual(svgIds(sanitizeSvg(`<svg ${NS} id="root"><g id="x"/></svg>`)), ['root', 'x']);
});

test('S9: style strings that load a resource are dropped (image-set, custom property)', () => {
  for (const s of [
    "mask-image:image-set('https://e.test/x' 1x)",
    'mask-image:image-set("https://e.test/x" 1x)',
    'cursor:image-set("https://e.test/x" 1x),pointer',
    "-webkit-mask-image:-webkit-image-set('https://e.test/x' 1x)",
    "mask:image-set('https://e.test/x' 1x)",
    "--u:'https://e.test/x';mask-image:image-set(var(--u) 1x)",
    "background:IMAGE-SET('https://e.test/x' 1x)",
    "mask-image:image('https://e.test/x')",
    "mask-image:cross-fade(url(#a), 'https://e.test/x', 50%)",
    "mask-image:element(#a);--v:'https://e.test/x'",
    "mask-image:src('https://e.test/x')",
  ]) {
    for (const wrap of [
      (v) => `<svg xmlns="http://www.w3.org/2000/svg"><rect id="a" style="${v}"/></svg>`,
      (v) => `<svg xmlns="http://www.w3.org/2000/svg" style="${v}"><rect id="a"/></svg>`,
    ]) {
      const out = sanitizeSvg(wrap(s.replace(/"/g, '&quot;')));
      assert.doesNotMatch(out, /e\.test/, s);
      assert.doesNotMatch(out, /image-set|--u/i, s);
    }
  }
  // presentation attributes that take the same functions
  for (const a of ['mask', 'filter', 'fill', 'clip-path'])
    assert.doesNotMatch(clean(`<rect ${a}="image-set('https://e.test/x' 1x)"/>`), /e\.test/, a);
  assert.doesNotMatch(
    clean('<rect stop-color="ima\\67e-set(\'https://e.test/x\' 1x)"/>'),
    /e\.test/,
    'CSS escape in an attribute',
  );
  // var() alone stays (the core symbols use it); it can only name a property of the page, and `--x:` declarations are dropped
  assert.match(
    clean('<rect style="fill: var(--sym-state, var(--hmi-normal)); stroke-opacity: .5"/>'),
    /fill: var\(--sym-state, var\(--hmi-normal\)\); stroke-opacity: .5/,
  );
  // preserve: what is harmless stays, a same-document url() included
  assert.match(
    clean('<rect style="fill:red; stroke-width:2; mask:url(#m)"/>'),
    /style="fill:red; stroke-width:2; mask:url\(#m\)"/,
  );
  assert.match(clean('<rect fill="url(#g)" stroke="rgb(1, 2, 3)"/>'), /fill="url\(#g\)" stroke="rgb\(1, 2, 3\)"/);
});
