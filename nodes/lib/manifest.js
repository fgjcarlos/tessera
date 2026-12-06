'use strict';
// Installable dashboard (#232): the web app manifest and the <head> tags that advertise it. Pure: no RED, no I/O
// (like brand.js), so the hub builds both per request from the live tessera-base config.
const crypto = require('crypto');
const { accentRamp, cleanAccent } = require('./brand');

// Dark --accent of each preset, from ui/src/tokens.css (copied like SURFACES in brand.js; test/brand.test.js checks them).
const PRESET_ACCENT = { teal: '#2dd4bf', blue: '#60a5fa', violet: '#a78bfa', amber: '#fbbf24' };
const BG = '#0a0c0f'; // dark --bg: the first paint, so the splash screen does not flash white
const ICON = (file, n, purpose) => ({ src: `pwa/${file}`, sizes: `${n}x${n}`, type: 'image/png', purpose });

/** The manifest of a dashboard. `nodeRoot` ('' or '/x') and `p` (its path) make `id` unique per dashboard on an origin. */
function buildManifest(app, { nodeRoot, p }) {
  const name = app.title || 'tessera';
  const accent = cleanAccent(app.accent);
  return {
    id: `${nodeRoot}/${p}/`, // never '/' or './': they resolve to the origin and merge every dashboard into one app
    name,
    short_name: app.shortName || name.slice(0, 12),
    start_url: './', // no ?kiosk: fullscreen needs a gesture, and standalone already hides the browser UI
    scope: './',
    display: 'standalone',
    theme_color: accent.startsWith('#') ? accentRamp(accent).dark.accent : PRESET_ACCENT[accent],
    background_color: BG,
    icons: [
      ICON('icon-192.png', 192, 'any'),
      ICON('icon-512.png', 512, 'any'),
      ICON('icon-maskable-192.png', 192, 'maskable'),
      ICON('icon-maskable-512.png', 512, 'maskable'),
    ],
  };
}

/** Short hash of the manifest: any branding change busts the cached copy, like `app.brand` does for brand.css. */
const manifestVersion = (manifest) =>
  crypto.createHash('sha1').update(JSON.stringify(manifest)).digest('hex').slice(0, 8);

/** index.html with the manifest link and the iOS / theme tags before </head> (relative URLs: they resolve per dashboard). */
const withInstallHtml = (html, manifest, version) =>
  html.replace(
    '</head>',
    `<link rel="manifest" href="manifest.webmanifest?v=${version}" crossorigin="use-credentials" />` +
      '<link rel="apple-touch-icon" href="pwa/icon-192.png" />' +
      `<meta name="theme-color" content="${manifest.theme_color}" />` +
      '<meta name="apple-mobile-web-app-capable" content="yes" />' +
      '</head>',
  );

module.exports = { buildManifest, manifestVersion, withInstallHtml };
