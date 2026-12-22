// Starts a throwaway Node-RED like e2e/global-setup.js (temp userDir, free port, the repo installed as a
// package) with the docs flow, and returns the function that stops it and removes the userDir. Unlike the
// e2e one it has no example extension and none of the e2e fixtures: the palette must look like a fresh install.
// Sets `E2E_BASE_URL` (what e2e/helpers.js reads) to http://127.0.0.1:<port>.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const FLOW = path.join(__dirname, 'docs-demo.flow.json');
const PKG = '@fgjcarlos/node-red-tessera';

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

async function waitReady(url, child, log) {
  const t0 = Date.now();
  while (Date.now() - t0 < 60_000) {
    if (child.exitCode !== null) throw new Error(`Node-RED exited (${child.exitCode}):\n${log()}`);
    try {
      // the dashboard answers once the flows have started
      if ((await fetch(`${url}/tessera/`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Node-RED did not start in 60 s:\n${log()}`);
}

// `modulesDir`: a node_modules folder whose packages are installed too (promo.cjs: node-red-dashboard).
module.exports = async function startNodeRed({ modulesDir } = {}) {
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    throw new Error('dist/ is missing: run `npm run build` (`npm run docs:shots` does it).');
  }

  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-shots-'));
  const modules = path.join(userDir, 'node_modules');
  fs.mkdirSync(path.join(modules, '@fgjcarlos'), { recursive: true });
  // The repo installed as a package (like dev/settings.js)
  fs.symlinkSync(ROOT, path.join(modules, PKG), 'dir');
  if (modulesDir)
    for (const m of fs.readdirSync(modulesDir))
      if (!m.startsWith('.') && !fs.existsSync(path.join(modules, m)))
        fs.symlinkSync(path.join(modulesDir, m), path.join(modules, m), 'dir');

  const port = await freePort();
  fs.writeFileSync(path.join(userDir, 'flows.json'), fs.readFileSync(FLOW));
  fs.writeFileSync(
    path.join(userDir, 'settings.js'),
    `module.exports = {
  uiHost: '127.0.0.1',
  httpStatic: ${JSON.stringify(path.join(__dirname, 'static'))}, // the demo logos, at /demo-logo.svg
  uiPort: ${port},
  flowFile: 'flows.json',
  credentialSecret: false,
  logging: { console: { level: 'warn' } },
  editorTheme: { tours: false, projects: { enabled: false } },
};
`,
  );

  let output = '';
  const child = spawn(
    process.execPath,
    [path.join(ROOT, 'node_modules', 'node-red', 'red.js'), '-u', userDir, '-s', path.join(userDir, 'settings.js')],
    { cwd: userDir, env: { ...process.env, NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (output = (output + d).slice(-8000)));

  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`Node-RED ${require('node-red/package.json').version} at ${baseUrl}`);
  const stop = async () => {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise((r) => {
        const k = setTimeout(() => child.kill('SIGKILL'), 5000);
        child.once('exit', () => (clearTimeout(k), r()));
      });
    }
    fs.rmSync(userDir, { recursive: true, force: true });
  };
  try {
    await waitReady(baseUrl, child, () => output);
  } catch (e) {
    await stop();
    throw e;
  }
  process.env.E2E_BASE_URL = baseUrl;
  return stop;
};
