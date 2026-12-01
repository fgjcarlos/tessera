// Sample preview (#110): the toolbar's Live / Sample toggle. Builder-local session state, like hide-in-editor:
// not in the drafts, Apply or the socket, and Live again after a reload. Sample changes what the canvas renders
// (view), never the store, and mutes the events widgets emit so nothing reaches the flow.
import { devtools, seedSeries } from '../lib/store.svelte.js';
import { CATALOG } from '../lib/catalog.js';
import { sampleView } from '../lib/sample.js';

export const sample = $state({ on: false });
const seeded = new Set(); // sample series already given their points

export function setSample(on) {
  sample.on = on;
  devtools.mute = on;
}

/** The widget to render on the edit canvas: itself in Live, its sample in Sample. */
export function view(w) {
  if (!sample.on) return w;
  const v = sampleView(w, CATALOG[w.type]);
  if (v.id !== w.id && !seeded.has(v.id)) {
    seeded.add(v.id);
    seedSeries(v.id, CATALOG[w.type].series());
  }
  return v;
}
