// The interface's texts (#98), read from the source: what test/i18n.test.js checks the translations against.
//
//   node ui/scripts/i18n-texts.mjs     every text, and on stderr the ones in the markup that don't go through t()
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
const phrase = (s) => /^[A-Z][a-z]+(?:$|[\s.,:…])/.test(s) || /^[a-z]+ [a-z ]+$/i.test(s);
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
        if (n.callee.name === 'Error') return;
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
    const isData = DATA.includes(f.slice(0, -3));
    if (!isData && !read(`lib/${f}`).includes("from './i18n.js'")) continue;
    const r = scanFile(`lib/${f}`);
    for (const x of isData ? [...r.texts, ...r.loose] : r.texts) texts.add(x);
  }
  texts.delete('');
  return { texts, bare, unimported };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { texts, bare } = interfaceTexts();
  console.log([...texts].join('\n'));
  console.error(bare.join('\n'));
}
