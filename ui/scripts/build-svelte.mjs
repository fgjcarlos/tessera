// Builds the Svelte runtime and compiler that Svelte templates (#68) load on
// demand, as two standalone ES modules in <publicDir>/svelte/. They are built
// apart from the app on purpose: inside the app bundle, the full runtime would
// be merged into the core every dashboard downloads.
//   node scripts/build-svelte.mjs public
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';
import { compile, compileModule } from 'svelte/compiler';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src', 'svelte-template');
const out = path.resolve(process.argv[2] ?? 'public', 'svelte');

const sveltePlugin = {
  name: 'svelte',
  transform(code, id) {
    if (id.endsWith('.svelte')) return compile(code, { filename: id, generate: 'client', css: 'injected' }).js;
    if (/\.svelte\.js$/.test(id)) return compileModule(code, { filename: id, generate: 'client' }).js;
  },
};

fs.mkdirSync(out, { recursive: true });
for (const name of ['runtime', 'compiler']) {
  const file = path.join(SRC, name === 'runtime' ? 'runtime.js' : 'compiler.js');
  const bundle = await build({
    input: file,
    write: false,
    platform: 'browser',
    plugins: [sveltePlugin],
    logLevel: 'silent',
    output: { format: 'esm', minify: true },
  });
  fs.writeFileSync(path.join(out, `${name}.js`), bundle.output[0].code);
}
console.log(`svelte runtime and compiler → ${path.relative(process.cwd(), out)}/`);
