// Offline shell (#233): registers the service worker the hub serves at /<path>/sw.js (relative: it stays inside the
// dashboard's path). Only in a secure context (HTTPS, localhost); on plain HTTP it does nothing, silently.
export function registerShell(nav, secure) {
  if (secure && nav && 'serviceWorker' in nav) nav.serviceWorker.register('sw.js').catch(() => {});
}
