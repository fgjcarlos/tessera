'use strict';
// npm run dev: a Node-RED only for this widget, in .node-red/ (not your own), with the example flow the first time. It
// starts again when a file of the package changes; reload the browser then. PORT=1900 npm run dev uses another port.
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const pkg = require('./package.json');

const PORT = Number(process.env.PORT) || 1888;
const DIR = path.join(__dirname, '.node-red');
const vite = pkg.scripts.build && path.join(__dirname, 'node_modules', 'vite', 'bin', 'vite.js');

// The user directory: this package and Tessera, linked as if they were installed there
for (const [name, target] of [
  [pkg.name, __dirname],
  ['@fgjcarlos/node-red-tessera', path.join(__dirname, 'node_modules', '@fgjcarlos', 'node-red-tessera')],
]) {
  const link = path.join(DIR, 'node_modules', name);
  if (fs.existsSync(link)) continue;
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(fs.realpathSync(target), link, 'junction');
}
const flows = path.join(DIR, 'flows.json');
if (!fs.existsSync(flows)) {
  const [example] = fs.readdirSync(path.join(__dirname, 'examples')).filter((f) => f.endsWith('.json'));
  fs.copyFileSync(path.join(__dirname, 'examples', example), flows);
}
fs.writeFileSync(
  path.join(DIR, 'settings.js'),
  `module.exports = {
  uiHost: '127.0.0.1',
  uiPort: ${PORT},
  flowFile: 'flows.json',
  credentialSecret: false,
  editorTheme: { tours: false, projects: { enabled: false } },
};
`,
);

// The browser part is built first: the dashboard needs the file
if (vite) {
  const { status } = spawnSync(process.execPath, [vite, 'build'], { cwd: __dirname, stdio: 'inherit' });
  if (status) process.exit(status);
}

const running = new Set(); // what this script started, to stop it on the way out
function run(args, cwd) {
  const child = spawn(process.execPath, args, { cwd, stdio: 'inherit' });
  running.add(child);
  child.on('exit', () => running.delete(child));
  return child;
}
process.on('exit', () => running.forEach((child) => child.kill()));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit());

if (vite) run([vite, 'build', '--watch', '--logLevel', 'warn'], __dirname);

let nodeRed = null;
let again = false; // it is stopping to start again
function start() {
  const red = path.join(path.dirname(require.resolve('node-red/package.json')), 'red.js');
  nodeRed = run([red, '--userDir', DIR, '--settings', path.join(DIR, 'settings.js')], DIR);
  nodeRed.on('exit', () => {
    nodeRed = null;
    if (again) start();
    else console.log('Node-RED stopped. Save a file to start it again, or press Ctrl+C.');
    again = false;
  });
}
function restart() {
  if (!nodeRed) return start();
  if (!again) nodeRed.kill();
  again = true;
}

let timer;
const changed = (_event, file) => {
  if (!file || !/\.(js|html|css|json)$/.test(file) || file === 'package-lock.json') return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    console.log(`\n${file} changed: Node-RED starts again\n`);
    restart();
  }, 400);
};
fs.watch(__dirname, changed);
fs.watch(path.join(__dirname, 'client'), changed);

start();
console.log(`Editor: http://127.0.0.1:${PORT}/   Dashboard: http://127.0.0.1:${PORT}/tessera/`);
