// Custom component (tessera-template): splits the template text into its
// markup, styles and script. Pure functions shared by the widget, the docs and
// the tests (test/template.test.js).

const STYLE = /<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi;
const SCRIPT = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi;

const lineAt = (src, index) => src.slice(0, index).split('\n').length;

/**
 * Template text → { html, css, script, scriptLine }.
 * Every <style> block goes to `css` and every <script> block to `script`, in
 * order; the rest is the markup. `scriptLine` is the template line where the
 * first script's code starts, to map error positions back to the template.
 */
export function parseTemplate(src) {
  const text = typeof src === 'string' ? src : '';
  const css = [];
  const script = [];
  let scriptLine = 0;
  for (const m of text.matchAll(SCRIPT)) {
    if (!scriptLine) scriptLine = lineAt(text, m.index + m[0].indexOf('>') + 1);
    script.push(m[1]);
  }
  for (const m of text.replace(SCRIPT, '').matchAll(STYLE)) css.push(m[1]);
  const html = text.replace(SCRIPT, '').replace(STYLE, '').trim();
  return { html, css: css.join('\n'), script: script.join('\n'), scriptLine };
}

/**
 * The template line of an error thrown by the script, from its stack (the
 * script runs with `//# sourceURL=<file>`; `offset` is the number of lines the
 * runner adds before the code). null when unknown.
 */
export function errorLine(err, file, scriptLine, offset = 0) {
  const stack = String(err?.stack ?? '');
  const at = stack.indexOf(file);
  if (at < 0 || !scriptLine) return null;
  const m = /^:(\d+):\d+/.exec(stack.slice(at + file.length));
  if (!m) return null;
  const line = Number(m[1]) - offset;
  return line >= 1 ? scriptLine + line - 1 : null;
}

/** The starting template: shows msg.payload and sends a value back. */
export const DEFAULT_TEMPLATE = `<div class="value">–</div>
<button>Send</button>

<style>
  :host { display: flex; flex-direction: column; justify-content: center; gap: 10px; }
  .value { font-size: 36px; font-weight: 650; color: var(--accent); }
  button {
    align-self: start; padding: 6px 14px; border-radius: 8px; cursor: pointer;
    font: inherit; font-weight: 600; color: var(--fg);
    background: var(--surface-2); border: 1px solid var(--line-strong);
  }
</style>

<script>
  const value = root.querySelector('.value');
  on('message', (msg) => (value.textContent = msg.payload));
  root.querySelector('button').onclick = () => send('pressed');
</script>
`;

/** The starting Svelte template (format: 'svelte'). */
export const DEFAULT_SVELTE = `<script>
  let { w, send } = $props();
  let count = $state(0);
</script>

<div class="box">
  <div class="value">{w.state?.payload ?? '–'}</div>
  <button onclick={() => send(++count)}>Sent {count}</button>
</div>

<style>
  .box { height: 100%; display: flex; flex-direction: column; justify-content: center; gap: 10px; }
  .value { font-size: 36px; font-weight: 650; color: var(--accent); }
  button {
    align-self: start; padding: 6px 14px; border-radius: 8px; cursor: pointer;
    font: inherit; font-weight: 600; color: var(--fg);
    background: var(--surface-2); border: 1px solid var(--line-strong);
  }
</style>
`;

export const FORMATS = ['html', 'svelte'];

/**
 * Svelte's compiled output → the same code importing from blob modules: each
 * `svelte…` specifier maps to `urls[spec]`. Throws on any other import
 * (dashboards often run offline: no CDNs, no relative files).
 */
export function linkImports(code, urls) {
  return code.replace(/\b(from|import)(\s*)(['"])([^'"]+)\3/g, (m, kw, sp, q, spec) => {
    if (!(spec in urls))
      throw new Error(`Templates can only import from Svelte (svelte, svelte/transition…), not "${spec}"`);
    return `${kw}${sp}${q}${urls[spec]}${q}`;
  });
}

/** Source of a module that re-exports the named members of a global object. */
export function reexport(global, spec, names) {
  // aliases, as some names are reserved words (the runtime exports `if`, `await`…)
  const ok = names.filter((n) => /^[A-Za-z_$][\w$]*$/.test(n) && n !== 'default');
  return (
    `const M = globalThis[${JSON.stringify(global)}][${JSON.stringify(spec)}];\n` +
    ok.map((n, i) => `const _${i} = M.${n};\n`).join('') +
    (ok.length ? `export { ${ok.map((n, i) => `_${i} as ${n}`).join(', ')} };\n` : '') +
    'export default M.default;\n'
  );
}
