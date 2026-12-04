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
    input(msg, w) {
      // msg.payload on a wire is not data here (only msg.ui is): values come from the tag table, topic = tag name
      if (!w.fromTag) return;
      w.setState({ tags: { ...w.state.tags, [msg.topic]: { ...w.state.tags[msg.topic], v: msg.payload } } }, msg);
    },
    quality(w, name, q) {
      const { q: _, ...rest } = w.state.tags[name] || {};
      const next = q ? { ...rest, q } : rest;
      const all = { ...w.state.tags };
      if (Object.keys(next).length) all[name] = next;
      else delete all[name];
      w.state = { tags: all };
      hub.coalesce(w);
    },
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
};
