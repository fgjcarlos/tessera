#!/usr/bin/env node
'use strict';

// tessera-flows-convert: converts Dashboard 1/2 flows.json → Tessera skeleton (#309).
// Thin CLI wrapper around nodes/lib/flows-convert.js.

const fs = require('node:fs');
const path = require('node:path');
const { convert, buildReportMarkdown } = require('../lib/flows-convert');

const USAGE = `Usage: tessera-flows-convert <input.json|-> [options]

Converts a Dashboard 1 (ui_*) or Dashboard 2 (ui-*) flow into a Tessera skeleton.

Arguments:
  <input.json|->         input flow file, or - for stdin

Options:
  --from <auto|d1|d2>    source dialect (default: auto)
  --out <file>           output file (default: stdout as pure JSON)
  --report <file>        write the full Markdown report to this file
  --path <segment>       dashboard mount segment (default: tessera)
  --title <name>         dashboard title (default: source site name, else "Tessera")
  --help                 this text

Exit codes:
  0  full conversion (every dashboard node converted; spacer removals do not count)
  2  partial (≥1 node kept unconverted)
  1  fatal (invalid JSON, unreadable input, no dashboard nodes, mixed dialects under auto, write failure)
`;

function fail(message, code = 1) {
  process.stderr.write(`tessera-flows-convert: ${message}\n\n${USAGE}`);
  process.exit(code);
}

const opts = {
  from: 'auto',
  out: null,
  report: null,
  path: 'tessera',
  title: 'Tessera',
};
const args = process.argv.slice(2);
let inputPath = null;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--help') {
    process.stdout.write(USAGE);
    process.exit(0);
  }
  if (a.startsWith('--')) {
    const name = a.slice(2);
    if (!Object.hasOwn(opts, name)) fail(`unknown option ${a}`);
    if (i + 1 >= args.length || args[i + 1].startsWith('--')) fail(`${a} needs a value`);
    opts[name] = args[++i];
  } else if (inputPath === null) {
    inputPath = a;
  } else {
    fail(`unexpected argument ${a}`);
  }
}

if (!inputPath) fail('input file required (or - for stdin)');

// Read input
let inputText;
try {
  if (inputPath === '-') {
    inputText = fs.readFileSync(0, 'utf8');
  } else {
    inputText = fs.readFileSync(path.resolve(inputPath), 'utf8');
  }
} catch (err) {
  fail(`cannot read input: ${err.message}`);
}

// Parse JSON
let input;
try {
  input = JSON.parse(inputText);
} catch (err) {
  fail(`invalid JSON: ${err.message}`);
}

if (!Array.isArray(input)) {
  fail('input must be a JSON array of nodes');
}

// Convert
const result = convert(input, {
  from: opts.from,
  path: opts.path,
  title: opts.title,
});

if (result.exitCode === 1) {
  fail(result.error);
}

// Write output
const outputJson = JSON.stringify(result.flows, null, 2);
try {
  if (opts.out) {
    fs.writeFileSync(path.resolve(opts.out), outputJson, 'utf8');
  } else {
    process.stdout.write(outputJson);
  }
} catch (err) {
  fail(`cannot write output: ${err.message}`);
}

// Report
const reportMd = buildReportMarkdown(result.report);
if (opts.report) {
  try {
    fs.writeFileSync(path.resolve(opts.report), reportMd, 'utf8');
  } catch (err) {
    fail(`cannot write report: ${err.message}`);
  }
}

// Stderr summary
for (const n of result.report.nodes) {
  if (n.action === 'kept') {
    process.stderr.write(`kept ${n.id} (${n.type}): ${n.reason}\n`);
  } else if (n.action === 'removed') {
    process.stderr.write(`removed ${n.id} (${n.type}): spacer\n`);
  }
}
process.stderr.write(
  `\nConverted: ${result.report.converted}, kept: ${result.report.keptUnconverted}, ` +
    `spacers: ${result.report.spacersRemoved}, groups: ${result.report.groupsDissolved}, ` +
    `pages: ${result.report.pagesGenerated}, base: ${result.report.baseGenerated}\n`,
);
process.stderr.write(`Exit code: ${result.exitCode} (${result.exitCode === 0 ? 'full' : 'partial'})\n`);

process.exit(result.exitCode);
