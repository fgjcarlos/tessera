// Starts a throwaway Node-RED (temp userDir, free port, the repo and the knob installed,
// the fixture flows imported) and returns the function that stops it and removes the userDir.
// Specs get `E2E_BASE_URL` (http://127.0.0.1:<port>), the userDir in `E2E_USER_DIR` and the
// editor at `${E2E_BASE_URL}/`. Dashboard: `${E2E_BASE_URL}/tessera/`.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const { create } = require('../create-widget/lib/scaffold');

const PKG = '@fgjcarlos/node-red-tessera';
// A package as `npm create tessera-widget` writes it (#95), for create-widget.spec.js
const WIDGET = { name: '@e2e/scaffold', label: 'Scaffold', icon: 'puzzle', category: 'extensions', svelte: false };

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

// Fixture flows: the demo plus every e2e/fixtures/*.flow.json (a JSON array of nodes).
// Specs add their nodes by dropping a file there; ids must be unique (prefix them `e2e_`).
function fixtureFlows(scaffolded) {
  const dir = path.join(__dirname, 'fixtures');
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.flow.json'))
    .sort();
  return [
    ...JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', 'tessera-demo.json'), 'utf8')),
    ...files.flatMap((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))),
    ...scaffolded,
  ];
}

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

module.exports = async function globalSetup() {
  // Build check: the suite tests the built app, and building here would hide a stale dist/ in CI
  // logs. Fail fast and say what to run.
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    throw new Error('dist/ is missing: run `npm run build` before `npm run e2e`.');
  }

  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tessera-e2e-'));
  const modules = path.join(userDir, 'node_modules');
  fs.mkdirSync(path.join(modules, '@fgjcarlos'), { recursive: true });
  // The repo installed as a package (like dev/settings.js)...
  fs.symlinkSync(ROOT, path.join(modules, PKG), 'dir');
  // ...and the example extensions. Copied, not linked: it requires the package by name, which
  // Node resolves from the real path of a symlink (the repo has no node_modules/@fgjcarlos).
  for (const name of ['knob', 'example-templates', 'report']) {
    const dir = path.join(ROOT, 'extensions', name);
    // without what `npm install` and `npm run dev` leave there
    const filter = (src) => !['node_modules', '.node-red'].includes(path.basename(src));
    fs.cpSync(dir, path.join(modules, require(path.join(dir, 'package.json')).name), { recursive: true, filter });
  }

  // What the report package depends on is installed in the repo (a devDependency)
  fs.symlinkSync(path.join(ROOT, 'node_modules', 'pdfkit'), path.join(modules, 'pdfkit'), 'dir');

  // The generated widget and its example flow, on the demo's dashboard instead of its own
  const scaffold = path.join(modules, '@e2e', 'node-red-tessera-scaffold');
  create(scaffold, WIDGET);
  const example = JSON.parse(fs.readFileSync(path.join(scaffold, 'examples', 'Scaffold.json'), 'utf8'));
  const demo = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', 'tessera-demo.json'), 'utf8'));
  const base = demo.find((n) => n.type === 'tessera-base').id;
  const scaffolded = example.filter((n) => n.type !== 'tessera-base').map((n) => (n.base ? { ...n, base } : n));

  const port = await freePort();
  fs.writeFileSync(path.join(userDir, 'flows.json'), JSON.stringify(fixtureFlows(scaffolded), null, 2));
  fs.writeFileSync(
    path.join(userDir, 'settings.js'),
    `module.exports = {
  uiHost: '127.0.0.1',
  uiPort: ${port},
  flowFile: 'flows.json',
  credentialSecret: false,
  logging: { console: { level: 'warn' } },
  editorTheme: { tours: false, projects: { enabled: false } },
  // who a browser is: the cookie of command-roles.spec.js; without it anonymous, as every other spec
  tessera: { auth: (req) => JSON.parse(decodeURIComponent(/e2e_user=([^;]+)/.exec(req.headers.cookie || '')?.[1] || 'null')) },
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
  process.env.E2E_USER_DIR = userDir;
  return stop;
};
