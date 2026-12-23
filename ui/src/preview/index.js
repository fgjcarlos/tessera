// The author's device preview of the live dashboard (#150), loaded on demand (import('./preview/index.js'))
// only when the dashboard is opened with ?preview: operators never download it. It reuses the builder's
// device frame and controls (builder/DeviceFrame.svelte, shell/DeviceControls.svelte), not the builder.
export { default as Frame } from './PreviewFrame.svelte';
export { ready } from '../builder/i18n.js'; // the texts of those controls
