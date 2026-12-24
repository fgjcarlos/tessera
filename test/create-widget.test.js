// create-tessera-widget (#95): the names it derives, what it refuses, and the package it writes, in both variants.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { CATEGORIES, CHECKS, names, defaultLabel, create } = require('../create-widget/lib/scaffold');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'create-widget');
// inside the repository: the Svelte variant finds vite and svelte in its node_modules
const cache = path.join(ROOT, 'node_modules', '.cache');
fs.mkdirSync(cache, { recursive: true });
const tmp = fs.mkdtempSync(path.join(cache, 'create-widget-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const OPTIONS = { name: '@acme/tank', label: 'Tank 1.5', icon: 'cylinder', category: 'hmi' };
const node = (cwd, ...args) => {
  // without the test runner's variables, or a nested `node --test` reports to this one instead of running
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  return spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8' });
};

test('names: the usual prefix, the scope in the package and in the node type', () => {
  assert.deepEqual(names('my-widget'), {
    name: 'my-widget',
    dir: 'node-red-tessera-my-widget',
    pkg: 'node-red-tessera-my-widget',
    type: 'my-widget',
  });
  assert.equal(names('@acme/tank').pkg, '@acme/node-red-tessera-tank');
  assert.equal(names('@acme/tank').type, 'acme-tank');
  for (const name of ['node-red-tessera-tank', 'node-red-contrib-tank', 'node-red-contrib-tessera-tank'])
    assert.equal(names(name).pkg, 'node-red-tessera-tank', name);
  assert.equal(defaultLabel('@acme/oil-tank'), 'Oil tank');
});

test('what could break the files it writes is refused', () => {
  for (const name of ['', 'Tank', '1tank', 'tank_a', 'tank-', '../tank', '@acme/', 'tessera-tank', '@tessera/tank'])
    assert.ok(CHECKS.name(name), name);
  for (const label of ['', ' a', '<b>', "it's", 'a"b', 'a`b', 'a\\b', '${a}', 'a\nb', 'a/b', 'x'.repeat(41)])
    assert.ok(CHECKS.label(label), label);
  assert.equal(CHECKS.label('Depósito 2'), '');
  assert.ok(CHECKS.icon('Tank!') && CHECKS.icon('') && CHECKS.category('other'));
  assert.throws(() => create(path.join(tmp, 'bad'), { ...OPTIONS, label: '<b>' }), /Label/);
  assert.ok(!fs.existsSync(path.join(tmp, 'bad')), 'nothing is written');
});

test('the categories are the ones of the builder palette', async () => {
  const { CATEGORIES: ALL } = await import('../ui/src/lib/catalog.js');
  const own = ['layout', 'feedback'];
  assert.deepEqual(
    CATEGORIES,
    ALL.map((c) => c.id).filter((id) => !own.includes(id)),
  );
});

for (const svelte of [false, true]) {
  test(`the ${svelte ? 'Svelte' : 'JavaScript'} package: complete, and its own test passes`, async () => {
    const dir = path.join(tmp, svelte ? 'svelte' : 'js');
    const { files } = create(dir, { ...OPTIONS, svelte });
    const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
    for (const f of files) assert.doesNotMatch(f + read(f), /__[a-z]+__/, `${f}: a placeholder was left`);
    assert.ok(files.includes('.gitignore') && files.includes('README.md'));

    const pkg = JSON.parse(read('package.json'));
    assert.equal(pkg.name, '@acme/node-red-tessera-tank');
    assert.deepEqual(pkg['node-red'].nodes, { 'acme-tank': 'tank.js' });
    // the Flow Library reads the .html without running it
    assert.match(read('tank.html'), /RED\.nodes\.registerType\('acme-tank', \{/);
    assert.match(read('tank.html'), /tessera: true/);

    const flow = JSON.parse(read(`examples/${OPTIONS.label}.json`));
    const widget = flow.find((n) => n.type === 'acme-tank');
    const defaults = /defaults: \{([\s\S]*?)\n    \},/.exec(read('tank.html'))[1];
    for (const key of Object.keys(widget))
      if (!['id', 'type', 'z', 'x', 'y', 'wires'].includes(key)) assert.match(defaults, new RegExp(`\\b${key}: \\{`));
    const ids = new Set(flow.map((n) => n.id));
    for (const n of flow) for (const id of (n.wires ?? []).flat()) assert.ok(ids.has(id), `${n.id} → ${id}`);

    if (svelte) {
      // newer majors in ui/ than in the template would test something else than what users get
      const ui = require('../ui/package.json').devDependencies;
      for (const dep of ['svelte', 'vite', '@sveltejs/vite-plugin-svelte'])
        assert.equal(pkg.devDependencies[dep].split('.')[0], ui[dep].split('.')[0], `${dep}: update lib/scaffold.js`);
      const built = node(dir, path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build');
      assert.equal(built.status, 0, built.stdout + built.stderr);
      assert.deepEqual(fs.readdirSync(path.join(dir, 'client')), ['tank.js'], 'one file, styles included');
      assert.doesNotMatch(read('client/tank.js'), /^import /m, 'nothing left to download');
    }
    assert.match(read('client/tank.js'), /export (default|\{)/);

    const own = node(dir, '--test');
    assert.equal(own.status, 0, own.stdout + own.stderr);
    assert.match(own.stdout, /pass 3/);
    assert.equal(node(dir, '--check', 'dev.js').status, 0);
    assert.throws(() => create(dir, OPTIONS), /not empty/);
  });
}

test('the command: options, defaults, and a message instead of a stack', () => {
  const bin = path.join(DIR, 'bin', 'create-tessera-widget.js');
  const cwd = fs.mkdtempSync(path.join(tmp, 'cli-'));
  const ok = node(cwd, bin, 'pump', '--yes', '--category', 'hmi');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /cd node-red-tessera-pump/);
  assert.match(fs.readFileSync(path.join(cwd, 'node-red-tessera-pump', 'pump.js'), 'utf8'), /category: 'hmi'/);
  for (const args of [['Pump'], ['pump'], ['pump2', '--category', 'x'], ['a1', 'b1'], ['pump3', '--nope']]) {
    const bad = node(cwd, bin, ...args, '--yes');
    assert.equal(bad.status, 1, args.join(' '));
    assert.doesNotMatch(bad.stderr, /\n\s+at /, args.join(' '));
  }
  assert.deepEqual(fs.readdirSync(cwd), ['node-red-tessera-pump']);
});

test('the package is versioned with the root, ships its own files and stays out of the main tarball', () => {
  const root = require('../package.json');
  const pkg = require('../create-widget/package.json');
  assert.equal(pkg.version, root.version, 'synced by the root `version` script (mcp/scripts/sync-version.js)');
  assert.ok(root.workspaces.includes('create-widget'));
  assert.ok(!root.files.some((f) => f.startsWith('create-widget')));
  for (const f of pkg.files) assert.ok(fs.existsSync(path.join(DIR, f)), f);
  assert.ok(fs.statSync(path.join(DIR, 'bin', 'create-tessera-widget.js')).mode & 0o111, 'the bin is executable');
});

test('the reference package, extensions/knob (#313), has the layout the command writes, and its test passes', () => {
  const knob = path.join(ROOT, 'extensions', 'knob');
  const dir = path.join(tmp, 'reference');
  const { files, pkg, type } = create(dir, {
    name: '@fgjcarlos/knob',
    label: 'Knob',
    icon: 'dial',
    category: 'controls',
  });
  for (const f of files) assert.ok(fs.existsSync(path.join(knob, f)), f);
  const json = JSON.parse(fs.readFileSync(path.join(knob, 'package.json'), 'utf8'));
  assert.equal(json.name, pkg);
  assert.deepEqual(json['node-red'].nodes, { [type]: 'knob.js' });
  assert.equal(fs.readFileSync(path.join(knob, 'dev.js'), 'utf8'), fs.readFileSync(path.join(dir, 'dev.js'), 'utf8'));
  const own = node(knob, '--test');
  assert.equal(own.status, 0, own.stdout + own.stderr);
  assert.match(own.stdout, /pass 3/);
});
