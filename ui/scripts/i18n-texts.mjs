// The interface's texts (#98), read from the source: what test/i18n.test.js checks the translations against.
//
//   node ui/scripts/i18n-texts.mjs     every text, and on stderr the ones in the markup that don't go through t()
//   … --builder                        the same for the builder
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'svelte/compiler';
import { KINDS } from '../src/lib/equipment-kinds.js';
import { PATTERNS } from '../src/lib/i18n-msg.js';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
/** What the dashboard shows, without the builder. */
export const files = () => [
  'App.svelte',
  ...['Notifications', 'StatusPill', 'ThemeToggle', 'FullscreenToggle', 'PageView'].map((n) => `shell/${n}.svelte`),
  ...['widgets', 'lib'].flatMap((dir) =>
    fs
      .readdirSync(path.join(SRC, dir))
      .filter((f) => f.endsWith('.svelte'))
      .map((f) => `${dir}/${f}`),
  ),
];

const SHOWN = new Set(['aria-label', 'aria-valuetext', 'aria-roledescription', 'title', 'placeholder', 'alt', 'label']);
const word = (s) => /[A-Za-z]{2}/.test(s);
/** A phrase someone reads, not a key, a class or a code: starts with a capital, or has words apart. */
const phrase = (s) => /^[A-Z][a-z]+(?:$|[\s.,:;…-])/.test(s) || /^[a-z]+ [a-z ]+$/i.test(s) || /^\d\+ [a-z]/.test(s);
/** The literals an argument of t() can be. */
const strings = (n) =>
  n?.type === 'Literal'
    ? [n.value]
    : n?.type === 'ConditionalExpression'
      ? [...strings(n.consequent), ...strings(n.alternate)]
      : n?.type === 'LogicalExpression'
        ? [...strings(n.left), ...strings(n.right)]
        : [];

/**
 * Of a component or a module: `texts`, the literals t() gets; `bare`, the ones in the markup outside t(); `loose`, the phrases
 * in the code outside t(), which something translates later by name (a label in a table) or nobody reads.
 */
export function scan(source) {
  const texts = new Set();
  const bare = [];
  const loose = new Set();
  let called = false; // t() is called…
  let imported = false; // …and this is where it comes from: without it the text breaks the component when it shows
  const line = (n) => source.slice(0, n.start).split('\n').length;
  // `where`: 'shown' (markup and the attributes read aloud), 'code' or '' (a class, a style, a comparison)
  const walk = (n, where) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach((c) => walk(c, where));
    const say = (s) => (where === 'shown' ? bare.push(`${line(n)}: ${s.trim()}`) : loose.add(s));
    switch (n.type) {
      case 'CallExpression':
        if (n.callee.name === 't') {
          called = true;
          strings(n.arguments[0]).forEach((s) => texts.add(s));
          return walk(n.arguments.slice(1), 'code');
        }
        if (n.callee.object?.name === 'console') return;
        break;
      case 'NewExpression':
        if (/Error$/.test(n.callee.name)) return walk(n.arguments, ''); // English for the console, t() for the page
        break;
      case 'ImportDeclaration':
        imported ||= n.specifiers.some((x) => x.local.name === 't');
        return;
      case 'StyleDirective':
      case 'ClassDirective':
        return;
      case 'Attribute':
        return n.value === true ? undefined : walk(n.value, SHOWN.has(n.name) ? 'shown' : 'attr');
      case 'Text':
        return where === 'shown' && word(n.data) ? say(n.data) : undefined;
      case 'Literal':
        return where && where !== 'attr' && typeof n.value === 'string' && phrase(n.value) ? say(n.value) : undefined;
      case 'TemplateLiteral':
        if (where === 'shown') for (const q of n.quasis) if (word(q.value.cooked)) say(q.value.cooked);
        return walk(n.expressions, where);
      case 'ConditionalExpression':
        return (walk(n.test, ''), walk(n.consequent, where), walk(n.alternate, where));
      case 'BinaryExpression':
        return n.operator === '+' ? (walk(n.left, where), walk(n.right, where)) : undefined;
      case 'ArrowFunctionExpression':
      case 'BlockStatement':
        where = where === 'attr' ? 'code' : where && 'code';
        break;
      case 'Property':
        return walk(n.value, where);
    }
    for (const k of Object.keys(n)) if (!['css', 'metadata', 'loc', 'comments'].includes(k)) walk(n[k], where);
  };
  const ast = parse(source, { modern: true });
  walk(ast.instance?.content.body, 'code');
  walk(ast.module?.content.body, 'code');
  walk(ast.fragment.nodes, 'shown');
  return { texts, bare, loose, unimported: called && !imported };
}

const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');
const scanFile = (f) => scan(f.endsWith('.js') ? `<script>${read(f)}</script>` : read(f));
const libs = () => fs.readdirSync(path.join(SRC, 'lib')).filter((f) => f.endsWith('.js'));

/** Modules whose texts are translated by the component that shows them (`msg`, or t() of a label). */
const DATA = ['alarms', 'validate', 'form', 'table-edit', 'datetime', 'synoptic-faceplate', 'equipment'];
/** Phrases in the code that nobody reads. */
const NOT_SHOWN = /^(Pick$|Enter|Escape|Tab$|Home|End$|Delete$|Submit$|Add$|Cancel$|Arrow|SVG|Alarm$)/;

/** Words t() gets from a variable: the levels of a gauge, an alarm's severity, a limit, the properties of the symbols. */
const WORDS =
  'saved rejected warn alarm critical major minor info low high fault running value level open on off manual auto active text flow'.split(
    ' ',
  );

/** Why the server refused something: the literals of nodes/data.js and nodes/lib/upload.js that reach the browser. */
function serverTexts() {
  const src = ['data.js', 'lib/upload.js']
    .map((f) => fs.readFileSync(path.join(SRC, '..', '..', 'nodes', f), 'utf8'))
    .join('\n');
  const re = /(?:refuse\(|reason: |httpError\(\d+, |&& |\? |: |return \[)'([A-Z][a-z]* [^']+)'/g;
  return [...src.matchAll(re)].map((m) => m[1]);
}

/** The names and states of the equipment templates. */
const kindTexts = () =>
  Object.values(KINDS).flatMap((k) => [
    k.label,
    ...Object.values(k.signals).flatMap((d) => [d.label, ...(d.texts ?? [])]),
  ]);

/** Everything the dashboard says in English: { texts, bare: ['file:line: text'], unimported: ['file'] }. */
export function interfaceTexts() {
  const texts = new Set([...WORDS, ...PATTERNS, ...serverTexts(), ...kindTexts()]);
  const bare = [];
  const unimported = [];
  for (const f of files()) {
    const r = scanFile(f);
    for (const x of [...r.texts, ...r.loose]) if (r.texts.has(x) || !NOT_SHOWN.test(x)) texts.add(x);
    bare.push(...r.bare.map((b) => `${f}:${b}`));
    if (r.unimported) unimported.push(f);
  }
  for (const f of libs()) {
    if (BUILDER_LIBS.includes(f.slice(0, -3))) continue;
    const isData = DATA.includes(f.slice(0, -3));
    if (!isData && !read(`lib/${f}`).includes("from './i18n.js'")) continue;
    const r = scanFile(`lib/${f}`);
    for (const x of isData ? [...r.texts, ...r.loose] : r.texts) texts.add(x);
  }
  texts.delete('');
  return { texts, bare, unimported };
}

// ------------------------------------------------------------ the builder
/** What only the builder shows, the synoptic editor included. */
export const builderFiles = () =>
  ['shell', 'builder', 'builder/synoptic'].flatMap((dir) =>
    fs
      .readdirSync(path.join(SRC, dir))
      .filter((f) => /\.(svelte|js)$/.test(f))
      .map((f) => `${dir}/${f}`)
      .filter((f) => !files().includes(f)),
  );
const BUILDER_LIBS = ['layout.svelte', 'layers', 'brand-edit', 'media-request.svelte', 'versions-request.svelte'];

/** Words t() gets from a variable: kinds of field, colours, the quality of a tag, a notification's look, the type of a property. */
const BUILDER_WORDS =
  'text number boolean date badge time datetime toggle select good bad uncertain stale toast dialog success warning error accent neutral danger teal blue violet amber any none normal ok muted pipe belt signal'.split(
    ' ',
  );
/** Phrases in the code of the builder that are keys or defaults of the nodes, not its interface. */
const NOT_BUILDER =
  /^(Enter|Escape|Tab|Home|End|Delete|Control|Ctrl|Del|time zone|template page( block)?|Files|Arrow\w*|Backspace|Plant Sans)$/;

/** The labels of the tables the builder reads (the catalog, the layouts, the settings). */
async function tableTexts() {
  const lib = (f) => import(`../src/lib/${f}.js`);
  const { CATEGORIES, CATALOG, FIELDS, PAGE_TEMPLATES, PAYLOAD_TYPES } = await lib('catalog');
  const { REGIONS, NAV_STYLES, TEMPLATES } = await lib('regions');
  const { LANGS } = await lib('rules');
  const { GRIDS } = await lib('grid');
  const { TABS } = await lib('settings-tabs');
  const labels = (...tables) => tables.flatMap((x) => Object.values(x)).map((x) => x.label);
  return [
    ...labels(CATEGORIES, CATALOG, PAGE_TEMPLATES, PAYLOAD_TYPES, REGIONS, NAV_STYLES, TEMPLATES, GRIDS, TABS),
    ...labels(LANGS.slice(0, 1)), // the others are the languages' own names
    ...[...Object.values(CATALOG), ...PAGE_TEMPLATES].map((x) => x.description),
    ...Object.values(FIELDS)
      .flat()
      .flatMap((f) => [
        f.label,
        f.group,
        f.placeholder,
        ...(f.options ?? []).flatMap((o) => (typeof o === 'string' ? [o] : [o.label, o.group])),
      ]),
  ].filter((x) => x && word(x));
}

/** The names of the symbols that ship with Tessera, and their categories. */
function symbolTexts() {
  const dir = path.join(SRC, '..', 'symbols', 'core');
  const all = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  return all.flatMap((m) => [m.label, m.category[0].toUpperCase() + m.category.slice(1)]).concat('Other');
}

/** The names, codes and samples of those tables that are the same in every language. */
const SAME = (x) =>
  !/[a-z]{2}/.test(x) ||
  /^(https?:|\.csv|#|\{\{|RAS1|PLC1|msg\.|tessera-|Tessera$|Svelte$|px$|iPhone|iPad|Pixel|Galaxy)/.test(x);

/** Everything the builder says in English that the dashboard doesn't: { texts, bare, unimported }. */
export async function builderTexts() {
  const { PATTERNS: schedule } = await import('../src/builder/i18n.js');
  const texts = new Set([...BUILDER_WORDS, ...schedule, ...(await tableTexts()), ...symbolTexts()]);
  const bare = [];
  const unimported = [];
  for (const f of [...builderFiles(), ...BUILDER_LIBS.map((l) => `lib/${l}.js`)]) {
    const r = scanFile(f);
    // brand-edit.js holds font stacks, layout.svelte.js the defaults of a new page: only what t() gets, and the messages
    const loose = [...r.loose].filter(
      (x) => !NOT_BUILDER.test(x) && !x.includes(', sans-serif') && !x.endsWith(', serif'),
    );
    for (const x of [...r.texts, ...(f === 'lib/layout.svelte.js' ? [] : loose)]) texts.add(x);
    // `issue-` is the start of an id, px and ms are units, true and false the values a tag holds
    bare.push(
      ...r.bare.filter((b) => !/: (px|ms|true|false|Tessera|ISA-101|[a-z-]+-)$/.test(b)).map((b) => `${f}:${b}`),
    );
    if (r.unimported) unimported.push(f);
  }
  const dashboard = interfaceTexts().texts;
  for (const x of texts) if (!x || SAME(x) || dashboard.has(x)) texts.delete(x);
  return { texts, bare, unimported };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { texts, bare } = process.argv.includes('--builder') ? await builderTexts() : interfaceTexts();
  console.log([...texts].join('\n'));
  console.error(bare.join('\n'));
}
