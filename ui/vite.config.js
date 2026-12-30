import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';

// Dev: `npm run dev` serves the UI with HMR and proxies the socket to the
// test Node-RED on :1890. Build: emits ../dist, served by the runtime.
export default defineConfig({
  base: './',
  // runes: a component without any (a button that only calls a function) brought in Svelte's legacy mode for all of them
  plugins: [svelte({ compilerOptions: { runes: true } }), tailwindcss()],
  server: {
    port: 5180,
    proxy: { '/tessera/ws': { target: 'ws://127.0.0.1:1890', ws: true } },
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 300,
    // nothing is preloaded from index.html, and a chunk is asked for with rel=modulepreload only where the browser has it
    modulePreload: { polyfill: false },
    // Svelte does not say its modules are free of side effects, so the ones only a widget uses (select, bind:value…)
    // stayed in the entry chunk. The ones the compiler imports for what they do when loaded are kept (init-operations: nothing mounts without it).
    rolldownOptions: {
      treeshake: {
        moduleSideEffects: (id) => !/node_modules\/svelte\/(?!.*(disclose-version|init-operations|flags\/))/.test(id),
      },
    },
  },
});
