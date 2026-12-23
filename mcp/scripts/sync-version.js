'use strict';
// Keeps @fgjcarlos/tessera-mcp (#86) and create-tessera-widget (#95) at the version of the main package. The root `version` script runs it during
// `npm version <x.y.z>`, after npm wrote the new version to package.json and before it commits and tags, and stages
// the files it touches; test/mcp.test.js and test/create-widget.test.js fail when the versions differ.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const edit = (file, fn) => {
  const p = path.join(ROOT, file);
  const json = JSON.parse(fs.readFileSync(p, 'utf8'));
  fn(json);
  fs.writeFileSync(p, `${JSON.stringify(json, null, 2)}\n`);
};

const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const WORKSPACES = ['mcp', 'create-widget'];
for (const dir of WORKSPACES) edit(`${dir}/package.json`, (pkg) => (pkg.version = version));
edit('package-lock.json', (lock) => {
  for (const dir of WORKSPACES) if (lock.packages?.[dir]) lock.packages[dir].version = version;
});
console.log(`@fgjcarlos/tessera-mcp and create-tessera-widget ${version}`);
