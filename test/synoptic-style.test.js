'use strict';
// Synoptic style (T2 of odd/tasks/synoptic-style.md, S1 S2): the default theme is Tessera (the `classic` id: process items
// in the accent, machinery in --series-2, state on the Rail), ISA-101 stays a choice, and the colour CSS lives in tokens.css
// (shared by the viewer and the editor canvas) with aliases of existing tokens only. Run with `npm test`.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { cleanDiagram } = require('../nodes/lib/synoptic');
const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'ui', 'src', 'tokens.css'), 'utf8');
const lib = () => import('../ui/src/lib/synoptic.js');
const core = path.join(root, 'ui', 'symbols', 'core');
const manifests = fs
  .readdirSync(core)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(core, f), 'utf8')));

test('theme: the default is classic (Tessera), isa101 is kept as stored, an unknown id is rejected', () => {
  const theme = (canvas) => cleanDiagram({ v: 1, canvas, items: [] }).diagram?.canvas.theme;
  assert.equal(theme({ w: 400, h: 300 }), 'classic');
  assert.equal(cleanDiagram(undefined).diagram.canvas.theme, 'classic');
  assert.equal(theme({ w: 400, h: 300, theme: 'classic' }), 'classic');
  assert.equal(theme({ w: 400, h: 300, theme: 'isa101' }), 'isa101', 'stored flows keep their theme');
  assert.match(cleanDiagram({ v: 1, canvas: { theme: 'neon' }, items: [] }).error, /canvas\.theme/);
});

test('catalog: the sample diagram (previews, docs) is the Tessera look', async () => {
  const { SAMPLE_DIAGRAM } = await import('../ui/src/lib/catalog.js');
  assert.equal(SAMPLE_DIAGRAM.canvas.theme, 'classic');
});

test('kindOf: machinery and shapes by symbol name; every `rotating` and every `shapes` symbol of the library is covered', async () => {
  const { kindOf } = await lib();
  for (const m of manifests) {
    const want = m.tags.includes('rotating') ? 'machine' : m.category === 'shapes' ? 'shape' : 'process';
    assert.equal(kindOf(`core/${m.id}`), want, m.id);
  }
  assert.equal(kindOf('acme/pump'), 'machine', 'by name, any pack');
  assert.equal(kindOf('core/tank'), 'process');
  assert.equal(kindOf(undefined), undefined, 'text, value and command items have no symbol');
});

test('evalItem: a pipe whose flow is bound and not on is off (stopped); unbound or without data it is not', async () => {
  const { evalItem } = await lib();
  const pipe = { id: 'p', type: 'pipe', pts: [], bind: { flow: { tag: 'F' } } };
  const off = (tags, item = pipe) => evalItem(item, tags).off;
  assert.equal(off({ F: { v: false } }), true);
  assert.equal(off({ F: { v: 0 } }), true, 'a number at zero');
  assert.equal(off({ F: { v: true } }), false);
  assert.equal(off({ F: { v: 40 } }), false);
  assert.equal(off({}), false, 'no data is not "stopped"');
  assert.equal(off({}, { ...pipe, bind: undefined }), false, 'an unbound pipe says nothing');
  assert.equal(off({ F: { v: false } }, { ...pipe, type: 'symbol' }), false, 'only pipes: symbols keep their rule');
});

test('tokens: --sy-medium and --sy-machine are aliases (accent, series-2), amber accent falls back to series-5, no colour value', () => {
  const rule = (sel) => css.match(new RegExp(`${sel.replace(/[[\]'.]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
  const root = rule("[data-hmi='classic']");
  assert.match(root, /--sy-medium:\s*var\(--accent\)/);
  assert.match(root, /--sy-machine:\s*var\(--series-2\)/);
  assert.match(rule("[data-accent='amber'] [data-hmi='classic']"), /--sy-medium:\s*var\(--series-5\)/);
  const mine = css.slice(
    css.indexOf('/* Synoptic, canvas.theme classic'),
    css.indexOf('/* Equipment card and faceplate'),
  );
  assert.ok(mine.includes('--sy-medium') && mine.length > 300);
  assert.ok(!/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i.test(mine.replace(/\/\*[\s\S]*?\*\//g, '')), 'tokens only');
  // the old "traditional colours" mapping is gone: alarms keep the ISA-101 priority colours in both looks
  assert.ok(!/--hmi-alarm-\d:\s*var\(--(alarm|warn|accent|muted)\)/.test(mine));
});

test('viewer and editor canvas share one look: both mark machinery, both take the theme id from canvas.theme', () => {
  for (const f of ['ui/src/widgets/Synoptic.svelte', 'ui/src/builder/synoptic/Canvas.svelte']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.match(src, /data-hmi=\{cv\.theme === 'isa101' \? 'isa101' : 'classic'\}/, f);
    assert.match(src, /data-k=\{kindOf\(/, f);
    assert.match(src, /sy-item/, f);
  }
});

test('catalog.json: the synoptic names the diagram theme options and the default (agents write canvas.theme)', async () => {
  const { buildCatalog } = await import('../ui/scripts/build-catalog.mjs');
  const w = (await buildCatalog()).widgets.find((x) => x.type === 'synoptic');
  assert.match(w.messages.input, /canvas\.theme.*"classic".*Tessera.*default.*"isa101"/s);
});

// ------------------------------------------------------------------ the fault drawing (both themes)

test('signature: a symbol in fault gets the `fault` rail, after an alarm priority and before interlocked, manual, stale and no data', async () => {
  const { evalItem, signature } = await lib();
  const sig = (bind, t) => signature(evalItem({ id: 'p', type: 'symbol', bind }, t));
  const tag = (name) => ({ tag: name });
  const alarm = { alarm: { tag: 'A', rules: [{ op: 'ge', v: 1, set: { color: 'alarm-2' } }] } };
  const q = (v, q) => ({ v, q });
  assert.equal(sig({ fault: tag('F') }, { F: q(true) }), 'fault');
  assert.equal(sig({ fault: tag('F') }, { F: q(false) }), undefined, 'bound but off: nothing');
  assert.equal(sig({ fault: tag('F') }, {}), 'bad', 'no data is not a fault');
  assert.equal(sig({ fault: tag('F'), ...alarm }, { F: q(true), A: q(1) }), 'alarm');
  assert.equal(
    sig({ fault: tag('F'), locked: tag('K'), manual: tag('M') }, { F: q(true), K: q(true), M: q(true) }),
    'fault',
  );
  assert.equal(sig({ fault: tag('F') }, { F: q(true, 'stale') }), 'fault', 'a stale fault is still flagged');
});

test('fault look: red contour and tint in both themes (tokens.css, no theme in the selector), and a stopped faulted item is not dimmed', () => {
  const rule = css.match(/\n\.sy-item\.is-fault\[data-k\]\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(rule, /--sym-state:\s*var\(--hmi-alarm-1\)/);
  assert.match(
    css,
    /\n\.sy-item\.is-fault:not\(\.is-stale\)\[data-k\] \[data-part='fill'\]\s*\{[^}]*fill-opacity:\s*0\.24 !important/,
  );
  const src = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  assert.match(src('ui/src/widgets/Synoptic.svelte'), /\.is-off:not\(\[data-pri\], \.is-fault\)/);
  assert.match(src('ui/src/builder/synoptic/Canvas.svelte'), /\.ed-live\.is-off:not\(\.is-fault\)/);
});

test('fault drawing: the rail chunk draws the octagon ✖ badge, a solid rail and the word Fault', () => {
  const src = fs.readFileSync(path.join(root, 'ui/src/widgets/SynopticSignature.svelte'), 'utf8');
  assert.match(src, /fault: 'Fault'/);
  assert.match(src, /kind === 'fault'/);
  assert.match(src, /class="bdg"/);
  assert.match(src, />\{t\('Fault'\)\}</);
});
