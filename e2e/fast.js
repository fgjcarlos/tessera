// `npm run e2e:fast [-- <n>] [filters]`: the suite with n Playwrights at once on this machine (2 by default). It is cut in
// small shards (`--shard`, as CI does) and each process takes the next one when it ends its own: the specs that open the
// editor are slow and come together, so one big shard each would leave a process waiting for the other. Every shard has
// its own Node-RED (global-setup.js) and its specs stay serial. About 0.8 GB of memory per process.
const { spawn } = require('node:child_process');
const path = require('node:path');

const args = process.argv.slice(2);
const n = /^[1-9]\d?$/.test(args[0]) ? Number(args.shift()) : 2;
const shards = n * 4;
const t0 = Date.now();
const took = (t) => `${Math.round((Date.now() - t) / 1000)} s`;

let ran = false; // some shard had tests: a filter that matches nothing is a failure, as in e2e

// A shard, its lines printed with its number; resolves with the exit code
const run = (i) =>
  new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [
        require.resolve('@playwright/test/cli'),
        'test',
        '-c',
        path.join(__dirname, 'playwright.config.js'),
        `--shard=${i}/${shards}`,
        `--output=${path.join(__dirname, 'test-results', `shard-${i}`)}`, // not shared: Playwright empties it first
        '--reporter=list',
        '--pass-with-no-tests', // a filter may leave a shard empty
        ...args,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    for (const s of ['stdout', 'stderr']) {
      let rest = '';
      child[s].on('data', (d) => {
        const lines = (rest + d).split('\n');
        rest = lines.pop();
        for (const l of lines) {
          ran ||= /^Running [1-9]/.test(l);
          process[s].write(`[${i}] ${l}\n`);
        }
      });
      child[s].on('end', () => rest && process[s].write(`[${i}] ${rest}\n`));
    }
    child.on('close', (code) => resolve(code ?? 1));
  });

let next = 1;
const failed = [];
async function worker() {
  while (next <= shards) {
    const i = next++;
    const t = Date.now();
    if (await run(i)) failed.push(i);
    console.log(`[${i}] shard ${i}/${shards} in ${took(t)}`);
  }
}
Promise.all(Array.from({ length: n }, worker)).then(() => {
  const end = failed.length ? `failed in shard ${failed.join(', ')}` : ran ? 'all passed' : 'no test matched';
  console.log(`${took(t0)} with ${n} at once: ${end}`);
  process.exitCode = ran && !failed.length ? 0 : 1;
});
