'use strict';
// Node set `tessera-hmi`: the synoptic (#112, DESIGN.md "HMI: sinópticos").
// See nodes/lib/hub.js for the shared hub and widget factory, nodes/lib/synoptic.js for the diagram schema and limits.

const crypto = require('crypto');
const tessera = require('./lib/hub');
const { cleanDiagram } = require('./lib/synoptic');

module.exports = function (RED) {
  const { hub, defineWidget, reading } = tessera(RED);

  // props(), tags() and setup() all need the clean diagram: validate each config once.
  const cleaned = new WeakMap();
  function clean(config) {
    let r = cleaned.get(config);
    if (!r) {
      r = cleanDiagram(config.diagram);
      if (r.diagram) {
        r.json = JSON.stringify(r.diagram);
        r.hash = crypto.createHash('sha1').update(r.json).digest('hex').slice(0, 10);
        r.items = new Map(r.diagram.items.map((it) => [it.id, it]));
      }
      cleaned.set(config, r);
    }
    return r;
  }

  // The editor's JSON dialog asks here whether the diagram it holds is acceptable, with the same limits as the runtime.
  RED.httpAdmin.post('/tessera/synoptic/check', RED.auth.needsPermission('flows.write'), (req, res) => {
    const r = cleanDiagram(req.body?.diagram);
    res.json(
      r.error
        ? { error: r.error }
        : {
            error: null,
            items: r.diagram.items.length,
            tags: r.tags.length,
            bytes: Buffer.byteLength(JSON.stringify(r.diagram)),
          },
    );
  });

  // Why a command was refused: the node's log, never more than the item id (it comes from the browser).
  const refuse = (w, why, item) =>
    w.node.warn(
      `tessera synoptic: command refused (${why})${typeof item === 'string' ? `: ${item.slice(0, 40)}` : ''}`,
    );

  // msg.payload on a wire is not data for the widgets of this set (only msg.ui is): values come from the tag table,
  // topic = tag name. Both fill `state.tags` as { name: { v, q } } (q only while it is bad or stale).
  function tagInput(msg, w) {
    if (!w.fromTag) return;
    w.setState({ tags: { ...w.state.tags, [msg.topic]: { ...w.state.tags[msg.topic], v: msg.payload } } }, msg);
  }
  function tagQuality(w, name, q) {
    const { q: _, ...rest } = w.state.tags[name] || {};
    const next = q ? { ...rest, q } : rest;
    const all = { ...w.state.tags };
    if (Object.keys(next).length) all[name] = next;
    else delete all[name];
    w.state = { tags: all };
    hub.coalesce(w);
  }

  // The only data path is the tag table: tags come from the diagram (bind and cmd), no `tag` of its own.
  defineWidget('tessera-synoptic', {
    props: (c) => {
      const r = clean(c);
      return {
        label: c.label || '',
        diagram: r.diagram ? `synoptic/${encodeURIComponent(c.id)}.json?v=${r.hash}` : '',
        error: r.error || '',
      };
    },
    initial: () => ({ tags: {} }),
    tags: (c) => clean(c).tags || [],
    setup(w) {
      const r = clean(w.config);
      w.synoptic = r.diagram ? { json: r.json, hash: r.hash, items: r.items } : null; // served by hub.js, read by event()
      w.timers = new Set(); // second edges of pulses
      w.pulsing = new Set(); // items with a pulse pending: another pulse on them would interleave the edges
      if (r.error) w.node.status({ fill: 'red', shape: 'dot', text: r.error });
      w.node.on('close', () => w.timers.forEach(clearTimeout));
    },
    input: tagInput,
    quality: tagQuality,
    // A command (DESIGN.md §4): the browser names the item and (to ask for a number) a value; the action, the fixed
    // value and the tag come from the stored diagram, never from the browser. `cmd.roles` is reserved for #84.
    event(ev, value, w, clientId) {
      if (ev !== 'command') return;
      const name = value && typeof value === 'object' ? value.item : undefined;
      const item = typeof name === 'string' ? w.synoptic?.items.get(name) : undefined;
      const cmd = item?.cmd;
      if (!cmd) return refuse(w, item ? 'the item has no command' : 'unknown item', name);
      const send = (v) => w.emit({ item: item.id, action: cmd.action, value: v }, clientId);
      if (cmd.action === 'set') {
        let v = cmd.value;
        if (cmd.ask === 'number') {
          v = reading(value.value);
          if (v === null || v < cmd.min || v > cmd.max) return refuse(w, 'value out of range', name);
        }
        send(v);
      } else if (cmd.action === 'toggle') {
        const tag = hub.tags.get(cmd.tag);
        if (!tag || !tag.ts || hub.shown(tag)) return refuse(w, 'no good data to toggle', name);
        send(!tag.value);
      } else if (cmd.action === 'pulse') {
        if (w.pulsing.has(item.id)) return refuse(w, 'pulse already running', name);
        send(cmd.value);
        w.pulsing.add(item.id);
        const timer = setTimeout(() => {
          w.timers.delete(timer);
          w.pulsing.delete(item.id);
          send(!cmd.value);
        }, cmd.ms);
        timer.unref();
        w.timers.add(timer);
      } // goto: the browser navigates, nothing is sent
    },
  });

  // ------------------------------------------------------------------ equipment (HMI spike #118)
  // One widget per piece of equipment. Each signal of its kind has its own tag (`tags` { Temp: 'PLC1/temp_t101' }); the
  // prefix fills the empty ones (`<prefix>/<Signal>`, S1). The same table is
  // in ui/src/lib/equipment.js, with the scales and limits; test/runtime.test.js checks both agree). No WebSocket or
  // message-contract change: the tags reach it through the hub like the synoptic's, and a pump command leaves as
  // { item, action, value } on the node's output, like a synoptic command.
  const SIGNALS = {
    tank: { num: ['O2', 'Temp', 'Level'], bool: ['Feed'] },
    pump: { num: ['Speed', 'Current'], bool: ['Run', 'Fault'] },
  };
  const kindOf = (c) => (SIGNALS[c.kind] ? c.kind : 'tank');
  const prefixOf = (c) =>
    String(c.prefix ?? '')
      .trim()
      .replace(/^\/+|\/+$/g, '');
  // `tags` { Temp: 'PLC1/temp_t101' }: only non-empty strings (trimmed) of the signals of the kind
  const cleanTags = (kind, raw) => {
    const out = {};
    for (const sig of [...SIGNALS[kind].num, ...SIGNALS[kind].bool]) {
      const t = typeof raw?.[sig] === 'string' ? raw[sig].trim() : '';
      if (t) out[sig] = t;
    }
    return out;
  };
  // the tag a signal follows: its own, else <prefix>/<Signal>, else none
  const tagOf = (c, sig) => cleanTags(kindOf(c), c.tags)[sig] || (prefixOf(c) ? `${prefixOf(c)}/${sig}` : '');
  // `limits` { O2: { lo: 7, hi: null, band: [7.5, 10] } }: only numbers (null switches a limit off) of the known numeric signals
  const num = (x) => typeof x === 'number' && Number.isFinite(x);
  function cleanLimits(kind, raw) {
    const out = {};
    for (const sig of SIGNALS[kind].num) {
      const o = raw?.[sig];
      if (!o || typeof o !== 'object') continue;
      const l = {};
      for (const k of ['min', 'max']) if (num(o[k])) l[k] = o[k];
      for (const k of ['lolo', 'lo', 'hi', 'hihi']) if (num(o[k]) || o[k] === null) l[k] = o[k];
      if (o.band === null || (Array.isArray(o.band) && o.band.length === 2 && o.band.every(num))) l.band = o.band;
      if (Object.keys(l).length) out[sig] = l;
    }
    return out;
  }

  defineWidget('tessera-equipment', {
    props: (c) => ({
      label: c.label || '',
      kind: kindOf(c),
      prefix: prefixOf(c),
      tags: cleanTags(kindOf(c), c.tags),
      limits: cleanLimits(kindOf(c), c.limits),
      theme: c.theme === 'isa101' ? 'isa101' : 'classic', // as the synoptic's canvas.theme; saved before it = classic
    }),
    initial: () => ({ tags: {} }),
    tags: (c) => [...SIGNALS[kindOf(c)].num, ...SIGNALS[kindOf(c)].bool].map((sig) => tagOf(c, sig)),
    setup(w) {
      if (!prefixOf(w.config) && !Object.keys(cleanTags(kindOf(w.config), w.config.tags)).length)
        w.node.status({ fill: 'red', shape: 'ring', text: 'no tags' });
    },
    input: tagInput,
    quality: tagQuality,
    // The browser only names the action (start or stop, a pump only); the item and the value are ours.
    event(ev, value, w, clientId) {
      if (ev !== 'command') return;
      const action = value && typeof value === 'object' ? value.action : undefined;
      const prefix = prefixOf(w.config);
      const pump = kindOf(w.config) === 'pump';
      const run = tagOf(w.config, 'Run'); // its own tag, else <prefix>/Run
      if (!pump || !run || (action !== 'start' && action !== 'stop'))
        return w.node.warn(`tessera equipment: command refused (${pump ? 'not start or stop' : 'not a pump'})`);
      w.emit({ item: prefix || run, action, value: action === 'start' }, clientId, {
        topic: w.config.topic || run,
      });
    },
  });
};
