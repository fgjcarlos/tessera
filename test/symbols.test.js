'use strict';
// Synoptic symbols (#112, DESIGN.md "HMI: sinópticos" §1 and §6): the core symbols in ui/symbols/core, the manifest
// validation, `defineSymbolPack` (sanitised at registration) and the runtime routes symbols/index.json and symbols/<pack>/.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const express = require('express');

const { sanitizeSvg } = require('../nodes/lib/svg-sanitize');
const { validateManifest } = require('../nodes/lib/symbols');

const CORE = path.join(__dirname, '..', 'ui', 'symbols', 'core');
const PARTS = ['body', 'fill', 'level', 'rotor', 'flow', 'value', 'lamp', 'needle', 'slide'];
const read = (name, ext) => fs.readFileSync(path.join(CORE, `${name}.${ext}`), 'utf8');

// The style rules of ui/symbols/README.md and the format of DESIGN.md §1, as a list of problems (empty = conforming).
const ROOT_STROKE = '2'; // the contour; details are 1 (at 50 %), moving parts 1.2
const WIDTHS = ['1', '1.2', '2'];
const TOKENS = ['--sym-state', '--hmi-normal', '--hmi-alarm-1', '--hmi-alarm-2', '--hmi-alarm-3', '--hmi-alarm-4'];
function problems(id, svg, manifestJson) {
  const out = [];
  const bad = (msg) => out.push(`${id}: ${msg}`);
  let m;
  try {
    m = validateManifest(JSON.parse(manifestJson), id);
  } catch (e) {
    return [`${id}: manifest: ${e.message}`];
  }
  if (Buffer.byteLength(svg) > 4096) bad(`${Buffer.byteLength(svg)} bytes, limit 4096`);
  if (sanitizeSvg(svg) !== svg.trim()) bad('the sanitiser changes it');
  const root = svg.match(/^<svg [^>]*>/)?.[0] ?? '';
  if (!root.includes(`viewBox="0 0 ${m.size[0]} ${m.size[1]}"`)) bad('viewBox is not 0 0 <size>');
  for (const [k, v] of [
    ['fill', 'none'],
    ['stroke', 'currentColor'],
    ['stroke-width', ROOT_STROKE],
  ])
    if (!root.includes(` ${k}="${v}"`)) bad(`root needs ${k}="${v}"`);
  // shapes stretch to the item's box (T4b); everything else keeps its aspect ratio
  if (m.category === 'shapes' && !root.includes(' preserveAspectRatio="none"'))
    bad('a shape needs preserveAspectRatio="none" on the root: it stretches to the item without letterboxing');
  if (m.category !== 'shapes' && root.includes('preserveAspectRatio')) bad('only shapes stretch (preserveAspectRatio)');
  if (/stroke-line(cap|join)/.test(root))
    bad('linecap/linejoin on the root (the viewer does not copy it): set them on the part');
  if (
    /<(style|script|animate\w*|set|linearGradient|radialGradient|pattern|filter|mask|clipPath|foreignObject|image|use)\b/i.test(
      svg,
    )
  )
    bad('forbidden element (style, script, SMIL, gradient, filter, …)');
  if (/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|url\(/i.test(svg)) bad('hex/rgb/hsl colour or url()');
  if (/\sid="/.test(svg)) bad('ids collide when a symbol is inlined twice');
  for (const [, v] of svg.matchAll(/\s(?:fill|stroke)="([^"]*)"/g))
    if (!['none', 'currentColor'].includes(v)) bad(`paint attribute "${v}": colour only through tokens`);
  for (const [, v] of svg.matchAll(/stroke-width="([^"]*)"/g)) if (!WIDTHS.includes(v)) bad(`stroke-width ${v}`);
  const numeric = m.props.filter((p) => p.type === 'number').map((p) => p.name);
  for (const [, v] of svg.matchAll(/var\((--[\w-]+)/g)) {
    const prop = v.replace(/^--sym-/, '');
    if (!TOKENS.includes(v) && !(v.startsWith('--sym-') && numeric.includes(prop))) bad(`unknown variable ${v}`);
  }
  const tags = [...svg.matchAll(/<\w+\b[^>]*\sdata-part="([^"]+)"[^>]*>/g)];
  const parts = new Set(tags.map((t) => t[1]));
  for (const p of parts) if (!PARTS.includes(p)) bad(`data-part "${p}" is not in the vocabulary`);
  const has = (name, type) => m.props.some((p) => p.name === name && p.type === type);
  if (!parts.has('body')) bad('no body part');
  if (parts.has('level') && !has('level', 'number')) bad('level part needs a number prop "level"');
  if (parts.has('value') && !has('value', 'text')) bad('value part needs a text prop "value"');
  if (parts.has('rotor') && !has('running', 'boolean')) bad('rotor part needs a boolean prop "running"');
  if (parts.has('flow') && !has('running', 'boolean') && !has('open', 'boolean'))
    bad('flow part needs a boolean prop "running" or "open"');
  for (const t of tags) {
    if (t[1] === 'level' && !/\sstroke="none"/.test(t[0]))
      bad('level must be fill-only (stroke="none"): it is scaled with scaleY');
    if (
      t[1] === 'lamp' &&
      !(
        /\sstroke="none"/.test(t[0]) &&
        /fill: currentColor/.test(t[0]) &&
        /[\s"]color: var\(--(hmi-|sym-state, var\(--hmi-normal\)\))/.test(t[0]) &&
        /fill-opacity: calc\([^"]*var\(--sym-/.test(t[0])
      )
    )
      bad(
        'lamp must be fill-only, take its colour from a token (color: var(--hmi-…) or the state colour; fill: currentColor: the glow follows currentColor) and its fill-opacity from a number prop',
      );
    if (
      t[1] === 'needle' &&
      !(/transform-origin: [\d.]+px [\d.]+px/.test(t[0]) && /[\s"]rotate: calc\([^"]*var\(--sym-/.test(t[0]))
    )
      bad('needle must declare its pivot (transform-origin: <x>px <y>px) and rotate: calc(… var(--sym-<prop>) …)');
    if (t[1] === 'slide' && !/[\s"]translate: [^"]*calc\([^"]*var\(--sym-[^"]*px\)/.test(t[0]))
      bad('slide must declare its travel: translate: <x> <y> with calc(var(--sym-<prop>) * <n>px)');
    if (t[1] === 'flow') {
      const d = t[0].match(/stroke-dasharray="([^"]+)"/)?.[1];
      const period = d?.split(/[ ,]+/).reduce((a, n) => a + Number(n), 0);
      if (!period || 16 % period) bad(`flow dash period ${period} does not divide 16`);
    }
  }
  return out;
}

const CORE_IDS = [
  'alarm',
  'arrow',
  'button',
  'circle',
  'compressor',
  'conveyor',
  'cylinder',
  'fan',
  'flow-meter',
  'heat-exchanger',
  'isa-bubble',
  'led',
  'line',
  'mini-gauge',
  'mode-indicator',
  'motor',
  'pump',
  'rectangle',
  'selector',
  'sensor',
  'setpoint',
  'silo',
  'stack-light',
  'tank',
  'value-tag',
  'valve',
  'valve-manual',
  'valve-onoff',
  'vertical-bar',
];
const coreIds = () =>
  fs
    .readdirSync(CORE)
    .filter((f) => f.endsWith('.svg'))
    .map((f) => f.slice(0, -4))
    .sort();

test('core symbols: the 29 of #113, every one conforming to the format and the style rules', () => {
  assert.deepEqual(coreIds(), CORE_IDS);
  for (const id of CORE_IDS) assert.deepEqual(problems(id, read(id, 'svg'), read(id, 'json')), []);
  // the props the #112 viewer, the example and the docs rely on
  const names = (id) => JSON.parse(read(id, 'json')).props.map((p) => p.name);
  assert.deepEqual(names('tank'), ['level', 'value', 'fault']);
  assert.deepEqual(names('pump'), ['running', 'fault']);
  assert.deepEqual(names('valve'), ['open', 'level', 'fault']);
  assert.deepEqual(names('stack-light'), ['red', 'amber', 'green']);
});

test('equipment (T2): each new symbol animates with the parts and props the viewer supports', () => {
  // [parts it must have, props it must declare, in manifest order]
  const spec = {
    silo: [
      ['level', 'value'],
      ['level', 'value', 'fault'],
    ],
    'valve-manual': [['flow'], ['open', 'fault']],
    'valve-onoff': [
      ['flow', 'level'],
      ['open', 'level', 'fault'],
    ],
    compressor: [['rotor'], ['running', 'fault']],
    conveyor: [
      ['rotor', 'flow'],
      ['running', 'fault'],
    ],
    cylinder: [
      ['slide', 'fill'],
      ['level', 'fault'],
    ],
  };
  for (const [id, [parts, props]] of Object.entries(spec)) {
    const svg = read(id, 'svg');
    for (const p of parts) assert.match(svg, new RegExp(`data-part="${p}"`), `${id}: ${p}`);
    assert.deepEqual(
      JSON.parse(read(id, 'json')).props.map((p) => p.name),
      props,
      id,
    );
  }
});

test('instruments and states (T3): each new symbol has the parts and props the viewer supports', () => {
  const spec = {
    sensor: [['value'], ['value']],
    'flow-meter': [
      ['flow', 'value'],
      ['running', 'value', 'fault'],
    ],
    led: [['lamp'], ['on']],
    'mode-indicator': [
      ['lamp', 'value'],
      ['auto', 'manual', 'off', 'value'],
    ],
    alarm: [['lamp'], ['active']],
  };
  for (const [id, [parts, props]] of Object.entries(spec)) {
    const svg = read(id, 'svg');
    for (const p of parts) assert.match(svg, new RegExp(`data-part="${p}"`), `${id}: ${p}`);
    assert.deepEqual(
      JSON.parse(read(id, 'json')).props.map((p) => p.name),
      props,
      id,
    );
    assert.equal(sanitizeSvg(svg), svg.trim(), `${id}: the sanitiser keeps every part`);
  }
  // each lamp is lit by its own number prop: the mode indicator has three, the others one
  const lamps = (id) => [...read(id, 'svg').matchAll(/<\w+ data-part="lamp"[^>]*>/g)].map((m) => m[0]);
  for (const [id, props] of Object.entries({
    led: ['on'],
    alarm: ['active'],
    'mode-indicator': ['auto', 'manual', 'off'],
  })) {
    const l = lamps(id);
    assert.equal(l.length, props.length, id);
    for (const [i, prop] of props.entries())
      assert.match(l[i], new RegExp(`var\\(--sym-${prop}, 0\\)`), `${id}: ${prop}`);
  }
  // a single LED takes the state colour (a rule can turn it red); the annunciator is always an alarm colour
  assert.match(lamps('led')[0], /color: var\(--sym-state, var\(--hmi-normal\)\)/);
  assert.match(lamps('alarm')[0], /color: var\(--hmi-alarm-1\)/);
});

test('shapes, values and commands (T4): each new symbol has the parts, props, category and ports the viewer supports', () => {
  // [category, parts it must have, props it must declare in manifest order, port ids]
  const spec = {
    rectangle: ['shapes', ['body', 'fill'], [], ['n', 'e', 's', 'w']],
    circle: ['shapes', ['body', 'fill'], [], ['n', 'e', 's', 'w']],
    line: ['shapes', ['body'], [], ['a', 'b']],
    arrow: ['shapes', ['body', 'fill'], [], ['in', 'out']],
    'value-tag': ['values', ['value'], ['value'], []],
    'vertical-bar': ['values', ['level', 'value'], ['level', 'value'], []],
    'mini-gauge': ['values', ['needle', 'value'], ['level', 'value'], []],
    button: ['commands', ['lamp', 'value'], ['on', 'value'], []],
    selector: ['commands', ['lamp', 'needle'], ['pos1', 'pos2', 'pos3'], []],
    setpoint: ['commands', ['value'], ['value'], []],
  };
  for (const [id, [category, parts, props, ports]] of Object.entries(spec)) {
    const svg = read(id, 'svg');
    const m = JSON.parse(read(id, 'json'));
    for (const p of parts) assert.match(svg, new RegExp(`data-part="${p}"`), `${id}: ${p}`);
    assert.equal(m.category, category, id);
    assert.deepEqual(
      m.props.map((p) => p.name),
      props,
      id,
    );
    assert.deepEqual(
      m.ports.map((p) => p.id),
      ports,
      id,
    );
    assert.equal(sanitizeSvg(svg), svg.trim(), `${id}: the sanitiser keeps every part`);
  }
  // one value part per symbol (the same text goes in every value node), and a lamp per position of the selector
  for (const id of ['value-tag', 'vertical-bar', 'mini-gauge', 'button', 'setpoint'])
    assert.equal(read(id, 'svg').match(/data-part="value"/g).length, 1, id);
  const pos = [...read('selector', 'svg').matchAll(/<\w+ data-part="lamp"[^>]*>/g)].map((m) => m[0]);
  assert.equal(pos.length, 3);
  for (const [i, prop] of ['pos1', 'pos2', 'pos3'].entries())
    assert.match(pos[i], new RegExp(`var\\(--sym-${prop}, 0\\)`), prop);
});

test('T4b (S1, S5): needle and slide parts, shapes that stretch, and the docs that name them', () => {
  const part = (id, name) => read(id, 'svg').match(new RegExp(`<g data-part="${name}"[^>]*>`))[0];
  // the gauge needle sweeps ±75° about its hub, so it never hides in the base line, the selector knob points at the lit position
  assert.match(
    part('mini-gauge', 'needle'),
    /transform-origin: 40px 50px; rotate: calc\(var\(--sym-level, 0\) \* 150deg - 75deg\)/,
  );
  assert.match(part('selector', 'needle'), /rotate: calc\(\(var\(--sym-pos3, 0\) - var\(--sym-pos1, 0\)\) \* 45deg\)/);
  assert.doesNotMatch(read('mini-gauge', 'svg'), /data-part="level"/, 'the bowl is replaced by the needle');
  // the cylinder piston and rod stroke together: one slide, a vertical travel by the level
  assert.equal(read('cylinder', 'svg').match(/data-part="slide"/g).length, 1);
  assert.match(part('cylinder', 'slide'), /translate: 0 calc\(var\(--sym-level, 0\) \* -\d+px\)/);
  assert.doesNotMatch(read('cylinder', 'svg'), /data-part="level"/);
  // shapes: the root asks for the stretch, the others do not
  for (const id of CORE_IDS) {
    const root = read(id, 'svg').match(/^<svg [^>]*>/)[0];
    const shape = JSON.parse(read(id, 'json')).category === 'shapes';
    assert.equal(root.includes('preserveAspectRatio="none"'), shape, id);
  }
  for (const f of [path.join(CORE, '..', 'README.md'), path.join(__dirname, '..', 'DESIGN.md')]) {
    const doc = fs.readFileSync(f, 'utf8');
    assert.match(doc, /`needle`/, f);
    assert.match(doc, /`slide`/, f);
  }
  // the rules refuse a needle without a pivot, a slide without a travel, a shape that letterboxes and a non-shape that stretches
  const [gauge, gj] = [read('mini-gauge', 'svg'), read('mini-gauge', 'json')];
  assert.deepEqual(problems('mini-gauge', gauge, gj), []);
  assert.match(problems('mini-gauge', gauge.replace('transform-origin: 40px 50px; ', ''), gj).join(), /needle must/);
  assert.match(
    problems(
      'mini-gauge',
      gauge.replace(/rotate: calc\(var\(--sym-level, 0\)/, 'rotate: calc(var(--sym-x, 0)'),
      gj,
    ).join(),
    /unknown variable|needle must/,
  );
  const [cyl, cj] = [read('cylinder', 'svg'), read('cylinder', 'json')];
  assert.deepEqual(problems('cylinder', cyl, cj), []);
  assert.match(problems('cylinder', cyl.replace(/translate: [^;"]*/, ''), cj).join(), /slide must/);
  const [rect, rj] = [read('rectangle', 'svg'), read('rectangle', 'json')];
  assert.deepEqual(problems('rectangle', rect, rj), []);
  assert.match(
    problems('rectangle', rect.replace(' preserveAspectRatio="none"', ''), rj).join(),
    /needs preserveAspectRatio/,
  );
  assert.match(
    problems('mini-gauge', gauge.replace('<svg ', '<svg preserveAspectRatio="none" '), gj).join(),
    /only shapes stretch/,
  );
});

test('T3 follow-ups: the manual lamp is a priority-4 colour, and the README allows the single-LED state colour', () => {
  assert.match(read('mode-indicator', 'svg'), /color: var\(--hmi-alarm-4\)[^>]*var\(--sym-manual, 0\)/);
  assert.doesNotMatch(read('mode-indicator', 'svg'), /--hmi-alarm-3/);
  assert.match(
    fs.readFileSync(path.join(CORE, '..', 'README.md'), 'utf8'),
    /single lamp \(LED\)[\s\S]{0,40}color: var\(--sym-state, var\(--hmi-normal\)\)/,
  );
});

test("lamp (S9): the stack light's three lamps are lamp parts, lit by their number prop, and the sanitiser keeps the part", () => {
  const svg = read('stack-light', 'svg');
  const lamps = [...svg.matchAll(/<rect data-part="lamp"[^>]*>/g)].map((m) => m[0]);
  assert.equal(lamps.length, 3);
  for (const [i, prop] of ['red', 'amber', 'green'].entries()) {
    assert.match(lamps[i], new RegExp(`fill-opacity: calc\\(0?\\.14 \\+ 0?\\.86 \\* var\\(--sym-${prop}, 0\\)\\)`));
    assert.match(lamps[i], /color: var\(--hmi-(alarm-1|alarm-2|normal)\); fill: currentColor/);
  }
  assert.doesNotMatch(svg, /data-part="fill"[^>]*fill-opacity: calc\(0?\.14/, 'no lamp is left as a fill part');
  assert.equal(sanitizeSvg(svg), svg.trim());
  assert.match(
    sanitizeSvg('<svg viewBox="0 0 1 1"><rect data-part="lamp" width="1" height="1"></rect></svg>'),
    /data-part="lamp"/,
  );
});

test('the lamp rule: a lamp that is not fill-only or does not take a token colour is refused', () => {
  const svg = read('stack-light', 'svg');
  const json = read('stack-light', 'json');
  const lamp = svg.match(/<rect data-part="lamp"[^>]*>/)[0];
  assert.deepEqual(problems('stack-light', svg, json), []);
  assert.match(
    problems('stack-light', svg.replace(lamp, lamp.replace(' stroke="none"', '')), json).join(),
    /lamp must be/,
  );
  assert.match(
    problems('stack-light', svg.replace(lamp, lamp.replace('color: var(--hmi-alarm-1); ', '')), json).join(),
    /lamp must be/,
  );
});

test('pump (S9): 8-wide nozzles centred on their ports, each with a 16-unit flange, like the tank', () => {
  const m = JSON.parse(read('pump', 'json'));
  const svg = read('pump', 'svg');
  const at = (id) => m.ports.find((p) => p.id === id);
  const [inlet, outlet] = [at('in'), at('out')];
  // the inlet runs along the process axis y = 50 and the outlet leaves upwards at x = port.x × 80
  assert.deepEqual([inlet.x, Math.round(inlet.y * 90)], [0, 50]);
  const ox = outlet.x * 80;
  assert.equal(ox, 66);
  for (const d of ['M0 46H', 'M0 54H', 'M3 42V58']) assert.ok(svg.includes(d), `inlet: ${d}`);
  for (const d of [`M${ox + 4} 50V6`, `M${ox - 4} `, `M${ox - 8} 5H${ox + 8}`])
    assert.ok(svg.includes(d), `outlet: ${d}`);
  assert.doesNotMatch(svg, /M0 42H|M0 58H|M48 5H76/, 'the old 16-wide nozzles are gone');
});

test('the symbol checks refuse non-conforming symbols', () => {
  const tank = read('tank', 'svg');
  const json = read('tank', 'json');
  const rejects = (svg, re, j = json) => assert.match(problems('tank', svg, j).join('\n'), re);
  assert.deepEqual(problems('tank', tank, json), []);
  rejects(tank.replace('stroke-width="2"', 'stroke-width="1.5"'), /root needs stroke-width="2"|stroke-width 1\.5/);
  rejects(tank.replace('<g data-part="body"', '<g data-part="bodi"'), /vocabulary/);
  rejects(tank.replace('</svg>', '<path stroke="#f00" d="M0 0"></path></svg>'), /hex/);
  rejects(tank.replace('</svg>', '<style>a{}</style></svg>'), /forbidden/);
  rejects(tank.replace('</svg>', '<linearGradient></linearGradient></svg>'), /forbidden/);
  rejects(tank.replace('</svg>', '<animate attributeName="x"></animate></svg>'), /forbidden/);
  rejects(tank.replace('</svg>', '<path id="a" d="M0 0"></path></svg>'), /ids collide/);
  rejects(tank.replace('var(--sym-state', 'var(--sym-nope'), /unknown variable/);
  rejects(tank.replace('stroke="currentColor"', 'stroke="gray"'), /root needs stroke|paint attribute/);
  rejects(tank.replace('<svg ', '<svg stroke-linejoin="round" '), /linecap\/linejoin/);
  rejects(tank.replace(/(<g data-part="level"[^>]*?) stroke="none"/, '$1'), /fill-only/);
  rejects(tank.replace('viewBox="0 0 80 120"', 'viewBox="0 0 80 100"'), /viewBox/);
  rejects(tank.replace('</svg>', `<text>${'x'.repeat(4096)}</text></svg>`), /limit 4096/);
  rejects(tank.replace('</svg>', '<path onclick="x()" d="M0 0"></path></svg>'), /sanitiser/);
  rejects(tank, /level part needs a number prop/, json.replace('"level"', '"depth"'));
  rejects(tank, /manifest/, json.replace('"equipment"', '"misc"'));
  const flow = read('valve', 'svg');
  assert.match(problems('valve', flow.replace('6 10', '5 10'), read('valve', 'json')).join(), /does not divide 16/);
});

test('validateManifest: the format of §1, and why a manifest is refused', () => {
  const ok = JSON.parse(read('tank', 'json'));
  assert.deepEqual(validateManifest(ok, 'tank'), ok);
  assert.deepEqual(validateManifest({ ...ok, extra: 1 }, 'tank'), ok, 'unknown keys are dropped');
  const bad = (patch, re, name = 'tank') => assert.throws(() => validateManifest({ ...ok, ...patch }, name), re);
  assert.throws(() => validateManifest(null, 'tank'), /manifest/);
  bad({}, /id/, 'pump');
  bad({ id: 'Tank' }, /id/, 'Tank');
  bad({ label: '' }, /label/);
  bad({ category: 'misc' }, /category/);
  bad({ tags: 'a' }, /tags/);
  bad({ tags: [1] }, /tags/);
  bad({ size: [0, 10] }, /size/);
  bad({ size: [10] }, /size/);
  bad({ ports: [{ id: 'in', x: 2, y: 0, dir: 'n' }] }, /port/);
  bad({ ports: [{ id: 'in', x: 0, y: 0, dir: 'up' }] }, /port/);
  bad(
    {
      ports: [
        { id: 'in', x: 0, y: 0, dir: 'n' },
        { id: 'in', x: 1, y: 1, dir: 's' },
      ],
    },
    /port/,
  );
  bad({ props: [{ name: 'a', type: 'color' }] }, /prop/);
  bad(
    {
      props: [
        { name: 'a', type: 'text' },
        { name: 'a', type: 'text' },
      ],
    },
    /prop/,
  );
});

// ------------------------------------------------------------------ the runtime
const warnings = [];
let server, base, tmp, hub, defineSymbolPack;

const SVG = (inner = '<path data-part="body" d="M0 0H10"></path>') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${inner}</svg>`;
const manifest = (id, extra = {}) => ({
  id,
  label: id,
  category: 'equipment',
  tags: [],
  size: [10, 10],
  ports: [],
  props: [],
  ...extra,
});

function put(dir, name, svg, json) {
  if (svg !== null) fs.writeFileSync(path.join(dir, `${name}.svg`), svg);
  if (json !== null)
    fs.writeFileSync(path.join(dir, `${name}.json`), typeof json === 'string' ? json : JSON.stringify(json));
}

const get = (p) =>
  fetch(base + p).then(async (r) => ({
    status: r.status,
    type: r.headers.get('content-type'),
    body: await r.text(),
    headers: r.headers,
  }));

before(async () => {
  const app = express();
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const RED = {
    settings: { httpNodeRoot: '/' },
    server,
    httpNode: app,
    httpAdmin: { get() {}, post() {} },
    auth: { needsPermission: () => (_req, _res, next) => next() },
    log: { warn: (m) => warnings.push(String(m)) },
    nodes: { registerType() {} },
  };
  const api = require('../nodes/lib/api')(RED);
  defineSymbolPack = api.defineSymbolPack;
  const t = require('../nodes/lib/hub')(RED);
  hub = t.hub;
  hub.symbolsCore = CORE; // the build copy (dist/symbols/core) may not exist when the tests run
  hub.addApp({ id: 'b1', status() {} }, { title: 'T', path: 'tessera' }, ''); // a dashboard owns the path (#186)
  t.mountStatic('tessera');
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-symbols-'));
});

after(async () => {
  await new Promise((r) => server.close(r));
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('defineSymbolPack is in the public API and refuses bad ids, core and a missing folder', () => {
  assert.equal(typeof defineSymbolPack, 'function');
  const dir = fs.mkdtempSync(path.join(tmp, 'ids-'));
  for (const id of ['core', 'Acme', '1acme', 'ac_me', '', 'a/b', undefined, 5]) {
    assert.throws(() => defineSymbolPack(id, { dir }), /symbol pack/, String(id));
  }
  assert.throws(() => defineSymbolPack('acme', {}), /dir/);
  assert.throws(() => defineSymbolPack('acme', { dir: path.join(tmp, 'nope') }), /dir/);
  assert.equal(hub.symbolPacks.size, 0, 'nothing was registered');
});

test('defineSymbolPack: invalid manifests and unsanitisable SVGs are skipped with a warning, the rest served sanitised', async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'pack-'));
  put(dir, 'good', SVG(), manifest('good', { label: 'Good one', props: [{ name: 'on', type: 'boolean' }] }));
  const dirty = SVG('<script>alert(1)</script><path data-part="body" onclick="x()" d="M0 0H10"></path>');
  put(dir, 'dirty', dirty, manifest('dirty'));
  put(dir, 'badjson', SVG(), '{ not json');
  put(dir, 'badmanifest', SVG(), manifest('badmanifest', { category: 'nope' }));
  put(dir, 'wrongid', SVG(), manifest('other'));
  put(dir, 'nosvg', null, manifest('nosvg'));
  put(dir, 'nojson', SVG(), null);
  put(dir, 'broken', '<svg><g></svg>', manifest('broken'));
  put(dir, 'doctype', '<!DOCTYPE svg [<!ENTITY a "b">]>' + SVG(), manifest('doctype'));
  put(dir, 'notsvg', '<html></html>', manifest('notsvg'));
  put(dir, 'noviewbox', '<svg xmlns="http://www.w3.org/2000/svg"></svg>', manifest('noviewbox'));
  put(dir, 'huge', SVG(`<text>${'x'.repeat(5000)}</text>`), manifest('huge'));
  put(dir, 'Bad_Name', SVG(), manifest('Bad_Name'));

  warnings.length = 0;
  defineSymbolPack('acme', { dir });
  for (const n of [
    'badjson',
    'badmanifest',
    'wrongid',
    'nosvg',
    'nojson',
    'broken',
    'doctype',
    'notsvg',
    'noviewbox',
    'huge',
    'Bad_Name',
  ]) {
    assert.ok(
      warnings.some((w) => w.includes('[tessera]') && w.includes(`acme/${n}`)),
      `warning for ${n}: ${warnings.join(' | ')}`,
    );
  }
  assert.ok(!warnings.some((w) => /acme\/(good|dirty)\b/.test(w)), 'good and sanitisable ones are silent');

  const svg = await get('/tessera/symbols/acme/good.svg');
  assert.equal(svg.status, 200);
  assert.match(svg.type, /^image\/svg\+xml/);
  assert.equal(svg.body, sanitizeSvg(SVG()));
  assert.equal(svg.headers.get('x-content-type-options'), 'nosniff');
  assert.match(svg.headers.get('content-security-policy'), /script-src 'none'/);
  const manifestRes = await get('/tessera/symbols/acme/good.json');
  assert.equal(manifestRes.status, 200);
  assert.match(manifestRes.type, /^application\/json/);
  assert.equal(JSON.parse(manifestRes.body).label, 'Good one');

  const sanitised = (await get('/tessera/symbols/acme/dirty.svg')).body;
  assert.equal(sanitised, sanitizeSvg(dirty));
  assert.doesNotMatch(sanitised, /script|onclick/);

  // served from memory: editing the file after registration changes nothing
  put(dir, 'good', '<svg onload="x()"><script>1</script></svg>', null);
  assert.equal((await get('/tessera/symbols/acme/good.svg')).body, sanitizeSvg(SVG()));

  for (const p of [
    'badjson.svg',
    'broken.svg',
    'huge.svg',
    'nosvg.json',
    'Bad_Name.svg',
    'nope.svg',
    'good.txt',
    '..%2fgood.svg',
  ]) {
    assert.equal((await get(`/tessera/symbols/acme/${p}`)).status, 404, p);
  }
  assert.equal((await get('/tessera/symbols/other/good.svg')).status, 404);
});

test('symbols/index.json lists the core symbols and the registered packs with qualified ids', async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'index-'));
  put(dir, 'gauge', SVG(), manifest('gauge', { category: 'instruments', size: [20, 20] }));
  defineSymbolPack('plant-x', { dir });
  const res = await get('/tessera/symbols/index.json');
  assert.equal(res.status, 200);
  assert.match(res.type, /^application\/json/);
  const ids = JSON.parse(res.body).symbols.map((s) => s.id);
  assert.deepEqual(
    ids.filter((i) => i.startsWith('core/')).sort(),
    CORE_IDS.map((i) => `core/${i}`),
  );
  assert.ok(ids.includes('plant-x/gauge') && ids.includes('acme/good'));
  assert.deepEqual(
    ids.filter((i) => i.startsWith('acme/')).sort(),
    ['acme/dirty', 'acme/good'],
    'skipped ones are not listed',
  );
  const tank = JSON.parse(res.body).symbols.find((s) => s.id === 'core/tank');
  assert.deepEqual(tank, { ...JSON.parse(read('tank', 'json')), id: 'core/tank' });
});
