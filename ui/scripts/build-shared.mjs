// One source for rules the runtime (CommonJS) and the Node-RED editor need as well as the dashboard (#149).
//
//   node ui/scripts/build-shared.mjs           write the generated files
//   node ui/scripts/build-shared.mjs --check   fail if they are stale (test/shared.test.js does the same)
//
// The ESM modules in ui/src/lib are the source. For each entry of SHARED this writes
//   - a CommonJS copy in nodes/lib/shared/ (committed: the runtime and `npm run dev:nr` need no build, and the
//     npm package ships it, `files` has `nodes`);
//   - when `editor` lists names, an inline copy between `// shared:<name>` markers in nodes/tessera.html (the
//     editor script can't require anything, and a static file keeps the Flow Library parser happy). The module
//     goes into an IIFE that exposes only those names, so nothing else lands in the editor's scope.
// `cjs: false` skips the CommonJS copy (a module only the editor and the tests use, #109).
// To share another module: add it to SHARED (and the markers to the editor file if the editor needs it).
// shortcut: handles `export const|let|function` and single-line `import { a, b } from './other.js'` between shared
// modules (not the editor copy); extend the transform when a module needs more.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EDITOR = 'nodes/tessera.html';
export const SHARED = [
  {
    name: 'rules',
    from: 'ui/src/lib/rules.js',
    editor: ['WIDGET_TYPE', 'REGIONS', 'NAV_STYLES', 'cleanNav', 'DEVICES', 'cleanHideOn', 'LIMITS', 'clamp', 'cellIn'],
  },
  { name: 'grid', from: 'ui/src/lib/grid.js', editor: ['cleanGridConfig'] },
  { name: 'versionRestore', from: 'ui/src/lib/version-restore.js', editor: ['planRestore'], cjs: false },
  { name: 'status', from: 'ui/src/lib/status.js' },
  { name: 'options', from: 'ui/src/lib/options.js' },
  { name: 'form', from: 'ui/src/lib/form.js' },
  { name: 'media-name', from: 'ui/src/lib/media-name.js' },
  { name: 'synoptic', from: 'ui/src/lib/synoptic-schema.js' },
  { name: 'equipmentKinds', from: 'ui/src/lib/equipment-kinds.js', editor: ['KINDS', 'SYMBOLS', 'resolve'] },
  { name: 'stat', from: 'ui/src/lib/stat.js' },
  { name: 'timeline', from: 'ui/src/lib/timeline.js' },
];

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
// shortcut: drops whole-line comments with a regex (no `//` or `/*` at the start of a template-string line), fine for plain modules
const bare = (s) =>
  s
    .replace(/^ *\/\*\*[\s\S]*?\*\/\n/gm, '')
    .replace(/^ *\/\/.*\n/gm, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
const indent = (s, pad) => s.replace(/^(?=.)/gm, pad);

function parse({ from }) {
  const src = read(from);
  const imports = [...src.matchAll(/^import (\{[^}]*\}) from '\.\/([\w-]+)\.js';\n/gm)];
  if ((src.match(/^import\s/gm) || []).length !== imports.length)
    throw new Error(`${from}: only single-line \`import { … } from './x.js'\` is supported by build-shared`);
  const requires = imports.map((m) => `const ${m[1]} = require('./${m[2]}');\n`).join('');
  const names = [...src.matchAll(/^export (?:const|let|function) (\w+)/gm)].map((m) => m[1]);
  const body = src
    .replace(/^import .*\n\n?/gm, '')
    .replace(/^export (?=const|let|function)/gm, '')
    .trim();
  return { names, requires, body };
}

/** { [repo path]: content } of every generated file; the editor file with its blocks replaced. */
export function generate() {
  const out = {};
  let html = read(EDITOR);
  for (const mod of SHARED) {
    const { names, requires, body } = parse(mod);
    if (mod.editor && requires) throw new Error(`${mod.from}: the editor copy can't have imports`);
    const exports = names.map((n) => `  ${n},\n`).join('');
    if (mod.cjs !== false)
      out[`nodes/lib/shared/${mod.name}.js`] =
        `'use strict';\n// Generated from ${mod.from} by ui/scripts/build-shared.mjs: do not edit.\n\n${requires ? requires + '\n' : ''}${body}\n\n` +
        `module.exports = {\n${exports}};\n`;
    if (!mod.editor) continue;
    const block = new RegExp(`( *)// shared:${mod.name}\\n[\\s\\S]*?\\1// /shared:${mod.name}\\n`);
    const at = html.match(block);
    if (!at) throw new Error(`${EDITOR}: missing the // shared:${mod.name} markers`);
    const pad = at[1];
    const want = mod.editor.join(', ');
    const inline =
      `${pad}// shared:${mod.name}\n${pad}// Generated from ${mod.from} by ui/scripts/build-shared.mjs: do not edit.\n` +
      `${pad}const { ${want} } = (() => {\n${indent(bare(body), pad + '  ')}\n${pad}  return { ${want} };\n${pad}})();\n` +
      `${pad}// /shared:${mod.name}\n`;
    html = html.replace(block, () => inline);
  }
  out[EDITOR] = html;
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const stale = [];
  for (const [file, content] of Object.entries(generate())) {
    const abs = path.join(ROOT, file);
    if (fs.existsSync(abs) && read(file) === content) continue;
    if (process.argv.includes('--check')) stale.push(file);
    else {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
    }
  }
  if (stale.length) {
    console.error(`Stale (run node ui/scripts/build-shared.mjs): ${stale.join(', ')}`);
    process.exit(1);
  }
}
