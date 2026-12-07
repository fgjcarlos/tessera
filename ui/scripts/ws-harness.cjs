'use strict';
// What goes over the WebSocket (issue #201): the real hub and node sets behind a fake Node-RED, a
// fake browser that only counts bytes, and a tiny flow simulator (inject + function nodes on a virtual
// clock). Shared by `npm run ws-size` (ui/scripts/ws-size.mjs) and test/ws-budget.test.js.
// Nothing here opens a socket, so it measures the messages, not the frames (2-14 bytes of header each).
//
// Simulator limits: only `inject` (once, repeat in seconds) and `function` nodes run; other core nodes
// (change, http, debug...) are ignored and counted in `skipped`. The coalescing window of tag feeds
// (hub.coalesceMs, 100 ms) is shrunk to 1 ms, and the clock jumps a whole second per step, so a tag
// that changes once per tick costs one `state` per tick, as in a real run; faster feeds would cost more.

const { EventEmitter } = require('node:events');
const zlib = require('node:zlib');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const SHARED = Symbol.for('@fgjcarlos/node-red-tessera/hub');
const CLIENT_ID = 'c1-lq1b2c3d'; // same shape as the one hub.js makes

const sizes = (text) => ({ raw: Buffer.byteLength(text), gzip: zlib.gzipSync(text, { level: 6 }).length });

function createHarness() {
  const types = {};
  const nodes = new Map();
  const stats = { errors: [], skipped: {} };
  const sets = Object.values(require(path.join(ROOT, 'package.json'))['node-red'].nodes);

  const route = (node, m) => {
    for (const [i, out] of (Array.isArray(m) ? m : [m]).entries())
      for (const msg of Array.isArray(out) ? out : [out])
        if (msg && typeof msg === 'object')
          for (const id of (node.wires || [])[i] || [])
            nodes.get(id)?.emit(
              'input',
              structuredClone(msg),
              () => {},
              (err) => err && stats.errors.push(err.message),
            );
  };
  const fakeRED = () => ({
    settings: { httpNodeRoot: '/' },
    httpNode: { use() {}, get() {} },
    httpAdmin: { get() {}, post() {} },
    auth: { needsPermission: () => (_req, _res, next) => next() },
    log: { warn() {} },
    util: {
      cloneMessage: (m) => structuredClone(m),
      evaluateNodeProperty: (v, t, _n, _m, cb) => cb(null, t === 'num' ? Number(v) : t === 'json' ? JSON.parse(v) : v),
    },
    nodes: {
      registerType: (name, ctor) => (types[name] = ctor),
      getNode: (id) => nodes.get(id),
      createNode(node, config) {
        EventEmitter.call(node);
        for (const k of ['on', 'emit', 'once', 'removeAllListeners', 'listeners']) node[k] = EventEmitter.prototype[k];
        node.id = config.id;
        node.type = config.type;
        node.wires = config.wires;
        node.send = (m) => route(node, m);
        node.status = () => {};
        node.log = () => {};
        node.warn = () => {};
        node.error = (e) => stats.errors.push(String(e?.message ?? e));
        nodes.set(config.id, node);
      },
    },
  });
  for (const file of sets) require(path.join(ROOT, file))(fakeRED());
  const hub = globalThis[SHARED].hub;
  hub.coalesceMs = 1;

  const store = () => {
    const m = new Map();
    return {
      get: (k) => (Array.isArray(k) ? k.map((x) => m.get(x)) : m.get(k)),
      set: (k, v) => void m.set(k, v),
      keys: () => [...m.keys()],
    };
  };
  const flows = new Map(); // tab id -> flow context
  const globalCtx = store();
  const injects = [];

  // A function node: the body runs like Node-RED's (msg, node, context, flow, global, env).
  function pseudoFunction(config) {
    const node = Object.create(null);
    fakeRED().nodes.createNode(node, config);
    const context = store();
    if (!flows.has(config.z)) flows.set(config.z, store());
    const env = { get: () => undefined };
    const run = new Function('msg', 'node', 'context', 'flow', 'global', 'env', config.func || '');
    const call = (msg) => {
      try {
        const out = run(msg, node, context, flows.get(config.z), globalCtx, env);
        if (out && typeof out === 'object' && !(out instanceof Promise)) node.send(out);
      } catch (e) {
        stats.errors.push(`${config.id}: ${e.message}`);
      }
    };
    if (config.initialize)
      new Function('node', 'context', 'flow', 'global', 'env', config.initialize)(
        node,
        context,
        flows.get(config.z),
        globalCtx,
        env,
      );
    node.on('input', (msg) => call(msg));
  }

  const injectValue = (type, v) =>
    type === 'date'
      ? Date.now()
      : type === 'num'
        ? Number(v)
        : type === 'bool'
          ? v === 'true'
          : type === 'json'
            ? JSON.parse(v)
            : v;

  function load(flow) {
    for (const config of flow) {
      if (types[config.type]) new types[config.type](structuredClone(config));
      else if (config.type === 'function') pseudoFunction(config);
      else if (config.type === 'inject') {
        fakeRED().nodes.createNode(Object.create(null), config);
        injects.push(config);
      } else if (!['tab', 'group', 'comment', 'subflow'].includes(config.type))
        stats.skipped[config.type] = (stats.skipped[config.type] || 0) + 1;
    }
    clearTimeout(hub.initTimer); // the deploy re-broadcast is measured on its own: it is one init per client
  }

  // A fake browser: counts what the hub sends it, by kind and widget type. `v2` marks it as the current bundle
  // (it connects with `?v=2`, ui/src/lib/store.svelte.js): a stat update reaches it as `sample` (#203), while a
  // browser left open across the upgrade still receives the full `state`. `page` (a page id) is a browser that
  // connected with `page=<route>` (#204): it gets the state of that page only, like the connection handler sets it up.
  function attach({ page } = {}) {
    const m = { bytes: 0, msgs: 0, byKind: {}, byType: {}, chunks: [] };
    const ws = {
      readyState: 1,
      v2: true,
      paged: page !== undefined,
      page,
      ping() {}, // hub.beat (#243) pings every socket. No `seen`/`bufferedAmount`: `now - undefined` is NaN, never > DEAD_MS, so the virtual clock never terminates the fake
      send(text) {
        const msg = JSON.parse(text);
        const n = Buffer.byteLength(text);
        m.bytes += n;
        m.msgs++;
        m.chunks.push(text);
        m.byKind[msg.t] = (m.byKind[msg.t] || 0) + n;
        const type = hub.widgets.get(msg.id)?.def.type || msg.t;
        m.byType[type] = (m.byType[type] || 0) + n;
      },
    };
    hub.clients.set('bench', ws);
    m.stop = () => hub.clients.delete('bench');
    return m;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let clock = 0; // virtual seconds since the deploy
  // Advance the virtual clock `seconds`, firing the injects (`once` after onceDelay, then every `repeat` seconds).
  async function run(seconds) {
    const realNow = Date.now;
    const t0 = realNow();
    const end = clock + seconds;
    try {
      for (let step = Math.floor(clock) + 1; step <= end; step++) {
        Date.now = () => t0 + step * 1000;
        for (const n of injects) {
          const every = Number(n.repeat) || 0;
          const first = n.once ? Number(n.onceDelay) || 0.1 : 0;
          const due = (n.once && first > step - 1 && first <= step) || (every && step % every === 0);
          if (!due) continue;
          const msg = { payload: injectValue(n.payloadType, n.payload), topic: n.topic };
          nodes.get(n.id).send(msg);
        }
        // #243: the heartbeat every browser gets (+2 B/s, +0.2 msg/s). A step is one virtual second; `beat()` reads `Date.now()`, which this loop has replaced with that virtual clock
        if (step % (hub.hb / 1000) === 0) hub.beat();
        await sleep(2); // the 1 ms coalesced tag feeds flush
      }
    } finally {
      Date.now = realNow;
    }
    clock = end;
  }

  /** The `init` a new browser gets: same shape as the connection handler in nodes/lib/hub.js. `page`: a page id, paged (#204). */
  function init({ page } = {}) {
    const text = JSON.stringify({ ...hub.snapshot(page), clientId: CLIENT_ID });
    const widgets = hub.snapshot(page).widgets;
    const byType = {};
    for (const w of widgets) byType[w.type] = (byType[w.type] || 0) + Buffer.byteLength(JSON.stringify(w));
    return { ...sizes(text), widgets: widgets.length, pages: hub.pages.size, byType };
  }

  /** The reply to a page switch (#204): the states of one page. */
  const pageReply = (page) => sizes(JSON.stringify(hub.pageReply(page)));

  /** Feed a widget as a wire would. */
  function feed(id, msgs) {
    for (const msg of msgs)
      nodes.get(id).emit(
        'input',
        msg,
        () => {},
        (err) => err && stats.errors.push(err.message),
      );
  }

  /** Close every node and forget the dashboard, so another flow can be loaded. */
  function reset() {
    for (const node of [...nodes.values()]) node.emit('close', true, () => {});
    nodes.clear();
    injects.length = 0;
    flows.clear();
    hub.tags.clear();
    hub.tagBindings.clear();
    hub.widgets.clear();
    hub.pages.clear();
    hub.clients.clear();
    clearTimeout(hub.initTimer);
    clock = 0;
    stats.errors.length = 0;
    stats.skipped = {};
  }

  return { hub, stats, load, attach, run, init, pageReply, feed, reset };
}

// ---------------------------------------------------------------- synthetic dashboards
// A deterministic dashboard: `pages` pages, each with `charts` charts, `stats` stats and `gauges` gauges.
// fill() then gives every chart `points` points (maxPoints default 2000) and every stat its 40-value history.
function syntheticFlow({ pages = 6, charts = 3, stats = 6, gauges = 2, maxPoints } = {}) {
  const flow = [{ id: 'syn_base', type: 'tessera-base', title: 'Synthetic', path: 'tessera', nav: 'sidebar' }];
  for (let p = 0; p < pages; p++) {
    const page = `syn_p${p}`;
    flow.push({ id: page, type: 'tessera-page', title: `Page ${p + 1}`, path: `page-${p + 1}`, order: p });
    const add = (type, i, extra) =>
      flow.push({
        id: `${page}_${type}${i}`,
        type,
        page,
        label: `${type.slice(8)} ${i + 1}`,
        order: flow.length,
        width: 4,
        height: 2,
        ...extra,
      });
    for (let i = 0; i < charts; i++) add('tessera-chart', i, { unit: '°C', ...(maxPoints && { maxPoints }) });
    for (let i = 0; i < stats; i++) add('tessera-stat', i, { unit: 'bar', width: 2, height: 1 });
    for (let i = 0; i < gauges; i++) add('tessera-gauge', i, { unit: '%', min: 0, max: 100 });
  }
  return flow;
}

// Seeded, so the sizes do not move between runs. Full-precision doubles, like a simulated sensor.
function fill(h, flow, points = 2000) {
  let seed = 42;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const T0 = 1_700_000_000_000;
  for (const n of flow) {
    if (n.type === 'tessera-chart')
      h.feed(
        n.id,
        Array.from({ length: points }, (_, i) => ({
          payload: 20 + rnd() * 5,
          timestamp: T0 + i * 1000,
          topic: 'value',
        })),
      );
    else if (n.type === 'tessera-stat')
      h.feed(
        n.id,
        Array.from({ length: 40 }, () => ({ payload: 3 + rnd() })),
      );
    else if (n.type === 'tessera-gauge') h.feed(n.id, [{ payload: rnd() * 100 }]);
  }
}

module.exports = { createHarness, syntheticFlow, fill, ROOT };
