// Copies the core synoptic symbols (ui/symbols/core: <id>.svg + <id>.json) next to the icons, so a dashboard
// downloads only the SVGs a diagram uses (#112). Usage: node scripts/copy-symbols.mjs <outDir>...
// Each <outDir> gets a core/ folder (e.g. public/symbols -> dist/symbols/core).
import { cpSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'symbols', 'core');
const outs = process.argv.slice(2);
if (!outs.length) throw new Error('usage: copy-symbols.mjs <outDir>...');

for (const out of outs) {
  mkdirSync(join(out, 'core'), { recursive: true });
  cpSync(src, join(out, 'core'), { recursive: true });
}
console.log(`copied ${readdirSync(src).length} symbol files to ${outs.join(', ')}`);
