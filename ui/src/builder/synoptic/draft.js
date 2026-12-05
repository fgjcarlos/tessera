// The synoptic editor's draft (#114): a copy of the node's `diagram` with undo/redo (lib/history.js) and Apply through the
// shared schema (lib/synoptic-schema.js, the one the runtime validates with). Pure over a plain object, so the tests run it
// as is and the editor keeps it in a `$state`. Builder chunk only.
import * as hist from '../../lib/history.js';
import { cleanDiagram } from '../../lib/synoptic-schema.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** `diagram` is what the node holds (`{}` for a new one): the draft starts from a copy and remembers it as `base`. */
export const createDraft = (diagram) => ({
  base: clone(diagram ?? {}),
  diagram: clone(diagram ?? {}),
  history: [],
  future: [],
});

/** One undo step: `fn` changes `d.diagram` in place. A no-op leaves no step; a throw puts the diagram back. */
export function edit(d, fn) {
  const evicted = hist.begin(d, clone(d.diagram));
  try {
    fn(d.diagram);
  } catch (error) {
    d.diagram = hist.abort(d, evicted);
    throw error;
  }
  hist.end(d, d.diagram, same);
}

function go(d, snap) {
  if (snap) d.diagram = snap;
  return !!snap;
}
export const undo = (d) => go(d, hist.undo(d, clone(d.diagram)));
export const redo = (d) => go(d, hist.redo(d, clone(d.diagram)));
export const canUndo = (d) => d.history.length > 0;
export const canRedo = (d) => d.future.length > 0;
export const isDirty = (d) => !same(d.diagram, d.base);

/** The clean diagram to save, or `{ error }` naming the rule or limit it breaks (the draft is left as typed). */
export const apply = (d) => cleanDiagram(d.diagram);
