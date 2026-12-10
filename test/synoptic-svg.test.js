'use strict';
// #115 (S7, S9): what the viewer and the editor do with an imported SVG, as pure functions: the binding engine applied
// to a part (`partFx`), the elements an SVG offers for binding (`svgParts`) and how it is inlined (`inlineSvg`: ids scoped
// per item, so two imports never collide). Everything here runs on text the runtime's sanitiser produced.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { sanitizeSvg } = require('../nodes/lib/svg-sanitize');

const load = () => import('../ui/src/lib/synoptic-svg.js');
const tags = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'object' ? v : { v }]));

test('partFx: a part is bound like an item: colour of fill and stroke from rules, per property', async () => {
  const { partFx } = await load();
  const part = {
    bind: {
      fill: { tag: 'T', rules: [{ op: 'ge', v: 90, set: { color: 'alarm' } }, { set: { color: 'ok' } }] },
      stroke: { tag: 'S', rules: [{ op: 'eq', v: true, set: { color: 'warn' } }] },
    },
  };
  assert.deepEqual(
    [partFx(part, tags({ T: 95, S: false })).fill, partFx(part, tags({ T: 10, S: true })).stroke],
    ['var(--alarm)', 'var(--warn)'],
  );
  const low = partFx(part, tags({ T: 10, S: false }));
  assert.equal(low.fill, 'var(--ok)');
  assert.equal(low.stroke, undefined, 'no rule matched: the drawing keeps its own colour');
  assert.equal(partFx(part, tags({ T: 95, S: false })).stroke, undefined);
  // tokens only: hmi colours take their prefixed variable
  const hmi = { bind: { fill: { tag: 'T', rules: [{ set: { color: 'alarm-2' } }] } } };
  assert.equal(partFx(hmi, tags({ T: 1 })).fill, 'var(--hmi-alarm-2)');
});

test('partFx: show (a boolean) decides the display, a rule can hide too, bad data hides a shown part', async () => {
  const { partFx } = await load();
  const show = { bind: { show: { tag: 'A' } } };
  assert.equal(
    partFx(show, tags({ A: true })).display,
    'inline',
    'shown on purpose: it beats a display:none in the file',
  );
  assert.equal(partFx(show, tags({ A: false })).display, 'none');
  assert.equal(partFx(show, tags({})).display, 'none', 'no data');
  assert.equal(partFx({ bind: {} }, tags({})).display, undefined, 'unbound: untouched');
  const hide = { bind: { fill: { tag: 'A', rules: [{ op: 'eq', v: true, set: { hide: true } }] } } };
  assert.equal(partFx(hide, tags({ A: true })).display, 'none');
  assert.equal(partFx(hide, tags({ A: false })).display, undefined);
  const both = { bind: { ...show.bind, ...hide.bind } };
  assert.equal(partFx(both, tags({ A: true })).display, 'none', 'hide wins over show');
});

test('partFx: text, rotation in degrees and level 0–1 by span, blink, and the data state', async () => {
  const { partFx } = await load();
  const part = {
    bind: {
      text: { tag: 'V', fmt: { dec: 1, unit: '%' } },
      rotate: { tag: 'R', k: 2, off: 10 },
      level: { tag: 'L', span: [0, 200] },
      fill: { tag: 'B', rules: [{ op: 'eq', v: true, set: { blink: true, color: 'warn' } }] },
    },
  };
  const fx = partFx(part, tags({ V: 42.46, R: 40, L: 50, B: true }));
  assert.equal(fx.text, '42.5%');
  assert.equal(fx.rotate, 90);
  assert.equal(fx.level, 0.25);
  assert.equal(fx.blink, true);
  assert.equal(fx.state, '');
  const off = partFx(part, tags({ V: 1, R: 0, L: 400, B: false }));
  assert.deepEqual([off.rotate, off.level, off.blink], [10, 1, false]);
  const stale = partFx(part, tags({ V: { v: 1, q: 'stale' }, R: 0, L: 0, B: true }));
  assert.equal(stale.state, 'stale');
  assert.equal(stale.blink, false, 'a stale value does not blink');
  const bad = partFx(part, tags({}));
  assert.equal(bad.state, 'bad');
  assert.equal(bad.text, '—');
  assert.equal(bad.rotate, undefined);
  assert.equal(bad.level, undefined);
  assert.equal(bad.fill, 'var(--faint)', 'bad data: the neutral colour, like a bad symbol');
  assert.equal(partFx({}, tags({})).state, '', 'a part with no bindings');
});

test('partFx: text rules replace the text and use {v}', async () => {
  const { partFx } = await load();
  const part = { bind: { text: { tag: 'V', rules: [{ op: 'ge', v: 5, set: { text: 'HIGH {v}' } }] } } };
  assert.equal(partFx(part, tags({ V: 7 })).text, 'HIGH 7.0');
  assert.equal(partFx(part, tags({ V: 1 })).text, '1.0');
});

const SVG = sanitizeSvg(
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" id="root">' +
    '<defs><linearGradient id="g1"><stop offset="0" stop-color="#fff"/></linearGradient><clipPath id="c1"><rect id="cr"/></clipPath></defs>' +
    '<g id="tank"><rect id="body" fill="url(#g1)" style="clip-path:url(#c1)" class="hidden fixed"/>' +
    '<use href="#body" id="u1"/><text id="lbl" data-part="flow">a</text></g><path d="M0 0"/><g id="valve"><circle id="disc" r="3"/></g></svg>',
);

test('svgParts: the elements with an id, in document order, with their depth among the ones that have one', async () => {
  const { svgParts } = await load();
  assert.deepEqual(svgParts(SVG), [
    { id: 'root', tag: 'svg', depth: 0 },
    { id: 'g1', tag: 'linearGradient', depth: 1 },
    { id: 'c1', tag: 'clipPath', depth: 1 },
    { id: 'cr', tag: 'rect', depth: 2 },
    { id: 'tank', tag: 'g', depth: 1 },
    { id: 'body', tag: 'rect', depth: 2 },
    { id: 'u1', tag: 'use', depth: 2 },
    { id: 'lbl', tag: 'text', depth: 2 },
    { id: 'valve', tag: 'g', depth: 1 },
    { id: 'disc', tag: 'circle', depth: 2 },
  ]);
  assert.deepEqual(svgParts(sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>')), []);
  assert.deepEqual(svgParts(''), []);
  assert.deepEqual(svgParts(undefined), []);
});

test('svgParts: text that looks like markup is not an element', async () => {
  const { svgParts } = await load();
  const s = sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><text id="t">&lt;g id="fake"&gt; id="x"</text></svg>');
  assert.deepEqual(svgParts(s), [{ id: 't', tag: 'text', depth: 0 }]);
});

test('inlineSvg: the root becomes a nested svg in the item box; width and height of the file give a viewBox', async () => {
  const { inlineSvg } = await load();
  const out = inlineSvg(SVG, { x: 10, y: 20, w: 300, h: 150 }, 'p-');
  assert.match(
    out,
    /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" id="p-root" viewBox="0 0 200 100" x="10" y="20" width="300" height="150">/,
  );
  assert.equal(out.endsWith('</svg>'), true);
  const withBox = inlineSvg(
    sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="5 5 50 40" width="999" height="9"><g/></svg>'),
    { x: 0, y: 0, w: 10, h: 10 },
    'p-',
  );
  assert.match(withBox, /^<svg xmlns="[^"]*" viewBox="5 5 50 40" x="0" y="0" width="10" height="10">/);
  assert.equal(inlineSvg('<div>no</div>', { x: 0, y: 0, w: 1, h: 1 }, 'p-'), '', 'not an SVG: nothing');
  assert.equal(inlineSvg('', { x: 0, y: 0, w: 1, h: 1 }, 'p-'), '');
});

test('inlineSvg: ids are scoped with the prefix, and so are the references to them (href, url(), style)', async () => {
  const { inlineSvg } = await load();
  const out = inlineSvg(SVG, { x: 0, y: 0, w: 1, h: 1 }, 'a1-');
  assert.deepEqual(
    [...out.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]),
    ['a1-root', 'a1-g1', 'a1-c1', 'a1-cr', 'a1-tank', 'a1-body', 'a1-u1', 'a1-lbl', 'a1-valve', 'a1-disc'],
  );
  assert.match(out, /fill="url\(#a1-g1\)"/);
  assert.match(out, /style="clip-path:url\(#a1-c1\)"/);
  assert.match(out, /<use href="#a1-body"/);
  // two imports of the same file never share an id
  const other = inlineSvg(SVG, { x: 0, y: 0, w: 1, h: 1 }, 'b2-');
  const ids = (s) => new Set([...s.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]));
  assert.equal(
    [...ids(out)].some((i) => ids(other).has(i)),
    false,
  );
});

test('inlineSvg: quoted url() forms are scoped too, and text that looks like an attribute is left alone', async () => {
  const { inlineSvg } = await load();
  const s = sanitizeSvg(
    '<svg xmlns="http://www.w3.org/2000/svg"><rect id="r" style="fill:url(\'#g\');stroke:url(&quot;#g&quot;);mask:url( #m )"/><text>id="r" url(#g) href="#r"</text></svg>',
  );
  const out = inlineSvg(s, { x: 0, y: 0, w: 1, h: 1 }, 'p-');
  assert.match(out, /fill:url\('#p-g'\)/);
  assert.match(out, /stroke:url\(&quot;#p-g&quot;\)/);
  assert.match(out, /mask:url\( #p-m \)/);
  assert.match(out, /<text>id="r" url\(#g\) href="#r"<\/text>/, 'a text node is not markup');
});

test('inlineSvg: the file cannot style the dashboard: class and data-part are dropped, the rest is kept', async () => {
  const { inlineSvg } = await load();
  const out = inlineSvg(SVG, { x: 0, y: 0, w: 1, h: 1 }, 'p-');
  assert.doesNotMatch(out, /class=|data-part/);
  assert.match(out, /<text id="p-lbl">a<\/text>/);
});

test('inlineSvg: the box is numbers: nothing else reaches the markup', async () => {
  const { inlineSvg } = await load();
  const out = inlineSvg(SVG, { x: '1" onload="a()', y: 0, w: 1, h: 1 }, 'p-');
  assert.doesNotMatch(out, /onload/);
  assert.match(out, / x="0" y="0" /, 'a non-number becomes 0');
});

test('inlineSvg: every local reference is scoped whatever its spelling', async () => {
  const { inlineSvg } = await load();
  const out = inlineSvg(
    sanitizeSvg(
      `<svg xmlns="http://www.w3.org/2000/svg"><use href=" #a"/><use href="&#9;#a"/><use href="&#10; &#13;#a"/><rect style="fill:URL(#a)"/><rect style="fill:url(' #a')"/><rect style="fill:url(&quot; #a&quot;)"/><rect fill="URL(#a)"/><rect style="fill:url(\t#a)"/></svg>`,
    ),
    { x: 0, y: 0, w: 1, h: 1 },
    'sv9-',
  );
  const refs = [...out.matchAll(/(?:href="|url\()[^"]*?#([^"')&\s]*)/gi)].map((m) => m[1]);
  assert.equal(refs.length, 8);
  assert.ok(
    refs.every((r) => r.startsWith('sv9-')),
    JSON.stringify(refs),
  );
  assert.doesNotMatch(out, /#a/, 'no reference is left pointing at the page');
});
