// The visual builder, loaded on demand (import('./builder/index.js')) only
// in edit mode, so plain dashboards don't download it. Everything the
// dashboard itself needs to know about edit mode is in lib/edit-state.svelte.js.
import './page.css'; // first: the components of the builder may refine it
export { default as Palette } from '../shell/Palette.svelte';
export { default as EditToolbar } from '../shell/EditToolbar.svelte';
export { default as Inspector } from '../shell/Inspector.svelte';
export { default as ConfirmDelete } from '../shell/ConfirmDelete.svelte';
export { default as CellOverlay } from './CellOverlay.svelte';
export { default as RegionChrome } from './RegionChrome.svelte';
export { default as DragGhost } from './DragGhost.svelte';
export { default as DeviceFrame } from './DeviceFrame.svelte';
export { default as SynopticHost } from './synoptic/Host.svelte'; // loads the editor chunk on the first "Edit synoptic"
export { preview, shown } from './preview.svelte.js';
export { view } from './sample.svelte.js';
export { createPageEditor } from './page-editor.svelte.js';
export { pageList, pageWidgets, feedbackWidgets, syncFromWidgets, clearSelection } from '../lib/layout.svelte.js';
export { ready } from './i18n.js';
