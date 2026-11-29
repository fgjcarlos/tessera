'use strict';
// Shared by every Tessera node set (package.json `node-red.nodes`): the hub
// (pages, widgets, clients), the WebSocket, static files and the widget
// factory. Each set file requires this module; Node.js caches it, so the hub
// is created once whatever the number of sets or the order they load in.
// Sets can be disabled in Manage palette (issue #58): `registered` lists the
// types that actually loaded, for the runtime catalog.json.

const path = require('path');
const fs = require('fs');
const { WebSocketServer } = require('ws');
const serveStatic = require('serve-static');

const DIST = path.join(__dirname, '..', '..', 'dist');

let shared = null;

function init(RED) {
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

  // Types registered by the sets that loaded (disabled sets never register).
  const registered = new Set();

  // ------------------------------------------------------- static files
  const mounted = new Set();
  function mountStatic(p) {
    if (mounted.has(p)) return;
    mounted.add(p);
    // The catalog lists only the widget types whose set is enabled: tools
    // (e.g. an MCP server) must not create nodes Node-RED can't load.
    RED.httpNode.get(`/${p}/catalog.json`, (req, res, next) => {
      fs.readFile(path.join(DIST, 'catalog.json'), 'utf8', (err, text) => {
        if (err) return next();
        try {
          res.json(filterCatalog(JSON.parse(text), registered));
        } catch {
          next();
        }
      });
    });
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
      if (Number.isFinite(minRows) && minRows > 0) o.minRows = Math.min(60, Math.round(minRows)); // 60: fine grids have twice the rows (#74)
      if (Object.keys(o).length) out[id] = o;
    }
    return out;
  }

  // -------------------------------------------------------- widget factory
  // spec: { props(config) -> props, initial(config) -> state,
  //         input(msg, w) -> {state?} | {append?}, event(ev, value, w, clientId) }
  function defineWidget(RED, type, spec) {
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
          // in the dashboard's grid units: up to 24 columns (#74); the browser keeps it inside the grid
          width: Math.min(24, Math.max(1, Number(config.width) || 3)),
          height: Math.max(1, Number(config.height) || 1),
          // free placement (#73): grid cell of the top-left corner, or null (auto-flow by order)
          col: cell(config.col, 23),
          row: cell(config.row, 999),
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
    registered.add(type);
  }

  return { hub, registered, mountStatic, cleanRegions, defineWidget, NAV_STYLES, PAGE_LAYOUTS, REGION_IDS };
}

/** The catalog without the widgets (and templates) whose node set is disabled. */
function filterCatalog(catalog, registered) {
  const on = (w) => registered.has(w.node);
  const widgets = catalog.widgets.filter(on);
  const types = new Set(widgets.map((w) => w.type));
  return {
    ...catalog,
    widgets,
    disabled: catalog.widgets.filter((w) => !on(w)).map((w) => ({ type: w.type, node: w.node, set: w.set })),
    pageTemplates: (catalog.pageTemplates || []).filter((t) => t.widgets.every((w) => types.has(w.type))),
  };
}

/** A 0-based grid line from node config: an integer in 0..max, or null when unset. */
const cell = (v, max) => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(0, Math.min(max, n)) : null;
};
const num = (v, d) => (v === '' || v === undefined || isNaN(Number(v)) ? d : Number(v));
const toBool = (v) => v === true || v === 1 || v === 'true' || v === 'on' || v === '1';
const pick = (v, list, dflt) => (list.includes(v) ? v : dflt);

/**
 * The shared API for one node set. `RED` is that set's runtime API: types must be
 * registered through it so Node-RED knows which set each type belongs to.
 */
module.exports = function tessera(RED) {
  if (!shared) shared = init(RED);
  return {
    ...shared,
    defineWidget: (type, spec) => shared.defineWidget(RED, type, spec),
    num,
    toBool,
    pick,
  };
};
module.exports.filterCatalog = filterCatalog;
