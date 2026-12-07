// #235: reload when the server serves another build (`init.server.entry`) than the entry chunk this page runs.
// Pure, so the loop guard is unit-tested with a Map-backed storage and an injected clock.

const KEY = 'tessera-reload';
const WINDOW = 10 * 60 * 1000;

/**
 * True (and the time recorded, before the caller reloads) when `entry` is not the chunk at `own`, and no
 * reload happened in the last 10 min on this tab. One global timestamp bounds a reload loop whatever the
 * identities are (a proxy mixing versions). Fail-closed: without a readable/writable storage there is no loop
 * protection, so no reload. `own` null: Vite dev. `edit`: the builder keeps drafts in memory.
 */
export function upgradeDue({ entry, own, edit, storage, now }) {
  if (!entry || !own || edit || own.endsWith('/' + entry)) return false;
  try {
    const last = storage.getItem(KEY);
    const elapsed = now - last; // a clock that went backwards (< 0) or garbage (NaN) is no record
    if (last !== null && elapsed >= 0 && elapsed < WINDOW) return false;
    storage.setItem(KEY, now);
    return true;
  } catch {
    return false;
  }
}
