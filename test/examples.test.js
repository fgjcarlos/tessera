'use strict';
// The Flow Library scorecard warns "Nodes have examples" when a node type of the package is not
// used in any flow of examples/. The type list comes from package.json → node-red.nodes (every
// registerType of each set's editor file), so a new node can't be forgotten. Examples also work
// offline: dashboards run on plant networks, so no URL to another host.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const sets = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))['node-red'].nodes;
const types = Object.values(sets)
  .flatMap((js) => [
    ...fs.readFileSync(path.join(ROOT, js.replace(/\.js$/, '.html')), 'utf8').matchAll(/registerType\('([\w-]+)'/g),
  ])
  .map((m) => m[1]);
const files = fs.readdirSync(path.join(ROOT, 'examples')).filter((f) => f.endsWith('.json'));

test('there are node types and example files to check', () => {
  assert.ok(types.length >= 24, `only ${types.length} node types found`);
  assert.ok(files.length > 0);
});

test('every node type of the package is used in some example', () => {
  const used = new Set(
    files.flatMap((f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', f), 'utf8')).map((n) => n.type)),
  );
  const missing = [...new Set(types)].filter((t) => !used.has(t));
  assert.deepEqual(missing, [], `node types in no example: ${missing.join(', ')}`);
});

test('examples reference no other host (they must work offline)', () => {
  for (const f of files) {
    const text = fs.readFileSync(path.join(ROOT, 'examples', f), 'utf8');
    // an XML namespace (the xmlns of an SVG) names a vocabulary, nothing is fetched from it
    const urls = (text.match(/https?:\/\/[^\s"'\\)<>]+/gi) ?? []).filter(
      (u) => !/^https?:\/\/www\.w3\.org\/\d{4}\/svg$/.test(u) && !/^https?:\/\/www\.w3\.org\/1999\/xlink$/.test(u),
    );
    assert.deepEqual(urls, [], `${f} links to another host`);
  }
});

test('example files are valid flows: unique ids, wires and pages that exist', () => {
  const all = files.flatMap((f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', f), 'utf8')));
  const ids = new Set(all.map((n) => n.id));
  assert.equal(ids.size, all.length, 'duplicate node ids');
  for (const n of all) {
    for (const out of n.wires ?? []) for (const to of out) assert.ok(ids.has(to), `${n.id} wires to missing ${to}`);
    if (n.page) assert.ok(ids.has(n.page), `${n.id}: page ${n.page} does not exist`);
  }
});

test('every page of an example belongs to a dashboard of the same file (an empty one makes every deploy ask to confirm)', () => {
  for (const f of files) {
    const nodes = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', f), 'utf8'));
    const bases = new Set(nodes.filter((n) => n.type === 'tessera-base').map((n) => n.id));
    for (const n of nodes.filter((n) => n.type === 'tessera-page'))
      assert.ok(bases.has(n.base), `${f}: page ${n.id} has base "${n.base}", not a tessera-base of the file`);
  }
});

test('widget tags in the examples name a tessera-tags node and a tag it lists (#158)', () => {
  const all = files.flatMap((f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', f), 'utf8')));
  const known = new Set(
    all.filter((n) => n.type === 'tessera-tags').flatMap((n) => (n.tagList ?? []).map((t) => `${n.name}/${t.name}`)),
  );
  const bound = all.filter((n) => n.tag);
  assert.ok(bound.length >= 4, 'the tags example binds widgets by tag');
  for (const n of bound) assert.ok(known.has(n.tag), `${n.id}: ${n.tag} is not in a tags node's tagList`);
});
