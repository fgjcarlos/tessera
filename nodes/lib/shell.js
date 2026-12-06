'use strict';
// Offline shell (#233): the build id of the app and the stamp that goes into the service worker (nodes/lib/sw.js).
// Pure, like manifest.js: the hub reads the files.
const crypto = require('crypto');
const { assetPaths } = require('./sw');

/** Short hash of dist/index.html as built: Vite hashes the asset names in it, so every rebuild changes it. */
const shellBuild = (html) => crypto.createHash('sha1').update(html).digest('hex').slice(0, 8);

/** The worker source with the build id and the entry assets of `html`: a rebuilt app gives a byte-different worker, so browsers update it. */
const stampSw = (src, html) =>
  src
    .replace("'__BUILD__'", `'${shellBuild(html)}'`)
    .replace('const ASSETS = [];', `const ASSETS = ${JSON.stringify(assetPaths(html))};`);

module.exports = { shellBuild, stampSw };
