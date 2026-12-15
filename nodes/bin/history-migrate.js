#!/usr/bin/env node
'use strict';

// tessera-history-migrate: copies the built-in tag history into another store (#300). See the Tag history guide.

const os = require('node:os');
const path = require('node:path');
const { getHistoryStore } = require('../lib/history-store');
const { migrate } = require('../lib/history-migrate');

const USAGE = `Usage: tessera-history-migrate [--user-dir <dir>] [--to <store> | --store-module <file>]

Copies the tag history of the built-in store (<user-dir>/tessera-history) into another store.
Switch the tessera-history node to the new store and deploy first: then only what is older than
the first sample the new store has is copied, so there is no gap and nothing is copied twice.
Running it again copies nothing; a run that stopped halfway is finished by running it again.

  --user-dir <dir>       the Node-RED user directory (default: ~/.node-red)
  --to <store>           a store of the package (default: sqlite)
  --store-module <file>  a file whose module.exports is a store factory, (options) => store
  --help                 this text
`;

function fail(message) {
  process.stderr.write(`tessera-history-migrate: ${message}\n\n${USAGE}`);
  process.exit(1);
}

const opts = { 'user-dir': path.join(os.homedir(), '.node-red'), to: 'sqlite', 'store-module': null };
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const name = args[i].replace(/^--/, '');
  if (args[i] === '--help') {
    process.stdout.write(USAGE);
    process.exit(0);
  }
  if (!args[i].startsWith('--') || !Object.hasOwn(opts, name)) fail(`unknown option ${args[i]}`);
  if (i + 1 >= args.length || args[i + 1].startsWith('--')) fail(`--${name} needs a value`);
  opts[name] = args[++i];
}

if (opts['store-module'] && args.includes('--to')) fail('--to and --store-module cannot be used together');

async function main() {
  const userDir = path.resolve(opts['user-dir']);
  const label = opts['store-module'] ? path.resolve(opts['store-module']) : opts.to;
  const factory = opts['store-module'] ? require(label) : getHistoryStore(opts.to);
  if (typeof factory !== 'function') fail(`store "${label}" is not registered`);
  const store = await factory({ userDir });
  const report = await migrate({
    userDir,
    store,
    onTag: (tag, n) => process.stdout.write(`${tag}: ${n} samples\n`),
  });
  for (const id of report.skipped)
    process.stderr.write(`skipped ${id}: a tag name this long is kept only as a hash, so it is not known\n`);
  process.stdout.write(`\nCopied ${report.copied} samples of ${report.tags} tags into "${label}".\n`);
}

main().catch((err) => {
  process.stderr.write(`tessera-history-migrate: ${err.message}\n`);
  process.exit(1);
});
