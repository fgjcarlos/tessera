'use strict';

const path = require('path');
const fs = require('fs');
const { WebSocketServer } = require('ws');
const serveStatic = require('serve-static');

const DIST = path.join(__dirname, '..', 'dist');

module.exports = function (RED) {
  // ---------------------------------------------------------------- hub
  // One app per runtime (PoC). Registry is rebuilt on each deploy as nodes
  // are closed/created; clients receive a fresh `init` after changes settle.
  const hub = {
    app: { title: 'tessera', theme: 'dark', path: 'tessera' },
    pages: new Map(), // id -> { id, title, path, order }
    widgets: new Map(), // id -> { node, def, state }
    notifiers: new Map(), // id -> notification node handler (no page, not in init)
    clients: new Map(), // clientId -> ws
    seq: 0,
    initTimer: null,

    snapshot() {
      return {
        t: 'init',
        app: hub.app,
        pages: [...hub.pages.values()].sort((a, b) => a.order - b.order),
        widgets: [...hub.widgets.values()].map((w) => ({ ...w.def, state: w.state })),
      };
    },
    scheduleInit() {
      clearTimeout(hub.initTimer);
      hub.initTimer = setTimeout(() => hub.broadcast(hub.snapshot()), 250);
    },
    send(clientId, obj) {
      const ws = hub.clients.get(clientId);
      if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
    },
    broadcast(obj, exceptId) {
      const data = JSON.stringify(obj);
      for (const [id, ws] of hub.clients) {
        if (id !== exceptId && ws.readyState === 1) ws.send(data);
      }
    },
    // Deliver to one client when msg._client.id is set, else to everyone.
    deliver(msg, obj) {
      const cid = msg && msg._client && msg._client.id;
      if (cid) hub.send(cid, obj);
      else hub.broadcast(obj);
    },
  };

  // ---------------------------------------------------------- transport
  const wss = new WebSocketServer({ noServer: true });
  const nodeRoot = (RED.settings.httpNodeRoot || '/').replace(/\/$/, '');
  const wsPath = () => `${nodeRoot}/${hub.app.path}/ws`;

  function onUpgrade(req, socket, head) {
    const pathname = (req.url || '').split('?')[0];
    if (pathname !== wsPath()) return; // let other listeners (editor comms...) handle it
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  }

  if (RED.server) {
    // Survive module reloads: drop a previous listener if present.
    if (RED.server.__tesseraUpgrade) RED.server.removeListener('upgrade', RED.server.__tesseraUpgrade);
    RED.server.__tesseraUpgrade = onUpgrade;
    RED.server.on('upgrade', onUpgrade);
  }

  wss.on('connection', (ws) => {
    const clientId = `c${++hub.seq}-${Date.now().toString(36)}`;
    hub.clients.set(clientId, ws);
    ws.send(JSON.stringify({ ...hub.snapshot(), clientId }));

    ws.on('message', (raw) => {
      let m;
      try {
        m = JSON.parse(raw);
      } catch {
        return;
      }
      if (m.t !== 'event') return;
      const n = hub.notifiers.get(m.id);
      if (n) {
        try {
          n.onEvent(m.event, m.value, clientId);
        } catch (err) {
          n.node.error(err);
        }
        return;
      }
      const w = hub.widgets.get(m.id);
      if (w && w.onEvent) {
        try {
          w.onEvent(m.event, m.value, clientId);
        } catch (err) {
          w.node.error(err);
        }
      }
    });
    ws.on('close', () => hub.clients.delete(clientId));
    ws.on('error', () => hub.clients.delete(clientId));
  });

  // ------------------------------------------------------- static files
  const mounted = new Set();
  function mountStatic(p) {
    if (mounted.has(p)) return;
    mounted.add(p);
    RED.httpNode.use(`/${p}`, serveStatic(DIST, { index: 'index.html' }));
    if (!fs.existsSync(path.join(DIST, 'index.html'))) {
      RED.log.warn('[tessera] dist/ not built: run `npm run build`');
    }
  }

  // Icons for the editor picker (list + preview), served under the admin API.
  const ICONS = path.join(DIST, 'icons');
  RED.httpAdmin.get('/tessera/icons/:file', RED.auth.needsPermission('flows.read'), (req, res) => {
    const f = req.params.file;
    if (!/^[a-z0-9-]+\.svg$/.test(f) && f !== 'index.json') return res.sendStatus(404);
    res.sendFile(path.join(ICONS, f), (err) => err && res.sendStatus(404));
  });

  // --------------------------------------------------------- config nodes
  const NAV_STYLES = ['topbar', 'sidebar', 'sidebar-topbar', 'kiosk'];
  const PAGE_LAYOUTS = [
    'grid',
    'sidebar-left',
    'sidebar-right',
    'band',
    'band-sidebar',
    'three-columns',
    'two-columns',
  ];
  const REGION_IDS = ['main', 'side', 'band', 'left', 'right', 'col2'];

  // { [regionId]: { size?: number, minRows?: number } } with sane bounds.
  function cleanRegions(raw) {
    let r = raw;
    if (typeof r === 'string') {
      try {
        r = JSON.parse(r);
      } catch {
        r = {};
      }
    }
    const out = {};
    for (const id of REGION_IDS) {
      const v = r && typeof r === 'object' ? r[id] : null;
      if (!v || typeof v !== 'object') continue;
      const o = {};
      const size = Number(v.size);
      if (Number.isFinite(size) && size > 0) o.size = Math.min(1200, Math.max(10, Math.round(size)));
      const minRows = Number(v.minRows);
      if (Number.isFinite(minRows) && minRows > 0) o.minRows = Math.min(30, Math.round(minRows));
      if (Object.keys(o).length) out[id] = o;
    }
    return out;
  }

  function NruiBase(config) {
    RED.nodes.createNode(this, config);
    const p = (config.path || 'tessera').replace(/^\/+|\/+$/g, '') || 'tessera';
    hub.app = {
      title: config.title || 'tessera',
      theme: config.theme || 'dark',
      accent: config.accent || 'teal',
      nav: NAV_STYLES.includes(config.nav) ? config.nav : 'topbar', // 'tabs' (≤0.1) → topbar
      kioskRotate: Math.min(3600, Math.max(0, Math.round(Number(config.kioskRotate) || 0))),
      id: this.id,
      path: p,
    };
    mountStatic(p);
    hub.scheduleInit();
  }
  RED.nodes.registerType('tessera-base', NruiBase);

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

  // -------------------------------------------------------- widget factory
  // spec: { props(config) -> props, initial(config) -> state,
  //         input(msg, w) -> {state?} | {append?}, event(ev, value, w, clientId) }
  function defineWidget(type, spec) {
    function Widget(config) {
      RED.nodes.createNode(this, config);
      const node = this;
      if (!config.page) {
        node.status({ fill: 'red', shape: 'ring', text: 'no page' });
        return;
      }
      const w = {
        node,
        config,
        def: {
          id: node.id,
          type: type.replace(/^tessera-/, ''),
          page: config.page,
          order: Number(config.order) || 0,
          width: Math.min(12, Math.max(1, Number(config.width) || 3)),
          height: Math.max(1, Number(config.height) || 1),
          region: REGION_IDS.includes(config.region) ? config.region : 'main',
          props: spec.props(config),
        },
        state: spec.initial ? spec.initial(config) : null,
      };

      w.setState = (state, msg, exceptId) => {
        if (!(msg && msg._client && msg._client.id)) w.state = state; // per-client msgs aren't persisted
        const out = { t: 'state', id: node.id, state };
        if (exceptId) hub.broadcast(out, exceptId);
        else hub.deliver(msg, out);
      };
      w.emit = (payload, clientId, extra) => {
        node.send({ payload, topic: config.topic || undefined, _client: { id: clientId }, ...extra });
      };
      if (spec.event) w.onEvent = (ev, value, clientId) => spec.event(ev, value, w, clientId);

      hub.widgets.set(node.id, w);
      hub.scheduleInit();

      node.on('input', (msg, send, done) => {
        try {
          if (msg.ui && typeof msg.ui === 'object') {
            Object.assign(w.def.props, msg.ui);
            hub.deliver(msg, { t: 'props', id: node.id, props: msg.ui });
          }
          if (spec.message) spec.message(msg, w); // widget-specific msg properties (msg.options…)
          if (spec.input && Object.prototype.hasOwnProperty.call(msg, 'payload')) {
            spec.input(msg, w);
          }
          done();
        } catch (err) {
          done(err);
        }
      });

      node.on('close', () => {
        hub.widgets.delete(node.id);
        hub.scheduleInit();
      });
    }
    RED.nodes.registerType(type, Widget);
  }

  const num = (v, d) => (v === '' || v === undefined || isNaN(Number(v)) ? d : Number(v));
  const toBool = (v) => v === true || v === 1 || v === 'true' || v === 'on' || v === '1';

  // ------------------------------------------------------------- widgets
  defineWidget('tessera-button', {
    props: (c) => ({
      label: c.label || (c.uiIcon || c.uiIconRight ? '' : 'Button'),
      variant: c.variant || 'solid',
      color: c.color || 'accent',
      size: c.size || 'md',
      icon: c.uiIcon || '',
      iconRight: c.uiIconRight || '',
      fullWidth: c.fullWidth !== false,
      confirm: c.confirm || '',
    }),
    event(ev, _value, w, clientId) {
      if (ev !== 'click') return;
      const { node, config } = w;
      RED.util.evaluateNodeProperty(config.payload, config.payloadType || 'str', node, {}, (err, val) => {
        if (err) return node.error(err);
        w.emit(val, clientId);
      });
    },
  });

  defineWidget('tessera-switch', {
    props: (c) => ({ label: c.label || 'Switch', description: c.description || '', icon: c.uiIcon || '' }),
    initial: () => ({ value: false }),
    input(msg, w) {
      w.setState({ value: toBool(msg.payload) }, msg);
      if (w.config.passthru) w.node.send(msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'change') return;
      const v = !!value;
      w.setState({ value: v }, null, clientId);
      w.emit(v, clientId);
    },
  });

  // Dropdown options: same rules as ui/src/lib/options.js (normalizeOptions).
  function typed(value, type) {
    if (type === 'num') return Number(value);
    if (type === 'bool') return value === true || value === 'true';
    return value;
  }
  function normalizeOptions(list) {
    if (!Array.isArray(list)) return [];
    return list
      .map((o) => {
        if (o === null || o === undefined) return null;
        if (typeof o !== 'object') return { label: String(o), value: o };
        if (o.value === undefined || o.value === null || o.value === '') return null;
        const value = typed(o.value, o.type);
        if (typeof value === 'number' && !Number.isFinite(value)) return null;
        return { label: o.label === undefined || o.label === '' ? String(value) : String(o.label), value };
      })
      .filter(Boolean);
  }
  const sameValue = (a, b) => a === b || (a != null && b != null && String(a) === String(b));

  defineWidget('tessera-dropdown', {
    props: (c) => ({
      label: c.label || 'Select',
      icon: c.uiIcon || '',
      placeholder: c.placeholder || '',
      options: normalizeOptions(c.options),
    }),
    initial: () => ({ value: null }),
    message(msg, w) {
      if (!Array.isArray(msg.options)) return;
      const options = normalizeOptions(msg.options);
      if (!(msg._client && msg._client.id)) w.def.props.options = options;
      hub.deliver(msg, { t: 'props', id: w.node.id, props: { options } });
    },
    input(msg, w) {
      const opt = w.def.props.options.find((o) => sameValue(o.value, msg.payload));
      const v = msg.payload === null || msg.payload === '' ? null : opt ? opt.value : msg.payload;
      w.setState({ value: v }, msg);
      if (w.config.passthru) w.node.send(msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'change') return;
      // Only values that are in the list: a browser can't make the node emit anything else.
      const opt = w.def.props.options.find((o) => sameValue(o.value, value));
      if (!opt) return;
      w.setState({ value: opt.value }, null, clientId);
      w.emit(opt.value, clientId);
    },
  });

  // Input validation: same rules as ui/src/lib/validate.js; the server re-checks every value.
  function validateInput(raw, p) {
    const s = raw === null || raw === undefined ? '' : String(raw);
    const isSet = (v) => v !== null && v !== undefined && v !== '';
    if (p.mode === 'number') {
      const t = s.trim();
      if (!t) return p.required ? { ok: false } : { ok: true, value: null };
      const n = Number(t.replace(',', '.'));
      if (!Number.isFinite(n)) return { ok: false };
      if (isSet(p.min) && n < Number(p.min)) return { ok: false };
      if (isSet(p.max) && n > Number(p.max)) return { ok: false };
      return { ok: true, value: n };
    }
    if (p.required && !s.trim()) return { ok: false };
    let re = null;
    try {
      re = p.pattern ? new RegExp(`^(?:${p.pattern})$`, 'u') : null;
    } catch {
      re = null;
    }
    if (re && s && !re.test(s)) return { ok: false };
    return { ok: true, value: s };
  }

  defineWidget('tessera-input', {
    props: (c) => ({
      label: c.label || 'Input',
      icon: c.uiIcon || '',
      mode: pick(c.mode, ['text', 'number', 'password'], 'text'),
      placeholder: c.placeholder || '',
      unit: c.unit || '',
      min: num(c.min, null),
      max: num(c.max, null),
      step: num(c.step, 1),
      required: c.required === true,
      pattern: c.pattern || '',
      patternMessage: c.patternMessage || '',
      sendOn: pick(c.sendOn, ['enter', 'change'], 'enter'),
    }),
    initial: () => ({ value: null }),
    input(msg, w) {
      // Passwords are never stored or sent to browsers.
      if (w.def.props.mode !== 'password') {
        const v = msg.payload;
        w.setState({ value: v === null || v === undefined ? null : v }, msg);
      }
      if (w.config.passthru) w.node.send(msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'change') return;
      const r = validateInput(value, w.def.props);
      if (!r.ok) return;
      if (w.def.props.mode !== 'password') w.setState({ value: r.value }, null, clientId);
      w.emit(r.value, clientId);
    },
  });

  defineWidget('tessera-slider', {
    props: (c) => ({
      label: c.label || 'Slider',
      min: num(c.min, 0),
      max: num(c.max, 100),
      step: num(c.step, 1),
      unit: c.unit || '',
    }),
    initial: (c) => ({ value: num(c.min, 0) }),
    input(msg, w) {
      w.setState({ value: Number(msg.payload) }, msg);
      if (w.config.passthru) w.node.send(msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'change') return;
      const v = Number(value);
      w.setState({ value: v }, null, clientId);
      w.emit(v, clientId);
    },
  });

  const HIST = 40;
  defineWidget('tessera-stat', {
    props: (c) => ({
      label: c.label || 'Value',
      unit: c.unit || '',
      decimals: num(c.decimals, 1),
      icon: c.uiIcon || '',
      warn: num(c.warn, null),
      alarm: num(c.alarm, null),
      sparkline: c.sparkline !== false,
    }),
    initial: () => ({ value: null, history: [] }),
    input(msg, w) {
      const value = msg.payload;
      const history = (w.state.history || []).slice(-(HIST - 1));
      if (typeof value === 'number') history.push(value);
      w.setState({ value, history, ts: Date.now() }, msg);
    },
  });

  const TEXT_SIZES = ['sm', 'md', 'lg', 'xl'];
  const TEXT_ALIGN = ['left', 'center', 'right'];
  const TEXT_COLORS = ['neutral', 'accent', 'success', 'warning', 'danger'];
  const pick = (v, list, dflt) => (list.includes(v) ? v : dflt);

  defineWidget('tessera-text', {
    props: (c) => ({
      label: c.label || '',
      icon: c.uiIcon || '',
      format: c.format || '',
      size: pick(c.size, TEXT_SIZES, 'md'),
      align: pick(c.align, TEXT_ALIGN, 'left'),
      color: pick(c.color, TEXT_COLORS, 'neutral'),
      markdown: c.markdown === true,
    }),
    initial: () => ({ value: null }),
    input(msg, w) {
      w.setState({ value: msg.payload }, msg);
    },
  });

  // Status states: same shape and defaults as ui/src/lib/status.js (cleanStates).
  const DEFAULT_STATES = [
    { value: 'true', label: 'On', color: 'success', icon: '', blink: false },
    { value: 'false', label: 'Off', color: 'neutral', icon: '', blink: false },
  ];
  function cleanStates(list) {
    if (!Array.isArray(list)) return DEFAULT_STATES.map((s) => ({ ...s }));
    return list
      .filter((s) => s && typeof s === 'object' && s.value !== undefined && s.value !== null && s.value !== '')
      .map((s) => ({
        value: String(s.value),
        label: s.label ? String(s.label) : '',
        color: pick(s.color, TEXT_COLORS, 'neutral'),
        icon: s.icon ? String(s.icon) : '',
        blink: s.blink === true || s.blink === 'true',
      }));
  }

  defineWidget('tessera-status', {
    props: (c) => ({
      label: c.label || 'Status',
      icon: c.uiIcon || '',
      style: pick(c.style, ['led', 'pill', 'tile'], 'led'),
      states: cleanStates(c.states),
    }),
    initial: () => ({ value: null }),
    input(msg, w) {
      const v = msg.payload;
      w.setState({ value: v !== null && typeof v === 'object' ? JSON.stringify(v) : v }, msg);
    },
  });

  defineWidget('tessera-progress', {
    props: (c) => ({
      label: c.label || 'Level',
      icon: c.uiIcon || '',
      unit: c.unit || '',
      min: num(c.min, 0),
      max: num(c.max, 100),
      decimals: num(c.decimals, 0),
      warn: num(c.warn, null),
      alarm: num(c.alarm, null),
      orientation: pick(c.orientation, ['horizontal', 'vertical'], 'horizontal'),
      showValue: c.showValue === true,
    }),
    initial: () => ({ value: null }),
    input(msg, w) {
      const v = Number(msg.payload);
      w.setState({ value: msg.payload === null || msg.payload === '' || !Number.isFinite(v) ? null : v }, msg);
    },
  });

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

  defineWidget('tessera-gauge', {
    props: (c) => ({
      label: c.label || 'Gauge',
      unit: c.unit || '',
      min: num(c.min, 0),
      max: num(c.max, 100),
      decimals: num(c.decimals, 1),
      warn: num(c.warn, null),
      alarm: num(c.alarm, null),
    }),
    initial: () => ({ value: null }),
    input(msg, w) {
      w.setState({ value: Number(msg.payload) }, msg);
    },
  });

  // Table: rows carry server-side ids (`ids`, parallel to `rows`) so a row
  // click identifies the row whatever the browser sorted or filtered.
  const TABLE_FORMATS = ['text', 'number', 'date', 'badge'];
  function cleanColumns(list) {
    if (!Array.isArray(list)) return [];
    return list
      .filter((c) => c && typeof c === 'object' && c.key !== undefined && c.key !== '')
      .map((c) => ({
        key: String(c.key),
        title: c.title ? String(c.title) : '',
        format: pick(c.format, TABLE_FORMATS, 'text'),
        align: pick(c.align, ['left', 'center', 'right'], c.format === 'number' ? 'right' : 'left'),
        width: num(c.width, null),
        decimals: num(c.decimals, null),
      }));
  }
  const asRows = (p) =>
    (Array.isArray(p) ? p : p && typeof p === 'object' ? [p] : []).filter((r) => r && typeof r === 'object');

  defineWidget('tessera-table', {
    props: (c) => ({
      label: c.label || 'Table',
      icon: c.uiIcon || '',
      columns: cleanColumns(c.columns),
      mode: pick(c.mode, ['replace', 'append'], 'replace'),
      maxRows: Math.max(1, num(c.maxRows, 500)),
      search: c.search !== false,
      emptyText: c.emptyText || '',
      clickable: c.clickable !== false,
    }),
    initial: () => ({ rows: [], ids: [], seq: 0 }),
    message(msg, w) {
      if (msg.ui && Array.isArray(msg.ui.columns)) {
        const columns = cleanColumns(msg.ui.columns);
        w.def.props.columns = columns;
        hub.deliver(msg, { t: 'props', id: w.node.id, props: { columns } });
      }
    },
    input(msg, w) {
      const props = w.def.props;
      const max = props.maxRows;
      const mode = (msg.ui && msg.ui.mode) || props.mode;
      const rows = asRows(msg.payload);
      const perClient = !!(msg._client && msg._client.id);
      // ids are unique across all messages, including per-browser ones (not stored)
      let seq = w.state.seq || 0;
      const ids = rows.map(() => ++seq);
      w.state.seq = seq;
      if (mode === 'append' && !(Array.isArray(msg.payload) && msg.payload.length === 0)) {
        if (!perClient) {
          w.state.rows.push(...rows);
          w.state.ids.push(...ids);
          const extra = w.state.rows.length - max;
          if (extra > 0) {
            w.state.rows.splice(0, extra);
            w.state.ids.splice(0, extra);
          }
        }
        hub.deliver(msg, { t: 'append', id: w.node.id, rows: rows.slice(-max), ids: ids.slice(-max), max });
        return;
      }
      // replace (and [] clears in any mode)
      const keep = rows.slice(-max);
      w.setState({ rows: keep, ids: ids.slice(-max), seq }, msg);
    },
    event(ev, value, w, clientId) {
      if (ev !== 'select' || !w.def.props.clickable) return;
      const i = w.state.ids.indexOf(Number(value));
      if (i < 0) return; // unknown or already trimmed: never emit a row the server doesn't have
      w.emit(w.state.rows[i], clientId);
    },
  });

  defineWidget('tessera-chart', {
    props: (c) => ({
      label: c.label || 'Chart',
      unit: c.unit || '',
      window: num(c.window, 300),
      maxPoints: num(c.maxPoints, 2000),
    }),
    initial: () => ({ points: [] }),
    input(msg, w) {
      // [] clears; number appends a point to series msg.topic
      if (Array.isArray(msg.payload) && msg.payload.length === 0) {
        return w.setState({ points: [] }, msg);
      }
      const y = Number(msg.payload);
      if (isNaN(y)) return;
      const p = [Number(msg.timestamp) || Date.now(), msg.topic || 'value', y];
      const { maxPoints } = w.def.props;
      if (!(msg._client && msg._client.id)) {
        w.state.points.push(p);
        if (w.state.points.length > maxPoints) w.state.points.splice(0, w.state.points.length - maxPoints);
      }
      hub.deliver(msg, { t: 'append', id: w.node.id, points: [p] });
    },
  });
};
