'use strict';
// Node set `tessera-hmi`: the synoptic (#112, DESIGN.md "HMI: sinópticos").
// See nodes/lib/hub.js for the shared hub and widget factory, nodes/lib/synoptic.js for the diagram schema and limits.

const crypto = require('crypto');
const tessera = require('./lib/hub');
const access = require('./lib/access'); // #478: who may send a command
const { cleanDiagram } = require('./lib/synoptic');
const { waitMs, sameBool, sameNumber, createWait } = require('./lib/orders'); // #479
const { idsOf } = require('./lib/media');
const { KINDS, SYMBOLS, resolve } = require('./lib/shared/equipmentKinds');
const { isDeepStrictEqual } = require('util');

// #332: the engine state of the active alarms of a rules node on `tags`, per tag: only what the alarm list does not
// need the rules node for (who and why of a shelve, first-out, escalation level), never the text or the times.
function engineView(active, tagOf, tags) {
  const mine = new Set(tags);
  const out = {};
  for (const a of active) {
    const tag = tagOf(a.id);
    if (!mine.has(tag)) continue;
    const { user = null, reason = null, until = null } = a.shelved || {};
    (out[tag] ??= []).push({
      id: a.id,
      severity: a.severity,
      ack: !!a.ack,
      cleared: !!a.cleared,
      ...(a.firstOut === true && { firstOut: true }),
      ...(a.shelved && { shelved: { user, reason, until } }),
      ...(a.level && { level: a.level }),
    });
  }
  return out;
}

module.exports = function (RED) {
  const { hub, defineWidget, reading } = tessera(RED);

  // #115: the parts of an SVG image are kept only if the sanitised file in the media store has an element with that id
  const partIds = (src) => new Set(idsOf(RED.settings, src.slice(6)));

  // props(), tags() and setup() all need the clean diagram: validate each config once.
  const cleaned = new WeakMap();
  function clean(config) {
    let r = cleaned.get(config);
    if (!r) {
      r = cleanDiagram(config.diagram, { partIds });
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
            tags: r.tags.length + (r.stateTags?.length ?? 0),
            bytes: Buffer.byteLength(JSON.stringify(r.diagram)),
          },
    );
  });

  // Why a command was refused: the node's log, never more than the item id (it comes from the browser).
  const refuse = (w, why, item) =>
    w.node.warn(
      `tessera synoptic: command refused (${why})${typeof item === 'string' ? `: ${item.slice(0, 40)}` : ''}`,
    );

  // #478: may this browser send it? A command without roles is for everyone who sees the page.
  const may = (clientId, roles) => access.canSee(hub.clients.get(clientId)?.user, access.pageRoles(roles));

  // #479 (D13–D17): with `waitFor` each order waits, by its ref (as in `init.locks`), for the tag that says it was obeyed.
  // `orders[ref]` goes beside the tags, which stay what the equipment says. `orders` is never stored.
  function setOrder(w, ref, order) {
    const { orders, ...state } = w.state;
    const { [ref]: _, ...rest } = orders ?? {};
    const next = order ? { ...rest, [ref]: order } : rest;
    w.state = Object.keys(next).length ? { ...state, orders: next } : state;
  }

  function keepWaits(w) {
    w.waits = new Map();
    w.node.on('close', () => w.waits.forEach((wait) => wait.close()));
  }

  // The order leaves on output 1 as it always did; with `waitFor` and a `tag` to compare with, it also waits.
  function sendOrder(w, clientId, payload, { ref, tag, same, extra }) {
    const ms = waitMs(w.config.waitFor);
    if (!ms || !tag) return w.emit(payload, clientId, extra);
    const shout = () => hub.broadcast({ t: 'state', id: w.def.id, state: w.state });
    let wait = w.waits.get(ref);
    if (!wait) {
      const confirmed = () => {
        setOrder(w, ref);
        hub.coalesce(w); // after the tag's own feed: never the order gone beside the old value
      };
      w.waits.set(ref, (wait = createWait(hub, { ms, tag, same, confirmed })));
    }
    const { value: sent, ...what } = payload;
    const _client = hub.clientRef(clientId); // that browser may be gone when the time ends
    wait.start(sent, () => {
      setOrder(w, ref, { value: sent, state: 'unconfirmed' });
      shout();
      const value = structuredClone(hub.tags.get(tag)?.value ?? null);
      const notice = {
        payload: { state: 'unconfirmed', ...what, sent, value },
        topic: w.config.topic || undefined,
        ...(w.instance && { instance: w.instance }),
        ...extra,
        _client,
      };
      w.node.send([null, notice]);
    });
    setOrder(w, ref, { value: sent, state: 'waiting' });
    if (wait.already()) setOrder(w, ref);
    shout();
    w.emit(payload, clientId, extra);
  }

  // msg.payload on a wire is not data for the widgets of this set (only msg.ui is): values come from the tag table,
  // topic = tag name. Both fill `state.tags` as { name: { v, q } } (q only while it is bad or stale).
  function tagInput(msg, w) {
    if (!w.fromTag) return;
    const tags = { ...w.state.tags, [msg.topic]: { ...w.state.tags[msg.topic], v: msg.payload } };
    w.setState({ ...w.state, tags }, msg); // the engine state (`alarms`, #332) stays
  }
  function tagQuality(w, name, q) {
    const { q: _, ...rest } = w.state.tags[name] || {};
    const next = q ? { ...rest, q } : rest;
    const all = { ...w.state.tags };
    if (Object.keys(next).length) all[name] = next;
    else delete all[name];
    w.state = { ...w.state, tags: all };
    hub.coalesce(w);
  }

  // #332: with a Source (a tessera-alarm-rules node) the rules node calls w.sync whenever its state changes and at its
  // start, as for a bound alarm list; `alarms` is a view of it (a stored one is replaced at once). No Source: no `alarms`.
  function engineLink(w, tags) {
    const source = w.config.source;
    let missing = false;
    w.sync = () => {
      const e = source && hub.alarmRules.get(source);
      if (source && missing !== !e) {
        missing = !e;
        w.node.status(e ? {} : { fill: 'yellow', shape: 'ring', text: 'source is not an alarm rules node' });
      }
      const { alarms: was, ...rest } = w.state;
      if (!source) {
        if (was !== undefined) w.state = rest;
        return;
      }
      const alarms = e ? engineView(e.state.active, e.tagOf, tags) : {};
      if (!isDeepStrictEqual(alarms, was)) w.setState({ ...rest, alarms });
    };
    w.sync();
  }

  // The only data path is the tag table: tags come from the diagram (bind and cmd), no `tag` of its own.
  defineWidget('tessera-synoptic', {
    props: (c) => {
      const r = clean(c);
      return {
        label: c.label || '',
        diagram: r.diagram ? `synoptic/${encodeURIComponent(c.id)}.json?v=${r.hash}` : '',
        error: r.error || '',
        zoom: c.zoom === true, // saved before the option = off (the widget is unreleased); controls, wheel and pinch
      };
    },
    initial: () => ({ tags: {} }),
    tags: (c) => clean(c).tags || [],
    orders: {}, // #479: `waitFor` is checked and `orders` never stored by the hub; the waits are this file's
    setup(w) {
      keepWaits(w);
      const r = clean(w.config);
      w.synoptic = r.diagram ? { json: r.json, hash: r.hash, items: r.items } : null; // served by hub.js, read by event()
      w.timers = new Set(); // second edges of pulses
      w.pulsing = new Set(); // items with a pulse pending: another pulse on them would interleave the edges
      if (r.error) w.node.status({ fill: 'red', shape: 'dot', text: r.error });
      const dropped = {};
      for (const { item, part } of r.dropped ?? []) (dropped[item] ??= []).push(part);
      for (const [id, parts] of Object.entries(dropped))
        w.node.warn(
          `tessera synoptic: image ${id}: parts dropped, no element with that id in ${r.items.get(id).src}: ${parts.slice(0, 10).join(', ')}${parts.length > 10 ? ` (and ${parts.length - 10} more)` : ''}`,
        );
      w.node.on('close', () => w.timers.forEach(clearTimeout));
      engineLink(w, r.tags || []);
    },
    input: tagInput,
    quality: tagQuality,
    // #478: { [item, or <image>/<element>]: the roles its command needs }. A `goto` is navigation: nothing is sent.
    locks(w, lacks) {
      const out = {};
      const add = (ref, cmd) => {
        const roles = cmd && cmd.action !== 'goto' && lacks(access.pageRoles(cmd.roles));
        if (roles) out[ref] = roles;
      };
      for (const it of w.synoptic?.items.values() ?? []) {
        add(it.id, it.cmd);
        for (const [id, part] of Object.entries(it.parts ?? {})) add(`${it.id}/${id}`, part.cmd);
      }
      return Object.keys(out).length ? out : undefined;
    },
    // A command (DESIGN.md §4): the browser names the item (`<image>/<element id>` for an element of an SVG image, #115) and
    // (to ask for a number) a value; the action, the fixed value and the tag come from the stored diagram, never from the
    // browser; `cmd.roles` says who may send it (#478).
    event(ev, value, w, clientId) {
      if (ev !== 'command') return;
      const name = value && typeof value === 'object' ? value.item : undefined;
      const ref = typeof name === 'string' ? name.split('/') : [];
      const item = ref.length <= 2 ? w.synoptic?.items.get(ref[0]) : undefined;
      let cmd = item?.cmd;
      let why = item ? 'the item has no command' : 'unknown item';
      let part; // an own key of the stored parts of an image, never an inherited name
      if (item && ref.length === 2) {
        part = item.type === 'image' && Object.hasOwn(item.parts ?? {}, ref[1]) ? ref[1] : undefined;
        cmd = part && item.parts[part].cmd;
        why = part ? 'the part has no command' : 'unknown part';
      }
      if (!cmd) return refuse(w, why, name);
      if (!may(clientId, cmd.roles)) return refuse(w, 'the user has none of its roles', name);
      // D15: a toggle is confirmed by its state tag, else by its own; a set only by a state tag; a pulse never waits
      const confirms = cmd.stateTag ?? (cmd.action === 'toggle' ? cmd.tag : '');
      const same = (real, sent) => {
        if (typeof sent === 'boolean') return sameBool(real, sent);
        if (typeof sent === 'number') return sameNumber(real, sent, { tolerance: cmd.tolerance });
        return real === sent;
      };
      const send = (v) =>
        sendOrder(
          w,
          clientId,
          { item: item.id, ...(part && { part }), action: cmd.action, value: v },
          { ref: name, tag: confirms, same },
        );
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
        if (w.pulsing.has(name)) return refuse(w, 'pulse already running', name);
        send(cmd.value);
        w.pulsing.add(name);
        const timer = setTimeout(() => {
          w.timers.delete(timer);
          w.pulsing.delete(name);
          send(!cmd.value);
        }, cmd.ms);
        timer.unref();
        w.timers.add(timer);
      } // goto: the browser navigates, nothing is sent
    },
  });

  // ------------------------------------------------------------------ equipment (HMI spike #118)
  // One widget per piece of equipment: a template (`kind`, the table in ui/src/lib/equipment-kinds.js) or the node's own
  // `signals`, and a library symbol. Each signal has its own tag (`tags` { Temp: 'PLC1/temp_t101' }); the prefix fills the
  // empty ones (`<prefix>/<Signal>`, S1). No WebSocket or message-contract change: the tags reach it through the hub
  // like the synoptic's, and a Start or Stop leaves as { item, action, value } on the node's output, like a synoptic command.
  const MAX_SIGNALS = 16;
  const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/; // part of a tag name (<prefix>/<name>): no slashes, spaces or __proto__
  const num = (x) => typeof x === 'number' && Number.isFinite(x);
  const text = (x, max) => typeof x === 'string' && x.length <= max;
  // One user signal → its clean definition, or throws why it is refused: types, a scale that is a range, limits in order
  // (lolo < lo < hi < hihi), a band that is a range. Only the known fields survive.
  function cleanSignal(s) {
    if (!s || typeof s !== 'object' || !NAME.test(s.key)) throw new Error('needs a key (letters, digits, _ and -)');
    const label = s.label ?? s.key;
    if (!text(label, 40) || !text(s.unit ?? '', 12)) throw new Error('label and unit must be short texts');
    const out = { key: s.key, label };
    if (s.unit) out.unit = s.unit;
    if (s.type !== undefined && s.type !== 'number' && s.type !== 'bool') throw new Error('type is number or bool');
    if (s.type === 'bool') {
      const t = s.texts ?? ['Off', 'On'];
      if (!Array.isArray(t) || t.length !== 2 || !t.every((x) => text(x, 20) && x))
        throw new Error('texts are [off, on]');
      Object.assign(out, { bool: true, texts: t });
      if (s.fault === true) out.fault = true;
    } else {
      for (const k of ['min', 'max', 'lolo', 'lo', 'hi', 'hihi', 'dec'])
        if (s[k] !== undefined && s[k] !== null && !num(s[k])) throw new Error(`${k} must be a number`);
      if (s.dec != null && !(Number.isInteger(s.dec) && s.dec >= 0 && s.dec <= 6)) throw new Error('dec is 0 to 6');
      const lim = ['lolo', 'lo', 'hi', 'hihi'].filter((k) => num(s[k]));
      if ((s.min ?? 0) >= (s.max ?? 100)) throw new Error('min must be below max');
      if (lim.some((k, i) => i && s[lim[i - 1]] >= s[k])) throw new Error('limits must go lolo < lo < hi < hihi');
      if (
        s.band != null &&
        !(Array.isArray(s.band) && s.band.length === 2 && s.band.every(num) && s.band[0] < s.band[1])
      )
        throw new Error('band is [from, to]');
      for (const k of ['dec', 'min', 'max', ...lim]) if (num(s[k])) out[k] = s[k];
      if (s.band) out.band = s.band;
      if (/^var\(--series-[1245]\)$/.test(s.ink)) out.ink = s.ink; // a chart series (3 is for limits), like a template's
      if (s.short && text(s.short, 8)) out.short = s.short; // the name in the card's state text (O₂ low)
    }
    if (s.role === 'main' || (s.role === 'command' && s.type === 'bool')) out.role = s.role; // another role is just not one
    return out;
  }
  // The clean config of a node, once (props(), tags() and setup() all need it): template, symbol, signals and what follows
  const cleanedEq = new WeakMap();
  function eq(c) {
    let r = cleanedEq.get(c);
    if (!r) {
      const kind = KINDS[c.kind] ? c.kind : 'tank';
      const signals = [];
      const bad = [];
      for (const s of Array.isArray(c.signals) ? c.signals.slice(0, MAX_SIGNALS) : []) {
        try {
          const d = cleanSignal(s);
          if (signals.some((x) => x.key === d.key)) throw new Error('duplicate key');
          signals.push(d);
        } catch (e) {
          bad.push(`${typeof s?.key === 'string' ? s.key.slice(0, 20) : '?'}: ${e.message}`);
        }
      }
      const view = resolve(kind, null, signals);
      const prefix = String(c.prefix ?? '')
        .trim()
        .replace(/^\/+|\/+$/g, '');
      // `tags`: only non-empty strings (trimmed) of the signals it has
      const tags = {};
      for (const k of Object.keys(view.defs)) {
        const t = typeof c.tags?.[k] === 'string' ? c.tags[k].trim() : '';
        if (t) tags[k] = t;
      }
      r = { kind, signals, bad, view, prefix, tags, symbol: SYMBOLS[c.symbol] ? c.symbol : view.symbol };
      cleanedEq.set(c, r);
    }
    return r;
  }
  // the tag a signal follows: its own, else <prefix>/<Signal>, else none
  const tagOf = (c, sig) => eq(c).tags[sig] || (eq(c).prefix ? `${eq(c).prefix}/${sig}` : '');
  // `limits` { O2: { lo: 7, hi: null, band: [7.5, 10] } }: only numbers (null switches a limit off) of the numeric signals of a template
  function cleanLimits(c) {
    const out = {};
    const { signals, view } = eq(c);
    if (signals.length) return out; // a node with its own signals has its limits in them
    for (const [sig, def] of Object.entries(view.defs)) {
      const o = c.limits?.[sig];
      if (def.bool || !o || typeof o !== 'object') continue;
      const l = {};
      for (const k of ['min', 'max']) if (num(o[k])) l[k] = o[k];
      for (const k of ['lolo', 'lo', 'hi', 'hihi']) if (num(o[k]) || o[k] === null) l[k] = o[k];
      if (o.band === null || (Array.isArray(o.band) && o.band.length === 2 && o.band.every(num))) l.band = o.band;
      if (Object.keys(l).length) out[sig] = l;
    }
    return out;
  }

  defineWidget('tessera-equipment', {
    // `symbol` and `signals` only when the node sets them: a node saved before them has the props it always had
    props: (c) => ({
      label: c.label || '',
      kind: eq(c).kind,
      ...(eq(c).symbol !== eq(c).view.symbol && { symbol: eq(c).symbol }),
      prefix: eq(c).prefix,
      tags: eq(c).tags,
      limits: cleanLimits(c),
      ...(eq(c).signals.length && { signals: eq(c).signals }),
      theme: c.theme === 'isa101' ? 'isa101' : 'classic', // as the synoptic's canvas.theme; saved before it = classic
    }),
    initial: () => ({ tags: {} }),
    tags: (c) => Object.keys(eq(c).view.defs).map((sig) => tagOf(c, sig)),
    orders: {}, // #479: as the synoptic's
    setup(w) {
      keepWaits(w);
      const { prefix, tags, bad } = eq(w.config);
      bad.forEach((b) => w.node.warn(`tessera equipment: signal dropped (${b})`));
      if (!prefix && !Object.keys(tags).length) w.node.status({ fill: 'red', shape: 'ring', text: 'no tags' });
      engineLink(
        w,
        Object.keys(eq(w.config).view.defs).map((sig) => tagOf(w.config, sig)),
      );
    },
    input: tagInput,
    quality: tagQuality,
    locks(w, lacks) {
      const roles = eq(w.config).view.command && lacks(access.pageRoles(w.config.roles));
      return roles ? { command: roles } : undefined;
    },
    // The browser only names the action (start or stop, on the signal with the command role); the item and the value are ours.
    event(ev, value, w, clientId) {
      if (ev !== 'command') return;
      const action = value && typeof value === 'object' ? value.action : undefined;
      const { prefix, view } = eq(w.config);
      const run = view.command && tagOf(w.config, view.command); // its own tag, else <prefix>/<signal>
      if (!run || (action !== 'start' && action !== 'stop'))
        return w.node.warn(`tessera equipment: command refused (${run ? 'not start or stop' : 'no command signal'})`);
      if (!may(clientId, w.config.roles))
        return w.node.warn('tessera equipment: command refused (the user has none of its roles)');
      // D14: the run signal is what says Start or Stop was obeyed
      sendOrder(
        w,
        clientId,
        { item: prefix || run, action, value: action === 'start' },
        { ref: 'command', tag: run, same: sameBool, extra: { topic: w.config.topic || run } },
      );
    },
  });
};
module.exports.engine = { engineView };
