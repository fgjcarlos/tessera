// Keep screen awake (#234). Silent by design: no API (old browser, insecure context), a refused request or a
// hidden tab are not errors. Module-level code is guarded: the docs import ui/src/lib during server rendering.

/** `sync(on)` follows the dashboard setting; the lock is held while the tab is visible and the setting is on. */
export function createWakeLock(nav, doc) {
  let on = false;
  let lock = null;
  let asking = false;
  const acquire = async () => {
    if (!on || lock || asking || doc.visibilityState !== 'visible' || !nav.wakeLock) return;
    asking = true;
    try {
      const l = await nav.wakeLock.request('screen');
      if (on) lock = l;
      else l.release().catch(() => {});
    } catch {
      // refused (battery saver, no permission): nothing to tell
    } finally {
      asking = false;
    }
  };
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState !== 'visible')
      lock = null; // the browser released it with the tab
    else acquire();
  });
  return (value) => {
    on = value;
    if (on) acquire();
    else if (lock) {
      lock.release().catch(() => {});
      lock = null;
    }
  };
}

export const keepAwake = typeof document === 'undefined' ? () => {} : createWakeLock(navigator, document);
