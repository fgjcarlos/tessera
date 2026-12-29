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
// every examples/**/*.json, relative to examples/ (Node-RED lists *.json in subfolders too)
const walk = (dir) =>
  fs
    .readdirSync(path.join(ROOT, 'examples', dir), { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.json') ? [path.join(dir, e.name)] : [],
    );
const files = walk('').sort();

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

test('every inject of an example passes the editor check: repeat is "" or seconds (a missing repeat shows the red triangle)', () => {
  for (const f of files) {
    for (const n of JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', f), 'utf8'))) {
      if (n.type !== 'inject') continue;
      // the rule of repeat.validate in Node-RED's 20-inject.html
      const ok = n.repeat === '' || (/^\d+(\.\d+)?$/.test(String(n.repeat)) && n.repeat >= 0 && n.repeat <= 2147483);
      assert.ok(ok, `${f}: inject ${n.id} has repeat ${JSON.stringify(n.repeat)}`);
    }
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
  const known = new Set([
    ...all.filter((n) => n.type === 'tessera-tags').flatMap((n) => (n.tagList ?? []).map((t) => `${n.name}/${t.name}`)),
    // a tessera-schedule node writes its tag itself (no tags node lists it)
    ...all.filter((n) => n.type === 'tessera-schedule' && n.tag).map((n) => n.tag),
  ]);
  const bound = all.filter((n) => n.tag);
  assert.ok(bound.length >= 4, 'the tags example binds widgets by tag');
  const { configFor } = require('../nodes/lib/instances');
  const pages = new Map(all.map((n) => [n.id, n]));
  for (const n of bound)
    // #461: on a page with instances a `~/` tag is one per instance
    for (const { tag } of pages.get(n.page)?.instances?.map((i) => configFor(n, i)) ?? [n])
      assert.ok(known.has(tag), `${n.id}: ${tag} is not in a tags node's tagList`);
  // an alarm rule names its tag the same way
  for (const n of all.filter((n) => n.type === 'tessera-alarm-rules'))
    for (const r of n.rules) assert.ok(known.has(r.tag), `${n.id}: rule tag ${r.tag} is not in a tags node's tagList`);
  // #461: an alarm list or an audio of one machine has a rule there, in every instance of its page
  const { isUnder, prefixOf } = require('../nodes/lib/alarm-source');
  for (const n of all.filter((n) => n.prefix && n.source && /-(alarms|audio)$/.test(n.type)))
    for (const c of pages.get(n.page)?.instances?.map((i) => configFor(n, i)) ?? [n])
      assert.ok(
        pages.get(n.source).rules.some((r) => isUnder(r.tag, prefixOf(c))),
        `${n.id}: no rule under ${c.prefix}`,
      );
});

// ---------------------------------------------------------------------------------------------
// The examples battery (see examples/README.md for the conventions this checks).
// `problems(examples)` takes { 'relative/file.json': nodes } and returns what is wrong, so the
// rules themselves are tested below with broken input, not only with the real files.

// Written before the battery: they sit at the root of examples/ and are exempt from the naming
// and id-prefix rules (e2e specs and the docs load them by path).
const LEGACY = ['equipment-demo.json', 'tessera-demo.json', 'tessera-tags.json'];
const CONFIG = ['tessera-base', 'tessera-page'];
const STANDARD = ['id', 'type', 'z', 'x', 'y', 'wires', 'g', 'd', 'l'];
// Examples simulate with inject and function nodes: nothing here reaches a network, a disk or a process.
const OFFLINE_ONLY =
  /^(http request|mqtt in|mqtt out|mqtt-broker|websocket in|websocket out|websocket-listener|websocket-client|tcp in|tcp out|tcp request|udp in|udp out|exec|file|file in|watch|e-mail|e-mail in)$/;
const NO_IO_IN_CODE = /require\(|fetch\(|https?|XMLHttpRequest|WebSocket|child_process/;

const defaultsOfAll = async () => {
  const { editorDefaults, editorHtml } = await import('../ui/scripts/build-catalog.mjs');
  return editorDefaults(editorHtml(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))));
};

function problems(examples, defaults) {
  const out = [];
  const owner = new Map(); // id -> file
  const pagePaths = new Map(); // page path -> file
  const tagNames = new Map();
  for (const [file, nodes] of Object.entries(examples)) {
    const bad = (m) => out.push(`${file}: ${m}`);
    const legacy = LEGACY.includes(file);
    if (!legacy && !/^\d\d [A-Z][A-Za-z0-9 &-]*[/\\][A-Z][A-Za-z0-9 &-]*\.json$/.test(file))
      bad('is not examples/<NN Group>/<Name>.json (or a legacy file at the root)');
    if (!Array.isArray(nodes) || !nodes.every((n) => n && typeof n.id === 'string' && typeof n.type === 'string')) {
      bad('is not an array of nodes with an id and a type');
      continue;
    }
    const byId = new Map();
    for (const n of nodes) {
      if (byId.has(n.id)) bad(`id ${n.id} is used twice`);
      byId.set(n.id, n);
      if (owner.has(n.id) && owner.get(n.id) !== file) bad(`id ${n.id} is also in ${owner.get(n.id)}`);
      owner.set(n.id, file);
    }
    const tabs = nodes.filter((n) => n.type === 'tab');
    if (tabs.length !== 1) bad(`has ${tabs.length} tabs, one flow per example`);
    if (!nodes.some((n) => n.type === 'comment' && n.z === tabs[0]?.id)) bad('has no comment node on its tab');
    if (nodes.filter((n) => n.type === 'tessera-base').length !== 1) bad('needs exactly one tessera-base');
    if (!legacy) {
      const slug = /^ex_([a-z0-9]+)_tab$/.exec(tabs[0]?.id)?.[1];
      if (!slug) bad(`tab id ${tabs[0]?.id} is not ex_<slug>_tab`);
      else {
        for (const n of nodes) if (!n.id.startsWith(`ex_${slug}_`)) bad(`id ${n.id} does not start with ex_${slug}_`);
      }
    }
    for (const n of nodes) {
      const at = (m) => bad(`${n.id}: ${m}`);
      for (const wire of n.wires ?? []) for (const to of wire) if (!byId.has(to)) at(`wires to missing ${to}`);
      if (n.type !== 'tab' && !CONFIG.includes(n.type) && n.z !== tabs[0]?.id)
        at(`z ${n.z} is not the tab of the file`);
      if (CONFIG.includes(n.type) && n.z) at('a dashboard config node has no z');
      if (n.type === 'function') {
        if (!legacy && NO_IO_IN_CODE.test(n.func ?? '')) at('function code uses I/O or a URL');
        if (/require\(|fetch\(/.test(n.func ?? '')) at('function code uses require( or fetch(');
      }
      if (!legacy && OFFLINE_ONLY.test(n.type)) at(`${n.type} is not offline: simulate with inject and function`);
      if (!n.type.startsWith('tessera-')) continue;
      const defs = defaults[n.type];
      if (!defs) {
        at(`${n.type} is not a registered node type`);
        continue;
      }
      for (const k of Object.keys(n))
        if (!STANDARD.includes(k) && !(k in defs)) at(`config key ${k} is not in the ${n.type} defaults`);
      for (const [k, d] of Object.entries(defs)) {
        if (!d.type) continue;
        if (n[k] && byId.get(n[k])?.type !== d.type) at(`${k} "${n[k]}" is not a ${d.type} of the file`);
        if (d.required && !n[k]) at(`${k} is required`);
      }
      if (n.type === 'tessera-base' && (n.path ?? 'tessera') !== 'tessera')
        at(`path ${n.path}: the hub has one dashboard (one socket at /<path>/ws), every example uses /tessera`);
      if (n.type === 'tessera-page') {
        if (!n.path) at('a page needs a path');
        else if (pagePaths.has(n.path) && pagePaths.get(n.path) !== file)
          at(`page path ${n.path} is also in ${pagePaths.get(n.path)}`);
        pagePaths.set(n.path, file);
      }
      if (n.type === 'tessera-tags') {
        if (tagNames.has(n.name) && tagNames.get(n.name) !== file)
          at(`tags name ${n.name} is also in ${tagNames.get(n.name)}`);
        tagNames.set(n.name, file);
      }
    }
  }
  return out;
}

const loadAll = () =>
  Object.fromEntries(files.map((f) => [f, JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', f), 'utf8'))]));

test('the battery: examples live in numbered groups, one importable flow each', () => {
  const grouped = files.filter((f) => !LEGACY.includes(f));
  assert.deepEqual(
    files.filter((f) => !f.includes(path.sep) && !LEGACY.includes(f)),
    [],
    'a loose file at the root of examples/',
  );
  assert.ok(grouped.includes(path.join('01 Getting started', 'Getting started.json')));
  assert.ok(grouped.includes(path.join('01 Getting started', 'Message contract.json')));
});

test('every example passes the battery rules (structure, types, config keys, references, isolation, offline)', async () => {
  assert.deepEqual(problems(loadAll(), await defaultsOfAll()), []);
});

test('the battery rules catch what they are for', async () => {
  const defaults = await defaultsOfAll();
  const ok = () => [
    { id: 'ex_a_tab', type: 'tab' },
    { id: 'ex_a_c', type: 'comment', z: 'ex_a_tab' },
    { id: 'ex_a_base', type: 'tessera-base', path: 'tessera' },
    { id: 'ex_a_page', type: 'tessera-page', base: 'ex_a_base', path: 'ex-a' },
    { id: 'ex_a_stat', type: 'tessera-stat', z: 'ex_a_tab', page: 'ex_a_page', width: 3, wires: [] },
    { id: 'ex_a_fn', type: 'function', z: 'ex_a_tab', func: 'return msg;', wires: [['ex_a_stat']] },
  ];
  const file = '01 Group/A.json';
  assert.deepEqual(problems({ [file]: ok() }, defaults), []);
  const run = (edit) => {
    const nodes = ok();
    edit(nodes);
    return problems({ [file]: nodes }, defaults).join('\n');
  };
  assert.match(
    run((n) => (n[4].nope = 1)),
    /config key nope is not in the tessera-stat defaults/,
  );
  assert.match(
    run((n) => (n[4].type = 'tessera-nope')),
    /tessera-nope is not a registered node type/,
  );
  assert.match(
    run((n) => (n[5].wires = [['ghost']])),
    /wires to missing ghost/,
  );
  assert.match(
    run((n) => (n[4].page = 'ex_a_stat')),
    /page "ex_a_stat" is not a tessera-page/,
  );
  assert.match(
    run((n) => (n[4].page = '')),
    /page is required/,
  );
  assert.match(
    run((n) => (n[3].base = 'ghost')),
    /base "ghost" is not a tessera-base of the file/,
  );
  assert.match(
    run((n) => n.splice(1, 1)),
    /no comment node/,
  );
  assert.match(
    run((n) => n.push({ id: 'ex_a_tab2', type: 'tab' })),
    /2 tabs/,
  );
  assert.match(
    run((n) => (n[2].path = 'plant')),
    /every example uses \/tessera/,
  );
  assert.match(
    run((n) => (n[5].func = "fetch('x')")),
    /function code uses/,
  );
  assert.match(
    run((n) => (n[5].func = '// see https://x.test\nreturn msg;')),
    /function code uses/,
  );
  assert.match(
    run((n) => n.push({ id: 'ex_a_req', type: 'http request', z: 'ex_a_tab' })),
    /not offline/,
  );
  assert.match(
    run((n) => (n[4].id = 'other_stat')),
    /does not start with ex_a_/,
  );
  assert.match(
    run((n) => n.push({ ...n[4] })),
    /used twice/,
  );
  assert.match(
    run((n) => (n[4].z = 'elsewhere')),
    /not the tab of the file/,
  );
  assert.match(
    run((n) => (n[2].z = 'ex_a_tab')),
    /no z/,
  );
  assert.match(problems({ 'Loose.json': ok() }, defaults).join('\n'), /is not examples\/<NN Group>\/<Name>\.json/);

  // across examples: ids (so prefixes), page paths, tag names
  const rename = (n) => JSON.parse(JSON.stringify(n).replaceAll('ex_a_', 'ex_b_'));
  const two = (a, b) => problems({ [file]: a, '01 Group/B.json': b }, defaults).join('\n');
  assert.match(two(ok(), rename(ok())), /page path ex-a is also in 01 Group\/A\.json/);
  const b = rename(ok());
  b[3].path = 'ex-b';
  assert.equal(two(ok(), b), '', 'two examples that share nothing side by side');
  const sameId = rename(ok());
  sameId[3].path = 'ex-b';
  sameId[4].id = 'ex_a_stat';
  assert.match(two(ok(), sameId), /id ex_a_stat is also in/);
  const tags = (n, id) => n.push({ id, type: 'tessera-tags', z: n[0].id, name: 'PLC', wires: [] });
  const ta = ok();
  const tb = rename(ok());
  tb[3].path = 'ex-b';
  tags(ta, 'ex_a_tags');
  tags(tb, 'ex_b_tags');
  assert.match(two(ta, tb), /tags name PLC is also in/);
});

test('the template gallery shows every template, and its pictures, flows and sections exist (#311)', async () => {
  const { TEMPLATES } = await import('../docs/src/lib/templates.js');
  const slug = (f) =>
    path
      .basename(f, '.json')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');
  const grouped = files.filter((f) => f.includes(path.sep));
  assert.equal(
    new Set(grouped.map(slug)).size,
    grouped.length,
    'two examples with the same name: one flow would hide the other',
  );
  const shown = TEMPLATES.map((t) => t.slug);
  for (const f of grouped.filter((f) => f.startsWith('08 Templates')))
    assert.ok(shown.includes(slug(f)), `${f} is not in docs/src/lib/templates.js`);
  const guide = fs.readFileSync(path.join(ROOT, 'docs/src/content/docs/guides/examples.mdx'), 'utf8');
  for (const s of shown) {
    assert.ok(
      grouped.some((f) => slug(f) === s),
      `no example ${s}`,
    );
    assert.ok(fs.existsSync(path.join(ROOT, `docs/public/img/examples/${s}.jpg`)), `no picture of ${s}`);
    assert.ok(guide.includes(`slug="${s}"`), `no section of ${s} in the Examples guide`);
  }
});
