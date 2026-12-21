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
  --from <auto|d1|d2>    source dialect (default: auto; a mixed flow needs an explicit d1 or d2)
  --out <file>           output file (default: stdout as pure JSON)
  --report <file>        write the full Markdown report to this file
  --path <segment>       dashboard mount segment (default: tessera)
  --title <name>         dashboard title (default: source site name, else "Tessera")
  --sections             add a tessera-section for each named group (default: groups are only dissolved)
  --help                 this text

A mixed flow (Dashboard 1 and 2 nodes) can be converted once per dialect: run it with --from d1 and again
with --from d2; each run keeps and marks the other dialect's nodes.

Exit codes:
  0  full conversion (every dashboard node converted; spacer removals do not count)
  2  partial (≥1 node kept unconverted)
  1  fatal (invalid JSON, unreadable input, no dashboard nodes, mixed dialects under auto, write failure)
`;

function fail(message, code = 1) {
  process.stderr.write(`tessera-flows-convert: ${message}\n\n${USAGE}`);
  process.exitCode = code;
  return;
}

const opts = {
  from: 'auto',
  out: null,
  report: null,
  path: 'tessera',
  title: 'Tessera',
  sections: false, // a boolean flag: the only option without a value
};
const args = process.argv.slice(2);
let inputPath = null;
let failed = false;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--help') {
    process.stdout.write(USAGE);
    process.exit(0);
  }
  if (a.startsWith('--')) {
    const name = a.slice(2);
    if (!Object.hasOwn(opts, name)) {
      fail(`unknown option ${a}`);
      failed = true;
      break;
    }
    if (typeof opts[name] === 'boolean') {
      opts[name] = true;
      continue;
    }
    if (i + 1 >= args.length || args[i + 1].startsWith('--')) {
      fail(`${a} needs a value`);
      failed = true;
      break;
    }
    opts[name] = args[++i];
  } else if (inputPath === null) {
    inputPath = a;
  } else {
    fail(`unexpected argument ${a}`);
    failed = true;
    break;
  }
}

if (!failed && !inputPath) {
  fail('input file required (or - for stdin)');
  failed = true;
}

if (failed) {
  // Let stderr drain, then exit
  process.exitCode = process.exitCode || 1;
} else {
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

  if (!failed) {
    // Parse JSON
    let input;
    try {
      input = JSON.parse(inputText);
    } catch (err) {
      fail(`invalid JSON: ${err.message}`);
    }

    if (!failed) {
      if (!Array.isArray(input)) {
        fail('input must be a JSON array of nodes');
      } else {
        // Convert
        const result = convert(input, {
          from: opts.from,
          path: opts.path,
          title: opts.title,
          sections: opts.sections,
        });

        if (result.exitCode === 1) {
          fail(result.error);
        } else {
          // Write output
          const outputJson = JSON.stringify(result.flows, null, 2);
          try {
            if (opts.out) {
              fs.writeFileSync(path.resolve(opts.out), outputJson, 'utf8');
            } else {
              // FIX: use writeSync to avoid truncation from process.exit after async write
              fs.writeSync(1, outputJson);
            }
          } catch (err) {
            fail(`cannot write output: ${err.message}`);
          }

          if (!failed) {
            // Report
            const reportMd = buildReportMarkdown(result.report);
            if (opts.report) {
              try {
                fs.writeFileSync(path.resolve(opts.report), reportMd, 'utf8');
              } catch (err) {
                // FIX: non-fatal report write failure — output was already written
                process.stderr.write(`tessera-flows-convert: warning: cannot write report: ${err.message}\n`);
              }
            }

            // Stderr summary
            for (const n of result.report.nodes) {
              if (n.action === 'kept') {
                process.stderr.write(`kept ${n.id} (${n.type}): ${n.reason}\n`);
              } else if (n.action === 'removed') {
                process.stderr.write(`removed ${n.id} (${n.type}): ${n.reason}\n`);
              }
            }
            const baseInfo = result.report.baseConverted
              ? `base: ${result.report.baseConverted} converted`
              : `base: ${result.report.baseGenerated} generated`;
            process.stderr.write(
              `\nConverted: ${result.report.converted}, kept: ${result.report.keptUnconverted}, ` +
                `spacers: ${result.report.spacersRemoved}, groups: ${result.report.groupsDissolved}, ` +
                (opts.sections
                  ? `sections: ${result.report.nodes.filter((n) => n.type === 'tessera-section').length}, `
                  : '') +
                `pages: ${result.report.pagesGenerated}, ${baseInfo}\n`,
            );
            process.stderr.write(`Exit code: ${result.exitCode} (${result.exitCode === 0 ? 'full' : 'partial'})\n`);

            process.exitCode = result.exitCode;
          }
        }
      }
    }
  }
}
