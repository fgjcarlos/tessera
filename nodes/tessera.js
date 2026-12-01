'use strict';
// Node set `tessera` (always on): the app (tessera-base), pages and notifications.
// See nodes/lib/hub.js for the shared hub and widget factory.

const tessera = require('./lib/hub');

// The grid (#74, #148): 4–48 columns, rows of 16–240 px; tablet columns 4–16 (0 = follow the desktop
// grid) and phone columns 2–8 (default 4). Same rules as ui/src/lib/grid.js and the editor bridge in
// nodes/tessera.html (test/runtime.test.js checks the three agree).
function cleanGridConfig(c) {
  const whole = (v, min, max, def) => {
    const n = Math.round(Number(v));
    return n > 0 ? Math.min(max, Math.max(min, n)) : def;
  };
  return {
    gridCols: whole(c.gridCols, 4, 48, 12),
    rowHeight: whole(c.rowHeight, 16, 240, 104),
    tabletCols: whole(c.tabletCols, 4, 16, 0),
    phoneCols: whole(c.phoneCols, 2, 8, 4),
  };
}

module.exports = function (RED) {
  const { hub, registered, mountStatic, cleanRegions, num, pick, NAV_STYLES, PAGE_LAYOUTS } = tessera(RED);

  function NruiBase(config) {
    RED.nodes.createNode(this, config);
    const p = (config.path || 'tessera').replace(/^\/+|\/+$/g, '') || 'tessera';
    hub.app = {
      title: config.title || 'tessera',
      theme: config.theme || 'dark',
      accent: config.accent || 'teal',
      nav: NAV_STYLES.includes(config.nav) ? config.nav : 'topbar', // 'tabs' (≤0.1) → topbar
      kioskRotate: Math.min(3600, Math.max(0, Math.round(Number(config.kioskRotate) || 0))),
      ...cleanGridConfig(config),
      id: this.id,
      path: p,
    };
    mountStatic(p);
    hub.scheduleInit();
  }
  RED.nodes.registerType('tessera-base', NruiBase);
  registered.add('tessera-base');

  function NruiPage(config) {
    RED.nodes.createNode(this, config);
    hub.pages.set(this.id, {
      id: this.id,
      title: config.title || 'Page',
      path: (config.path || this.id).replace(/^\/+/, ''),
      order: Number(config.order) || 0,
      layout: PAGE_LAYOUTS.includes(config.layout) ? config.layout : 'grid',
      regions: cleanRegions(config.regions),
      fit: config.fit === true || config.fit === 'true',
      fullWidth: config.fullWidth === true || config.fullWidth === 'true',
      icon: config.uiIcon || '',
    });
    hub.scheduleInit();
    this.on('close', () => {
      hub.pages.delete(this.id);
      hub.scheduleInit();
    });
  }
  RED.nodes.registerType('tessera-page', NruiPage);
  registered.add('tessera-page');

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
    let seq = 0;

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
      const key = `${node.id}:${++seq}`;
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
      out._client = { id: clientId };
      node.send(out);
    };

    hub.notifiers.set(node.id, node);
    node.on('close', () => hub.notifiers.delete(node.id));
  }
  RED.nodes.registerType('tessera-notification', NotificationNode);
  registered.add('tessera-notification');
};
module.exports.cleanGridConfig = cleanGridConfig;
