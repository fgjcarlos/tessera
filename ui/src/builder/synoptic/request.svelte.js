// Which synoptic the full-screen editor (#114) is open on: set by the Inspector's and the context menu's "Edit synoptic",
// read by Host.svelte, which loads the editor chunk on the first open. Builder chunk only (the editor chunk is not).
export const synoptic = $state({ id: null });
export const openSynoptic = (id) => (synoptic.id = id);
export const closeSynoptic = () => (synoptic.id = null);
