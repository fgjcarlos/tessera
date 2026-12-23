#!/usr/bin/env node
'use strict';
// npm create tessera-widget@latest [name] -- [options]: asks what is missing and writes the package (lib/scaffold.js).
const path = require('node:path');
const { parseArgs } = require('node:util');
const { createInterface } = require('node:readline/promises');
const { CATEGORIES, CHECKS, names, defaultLabel, create } = require('../lib/scaffold');

const HELP = `Usage: npm create tessera-widget@latest [name] -- [options]

  name                 my-widget or @scope/my-widget
  --label <text>       name shown in the palette
  --icon <name>        Lucide icon (https://lucide.dev/icons/)
  --category <id>      ${CATEGORIES.join(', ')}
  --svelte             write the browser part in Svelte and TypeScript, built with Vite
  -y, --yes            don't ask: use the defaults for what is not given
  -h, --help`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      label: { type: 'string' },
      icon: { type: 'string' },
      category: { type: 'string' },
      svelte: { type: 'boolean' },
      yes: { type: 'boolean', short: 'y' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return console.log(HELP);
  if (positionals.length > 1) throw new Error(`Only one name, please: ${positionals.join(' ')}`);

  const interactive = process.stdin.isTTY && process.stdout.isTTY && !values.yes;
  const rl = interactive && createInterface({ input: process.stdin, output: process.stdout });
  // A value given in the command line is checked and not asked; a wrong answer is asked again.
  const ask = async (key, question, given, fallback) => {
    if (given !== undefined || !rl) {
      const value = given ?? fallback;
      const error = CHECKS[key](value);
      if (error) throw new Error(error);
      return value;
    }
    for (;;) {
      const value = (await rl.question(`${question} (${fallback}): `)).trim() || fallback;
      const error = CHECKS[key](value);
      if (!error) return value;
      console.log(`  ${error}`);
    }
  };

  try {
    const name = await ask('name', 'Name', positionals[0], 'my-widget');
    const label = await ask('label', 'Label', values.label, defaultLabel(name));
    const icon = await ask('icon', 'Icon, from lucide.dev/icons', values.icon, 'puzzle');
    const category = await ask('category', `Category: ${CATEGORIES.join(', ')}`, values.category, 'extensions');
    const svelte =
      values.svelte ?? (rl ? /^y/i.test(await rl.question('Svelte and TypeScript, built with Vite? (y/N): ')) : false);

    const dir = path.resolve(names(name).dir);
    const { pkg, files } = create(dir, { name, label, icon, category, svelte });
    const where = path.relative(process.cwd(), dir) || '.';
    console.log(`\n${pkg} is in ${where} (${files.length} files). Next:\n`);
    console.log(`  cd ${where}\n  npm install\n  npm run dev\n`);
    console.log('npm run dev opens a Node-RED just for this widget. The README has the rest: test, publish, palette.');
  } finally {
    if (rl) rl.close();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
