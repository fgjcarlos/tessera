// The synoptic editor (#114), a chunk of its own: builder/synoptic/Host.svelte imports it with import() on the first
// "Edit synoptic". Never import this file statically (size-budget.mjs checks that no `synoptic-editor-*` is in index.html).
export { default as Editor } from './synoptic/Editor.svelte';
