// Svelte templates (#68): loads the standalone Svelte compiler and runtime
// (dist/svelte/, built by ui/scripts/build-svelte.mjs) and turns a template
// into a component. Only used by the Template widget, on pages that have one.
import { linkImports, reexport } from './template.js';

const GLOBAL = '__tesseraSvelte';
// dist/svelte/, next to dist/assets/ (where this chunk lives). Built from a
// variable so Vite doesn't try to bundle it.
const DIR = '../svelte/';
const url = (file) => new URL(DIR + file, import.meta.url).href;

let runtime;
let compiler;
let urls;
const compiled = new Map(); // source → Promise<component>

export function loadRuntime() {
  runtime ??= import(/* @vite-ignore */ url('runtime.js')).then((rt) => {
    globalThis[GLOBAL] = rt.modules;
    urls = {};
    for (const [spec, mod] of Object.entries(rt.modules)) {
      const src = reexport(GLOBAL, spec, Object.keys(mod));
      urls[spec] = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    }
    return rt;
  });
  runtime.catch(() => (runtime = null)); // let a later mount retry
  return runtime;
}

const loadCompiler = () => {
  compiler ??= import(/* @vite-ignore */ url('compiler.js'));
  compiler.catch(() => (compiler = null));
  return compiler;
};

/** A compile error with the template line, as the widget shows it. */
class TemplateError extends Error {
  constructor(message, line) {
    super(message);
    this.line = line;
  }
}

/** Template source → component (cached per source). */
export function component(src) {
  if (!compiled.has(src)) {
    const p = (async () => {
      const [{ compile }] = await Promise.all([loadCompiler(), loadRuntime()]);
      let js;
      try {
        js = compile(src, {
          filename: 'Template.svelte',
          generate: 'client',
          runes: true,
          css: 'injected',
          discloseVersion: false,
        }).js.code;
      } catch (e) {
        const message = String(e.message ?? e)
          .replace(/^.*?Template\.svelte:\d+:\d+\s*/, '')
          .replace(/\s*https:\/\/svelte\.dev\/e\/\S+\s*$/, '');
        throw new TemplateError(message, e.start?.line);
      }
      const blob = URL.createObjectURL(new Blob([linkImports(js, urls)], { type: 'text/javascript' }));
      try {
        return (await import(/* @vite-ignore */ blob)).default;
      } finally {
        URL.revokeObjectURL(blob);
      }
    })();
    p.catch(() => compiled.delete(src));
    compiled.set(src, p);
  }
  return compiled.get(src);
}
