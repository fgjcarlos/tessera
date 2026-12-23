import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// One file with everything in it, Svelte and styles included: dashboards often run without internet.
export default defineConfig({
  // 'injected' puts the styles in the widget's shadow root
  plugins: [svelte({ compilerOptions: { css: 'injected' } })],
  build: {
    outDir: 'client',
    lib: { entry: 'src/index.svelte.ts', formats: ['es'], fileName: () => '__name__.js' },
  },
});
