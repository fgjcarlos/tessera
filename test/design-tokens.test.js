'use strict';
// Design panel (#165): corner radius and density come from tokens in ui/src/tokens.css, so one :root override
// restyles the dashboard. Widgets must not hardcode corners; pills (999px), circles (50%) and inherit are shapes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const UI = path.join(__dirname, '..', 'ui', 'src');
const tokens = fs.readFileSync(path.join(UI, 'tokens.css'), 'utf8');
const widgets = fs
  .readdirSync(path.join(UI, 'widgets'))
  .filter((f) => f.endsWith('.svelte'))
  .map((f) => [f, fs.readFileSync(path.join(UI, 'widgets', f), 'utf8')]);

test('widgets have no literal px border-radius: they use the --r-* tokens', () => {
  const bad = [];
  for (const [file, src] of widgets) {
    for (const m of src.matchAll(/border-radius:\s*([^;}]+)/g)) {
      if (/\d(\.\d+)?px/.test(m[1].replace(/\b999px/g, ''))) bad.push(`${file}: border-radius: ${m[1].trim()}`);
    }
    // Tailwind named steps (rounded, rounded-lg, rounded-[3px]) are fixed rem/px: only rounded-full and rounded-(--token)
    for (const m of src.matchAll(/(?<![\w-])rounded(?:-(?!full\b|\(--)[\w[\].-]+)?(?![\w-])/g))
      bad.push(`${file}: ${m[0]}`);
  }
  assert.deepEqual(bad, []);
});

test('every --r-* / density token used by the dashboard is defined, and the defaults are neutral (Normal = today)', () => {
  const defined = new Set([...tokens.matchAll(/^\s*(--[\w-]+):/gm)].map((m) => m[1]));
  for (const k of ['--radius-k', '--pad-k', '--gap-k', '--ctl-k'])
    assert.match(tokens, new RegExp(`${k}:\\s*1;`), `${k} defaults to 1`);
  const used = new Set();
  const files = [
    ...fs.readdirSync(path.join(UI, 'widgets')).map((f) => path.join('widgets', f)),
    ...fs.readdirSync(path.join(UI, 'shell')).map((f) => path.join('shell', f)),
    'App.svelte',
    path.join('lib', 'MediaFrame.svelte'),
  ];
  for (const f of files) {
    if (!/\.svelte$/.test(f)) continue;
    const src = fs.readFileSync(path.join(UI, f), 'utf8');
    for (const m of src.matchAll(
      /var\((--(?:r-\d+|pad(?:-\w+)?|gap(?:-\w+)?|ctl-h))\)|\((--(?:r-\d+|pad(?:-\w+)?|gap(?:-\w+)?|ctl-h))\)/g,
    ))
      used.add(m[1] || m[2]);
  }
  assert.ok(used.size > 5, 'the dashboard uses the tokens');
  assert.deepEqual(
    [...used].filter((t) => !defined.has(t)),
    [],
  );
});

test('card (#385): the tile shadow token is never `none`, since .tile.eq lists it after its status stripe', async () => {
  // `none` inside a box-shadow list invalidates the whole declaration: the stripe and alarm ring would vanish
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../ui/src/equipment.css'), 'utf8');
  assert.match(css, /\.tile\.eq[^{]*\{[^}]*,\s*var\(--tile-shadow/);
  const { STYLE } = await import('../ui/src/lib/brand-edit.js');
  for (const [name, t] of Object.entries(STYLE.card)) assert.notEqual(t['--tile-shadow'], 'none', name);
});
