'use strict';
// Writes a widget package from the files of template/: `base` always, then `js` or `svelte` for the browser part.
// In file names and contents, __name__, __type__… are replaced; every value is checked first (CHECKS), so it can go in
// JavaScript, HTML and JSON as it is.
const fs = require('node:fs');
const path = require('node:path');
const { version } = require('../package.json');

const TEMPLATE = path.join(__dirname, '..', 'template');
// The palette sections a widget can be in: ui/src/lib/catalog.js, without the two of Tessera itself (test/create-widget.test.js)
const CATEGORIES = ['indicators', 'charts', 'data', 'controls', 'inputs', 'media', 'hmi', 'advanced', 'extensions'];
const NAME = /^(?:@([a-z0-9][a-z0-9-]*)\/)?([a-z][a-z0-9-]*[a-z0-9])$/;

const CHECKS = {
  name: (v) => {
    if (!NAME.test(v) || v.length > 100)
      return 'Name: lowercase letters, digits and dashes, starting with a letter; a scope is optional (@acme/my-widget)';
    return names(v).type.startsWith('tessera-') ? 'Name: tessera- is reserved for the widgets of Tessera' : '';
  },
  label: (v) =>
    /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u.test(v) ? '' : 'Label: up to 40 letters, digits, spaces, . _ -',
  icon: (v) => (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v) ? '' : 'Icon: a name from lucide.dev/icons, such as circle-gauge'),
  category: (v) => (CATEGORIES.includes(v) ? '' : `Category: one of ${CATEGORIES.join(', ')}`),
};

/**
 * '@acme/tank' → folder and package names, and the node type, which has to be unique among all the installed nodes: it
 * takes the scope. A name that already has the usual prefix keeps only what follows it.
 */
function names(input) {
  const [, scope, rest] = NAME.exec(input);
  const name = rest.replace(/^node-red-(contrib-)?(tessera-)?(?=[a-z])/, '');
  const dir = `node-red-tessera-${name}`;
  return {
    name,
    dir,
    pkg: scope ? `@${scope}/${dir}` : dir,
    type: scope && /^[a-z]/.test(scope) ? `${scope}-${name}` : name,
  };
}

const defaultLabel = (input) => {
  const text = names(input).name.replace(/-+/g, ' ');
  return (text[0].toUpperCase() + text.slice(1)).slice(0, 40);
};

function packageJson({ name, pkg, type, label, svelte }) {
  const [major, minor] = version.split('.');
  return {
    name: pkg,
    version: '0.1.0',
    description: `${label}: a widget for Tessera, the Node-RED dashboard`,
    license: 'MIT',
    keywords: ['node-red', 'tessera', 'dashboard', 'widget'],
    'node-red': { version: '>=4.0.0', nodes: { [type]: `${name}.js` } },
    files: [`${name}.js`, `${name}.html`, 'client', 'examples'],
    scripts: {
      dev: 'node dev.js',
      test: svelte ? 'npm run build && node --test' : 'node --test',
      ...(svelte ? { build: 'vite build', prepack: 'npm run build' } : {}),
    },
    engines: { node: '>=20' },
    peerDependencies: { '@fgjcarlos/node-red-tessera': `>=${major}.${minor}.0` },
    devDependencies: {
      '@fgjcarlos/node-red-tessera': `^${version}`,
      ...(svelte ? { '@sveltejs/vite-plugin-svelte': '^7.3.2' } : {}),
      'node-red': '>=4.0.0',
      ...(svelte ? { svelte: '^5.59.2', vite: '^8.4.0' } : {}),
    },
  };
}

/** Every file of the package: Map of relative path → contents. */
function render(options) {
  const values = { ...names(options.name), ...options, ...names(options.name) };
  const fill = (text) => text.replace(/__(name|pkg|dir|type|label|icon|category)__/g, (_, key) => values[key]);
  const out = new Map([['package.json', `${JSON.stringify(packageJson(values), null, 2)}\n`]]);
  for (const part of ['base', options.svelte ? 'svelte' : 'js']) {
    const root = path.join(TEMPLATE, part);
    for (const entry of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = path.join(entry.parentPath ?? entry.path, entry.name);
      // npm leaves .gitignore files out of a published package: the template has it without the dot
      const name = fill(path.relative(root, file))
        .split(path.sep)
        .join('/')
        .replace(/^gitignore$/, '.gitignore');
      out.set(name, fill(fs.readFileSync(file, 'utf8')));
    }
  }
  return out;
}

/** Writes the package in `dir`, which must not exist or be empty. */
function create(dir, options) {
  for (const key of ['name', 'label', 'icon', 'category']) {
    const error = CHECKS[key](options[key]);
    if (error) throw new Error(error);
  }
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error(`${dir} already exists and is not empty`);
  const files = render(options);
  for (const [name, text] of files) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return { ...names(options.name), files: [...files.keys()] };
}

module.exports = { CATEGORIES, CHECKS, names, defaultLabel, create };
