// Test instance for tessera development: `npm run dev:nr` from the repo root.
const fs = require('fs');
const path = require('path');

// Load tessera as an installed package (a symlink to the repo) rather than a
// nodes dir: Node-RED then lists its example flows (Import → Examples) and
// loads it exactly as it does for users.
const repo = path.join(__dirname, '..');
const link = path.join(__dirname, 'node_modules', '@fgjcarlos', 'node-red-tessera');
try {
  if (fs.realpathSync(link) !== fs.realpathSync(repo)) throw new Error('stale link');
} catch {
  fs.rmSync(link, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(path.relative(path.dirname(link), repo), link, 'dir');
}

module.exports = {
  uiHost: '127.0.0.1',
  uiPort: 1890,
  flowFile: 'flows.json',
  flowFilePretty: true,
  credentialSecret: false,
  logging: { console: { level: 'info' } },
  editorTheme: { tours: false, projects: { enabled: false } },
};
