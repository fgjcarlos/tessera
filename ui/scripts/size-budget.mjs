// Bundle size budget (issues #51, #55): what a dashboard viewer downloads.
//
//   node ui/scripts/size-budget.mjs        (after `npm run build`)
//
// Fails when the entry JS + CSS that dist/index.html loads goes over the
// budget, when a widget (JS + CSS) goes over the per-widget budget, or when
// the builder, uPlot or a widget is loaded up front again: they must stay
// on demand (edit mode, pages with charts, pages that use the widget, HLS
// cameras in browsers without native HLS).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist');
const BUDGET_KB = 45; // entry JS + CSS, gzipped: fixed, whatever the number of widgets
const WIDGET_KB = 8; // each widget component, JS + CSS, gzipped
const WIDGETS = fs
  .readdirSync(path.join(DIST, '..', 'ui', 'src', 'widgets'))
  .filter((f) => /^[A-Z]\w*\.svelte$/.test(f) && f !== 'Widget.svelte')
  .map((f) => f.replace('.svelte', ''));
// must never be in index.html (script, stylesheet or modulepreload)
const LAZY = [
  /^builder-/,
  /^Notifications-/,
  /^synoptic-editor-/,
  /^preview-/,
  /^Replay-/,
  /^uPlot/,
  /^hls/,
  ...WIDGETS.map((n) => new RegExp(`^${n}-`)),
];

const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
const refs = [...html.matchAll(/(?:src|href)="\.\/assets\/([^"]+)"/g)].map((m) => m[1]);
const gz = (f) => zlib.gzipSync(fs.readFileSync(path.join(DIST, 'assets', f)), { level: 9 }).length;
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

const entry = refs.filter((f) => /\.(js|css)$/.test(f));
const total = entry.reduce((n, f) => n + gz(f), 0);
const lazyChunks = fs.readdirSync(path.join(DIST, 'assets')).filter((f) => /\.(js|css)$/.test(f) && !entry.includes(f));

console.log('Up front (index.html):');
for (const f of entry) console.log(`  ${kb(gz(f)).padStart(9)}  ${f}`);
console.log(`  ${kb(total).padStart(9)}  total (budget ${BUDGET_KB} KB)`);
console.log('On demand:');
for (const f of lazyChunks) console.log(`  ${kb(gz(f)).padStart(9)}  ${f}`);

console.log(`Per widget (budget ${WIDGET_KB} KB):`);
const errors = [];
for (const n of WIDGETS) {
  const size = lazyChunks.filter((f) => f.startsWith(`${n}-`)).reduce((t, f) => t + gz(f), 0);
  console.log(`  ${kb(size).padStart(9)}  ${n}`);
  if (size > WIDGET_KB * 1024) errors.push(`widget ${n} is ${kb(size)} gzipped, over the ${WIDGET_KB} KB budget`);
}

// Svelte templates (#68): the standalone compiler and runtime in dist/svelte/,
// fetched only by pages with a Svelte template.
console.log('Svelte templates (dist/svelte/, on demand):');
for (const f of ['runtime.js', 'compiler.js']) {
  const file = path.join(DIST, 'svelte', f);
  if (!fs.existsSync(file)) {
    errors.push(`dist/svelte/${f} is missing: run the build (ui/scripts/build-svelte.mjs)`);
    continue;
  }
  console.log(`  ${kb(zlib.gzipSync(fs.readFileSync(file), { level: 9 }).length).padStart(9)}  ${f}`);
}
if (html.includes('svelte/runtime.js') || html.includes('svelte/compiler.js'))
  errors.push('the Svelte template runtime is loaded up front; it must stay on demand');

if (total > BUDGET_KB * 1024) errors.push(`entry is ${kb(total)} gzipped, over the ${BUDGET_KB} KB budget`);
for (const f of refs) if (LAZY.some((re) => re.test(f))) errors.push(`${f} is loaded up front; it must stay on demand`);
for (const re of LAZY) if (!lazyChunks.some((f) => re.test(f))) errors.push(`no on-demand chunk matches ${re}`);
if (errors.length) {
  for (const e of errors) console.error(`size-budget: ${e}`);
  process.exit(1);
}
