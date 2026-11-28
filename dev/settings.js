// Test instance for tessera development: `npm run dev:nr` from the repo root.
const path = require('path');
module.exports = {
  uiHost: '127.0.0.1',
  uiPort: 1890,
  flowFile: 'flows.json',
  flowFilePretty: true,
  credentialSecret: false,
  nodesDir: [path.join(__dirname, '..', 'nodes')],
  logging: { console: { level: 'info' } },
  editorTheme: { tours: false, projects: { enabled: false } },
};
