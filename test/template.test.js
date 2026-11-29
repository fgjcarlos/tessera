'use strict';
// Custom components (#67): the template text splits into markup, styles and
// script; script errors map back to template lines; the editor's default
// template is the builder's.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let lib;
test.before(async () => {
  lib = await import('../ui/src/lib/template.js');
});

test('parseTemplate: markup, every style and script block, script line', () => {
  const src = [
    '<div class="a">hi</div>', // 1
    '<style>.a { color: red }</style>', // 2
    '<script type="module">', // 3
    '  const x = 1;', // 4
    '</script>', // 5
    '<p>after</p>', // 6
    '<STYLE media="screen">.b{}</STYLE>', // 7
    '<script>two()</script>', // 8
  ].join('\n');
  const t = lib.parseTemplate(src);
  assert.equal(t.html, '<div class="a">hi</div>\n\n\n<p>after</p>');
  assert.equal(t.css, '.a { color: red }\n.b{}');
  assert.equal(t.script, '\n  const x = 1;\n\ntwo()');
  assert.equal(t.scriptLine, 3);
});

test('parseTemplate: no script, empty or not a string', () => {
  assert.deepEqual(lib.parseTemplate('<b>x</b>'), { html: '<b>x</b>', css: '', script: '', scriptLine: 0 });
  assert.deepEqual(lib.parseTemplate(null), { html: '', css: '', script: '', scriptLine: 0 });
  // a <style> inside the script is the script's (e.g. a string it injects)
  const t = lib.parseTemplate('<script>const s = "<style>x</style>";</script>');
  assert.equal(t.css, '');
  assert.equal(t.script, 'const s = "<style>x</style>";');
});

test('errorLine: maps the runner line to the template line', () => {
  const file = 'tessera-template-n1.js';
  const err = { stack: `TypeError: x is not a function\n    at eval (${file}:5:3)\n    at mount (index.js:1:1)` };
  // script code starts on template line 10; the runner adds 2 lines before it
  assert.equal(lib.errorLine(err, file, 10, 2), 12);
  assert.equal(lib.errorLine({ stack: 'at foo (other.js:3:1)' }, file, 10, 2), null);
  assert.equal(lib.errorLine(err, file, 0, 2), null);
  assert.equal(lib.errorLine(null, file, 10, 2), null);
});

test('the editor default template is the builder one', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'nodes', 'advanced.html'), 'utf8');
  const m = /template: \{ value: ('(?:[^'\\]|\\.)*') \}/.exec(html);
  assert.ok(m, 'literal default in advanced.html');
  assert.equal(new Function(`return ${m[1]}`)(), lib.DEFAULT_TEMPLATE);
  const { html: markup, script } = lib.parseTemplate(lib.DEFAULT_TEMPLATE);
  assert.ok(markup.includes('class="value"') && script.includes("on('message'"));
});

test('the editor Svelte starter is the builder one, and both compile', async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'nodes', 'advanced.html'), 'utf8');
  const m = /svelte: ('(?:[^'\\]|\\.)*') \};/.exec(html);
  assert.ok(m, 'literal Svelte starter in advanced.html');
  assert.equal(new Function(`return ${m[1]}`)(), lib.DEFAULT_SVELTE);
  const { compile } = await import('svelte/compiler');
  const js = compile(lib.DEFAULT_SVELTE, { generate: 'client', runes: true, css: 'injected' }).js.code;
  // every import the compiled code makes is one the runtime provides
  const specs = [...js.matchAll(/\b(?:from|import)\s*['"]([^'"]+)['"]/g)].map((x) => x[1]);
  assert.ok(specs.includes('svelte/internal/client'));
  const runtime = fs.readFileSync(path.join(__dirname, '..', 'ui', 'src', 'svelte-template', 'runtime.js'), 'utf8');
  for (const s of specs) assert.ok(runtime.includes(`'${s}'`) || s === 'svelte', `runtime provides ${s}`);
});

test('linkImports: svelte specifiers to blob URLs, anything else refused', () => {
  const urls = { 'svelte/internal/client': 'blob:a', svelte: 'blob:b' };
  const code = `import 'svelte/internal/disclose-version';`;
  assert.throws(() => lib.linkImports(code, urls), /only import from Svelte/);
  assert.equal(
    lib.linkImports(`import * as $ from 'svelte/internal/client';\nimport { onMount } from "svelte";`, urls),
    `import * as $ from 'blob:a';\nimport { onMount } from "blob:b";`,
  );
  assert.throws(() => lib.linkImports(`import x from './x.js'`, urls), /not "\.\/x\.js"/);
});

test('reexport: named members of a global module', () => {
  const src = lib.reexport('__g', 'svelte/internal/client', ['fade', 'if', 'default', 'bad-name']);
  assert.equal(
    src,
    'const M = globalThis["__g"]["svelte/internal/client"];\nconst _0 = M.fade;\nconst _1 = M.if;\n' +
      'export { _0 as fade, _1 as if };\nexport default M.default;\n',
  );
});
