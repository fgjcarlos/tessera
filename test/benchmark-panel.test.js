'use strict';
// The measurement panel of examples/06 Benchmark (#205) is a Template widget: its script computes the numbers
// in the browser. Here the script runs against a fake clock, fake timers and a fake page, so the maths
// (clock offset, latency, first value, recovery, what survives a remount) is checked without a browser.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const FILE = path.join(__dirname, '..', 'examples', '06 Benchmark', 'Tablet benchmark.json');
const EPOCH = 1_800_000_000_000; // Date.now() of the device at performance.now() = 0
const IDS = [
  'ttfv',
  'ttfvs',
  'lat',
  'lats',
  'mem',
  'mems',
  'rec',
  'recs',
  'feed',
  'feeds',
  'clk',
  'clks',
  'seq',
  'reset',
  'copy',
  'msg',
  'out',
];

let parseTemplate;
test.before(async () => {
  ({ parseTemplate } = await import('../ui/src/lib/template.js'));
});

// A device: clock and timers you advance by hand, a status pill you set, the page the script reads.
function device({ skew = 0, memory } = {}) {
  let t = 1000;
  let nextId = 1;
  const timers = new Map();
  const ctx = {
    performance: { now: () => t, getEntriesByType: () => [], getEntriesByName: () => [], ...(memory && { memory }) },
    Date: class extends Date {
      static now() {
        return EPOCH + t;
      }
    },
    navigator: { userAgent: 'test-device', hardwareConcurrency: 4 },
    screen: { width: 1280, height: 800 },
    devicePixelRatio: 2,
    location: { protocol: 'http:', pathname: '/tessera/', hash: '#/benchmark' },
    fetch: async () => ({ json: async () => ({ tesseraVersion: '9.9.9' }) }),
    document: { hidden: false, execCommand: () => false, querySelectorAll: () => pills },
    setInterval: (fn, every) => (timers.set(nextId, { at: t + every, fn, every }), nextId++),
    setTimeout: (fn, delay = 0) => (timers.set(nextId, { at: t + delay, fn }), nextId++),
    clearInterval: (id) => timers.delete(id),
    clearTimeout: (id) => timers.delete(id),
    requestAnimationFrame: (fn) => ctx.setTimeout(fn, 16),
  };
  ctx.window = ctx;
  const pills = [{ textContent: ' Live ' }];
  const dev = {
    ctx,
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = [...timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!due) break;
        const [id, x] = due;
        t = x.at;
        if (x.every) x.at += x.every;
        else timers.delete(id);
        x.fn();
      }
      t = end;
    },
    status: (text) => (pills[0].textContent = text),
    serverNow: () => EPOCH + t + skew, // the Node-RED clock
    // mounts the template script; `stored` is the message the dashboard delivers right after
    mount(stored) {
      const els = Object.fromEntries(IDS.map((id) => [id, { textContent: '', value: '', select() {}, onclick: null }]));
      const handlers = {};
      const sent = [];
      const root = { querySelector: (sel) => els[sel.slice(1)] };
      const on = (kind, fn) => (handlers[kind] = fn);
      // the flow answers a ping 10 ms later with its clock; the answer needs 10 ms more to get back
      const send = (payload) => {
        sent.push(payload);
        ctx.setTimeout(() => {
          const ts = dev.serverNow();
          ctx.setTimeout(() => handlers.message({ payload: { kind: 'pong', id: payload.id, ts } }), 10);
        }, 10);
      };
      const { script } = parseTemplate(
        JSON.parse(fs.readFileSync(FILE, 'utf8')).find((n) => n.id === 'ex_bench_panel').template,
      );
      vm.createContext(ctx);
      vm.runInContext(`(async (root, w, on, send) => {${script}\n})`, ctx)(root, {}, on, send);
      if (stored) handlers.message({ payload: stored });
      return { els, handlers, sent, destroy: () => handlers.destroy?.() };
    },
  };
  return dev;
}

const tick = (dev, seq, age = 30, rate = 1) => ({ kind: 'tick', seq, ts: dev.serverNow() - age, rate });
// a copy of the results as the owner gets it
async function results(m) {
  await m.els.copy.onclick();
  return m.els.out.value;
}

test('the panel template parses and its script is valid JavaScript', () => {
  const node = JSON.parse(fs.readFileSync(FILE, 'utf8')).find((n) => n.id === 'ex_bench_panel');
  const { script, html } = parseTemplate(node.template);
  assert.doesNotThrow(() => new vm.Script(`(async () => {${script}\n})`));
  for (const id of IDS) assert.ok(html.includes(`id="${id}"`), `no element #${id}`);
});

test('time to first value: from the start of navigation to the frame painted after the first value', () => {
  const dev = device();
  const m = dev.mount(tick(dev, 1)); // delivered at t = 1000 ms
  dev.advance(50);
  assert.equal(m.els.seq.textContent, 1);
  dev.advance(600);
  assert.equal(m.els.ttfv.textContent, '1.02 s'); // 1000 + one 16 ms frame
});

test('latency is corrected for the clock offset between the server and the device', async () => {
  const dev = device({ skew: 5000 }); // the server runs 5 s ahead
  const m = dev.mount(tick(dev, 1)); // the stored value at load: never a sample
  dev.advance(1600); // the five pings are answered, 20 ms round trip each
  for (let seq = 2; seq <= 6; seq++) {
    const stamp = dev.serverNow(); // the server stamps the tick, 30 ms later it reaches the device
    dev.advance(30);
    m.handlers.message({ payload: { kind: 'tick', seq, ts: stamp, rate: 1 } });
    dev.advance(970);
  }
  const text = await results(m);
  assert.match(text, /clock offset 5\.00 s ±10 ms/);
  assert.match(text, /Payload → repaint: median 46 ms, p95 46 ms, max 46 ms, min 46 ms, 5 samples/); // 30 ms + 16 ms frame
  assert.match(text, /raw \(uncorrected\) median -4\.95 s/); // a naive comparison of the two clocks: "before it was sent"
  assert.match(text, /Tessera: 9\.9\.9/);
  assert.equal(m.els.clk.textContent, '5.00 s');
  assert.equal(m.els.lat.textContent, '46 ms median');
});

test('a tick seen twice counts once (the hub replays the stored value) and the replay is not a latency sample', async () => {
  const dev = device();
  const m = dev.mount(tick(dev, 1));
  dev.advance(1600);
  m.handlers.message({ payload: tick(dev, 2) });
  m.handlers.message({ payload: tick(dev, 2) });
  dev.advance(100);
  const text = await results(m);
  assert.match(text, /2 ticks since reset.* 2 painted/);
  assert.match(text, /Payload → repaint: median .* 1 samples/);
});

test('recovery: the time the status pill was away, the data gap, and no latency samples while the backlog arrives', async () => {
  const dev = device();
  const m = dev.mount(tick(dev, 1));
  dev.advance(1000);
  for (let seq = 2; seq <= 6; seq++) {
    m.handlers.message({ payload: tick(dev, seq) });
    dev.advance(1000);
  }
  const before = (await results(m)).match(/(\d+) samples/)[1];
  assert.equal(before, '5');
  assert.equal(m.els.rec.textContent, 'none yet');
  // the pill is set away 1 s after the last tick, seen by the next poll, and back 4.2 s later: 4.2 s away, 5.3 s without data
  dev.status('Reconnecting');
  dev.advance(4200);
  assert.match(m.els.rec.textContent, /^lost for /);
  dev.status('Live');
  dev.advance(100);
  m.handlers.message({ payload: tick(dev, 12) }); // the stored value after init, then the backlog
  m.handlers.message({ payload: tick(dev, 13, 3000) });
  dev.advance(100);
  m.handlers.message({ payload: tick(dev, 14, 3000) });
  dev.advance(100);
  const text = await results(m);
  assert.match(text, /Recovery: #1 .* status pill away 4\.20 s, data gap 5\.30 s/);
  assert.match(text, /5 samples/, 'the backlog is not a latency sample');
  assert.equal(m.els.rec.textContent, '4.20 s');
  assert.equal(m.els.recs.textContent.match(/#\d/g).length, 1);
});

test('a feed that stops while the pill says Live (the socket did not notice) is a recovery too, without a pill time', async () => {
  const dev = device();
  const m = dev.mount(tick(dev, 1));
  dev.advance(1000);
  m.handlers.message({ payload: tick(dev, 2) });
  dev.advance(6000); // nothing for 6 s: lost
  assert.match(m.els.rec.textContent, /^lost for [56]\.\d\d s$/);
  m.handlers.message({ payload: tick(dev, 9) });
  const text = await results(m);
  assert.match(text, /status pill stayed Live \(the socket did not notice\), data gap 6\.\d\d s/);
});

test('without the status pill only the data gap is measured', async () => {
  const dev = device();
  dev.ctx.document.querySelectorAll = () => [];
  const m = dev.mount(tick(dev, 1));
  dev.advance(5000);
  m.handlers.message({ payload: tick(dev, 6) });
  assert.match(await results(m), /status pill not found, data gap 5\.0\d s/);
});

test('memory: the JS heap where the browser exposes it, n/a where it does not', async () => {
  const a = device({ memory: { usedJSHeapSize: 10 * 1048576 } });
  const ma = a.mount(tick(a, 1));
  a.advance(1000);
  assert.equal(ma.els.mem.textContent, '10.0 MB');
  assert.match(await results(ma), /Memory \(JS heap\): 10\.0 MB; at start 10\.0 MB; peak 10\.0 MB/);
  const b = device();
  const mb = b.mount(tick(b, 1));
  b.advance(1000);
  assert.equal(mb.els.mem.textContent, 'n/a');
  assert.match(await results(mb), /Memory \(JS heap\): n\/a/);
});

test('a remount (the dashboard sends init again) keeps what was measured; Reset clears the samples but not the first value', async () => {
  const dev = device();
  const m = dev.mount(tick(dev, 1));
  dev.advance(1600);
  for (let seq = 2; seq <= 4; seq++) {
    m.handlers.message({ payload: tick(dev, seq) });
    dev.advance(1000);
  }
  m.destroy();
  const again = dev.mount(tick(dev, 4)); // the stored value, again
  dev.advance(600);
  assert.equal(again.els.ttfv.textContent, '1.02 s', 'time to first value is not measured again');
  assert.match(await results(again), /3 samples/);
  again.els.reset.onclick();
  assert.match(again.els.msg.textContent, /reload the page/);
  assert.match(await results(again), /Payload → repaint: no samples yet/);
  assert.equal(again.els.ttfv.textContent, '1.02 s');
});

test('the panel alone (to put next to another flow) is the same panel as the one of the Tablet benchmark', () => {
  const read = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples', '06 Benchmark', f), 'utf8'));
  const pick = (nodes, type) => nodes.find((n) => n.type === type && (type !== 'function' || /ping/.test(n.name)));
  const full = read('Tablet benchmark.json');
  const alone = read('Benchmark panel.json');
  for (const type of ['tessera-template', 'function'])
    for (const k of ['template', 'func', 'format', 'frame', 'topic', 'label'])
      assert.deepEqual(pick(alone, type)[k], pick(full, type)[k], `${type}.${k} differs between the two flows`);
});

test('the panel finds the dashboard status pill by the markup StatusPill.svelte has (the selector would go stale silently)', () => {
  const pill = fs.readFileSync(path.join(__dirname, '..', 'ui', 'src', 'shell', 'StatusPill.svelte'), 'utf8');
  const node = JSON.parse(fs.readFileSync(FILE, 'utf8')).find((n) => n.id === 'ex_bench_panel');
  assert.match(node.template, /span\.rounded-full\.border-line/);
  assert.match(pill, /<span\s+class="[^"]*\brounded-full\b[^"]*\bborder-line\b/);
  for (const text of ['Live', 'Connecting', 'Reconnecting']) assert.match(pill, new RegExp(`${text}`));
});
