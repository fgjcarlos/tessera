// Browser full screen (#151): the button in the navigation, and the first gesture on a kiosk screen. Module-level
// code is guarded: the docs import ui/src/lib during server rendering.
const doc = typeof document === 'undefined' ? null : document;

/** Where the Fullscreen API is available (not on iPhone Safari). */
export const canFullscreen = !!doc?.fullscreenEnabled;
export const fs = $state({ on: !!doc?.fullscreenElement });
doc?.addEventListener('fullscreenchange', () => (fs.on = !!doc.fullscreenElement));

let used = false; // a kiosk screen asks once: after Esc it stays out
const quiet = (p) => p?.catch(() => {}); // refused (no gesture, a policy): nothing to tell

export function toggleFullscreen() {
  used = true;
  quiet(doc.fullscreenElement ? doc.exitFullscreen() : doc.documentElement.requestFullscreen());
}

/** The first user gesture of a kiosk screen. */
export function enterFullscreen() {
  if (used || !canFullscreen) return;
  used = true;
  if (!doc.fullscreenElement) quiet(doc.documentElement.requestFullscreen());
}
