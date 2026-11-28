// Copies Lucide icons (ISC) as tiny standalone SVG files. Icons are fetched
// lazily at runtime, so shipping all of them costs nothing in the JS bundle.
// Usage: node scripts/copy-icons.mjs <outDir> [<outDir>...]
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const src = join(dirname(require.resolve('lucide-static/package.json')), 'icons');
const outs = process.argv.slice(2);
if (!outs.length) throw new Error('usage: copy-icons.mjs <outDir>...');

const names = readdirSync(src)
  .filter((f) => f.endsWith('.svg'))
  .map((f) => f.slice(0, -4))
  .sort();
for (const out of outs) {
  mkdirSync(out, { recursive: true });
  for (const n of names) {
    const svg = readFileSync(join(src, `${n}.svg`), 'utf8')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/\s*\n\s*/g, ' ')
      .replace(/ class="[^"]*"/, '')
      .replace(/\s+\/>/g, '/>')
      .replace(/>\s+</g, '><');
    writeFileSync(join(out, `${n}.svg`), svg);
  }
  writeFileSync(join(out, 'index.json'), JSON.stringify(names));
}
console.log(`copied ${names.length} icons to ${outs.join(', ')}`);
