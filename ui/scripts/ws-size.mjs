// WebSocket payload sizes (issue #201): what a browser receives from the hub, as a table.
//
//   node ui/scripts/ws-size.mjs [seconds]      (npm run ws-size; no build needed)
//
// Measures the demo, the three complete apps and a synthetic dashboard (6 pages, 18 charts at the default
// 2000 points), the last also as a browser with one page shown (per-page subscriptions, #204). For each flow:
// the `init` a new browser gets right after load and after `seconds` (default 60) of the flow's own injects,
// plus the bytes per second one idle browser receives meanwhile.
// Raw = JSON text as sent; gzip = about what travels: the hub deflates messages of 1 KB or more
// (#431, `deflate` in nodes/lib/hub.js) for the browsers that offer it, all of them today.
// Simulation limits: see ui/scripts/ws-harness.cjs. The flows use Math.random, so +-2 % between runs.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

const { createHarness, syntheticFlow, fill, ROOT } = createRequire(import.meta.url)('./ws-harness.cjs');
const SECONDS = Number(process.argv[2]) || 60;
const WARMUP = 10; // seconds not counted: the flows' initial values and the stats filling their history
const examples = path.join(ROOT, 'examples');
const read = (...f) => JSON.parse(fs.readFileSync(path.join(examples, ...f), 'utf8'));

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
const top = (o, show, n = 3) =>
  Object.entries(o)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, v]) => `${k} ${show(v)}`)
    .join(', ');
const perSec = (v) => `${Math.round(v / SECONDS)} B/s`;
const row = (c) => c.map((x, i) => String(x).padEnd(WIDTH[i])).join('  ');
const WIDTH = [34, 7, 13, 13, 13, 13, 9, 7];

const h = createHarness();
let reply; // the size of the `page` message a switch is answered with (#204)
const rows = [];
const notes = [];

function measure(name, flow, { simulate = true, prefill, page } = {}) {
  h.load(flow);
  prefill?.();
  const a = h.init({ page });
  let b = a;
  let idle = { bytes: 0, msgs: 0, byKind: {}, byType: {} };
  let stream = 0;
  return (async () => {
    if (simulate) {
      await h.run(WARMUP);
      const m = h.attach();
      await h.run(SECONDS);
      m.stop();
      idle = m;
      stream = zlib.gzipSync(m.chunks.join(''), { level: 6 }).length;
      b = h.init({ page });
    }
    rows.push([
      name,
      a.widgets,
      `${kb(a.raw)}`,
      `${kb(a.gzip)}`,
      simulate ? kb(b.raw) : '-',
      simulate ? kb(b.gzip) : '-',
      simulate ? Math.round(idle.bytes / SECONDS) : '-',
      simulate ? (idle.msgs / SECONDS).toFixed(1) : '-',
    ]);
    notes.push(
      `${name}\n    init contributors${simulate ? ` (+${SECONDS + WARMUP}s)` : ''}: ${top(b.byType, kb)}${simulate ? `\n    idle contributors: ${top(idle.byType, perSec)}; by kind: ${top(idle.byKind, perSec, 4)}; whole stream gzipped as one (best case for a shared deflate context): ${perSec(stream)}` : ''}${Object.keys(h.stats.skipped).length ? `\n    not simulated: ${JSON.stringify(h.stats.skipped)}` : ''}${h.stats.errors.length ? `\n    function errors: ${h.stats.errors.length}, first: ${h.stats.errors[0]}` : ''}`,
    );
    h.reset();
  })();
}

await measure('demo', read('tessera-demo.json'));
for (const f of fs.readdirSync(path.join(examples, '05 Complete apps')).sort())
  await measure(f.replace('.json', ''), read('05 Complete apps', f));
const one = syntheticFlow({ pages: 1, charts: 1, stats: 0, gauges: 0 });
await measure('1 chart at 2000 points', one, { simulate: false, prefill: () => fill(h, one) });
const big = syntheticFlow();
await measure('6 pages, 18 charts at 2000 points', big, { simulate: false, prefill: () => fill(h, big) });
// #204: the same dashboard for a browser that connected with `page=<route>`: every def, the state of one page
await measure('6 pages, 18 charts, one page shown', big, {
  simulate: false,
  prefill: () => {
    fill(h, big);
    reply = h.pageReply('syn_p0');
  },
  page: 'syn_p0',
});

console.log(`ws-size: one browser, ${SECONDS} s of simulated flow after ${WARMUP} s warm-up\n`);
console.log(row(['flow', 'widgets', 'init load', 'gzip', `init +${SECONDS + WARMUP}s`, 'gzip', 'idle B/s', 'msg/s']));
for (const r of rows) console.log(row(r));
console.log(`\n${notes.join('\n')}`);
console.log(
  `\nA page switch is answered with that page's states (a \`page\` message): ${kb(reply.raw)} raw, ${kb(reply.gzip)} gzip, for the dashboard above.`,
);
console.log(
  'A deploy or a widget add/remove re-sends an init to every connected browser (hub.scheduleInit): the full one, or the paged one for browsers that connected with `page`.',
);
