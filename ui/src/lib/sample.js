// Builder preview with sample data (#110): what a widget shows while the toolbar's Sample toggle is on.
// Pure; the toggle and the series seeding are in builder/sample.svelte.js.

/** Id of the sample series of a chart (charts read their points by id, outside the widget state). */
export const sampleId = (id) => `sample:${id}`;

/**
 * The widget to render in Sample mode: the same widget with its catalog sample as state (extension widgets:
 * their `catalog.sample`). A null or absent sample keeps the live widget (D4). A chart keeps its state but
 * gets another id, so it reads the sample series and the live points stay as they are (D2).
 */
export function sampleView(w, entry) {
  if (typeof entry?.series === 'function') return { ...w, id: sampleId(w.id) };
  const state = entry?.sample?.() ?? null;
  return state === null ? w : { ...w, state };
}
