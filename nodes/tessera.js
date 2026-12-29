'use strict';
// Node set `tessera` (always on): the app (tessera-base), pages, tags, notifications and screens.
// See nodes/lib/hub.js for the shared hub and widget factory.

const { randomUUID } = require('node:crypto');
const tessera = require('./lib/hub');

// The grid (#74, #148): 4–48 columns, rows of 16–240 px, tablet 4–16 (0 = follow the desktop grid), phone 2–8.
// Generated from ui/src/lib/grid.js (ui/scripts/build-shared.mjs).
const { cleanGridConfig } = require('./lib/shared/grid');
const { cleanNav, cleanLang } = require('./lib/shared/rules');
const { cleanBrand } = require('./lib/brand');
const { pageRoles, restricts, clientRef } = require('./lib/access'); // #84
const { cleanName } = require('./lib/screens'); // #454
const { cleanInstances } = require('./lib/shared/instances'); // #461
const { prefixOf, showSource } = require('./lib/alarm-source'); // #461

// why a branding/style field was dropped (nodes/lib/brand.js), for the log
const REJECTED_WHY = {
  logo: 'logos: a relative path or http(s) URL',
  css: 'up to 50000 characters',
  font: 'one of humanist, geometric, serif, mono, custom or empty',
  fontFamily: 'custom font: 1-60 letters, digits, spaces, - or _',
  fontUrl:
    'custom font: a path served by Node-RED ending in .woff2, e.g. /fonts/plant.woff2; no URL, query or special characters',
  density: 'compact or empty',
  radius: 'none, small, large or empty',
  card: 'flat, none or empty',
};
REJECTED_WHY.logoDark = REJECTED_WHY.logo;

module.exports = function (RED) {
  const { hub, registered, mountStatic, cleanRegions, num, pick, toBool, PAGE_LAYOUTS, defineWidget } = tessera(RED);

  function NruiBase(config) {
    RED.nodes.createNode(this, config);
    const p = (config.path || 'tessera').replace(/^\/+|\/+$/g, '') || 'tessera';
    // accent (a preset or a #hex), logo, logoDark, shortName and the `brand` version of the stylesheet (#93)
    const brand = cleanBrand(config);
    for (const k of brand.rejected) RED.log.warn(`[tessera] ${k} ignored (${REJECTED_WHY[k]})`);
    const app = {
      title: config.title || 'tessera',
      theme: config.theme || 'dark',
      ...brand.app,
      // nav + kioskDefault; the old nav 'kiosk' is the top bar in kiosk (#151). Old keys (kioskRotate, a page's kiosk) are ignored
      ...cleanNav(config),
      ...cleanGridConfig(config),
      id: this.id,
      path: p,
      // #83: widget state is kept across restarts unless a widget's `persist` says otherwise
      // #234: the client asks the browser to keep the screen awake while the dashboard is visible
      keepAwake: toBool(config.keepAwake),
      lang: cleanLang(config.lang), // #98: '' = each browser's language
      persistDefault: config.persistDefault === undefined ? true : toBool(config.persistDefault),
    };
    // #186: the path is the dashboard; bases on one path share it, the first registered one's settings apply
    hub.addApp(this, app, brand.sheet);
    mountStatic(p);
    this.on('close', (removed, done) => {
      hub.dropApp(this.id, removed);
      done?.();
    });
  }
  RED.nodes.registerType('tessera-base', NruiBase);
  registered.add('tessera-base');

  function NruiPage(config) {
    RED.nodes.createNode(this, config);
    const { instances, dropped } = cleanInstances(config.instances); // #461: one page per instance
    if (dropped.length)
      RED.log.warn(`[tessera] page "${config.title || this.id}": instances ignored (${dropped.join(', ')})`);
    const roles = pageRoles(config.roles); // #84: a page with roles is for the users that have one of them
    const page = {
      id: this.id,
      title: config.title || 'Page',
      path: (config.path || this.id).replace(/^\/+/, ''),
      order: Number(config.order) || 0,
      layout: PAGE_LAYOUTS.includes(config.layout) ? config.layout : 'grid',
      regions: cleanRegions(config.regions),
      fit: toBool(config.fit),
      fullWidth: toBool(config.fullWidth),
      icon: config.uiIcon || '',
      ...(toBool(config.replay) && { replay: true }), // #306: the viewer offers to replay the recorded values
      ...(toBool(config.startHidden) && { startHidden: true }), // #463
      ...(restricts(roles) && { roles }), // no key without roles: the `init` of a dashboard without them stays as it was
    };
    hub.addPage(page, config.base, instances, this.context?.());
    this.on('close', () => hub.dropPage(this.id));
  }
  RED.nodes.registerType('tessera-page', NruiPage);
  registered.add('tessera-page');

  // Section (#106): a titled frame on the grid, painted under the widgets that lie inside it. Geometry only:
  // no value, no output; msg.ui changes its props like any widget. Page structure, so it is in the core set.
  defineWidget('tessera-section', {
    props: (c) => ({
      label: c.label || '',
      icon: c.uiIcon || '',
      background: pick(c.background, ['none', 'surface', 'tint'], 'none'),
      border: c.border !== false,
    }),
  });

  // Audio (#287): an alarm sound. A message plays a one-off sound (a tone name or a URL; false / 'stop' stops it). It is
  // sent as a `cue` inside a non-stored `state` broadcast: w.state never holds it, so a reload or a new browser does not
  // replay it. With a Source (the id of a tessera-alarm-rules node, as the alarm list's) it also sounds, as state
  // { alarm: tone }, while an unacknowledged alarm of priority <= fromPriority is active; the rules node calls w.sync().
  const TONE_OF_PRIORITY = ['critical', 'major', 'minor', 'info']; // = the alarm severity of priority 1..4
  const cue = (w, c, msg) => hub.deliver(msg, { t: 'state', id: w.def.id, state: { alarm: w.state.alarm, cue: c } });
  defineWidget('tessera-audio', {
    props: (c) => ({
      label: c.label || 'Alarm sound',
      icon: c.uiIcon || '',
      repeat: Math.min(20, Math.max(1, Math.trunc(num(c.repeat, 1)))),
      volume: Math.min(1, Math.max(0, num(c.volume, 1))),
      muted: c.muted === true,
      bound: !!c.source,
      fromPriority: Math.min(4, Math.max(1, Math.trunc(num(c.fromPriority, 2)))),
      prefix: prefixOf(c), // #461: with a Source, only the alarms of the tags under it
    }),
    initial: () => ({ alarm: null }),
    stateless: () => true, // the alarm is a view of the rules node's state and a one-off is never kept (#83 stores nothing)
    setup(w) {
      const source = w.config.source;
      if (!source) return;
      const prefix = prefixOf(w.config);
      w.sync = () => {
        const e = hub.alarmRules.get(source);
        showSource(w, e, prefix);
        const from = w.def.props.fromPriority;
        const on = (e ? e.state.active : [])
          .filter((a) => !a.cleared && !a.ack && !a.shelved && e.has(a.id, prefix)) // a shelved alarm does not sound (#292)
          .map((a) => TONE_OF_PRIORITY.indexOf(a.severity))
          .filter((i) => i >= 0 && i < from);
        const alarm = on.length ? TONE_OF_PRIORITY[Math.min(...on)] : null;
        if (alarm !== w.state.alarm) w.setState({ alarm });
      };
      w.sync();
    },
    input(msg, w) {
      const v = msg.payload;
      if (v === false || v === 'stop') return cue(w, { stop: true }, msg);
      if (typeof v !== 'string' || !v.trim()) return;
      const repeat = Math.min(20, Math.max(1, Math.trunc(num(w.def.props.repeat, 1))));
      cue(w, { sound: v.trim(), repeat }, msg);
    },
  });

  // ------------------------------------------------------------------ tags (#158)
  // An entry point for many values at once: every key of an object payload is a tag `<name>/<key>`, or
  // msg.topic + a scalar payload is one. The hub keeps the table and feeds the widgets bound to a tag. No output.
  const QUALITIES = ['good', 'bad', 'uncertain'];
  const MAX_TIMER_MS = 2 ** 31 - 1; // a longer setTimeout fires at once
  const tagNodes = new Map(); // live tessera-tags node -> { prefix, dup }: for the same-name warning and the removed lifecycle
  const liveCount = (prefix) => [...tagNodes.values()].filter((e) => e.prefix === prefix).length;
  // Two nodes with one name share their tags (documented): flag both, and clear the flag when one goes.
  function flagDuplicates() {
    for (const [n, e] of tagNodes) {
      const dup = liveCount(e.prefix) > 1;
      if (dup === e.dup) continue;
      e.dup = dup;
      n.status(dup ? { fill: 'yellow', shape: 'ring', text: `"${e.prefix}" also used by another tags node` } : {});
    }
  }
  function TagsNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const prefix = String(config.name || '').trim();
    // A rename arrives as a restart with another name: the old name's tags lose their source, unless a live node has that name.
    const before = hub.tagNodeNames.get(node.id);
    hub.tagNodeNames.set(node.id, prefix);
    if (before && before !== prefix && !liveCount(before)) hub.staleAll(before);
    if (!prefix) return node.status({ fill: 'red', shape: 'ring', text: 'no name' });
    // Stale timeout (seconds, 0 or missing = off): one timer per node, set for the earliest deadline of its tags.
    const seconds = Number(config.staleTimeout);
    const staleMs = seconds > 0 ? Math.min(seconds * 1000, MAX_TIMER_MS) : 0;
    const deadband = Number(config.deadband) > 0 ? Number(config.deadband) : 0; // absolute; missing, 0 or invalid = off
    // Aliases (`topic → name`): an aliased msg.topic or payload key is the tag `<node name>/<alias>`. Rows that are not
    // two non-empty strings are skipped (one warning); for a repeated topic the last row wins.
    const aliases = new Map();
    let badAliases = 0;
    for (const a of Array.isArray(config.aliases) ? config.aliases : []) {
      const [topic, alias] = [a?.topic, a?.name].map((v) => (typeof v === 'string' ? v.trim() : ''));
      if (topic && alias) aliases.set(topic, alias);
      else badAliases++;
    }
    if (badAliases)
      node.warn(`tessera-tags: ${badAliases} aliases ignored (a topic and a name, both text, are needed)`);
    // Known tags: they exist, with no value yet, from the deploy on. Their names are keys after the alias; a full
    // name (`<node name>/key`) is accepted too: the prefix is removed before looking for duplicates (the first wins).
    const known = hub.cleanTagList(config.tagList, prefix);
    // A listed `source` is an alias too (#158 S18). When both name one topic, the Aliases table wins: it is the explicit,
    // per-row edit in this node, and the list may come from a file shared between nodes.
    const sources = new Map(known.tags.filter((t) => t.source).map((t) => [t.source, t.name]));
    const tagName = (key) => `${prefix}/${aliases.get(key) ?? sources.get(key) ?? key}`;
    const ignored = known.rejected.length + known.dropped;
    if (ignored)
      node.warn(
        `tessera-tags: ${ignored} tags ignored in the list (${known.dropped ? 'rows beyond the cap' : known.rejected[0].reason})`,
      );
    hub.declareTags(prefix, known.tags);
    tagNodes.set(node, { prefix, dup: false });
    flagDuplicates();
    let timer = null;
    const sweep = () => {
      const next = hub.expireTags(prefix, staleMs);
      timer = next === null ? null : setTimeout(sweep, next);
    };
    // also at start: tags that outlived a deploy go stale if nobody updates them
    const arm = () => {
      if (staleMs && !timer) timer = setTimeout(sweep, staleMs);
    };
    arm();
    // removed (deleted or disabled, not a redeploy): the tags can no longer be updated by this node, so they must not
    // keep showing their last value. Not if another node of that name is still alive.
    node.on('close', (removed, done) => {
      try {
        clearTimeout(timer);
        tagNodes.delete(node);
        flagDuplicates();
        if (removed) hub.tagNodeNames.delete(node.id);
        if (removed && !liveCount(prefix)) hub.staleAll(prefix);
      } finally {
        done();
      }
    });
    node.on('input', (msg, send, done) => {
      arm();
      // missing = good; anything else that is not a known quality is uncertain: a bad value must never look good
      const quality = msg.quality == null ? 'good' : pick(String(msg.quality).toLowerCase(), QUALITIES, 'uncertain');
      const p = msg.payload;
      if (p && typeof p === 'object' && !Array.isArray(p) && !Buffer.isBuffer(p)) {
        const failed = []; // one value that can't be stored must not stop the other keys
        for (const [key, value] of Object.entries(p)) {
          try {
            hub.setTag(tagName(key), value, quality, deadband, prefix);
          } catch {
            failed.push(key);
          }
        }
        if (failed.length) return done(new Error(`tessera-tags: cannot store a value for ${failed.join(', ')}`));
      } else if (typeof msg.topic === 'string' && msg.topic && p !== undefined) {
        hub.setTag(tagName(msg.topic), p, quality, deadband, prefix);
      } else return done(new Error('tessera-tags: send an object payload, or msg.topic with a value'));
      done();
    });
  }
  RED.nodes.registerType('tessera-tags', TagsNode);
  registered.add('tessera-tags');

  // ------------------------------------------------- notification (no page)
  // Toasts and dialogs for the whole dashboard. Not a grid widget: it isn't in
  // `init`, it pushes `notify` messages and, for dialogs, waits for an answer.
  const NOTE_TYPES = ['info', 'success', 'warning', 'error'];
  const NOTE_POSITIONS = ['top-right', 'top-left', 'top-center', 'bottom-right', 'bottom-left', 'bottom-center'];
  const MAX_OPEN = 50; // pending dialogs remembered per node

  function NotificationNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const open = new Map(); // key -> original msg, for dialogs awaiting an answer

    function text(payload) {
      if (payload === null || payload === undefined) return '';
      if (typeof payload === 'object') {
        try {
          return JSON.stringify(payload);
        } catch {
          return String(payload);
        }
      }
      return String(payload);
    }

    node.on('input', (msg, send, done) => {
      if (msg.dismiss === true) {
        open.clear();
        hub.deliver(msg, { t: 'dismiss', id: node.id });
        return done();
      }
      const ui = msg.ui && typeof msg.ui === 'object' ? msg.ui : {};
      const pickUi = (k, list, dflt) => pick(ui[k] !== undefined ? ui[k] : config[k], list, dflt);
      const kind = pickUi('kind', ['toast', 'dialog'], 'toast');
      // Random: whoever knows the key can answer the dialog, so only the browsers it is sent to may know it. Not tied to
      // `_client.id`, which changes when that browser reconnects with the dialog still open.
      const key = `${node.id}:${randomUUID()}`;
      const note = {
        t: 'notify',
        id: node.id,
        key,
        kind,
        // msg.ui.type or msg.ui.level; the config field is `level` (`type` is the node type)
        type: pick(
          ui.type !== undefined ? ui.type : ui.level !== undefined ? ui.level : config.level,
          NOTE_TYPES,
          'info',
        ),
        position: pickUi('position', NOTE_POSITIONS, 'top-right'),
        title: String(ui.title !== undefined ? ui.title : config.title || ''),
        text: text(msg.payload),
        timeout: num(ui.timeout !== undefined ? ui.timeout : config.timeout, 5),
        ok: String(ui.okLabel !== undefined ? ui.okLabel : config.okLabel || 'OK'),
        cancel: String(
          ui.cancelLabel !== undefined
            ? ui.cancelLabel
            : config.cancelLabel === undefined
              ? 'Cancel'
              : config.cancelLabel,
        ),
      };
      if (kind === 'dialog') {
        open.set(key, { msg: RED.util.cloneMessage(msg), only: msg._client && msg._client.id });
        if (open.size > MAX_OPEN) open.delete(open.keys().next().value);
      }
      hub.deliver(msg, note);
      done();
    });

    // A dialog answer: the first browser to answer wins, the others close theirs.
    node.onEvent = (ev, value, clientId) => {
      if (ev !== 'action' || !value || typeof value !== 'object') return;
      const pending = open.get(value.key);
      if (!pending || !['ok', 'cancel'].includes(value.action)) return;
      open.delete(value.key);
      if (!pending.only) hub.broadcast({ t: 'dismiss', key: value.key }, clientId);
      const out = pending.msg;
      delete out.ui;
      out.payload = value.action;
      out.topic = config.topic || out.topic;
      out._client = hub.clientRef(clientId);
      node.send(out);
    };

    hub.notifiers.set(node.id, node);
    node.on('close', () => hub.notifiers.delete(node.id));
  }
  RED.nodes.registerType('tessera-notification', NotificationNode);
  registered.add('tessera-notification');

  // ------------------------------------------------- screens (no page)
  // Which screens are open (#454), of every dashboard: an event when one connects, changes page or leaves. A message
  // asks screens to show a page, or hides one for everybody (#463). The rules (what a screen is, its name, a short cut in the network) are in
  // nodes/lib/screens.js.
  const FIRST_MS = 500; // a deploy creates the pages and the wires after this node: longer than the debounced init (250 ms)

  function ScreensNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const send = (event, s) => {
      node.status({ fill: 'green', shape: 'dot', text: `${hub.screens.size()} open` });
      node.send({
        payload: { event, page: s.page, dashboard: s.dash, open: s.open },
        topic: config.topic || undefined,
        _client: clientRef(s.id, s.user, s.name),
      });
    };
    let stop = () => {};
    // A deploy that starts this node again finds screens already open: the flow hears of each one as if it connected.
    const timer = setTimeout(() => {
      stop = hub.screens.listen(send);
      node.status({ fill: 'green', shape: 'dot', text: `${hub.screens.size()} open` });
      for (const s of hub.screens.list()) send('connect', s);
    }, FIRST_MS);

    // { payload: { page, dashboard? }, screen? }: the screens called `screen`, else the browser of `_client`, else all.
    // `screen` first: a button pressed in the office (its `_client` comes along) can move the display on the wall.
    node.on('input', (msg, _send, done) => {
      const p = msg.payload;
      const path = typeof p?.page === 'string' ? p.page.trim().replace(/^#?\/+/, '') : '';
      if (!path) return done(new Error('tessera-screens: msg.payload.page has to be the path of a page'));
      if (p.visible !== undefined) {
        if (typeof p.visible !== 'boolean')
          return done(new Error('tessera-screens: msg.payload.visible has to be true or false'));
        // not ignored: the flow would think that only that screen has lost the page
        if ('screen' in msg)
          return done(new Error('tessera-screens: a page is shown or hidden on every screen, not with msg.screen'));
        if (!hub.hidePages(path, p.dashboard, !p.visible))
          return done(new Error(`tessera-screens: there is no page "${path}"`));
        return done();
      }
      const to = { dash: p.dashboard, id: msg._client?.id };
      if ('screen' in msg) {
        // a name that is there but empty is a mistake of the flow: it must not move every screen
        to.name = ['string', 'number'].includes(typeof msg.screen) ? cleanName(msg.screen) : '';
        if (!to.name) return done(new Error('tessera-screens: msg.screen has to be the name of a screen'));
        delete to.id;
      }
      if (![...hub.pages.values()].some((x) => x.path === path && (!to.dash || hub.dashOfPage(x.id) === to.dash)))
        return done(new Error(`tessera-screens: there is no page "${path}"`));
      const { found, asked } = hub.screens.show(path, to);
      if (found && !asked)
        node.warn(
          `page "${path}" not opened: it is hidden, or the user or the dashboard of the screen does not have it`,
        );
      done();
    });
    node.on('close', () => {
      clearTimeout(timer);
      stop();
    });
  }
  RED.nodes.registerType('tessera-screens', ScreensNode);
  registered.add('tessera-screens');
};
