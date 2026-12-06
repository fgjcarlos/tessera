'use strict';
// Offline shell (#233): the build id of the app and the stamp that goes into the service worker (nodes/lib/sw.js).
// Pure, like manifest.js: the hub reads the files.
const crypto = require('crypto');
const fs = require('fs');
const { assetPaths } = require('./sw');

/** Short hash of dist/index.html as built: Vite hashes the asset names in it, so every rebuild changes it. */
const shellBuild = (html) => crypto.createHash('sha1').update(html).digest('hex').slice(0, 8);

/** The worker source with the build id and the entry assets of `html`: a rebuilt app gives a byte-different worker, so browsers update it. */
const stampSw = (src, html) =>
  src
    .replace("'__BUILD__'", `'${shellBuild(html)}'`)
    .replace('const ASSETS = [];', `const ASSETS = ${JSON.stringify(assetPaths(html))};`);

/** The entry chunk of `html` as the dashboard sends it in `init.server.entry` (#235), e.g. `assets/index-Bw.js`: the src of the module
 * `<script>`, not a `modulepreload` link nor another asset (`assetPaths` matches those too). `undefined` without one. */
const shellEntry = (html) => {
  for (const [tag] of html.matchAll(/<script\b[^>]*>/g))
    if (/\btype="module"/.test(tag)) return /\bsrc="\.\/(assets\/[^"]+\.js)"/.exec(tag)?.[1];
};

/** `() => entry | undefined` for the file `file` (dist/index.html), re-read only when its mtime or size changes: `npm run build`
 * under a running Node-RED must not leave the hub advertising a dead name. Missing file → `undefined`. */
const entryReader = (file) => {
  let key, entry;
  return () => {
    try {
      const { mtimeMs, size } = fs.statSync(file);
      if (key !== `${mtimeMs}:${size}`) {
        entry = shellEntry(fs.readFileSync(file, 'utf8'));
        key = `${mtimeMs}:${size}`;
      }
      return entry;
    } catch {
      key = entry = undefined;
    }
  };
};

module.exports = { shellBuild, stampSw, shellEntry, entryReader };
