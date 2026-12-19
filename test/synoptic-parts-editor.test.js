'use strict';
// #115 (S7): the editor side of an imported SVG, as pure logic: the part as the binding panel sees it (`partItem` /
// `writePart`), what it may bind and the schema gate, live values for part bindings, a new image item and the size of a file.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const bind = () => import('../ui/src/builder/synoptic/bind.js');
const live = () => import('../ui/src/builder/synoptic/live.js');
const palette = () => import('../ui/src/builder/synoptic/palette.js');
const svg = () => import('../ui/src/lib/synoptic-svg.js');
const schema = () => import('../ui/src/lib/synoptic-schema.js');

const img = (extra = {}) => ({ id: 'pid', type: 'image', src: 'media/pid.svg', x: 0, y: 0, w: 300, h: 200, ...extra });

test('a part binds fill, stroke, show, text, rotate and level: the schema decides the list; commands yes, click no', async () => {
  const { bindable, acceptsCmd } = await bind();
  const { PART_BINDS } = await schema();
  const part = { id: 'pid', type: 'part', part: 'tank' };
  assert.deepEqual(
    bindable(part).map((p) => p.name),
    PART_BINDS,
  );
  assert.deepEqual(
    bindable(part).map((p) => p.type),
    ['any', 'any', 'boolean', 'text', 'number', 'number'],
  );
  assert.equal(acceptsCmd(part), true);
  assert.equal(acceptsCmd(img()), false, 'preserve: the image itself still takes no command');
  assert.deepEqual(bindable(img()), [], 'preserve: nor bindings');
});

test('partItem / writePart: the panel edits a view of the part and the result goes back; an empty part is removed', async () => {
  const { partItem, writePart, setTag, removeBinding } = await bind();
  const it = img();
  const view = partItem(it, 'tank');
  assert.deepEqual(view, { id: 'pid', type: 'part', part: 'tank', bind: undefined, cmd: undefined });
  setTag(view, 'fill', 'any', 'PLC1/Level');
  writePart(it, view);
  assert.deepEqual(it.parts, { tank: { bind: { fill: { tag: 'PLC1/Level' } } } });
  const again = partItem(it, 'tank');
  again.cmd = { action: 'pulse', value: true, ms: 500 };
  writePart(it, again);
  assert.deepEqual(it.parts.tank.cmd, { action: 'pulse', value: true, ms: 500 });
  const third = partItem(it, 'tank');
  removeBinding(third, 'fill');
  delete third.cmd;
  writePart(it, third);
  assert.equal('parts' in it, false, 'the last part gone: no empty `parts`');
  writePart(it, partItem(it, 'ghost')); // nothing to write for a part that has nothing
  assert.equal('parts' in it, false);
  const keep = img({ parts: { a: { cmd: { action: 'pulse' } }, b: { bind: { show: { tag: 'A/B' } } } } });
  const b = partItem(keep, 'b');
  removeBinding(b, 'show');
  writePart(keep, b);
  assert.deepEqual(Object.keys(keep.parts), ['a']);
});

test('check: an edit of a part is judged by the schema inside an SVG image, with its own message', async () => {
  const { check, itemError, partItem, setTag } = await bind();
  const view = partItem(img(), 'tank');
  assert.equal(itemError(view), '');
  assert.equal(
    check(view, (v) => setTag(v, 'fill', 'any', 'PLC1/L')),
    '',
  );
  assert.match(
    check(view, (v) => {
      v.bind = { fill: { tag: 'A/B', span: [3, 3] } };
    }),
    /item pid part tank bind\.fill\.span/,
  );
  assert.match(
    check(view, (v) => {
      v.cmd = { action: 'toggle' };
    }),
    /item pid part tank cmd\.tag is required for toggle/,
  );
  assert.match(
    check(view, (v) => {
      v.bind = { level: { tag: '' } };
    }),
    /bind\.level\.tag/,
  );
  // preserve: an ordinary item is judged as before
  assert.match(
    check({ id: 'x', type: 'value', x: 0, y: 0 }, (v) => (v.bind = { value: { tag: '' } })),
    /item x bind\.value\.tag/,
  );
});

test('ruleType: `any` (fill, stroke) compares as the tag is: boolean, text or number; the others are unchanged', async () => {
  const { ruleType } = await bind();
  const tags = [
    { name: 'B', type: 'boolean' },
    { name: 'S', type: 'string' },
    { name: 'N', type: 'number' },
  ];
  assert.equal(ruleType('any', tags, { tag: 'B' }), 'boolean');
  assert.equal(ruleType('any', tags, { tag: 'S' }), 'text');
  assert.equal(ruleType('any', tags, { tag: 'N' }), 'number');
  assert.equal(ruleType('any', tags, { tag: 'unknown' }), 'number');
  assert.equal(ruleType('any', tags, { tag: 'N' }, { v: true }), 'boolean', 'a rule already on a boolean');
  assert.equal(ruleType('any', tags, { tag: 'N' }, { v: 'RUN' }), 'text');
  // #381: a number saved as text before the value block followed the tag type is a number again, unless the tag is text
  assert.equal(ruleType('any', tags, { tag: 'N' }, { v: '50' }), 'number');
  assert.equal(ruleType('any', tags, { tag: 'unknown' }, { v: '-2.5' }), 'number');
  assert.equal(ruleType('any', tags, { tag: 'S' }, { v: '50' }), 'text');
  assert.equal(ruleType('any', tags, { tag: 'N' }, { v: '' }), 'number', 'the old empty default rule of a value block');
  assert.equal(ruleType('any', tags, { tag: 'S' }, { v: '' }), 'text');
  assert.equal(ruleType('number', tags, { tag: 'S' }), 'number', 'preserve');
  assert.equal(ruleType('number', tags, { tag: 'B' }), 'boolean', 'preserve');
  assert.equal(ruleType('text', tags, { tag: 'B' }), 'text', 'preserve');
});

test('live: the tags of the parts of an image count as bound (polling, pins, status) and give it live data', async () => {
  const { boundTags, evalLive, liveParts, missing } = await live();
  const it = img({
    parts: {
      a: { bind: { fill: { tag: 'P/A' } } },
      b: { bind: { show: { tag: 'P/B' }, text: { tag: 'P/A' } } },
      c: { cmd: { action: 'pulse' } },
    },
  });
  assert.deepEqual(boundTags([it]), ['P/A', 'P/B']);
  assert.deepEqual(missing([it], { 'P/A': 1 }), ['P/B']);
  assert.deepEqual(Object.keys(evalLive([it], { 'P/A': { v: 1 } })), ['pid']);
  assert.deepEqual(Object.keys(evalLive([it], {})), []);
  assert.deepEqual(
    Object.keys(liveParts(it, { 'P/B': { v: true } })),
    ['b'],
    'only the parts that have data keep their look',
  );
  assert.deepEqual(liveParts(it, { 'P/A': { q: 'bad' } }).a, it.parts.a, 'a bad tag is data too');
  assert.deepEqual(liveParts(img(), {}), {});
  // preserve: an item without parts
  assert.deepEqual(boundTags([{ id: 'v', type: 'value', bind: { value: { tag: 'X/Y' } } }]), ['X/Y']);
});

test('newImage: the file’s own size, scaled down to fit the canvas, on the grid, with an id made from its name', async () => {
  const { newImage } = await palette();
  const canvas = { w: 1200, h: 700, grid: 10 };
  const a = newImage('media/pid.svg', [400, 300], [], 600, 350, canvas);
  assert.deepEqual(a, { id: 'pid', type: 'image', src: 'media/pid.svg', x: 400, y: 200, w: 400, h: 300 });
  const big = newImage('media/Plant_1.SVG', [4000, 2000], [], 600, 350, canvas);
  assert.deepEqual([big.id, big.w, big.h], ['plant_1', 960, 480], '80 % of the width, same ratio');
  assert.equal(newImage('media/pid.svg', [400, 300], [{ id: 'pid' }], 0, 0, canvas).id, 'pid-2');
  assert.equal(newImage('media/1.png', [10, 10], [], 0, 0, canvas).id, 'image', 'an id starts with a letter');
  assert.equal(newImage('media/%C3%A1x-y.png', [10, 10], [], 0, 0, canvas).id, 'x-y');
  assert.deepEqual(Object.keys(a).sort(), ['h', 'id', 'src', 'type', 'w', 'x', 'y']);
  const { cleanDiagram } = await schema();
  assert.equal(cleanDiagram({ v: 1, items: [a, big] }).error, undefined);
});

test('svgSize: width and height, else the viewBox, else nothing', async () => {
  const { svgSize } = await svg();
  assert.deepEqual(svgSize('<svg xmlns="x" width="200" height="100"><g/></svg>'), [200, 100]);
  assert.deepEqual(svgSize('<svg xmlns="x" width="200px" height="10.5px" viewBox="0 0 1 1">'), [200, 10.5]);
  assert.deepEqual(svgSize('<svg xmlns="x" viewBox="0 0 640 480">'), [640, 480]);
  assert.deepEqual(svgSize('<svg xmlns="x" viewBox="0,0,64,48">'), [64, 48]);
  assert.deepEqual(
    svgSize('<svg xmlns="x" width="50%" height="50%" viewBox="0 0 10 20">'),
    [10, 20],
    'percentages are not a size',
  );
  assert.equal(svgSize('<svg xmlns="x"><g/></svg>'), null);
  assert.equal(svgSize('<svg xmlns="x" viewBox="0 0 0 0">'), null);
  assert.equal(svgSize('<div/>'), null);
  assert.equal(svgSize(undefined), null);
});

test('svgParts: an id twice lists the first element only', async () => {
  const { svgParts } = await svg();
  assert.deepEqual(
    svgParts('<svg xmlns="x"><g id="a"><rect id="b"></rect></g><rect id="a"></rect><rect id="b"></rect></svg>'),
    [
      { id: 'a', tag: 'g', depth: 0 },
      { id: 'b', tag: 'rect', depth: 1 },
    ],
  );
});
