// Copies the installable-app icons (ui/pwa, rendered from docs/src/assets/logo.svg by render-pwa-icons.cjs) into
// <outDir>, after checking each PNG's IHDR size against the one the manifest declares (nodes/lib/manifest.js).
// Usage: node scripts/build-pwa-icons.mjs <outDir>
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'pwa');
const out = process.argv[2];
if (!out) throw new Error('usage: build-pwa-icons.mjs <outDir>');

const ICONS = { 'icon-192.png': 192, 'icon-512.png': 512, 'icon-maskable-192.png': 192, 'icon-maskable-512.png': 512 };
mkdirSync(out, { recursive: true });
for (const [file, size] of Object.entries(ICONS)) {
  const b = readFileSync(join(src, file));
  if (b.subarray(1, 4).toString() !== 'PNG') throw new Error(`${file}: not a PNG`);
  const [w, h] = [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (w !== size || h !== size) throw new Error(`${file}: is ${w}x${h}, the manifest declares ${size}x${size}`);
  copyFileSync(join(src, file), join(out, file));
}
console.log(`copied ${Object.keys(ICONS).length} pwa icons to ${out}`);
