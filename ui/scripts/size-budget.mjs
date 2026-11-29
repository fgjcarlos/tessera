// Bundle size budget (issue #51): what a dashboard viewer downloads up front.
//
//   node ui/scripts/size-budget.mjs        (after `npm run build`)
//
// Fails when the entry JS + CSS that dist/index.html loads goes over the
// budget, or when the builder or uPlot chunks are loaded up front again
// (both must stay on-demand: edit mode / pages with charts).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist');
const BUDGET_KB = 65; // entry JS + CSS, gzipped
const LAZY = [/^builder-/, /^uPlot/]; // must never be in index.html (script, stylesheet or modulepreload)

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

const errors = [];
if (total > BUDGET_KB * 1024) errors.push(`entry is ${kb(total)} gzipped, over the ${BUDGET_KB} KB budget`);
for (const f of refs) if (LAZY.some((re) => re.test(f))) errors.push(`${f} is loaded up front; it must stay on demand`);
for (const re of LAZY) if (!lazyChunks.some((f) => re.test(f))) errors.push(`no on-demand chunk matches ${re}`);
if (errors.length) {
  for (const e of errors) console.error(`size-budget: ${e}`);
  process.exit(1);
}
