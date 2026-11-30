// Undo/redo stacks of the builder (#99), over any { history, future } object.
// Pure on purpose: layout.svelte.js uses it on its reactive state, the tests on plain objects.
const MAX = 100;

const push = (stack, snap) => {
  stack.push(snap);
  if (stack.length > MAX) stack.shift();
};

/** Start a gesture: remember the state to come back to. */
export const begin = (h, snap) => push(h.history, snap);

/** End a gesture: a no-op leaves no step (and keeps redo); a real change clears redo. */
export function end(h, snap, same) {
  const last = h.history.at(-1);
  if (last && same(last, snap)) h.history.pop();
  else h.future.length = 0;
}

/** Previous snapshot (null when there is none); `current` becomes redoable. */
export function undo(h, current) {
  const prev = h.history.pop();
  if (!prev) return null;
  h.future.push(current);
  return prev;
}

/** Next snapshot (null when there is none); `current` becomes undoable again. */
export function redo(h, current) {
  const next = h.future.pop();
  if (!next) return null;
  push(h.history, current);
  return next;
}

export function reset(h) {
  h.history = [];
  h.future = [];
}
