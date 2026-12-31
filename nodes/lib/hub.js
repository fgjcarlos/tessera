'use strict';
// Shared by every Tessera node set (package.json `node-red.nodes`): the hub
// (pages, widgets, clients), the WebSocket, static files and the widget
// factory. Each set file requires this module; Node.js caches it, so the hub
// is created once whatever the number of sets or the order they load in.
// Sets can be disabled in Manage palette (issue #58): `registered` lists the
// types that actually loaded, for the runtime catalog.json.

const path = require('path');
const { isDeepStrictEqual } = require('util');
const fs = require('fs');
const { WebSocketServer } = require('ws');
const { serveFiles, distCache } = require('./static');
const { reduce: reduceRows, AGGS } = require('./history-store');
// Generated from ui/src/lib/rules.js (ui/scripts/build-shared.mjs).
const rules = require('./shared/rules');
const { withBrandVersion } = require('./brand');
const { buildManifest, manifestVersion, withInstallHtml } = require('./manifest');
const { stampSw, entryReader, shellBuild } = require('./shell');
const health = require('./health'); // #304
const doctor = require('./doctor'); // #305
const media = require('./media');
const createUploads = require('./upload'); // #288: the file input's tokens and its POST route
const versions = require('./versions');
const audit = require('./audit');
const orders = require('./orders'); // #479
const symbols = require('./symbols');
const templatePacks = require('./template-packs');
const access = require('./access'); // #84: users and roles
const { createScreens } = require('./screens'); // #454: which screens are open
const { instanceKey, configFor } = require('./instances'); // #461: a page for many identical machines
// #342: how long a base closed by a redeploy keeps serving its path while Node-RED starts the flows again.
// shortcut: fixed 10 s, a flow that takes longer to start shows 404s in between; raise it or wait for flows:started if seen
const REDEPLOY_GRACE_MS = 10_000;

const { WIDGET_TYPE, REGIONS, PAGE_LAYOUTS, LIMITS, cleanHideOn, cellIn, clamp, toBool } = rules;
const REGION_IDS = Object.keys(REGIONS);

// The largest message a browser may send: `tessera: { messageMaxSize: <bytes> }` in settings.js, 5 MB otherwise (Node-RED's
// own default for a request body; ws allows 100 MB). A file goes through the upload route, not through here.
const MESSAGE_MAX = 5 * 1024 * 1024;
const messageMax = (settings) => {
  const v = Number(settings && settings.tessera && settings.tessera.messageMaxSize);
  return Number.isFinite(v) && v >= 1 ? Math.floor(v) : MESSAGE_MAX;
};

// #431: messages of 1 KB or more (`init`, `page`, long histories) travel deflated when the browser offers it; live values
// do not. Without the two NoContextTakeover, ws ignores `threshold`: it would compress every value (17 × the CPU) and keep
// a zlib context per browser. `tessera: { compress: false }` in settings.js turns it off.
const deflate = (settings) =>
  !(settings && settings.tessera && settings.tessera.compress === false) && {
    threshold: 1024,
    serverNoContextTakeover: true,
    clientNoContextTakeover: true,
  };

// #230: a state read from the context store goes to every browser, and anyone who can write the store can write it.
const isPlain = (v) => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === null || Object.getPrototypeOf(proto) === null; // also an object made in a function node's sandbox
};
/** Was this closing node deleted from the flows? `close` says `removed` for a disabled one too, whose context Node-RED
 * keeps; by then the new flows are already the active ones. Not known (an odd harness): no. */
function deleted(RED, node) {
  if (typeof RED.nodes.eachNode !== 'function') return false;
  const id = node._alias || node.id; // in a subflow, the id its context and the flows have
  let found = false;
  RED.nodes.eachNode((n) => {
    if (n.id === id) found = true;
  });
  return !found;
}

/** The stored state to restore, or undefined to start from `initial`: a plain object or a list whose lists and objects
 * are where the widget's own initial state has them. A key it lacks (saved by an older version) takes the initial one. */
function restorable(saved, initial) {
  if (!isPlain(saved) && !Array.isArray(saved)) return undefined;
  if (!isPlain(initial)) return saved; // no shape to compare with (template, an extension without `initial`)
  if (!isPlain(saved)) return undefined;
  for (const [k, v] of Object.entries(initial)) {
    if (!Object.prototype.hasOwnProperty.call(saved, k)) continue;
    if (Array.isArray(v) ? !Array.isArray(saved[k]) : isPlain(v) && !isPlain(saved[k])) return undefined;
  }
  return { ...initial, ...saved };
}

const DEFAULT_APP = { title: 'tessera', theme: 'dark', path: 'tessera' }; // `hub.app` while there is no dashboard
const DIST = path.join(__dirname, '..', '..', 'dist');
const SW_SRC = fs.readFileSync(path.join(__dirname, 'sw.js'), 'utf8'); // browser code, stamped per request below

// ---------------------------------------------------------------- tag lists (#158 S6)
// A list of known tags (name, source, type, unit, description), from the editor's CSV/JSON import or from a node's config.
// Everything here is a trust boundary: it never throws, caps its input and says why a row was rejected.
const HISTORY_MAX_TAGS = 50; // GET /<path>/history (#267)
const HISTORY_MAX_POINTS = 1000; // per tag
const HISTORY_MAX_SPAN = 366 * 864e5; // ms
const LIST_MAX_CHARS = 1_000_000;
const LIST_MAX_ROWS = 5000;
const LIST_FIELDS = { name: 200, source: 500, type: 32, unit: 32, description: 500 }; // field -> max length
const LIST_COLUMNS = Object.keys(LIST_FIELDS);

// Strict RFC 4180 CSV with commas: a quote opens a field only at its start and is escaped by doubling.
// -> { rows: string[][] } or { error }. A broken quote cannot be resynchronised, so it fails the whole import.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closed = false; // a quoted field just ended: only , or a line break may follow
  const endField = () => {
    row.push(field);
    field = '';
    closed = false;
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') ((field += '"'), i++);
      else ((quoted = false), (closed = true));
    } else if (c === ',') endField();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else if (closed) return { error: 'invalid CSV: text after a closing quote' };
    else if (c === '"') {
      if (field) return { error: 'invalid CSV: a quote inside an unquoted field' };
      quoted = true;
    } else field += c;
  }
  if (quoted) return { error: 'invalid CSV: a quote is never closed' };
  if (field || row.length || closed) endRow();
  return { rows };
}

// One raw row (an object, or an Error for a CSV row that was already bad) -> { tag } or { error }.
function listRow(o) {
  if (o instanceof Error) return { error: o.message };
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { error: 'not an object' };
  const tag = {};
  for (const [k, max] of Object.entries(LIST_FIELDS)) {
    const v = o[k] ?? '';
    if (typeof v !== 'string') return { error: `${k} must be text` };
    tag[k] = v.trim();
    if (tag[k].length > max) return { error: `${k} is longer than ${max} characters` };
  }
  // `source` is the topic or key a message uses for this tag (#158 S18): a control character can never match one
  if (/[\x00-\x1f\x7f]/.test(tag.source)) return { error: 'source has control characters' };
  if (!tag.source) delete tag.source; // a row without one keeps the old shape
  return tag.name ? { tag } : { error: 'name is empty' };
}

// Raw rows -> { tags, rejected: [{ row (1-based), reason }], dropped }. Every path (import, node config) gets the same
// caps: rows beyond LIST_MAX_ROWS are not read (`dropped` counts them). The first of a duplicate name, or of a duplicate source, wins.
// With the name of the tags node, a leading `<node name>/` is removed first, so `Level` and `PLC1/Level` are the same tag.
function cleanTagList(rows, nodeName = '') {
  const tags = [];
  const rejected = [];
  const names = new Set();
  const sources = new Set();
  const all = Array.isArray(rows) ? rows : [];
  all.slice(0, LIST_MAX_ROWS).forEach((raw, i) => {
    const row = listRow(raw);
    const { tag } = row;
    let { error } = row;
    if (tag && nodeName && tag.name.startsWith(`${nodeName}/`)) {
      tag.name = tag.name.slice(nodeName.length + 1);
      if (!tag.name) error = `name is only the node name (${nodeName}/)`;
    }
    const reason =
      error ||
      (names.has(tag.name) && `duplicate name ${tag.name}`) ||
      (tag.source && sources.has(tag.source) && `duplicate source ${tag.source}`);
    if (reason) rejected.push({ row: i + 1, reason });
    else (names.add(tag.name), tag.source && sources.add(tag.source), tags.push(tag));
  });
  return { tags, rejected, dropped: Math.max(0, all.length - LIST_MAX_ROWS) };
}

// Text (a JSON array of objects, or CSV with a header that has a `name` column) -> { tags, rejected, error }.
function parseTagList(text) {
  const fail = (error) => ({ tags: [], rejected: [], error });
  if (typeof text !== 'string') return fail('the list is not text');
  if (text.length > LIST_MAX_CHARS) return fail(`the list is larger than ${LIST_MAX_CHARS} characters`);
  const src = text.trim(); // trim also drops a BOM;
  if (!src) return fail('the list is empty');
  let rows;
  if (src[0] === '[') {
    try {
      rows = JSON.parse(src);
    } catch {
      return fail('invalid JSON');
    }
  } else {
    const csv = parseCsv(src);
    if (csv.error) return fail(csv.error);
    const head = csv.rows[0].map((h) => h.trim().toLowerCase());
    if (head.length === 1 && /[;\t]/.test(head[0]))
      return fail('columns must be separated by commas, not semicolons or tabs');
    const named = head.filter(Boolean); // empty header columns (trailing commas) are ignored
    if (!named.includes('name') || new Set(named).size < named.length) return fail('the header needs one name column');
    rows = csv.rows
      .slice(1)
      .filter((r) => r.length > 1 || r[0] !== '') // blank lines
      .map((r) =>
        r.length === head.length
          ? Object.fromEntries(head.map((h, i) => [h, r[i]]).filter(([h]) => h))
          : new Error('wrong number of columns'),
      );
  }
  if (rows.length > LIST_MAX_ROWS) return fail(`more than ${LIST_MAX_ROWS} tags`);
  return { ...cleanTagList(rows), error: null };
}

// One hub per Node-RED runtime, even when an extension package (#69) brings
// its own copy of this module (e.g. a nested node_modules): the copies find it here.
const SHARED = Symbol.for('@fgjcarlos/node-red-tessera/hub');

// #204: the only server → client messages that belong to one page (see hub.reaches).
const PER_PAGE = new Set(['state', 'append', 'sample']);

// #243: `{t:'hb'}` to every socket every HEARTBEAT_MS (the browser's watchdog treats 3 beats of silence as a dead link, it
// cannot see ping frames); a socket that shows no sign of life (pong or any message) for DEAD_MS is terminated.
// DEAD_MS is not 3 beats: a pong queues behind data in the TCP buffer (a 1.5 MB `init` on slow Wi-Fi takes 10+ s).
const HEARTBEAT_MS = 5000; // the default of `hub.hb`, which is what the timer and `init.hb` really use (a test can shorten it)
const DEAD_MS = 30000;

function init(RED) {
  // ---------------------------------------------------------------- hub
  // One dashboard per path (#186): the bases on a path share it (their pages are shown together). Registry is rebuilt
  // on each deploy as nodes are closed/created; clients receive a fresh `init` after changes settle.
  const hub = {
    // Bases: base id -> { node, app, brand }. `app` is what `init` carries; `brand` the stylesheet (nodes/lib/brand.js)
    // served at /<path>/brand.css. `owned`: path -> the entry whose settings the dashboard at that path uses (the first
    // base registered on it; when it closes, the next one).
    apps: new Map(),
    owned: new Map(),
    pageBases: new Map(), // page id -> its tessera-base id (kept out of `pages`: that is what init sends)
    pages: new Map(), // id -> { id, title, path, order }
    // #461: page node id -> { page, instances }, of the pages with instances. `pages` has one entry per instance (id
    // `<node id>~<instance>`), and `widgets` one per widget and instance.
    instanced: new Map(),
    pageContexts: new Map(), // page node id -> its Node-RED context, with what the flow hid or showed (#463)
    widgets: new Map(), // id -> { node, def, state }
    notifiers: new Map(), // id -> notification node handler (no page, not in init)
    extensions: new Map(), // type -> { type, dir, file, version, catalog, serve }: extension packages (#69)
    symbolPacks: new Map(), // pack id -> Map name -> { manifest, svg, json }: symbol packs (#112), sanitised at registration
    templatePacks: new Map(), // pack id -> Map name -> { manifest, template, image }: template packs (#312)
    symbolsCore: path.join(DIST, 'symbols', 'core'), // the build copy of ui/symbols/core
    clients: new Map(), // clientId -> ws
    // Tags (#158): name -> { value, quality, ts, meta }. It outlives deploys: a widget created later still finds its value.
    // `meta` is { source, type, unit, description } (only the non-empty ones) for a listed tag, else {}; the fields are described at setTag.
    tags: new Map(),
    tagBindings: new Map(), // tag name -> Set of widgets bound to it (config `tag`)
    tagWatchers: new Map(), // tag name -> Set of judge(name, tag) of the alarm rules on it (#262), called by setTag
    prefixWatchers: new Map(), // tag name prefix -> Set of watcher(name, tag) for every tag that starts with it, those created later too (#266)
    history: new Map(), // tessera-history node id -> { has(tag), query(tag, from, to, points), flush(), prune(), buffered() } (#266)
    schedules: new Map(), // tessera-schedule node id -> { name, recent() } (#306, GET /<path>/shifts)
    alarmRules: new Map(), // tessera-alarm-rules node id -> { state, ack(which, clientId) } (#262; the alarm list's Source, #264)
    alarmWatchers: new Map(), // tessera-alarm-rules node id -> Set of watcher(event) of its tessera-alarm-figures nodes (#464)
    // Coalescing window for the `state` a tag feed produces (#158 S5), per widget. A state change is a few hundred
    // bytes to every browser, so a PLC that polls at 100 ms for hundreds of tags floods them. 100 ms is the poll
    // rate the issue names: an operator can't tell it from instant, and a burst in one window costs one message.
    coalesceMs: 100,
    seq: 0,
    authMs: access.DEFAULT_TIMEOUT_MS, // how long the identity of a new socket may take (#84); a field so a test can shorten it
    initTimer: null,
    // The first dashboard: what the single-base code (and the tests) read as `hub.app` / `hub.brand`.
    get app() {
      return hub.first()?.app ?? DEFAULT_APP;
    },
    get brand() {
      return hub.first()?.brand ?? '';
    },
    first: () => hub.owned.values().next().value,
    // Register or replace (same id: a redeploy) a base, then see which one's settings each path uses.
    addApp(node, app, brand) {
      if (!hub.appSeq.has(node.id)) hub.appSeq.set(node.id, hub.appSeq.size);
      clearTimeout(hub.lingering.get(node.id)?.timer);
      hub.lingering.delete(node.id);
      hub.apps.set(node.id, { node, app, brand });
      hub.settle();
      hub.scheduleInit();
    },
    // A closed base leaves its dashboard: a path with no base left stops serving and its clients get nothing new;
    // another base on the same path takes over the settings.
    // #342: a redeploy (`removed` false) closes every node before it creates them again; until the base is back (or
    // REDEPLOY_GRACE_MS) its path keeps serving over HTTP (hub.served: the assets, media and files a browser asks for in
    // between, not a 404). Sockets and inits see only live bases (hub.owned), as before. A removed base frees it at once.
    dropApp(id, removed = true) {
      const e = hub.apps.get(id);
      hub.apps.delete(id);
      clearTimeout(hub.lingering.get(id)?.timer);
      hub.lingering.delete(id);
      if (e && !removed) {
        const timer = setTimeout(() => hub.lingering.delete(id), REDEPLOY_GRACE_MS);
        timer.unref?.();
        hub.lingering.set(id, { e, timer });
      }
      hub.settle();
      hub.scheduleInit();
    },
    // First registration order, kept across a restart: a modified-nodes deploy stops and restarts only the changed
    // base, which must not hand its path's settings to another base. Never shrinks (one number per base id ever seen).
    appSeq: new Map(),
    settle() {
      hub.owned.clear();
      const order = [...hub.apps.values()].sort((a, b) => hub.appSeq.get(a.node.id) - hub.appSeq.get(b.node.id));
      for (const e of order) if (!hub.owned.has(e.app.path)) hub.owned.set(e.app.path, e);
    },
    lingering: new Map(), // base id -> { e, timer }: closed by a redeploy, not yet back (#342)
    // The entry whose dashboard an HTTP request to path `p` gets: the live owner, else a base closed by a redeploy
    // (the first registered one), never over a live base
    served(p) {
      const live = hub.owned.get(p);
      if (live) return live;
      const gone = [...hub.lingering.values()].map((l) => l.e).filter((e) => e.app.path === p);
      return gone.sort((a, b) => hub.appSeq.get(a.node.id) - hub.appSeq.get(b.node.id))[0];
    },
    // Register a page (tessera-page). With `instances` it is one page each: the name is the title, and the address is
    // `<path>/<instance id>`. `of` is the page node, for a link to the page from a diagram.
    addPage(page, base, instances = [], context) {
      hub.pageBases.set(page.id, base);
      hub.pageContexts.set(page.id, context);
      if (instances.length) hub.instanced.set(page.id, { page, instances });
      else hub.pages.set(page.id, page);
      for (const i of instances) {
        const id = instanceKey(page.id, i.id);
        hub.pageBases.set(id, base);
        hub.pages.set(id, { ...page, id, title: i.name, path: `${page.path}/${i.id}`, instance: i.id, of: page.id });
      }
      const old = context?.get('hidden'); // a deploy that changes "Start hidden" starts again from it (#463)
      if (old && old.start !== !!page.startHidden) context.set('hidden', undefined);
      const kept = hub.keptHidden(page);
      for (const p of hub.pages.values())
        if ((p.of ?? p.id) === page.id && (kept[p.instance ?? ''] ?? page.startHidden)) p.hidden = true;
      hub.scheduleInit();
    },
    // #463: what the messages left hidden or shown, instance ('' without) -> boolean.
    keptHidden: (page) => hub.pageContexts.get(page.id)?.get('hidden')?.pages ?? {},
    // Hide or show the pages at `path`, in the dashboard `dash` or in all: every instance with the path of a page that
    // has them, one with its own. Not access control: see seesPage. Answers how many pages there are.
    hidePages(path, dash, hidden) {
      const found = [...hub.pages.values()].filter(
        (p) =>
          (p.path === path || (p.of && hub.instanced.get(p.of).page.path === path)) &&
          (!dash || hub.dashOfPage(p.id) === dash),
      );
      for (const p of found) {
        if (!!p.hidden === hidden) continue;
        if (hidden) p.hidden = true;
        else delete p.hidden;
        const node = p.of ? hub.instanced.get(p.of).page : p;
        const pages = { ...hub.keptHidden(node), [p.instance ?? '']: hidden };
        hub.pageContexts.get(node.id)?.set('hidden', { start: !!node.startHidden, pages });
        hub.scheduleInit();
      }
      return found.length;
    },
    dropPage(id) {
      for (const i of hub.instanced.get(id)?.instances ?? []) {
        hub.pages.delete(instanceKey(id, i.id));
        hub.pageBases.delete(instanceKey(id, i.id));
      }
      hub.instanced.delete(id);
      hub.pageContexts.delete(id);
      hub.pages.delete(id);
      hub.pageBases.delete(id);
      hub.scheduleInit();
    },
    // The dashboard (its path) a page is shown in: that of its base; a page with none, or whose base is gone, goes
    // to the first dashboard (as when there was one).
    dashOfPage(pageId) {
      const e = hub.apps.get(hub.pageBases.get(pageId));
      return e ? e.app.path : hub.first()?.app.path;
    },
    dashOfWidget: (w) => hub.dashOfPage(w.def.page),
    // The settings a page's widgets answer to (persistDefault): those of its dashboard.
    appOfPage: (pageId) => hub.owned.get(hub.dashOfPage(pageId))?.app,
    // A socket belongs to the path it connected to, so it follows whatever base is there now (a deploy that
    // replaces the base keeps its browsers); undefined once no base is on it.
    dashOfClient: (ws) => (hub.owned.has(ws.path) ? ws.path : undefined),
    // A message about widget `id` is for the clients of its dashboard only; ids that are not widgets (notifiers) pass.
    sameDash(ws, id) {
      const w = hub.widgets.get(id);
      return !w || hub.dashOfWidget(w) === hub.dashOfClient(ws);
    },
    hb: HEARTBEAT_MS, // sent in `init` (the client arms its watchdog with it); a field so a test can shorten it
    beatTimer: null, // runs while a client is connected (armBeat / disarmBeat)

    // `pageId` (#204): a socket that opted in to per-page state gets every widget def but the `state` of that page's
    // widgets (no `state` key on the others: null is a real state), plus `page`. Without it: today's full snapshot.
    // `view` (#84): the socket the snapshot is for; its pages it cannot see, and their widgets, are left out. Without it: all.
    snapshot(pageId, dash = hub.first()?.app.path, view) {
      const paged = pageId !== undefined;
      const hidden = view ? new Set(hub.hiddenPages(view)) : null;
      // #235: the build the browser must be running. Only once the dashboard routes exist (a reload while Node-RED boots would land on a 404).
      const entry = mounted.size ? readEntry() : undefined;
      const locks = view && hub.locksOf(view, dash, hidden);
      return {
        t: 'init',
        app: hub.owned.get(dash)?.app ?? hub.app,
        pages: hub
          .pagesOf(dash)
          .filter((p) => !hidden || !hidden.has(p.id))
          .flatMap((p) => (paged ? p : hub.pageOnce(p, view))),
        widgets: [...hub.widgets.values()]
          .filter((w) => hub.dashOfWidget(w) === dash && (!hidden || !hidden.has(w.def.page)))
          .filter((w) => paged || !w.instance || w.instance === hub.pickedBy(view, w.config.page))
          .map((w) => {
            if (paged) return w.def.page !== pageId ? { ...w.def } : { ...w.def, state: w.state };
            return { ...w.def, ...(w.instance && { id: w.node.id, page: w.config.page }), state: w.state };
          }),
        ext: extSnapshot(hub.extensions),
        hb: hub.hb,
        ...(entry && { server: { entry } }),
        ...(paged && { page: pageId }),
        ...(locks && { locks }),
      };
    },
    // #478: what the user of this browser may not send, on every page it sees: { [widget id]: the roles it needs, or
    // { [part]: roles } }. An empty list: nobody may. undefined: it may send everything. Never the roles of anybody else.
    locksOf(ws, dash = hub.dashOfClient(ws), hidden = new Set(hub.hiddenPages(ws))) {
      const out = {};
      for (const w of hub.widgets.values()) {
        if (!w.locks || hub.dashOfWidget(w) !== dash || hidden.has(w.def.page)) continue;
        if (!ws.paged && w.instance && w.instance !== hub.pickedBy(ws, w.config.page)) continue; // see snapshot
        const locks = w.locks(ws.user);
        if (locks) out[!ws.paged && w.instance ? w.node.id : w.def.id] = locks;
      }
      return Object.keys(out).length ? out : undefined;
    },
    // #461: a socket without `page` is the builder, which edits the page as the node has it: a page with instances is
    // there once, with the ids of its nodes and the values of one instance: the first, or the one it asked for (`pick`).
    pageOnce(p, ws) {
      if (!p.instance) return [p];
      return p.instance === hub.pickedBy(ws, p.of)
        ? [
            {
              ...hub.instanced.get(p.of).page,
              instances: hub.instanced.get(p.of).instances,
              ...(p.hidden && { hidden: true }),
            },
          ]
        : [];
    },
    // The instance of a page such a socket is shown; the first when it asked for none, or for one that is gone.
    pickedBy(ws, pageId) {
      const ids = hub.instanced.get(pageId)?.instances.map((i) => i.id) ?? [];
      const id = ws?.picked?.get(pageId);
      return ids.includes(id) ? id : ids[0];
    },
    // The builder asks for the values of another instance with the `page` message and its address (`tank/tank-2`): the
    // reply is the one of a page switch, with the ids of the nodes, plus the `props` (its tags are others).
    pick(clientId, ws, path) {
      const dash = hub.dashOfClient(ws);
      const p = dash && hub.pagesOf(dash).find((x) => x.instance && x.path === path && hub.seesPage(ws, x.id));
      if (!p) return;
      hub.flushPending();
      (ws.picked ??= new Map()).set(p.of, p.instance);
      const states = {};
      const props = {};
      for (const w of hub.widgets.values())
        if (w.def.page === p.id) {
          states[w.node.id] = w.state;
          props[w.node.id] = w.def.props;
        }
      ws.send(JSON.stringify({ t: 'page', page: p.of, states, props }));
      hub.greet(clientId, p.id);
    },
    // What such a socket gets of a message about a widget: `data` (the message as JSON) for any other widget, null for
    // the instances it does not show.
    framed(ws, obj, data) {
      const w = ws.paged ? null : hub.widgets.get(obj.id);
      if (!w?.instance) return data;
      return w.instance === hub.pickedBy(ws, w.config.page) ? JSON.stringify({ ...obj, id: w.node.id }) : null;
    },
    // The page a route shows: the same rule as the client (store.svelte.js): its path, else the first instance of the
    // page with that path (#461), else the first by order. null: no pages. A hidden page (#463) only by its own path: a
    // browser that comes back may have something typed in it, and leaves by itself when it has not.
    pageOf(route, dash = hub.first()?.app.path, view) {
      const pages = hub.pagesOf(dash).filter((p) => !view || hub.seesPage(view, p.id));
      const open = pages.filter((p) => !p.hidden);
      const page =
        pages.find((p) => p.path === route) ??
        open.find((p) => p.instance && p.path === `${route}/${p.instance}`) ??
        open[0];
      return page?.id ?? null;
    },
    pagesOf: (dash) =>
      [...hub.pages.values()].filter((p) => hub.dashOfPage(p.id) === dash).sort((a, b) => a.order - b.order),
    // The reply to a `page` message (#204): the state of every widget on the page.
    pageReply(pageId) {
      const states = {};
      for (const w of hub.widgets.values()) if (w.def.page === pageId) states[w.def.id] = w.state;
      return { t: 'page', page: pageId, states };
    },
    // #84 access. `ws.user` is the identity read on the upgrade (absent: anonymous); a page without roles is for everyone.
    seesPage: (ws, pageId) => access.canSee(ws.user, hub.pages.get(pageId)?.roles),
    // An id that is not a widget (a notifier, nothing) is not hidden by this.
    seesWidget(ws, id) {
      const w = hub.widgets.get(id);
      return !w || hub.seesPage(ws, w.def.page);
    },
    // What an `init` leaves out: the pages its user may not see and, for a browser (not the builder), the ones the flow
    // hides (#463), except the one it shows.
    hiddenPages: (ws) =>
      [...hub.pages.values()]
        .filter((p) => !hub.seesPage(ws, p.id) || (p.hidden && ws.paged && p.id !== ws.page))
        .map((p) => p.id),
    // The `_client` of an output for a browser: { id }, and the name of its screen (#454) and its user when there are.
    clientRef(clientId) {
      const ws = hub.clients.get(clientId);
      return access.clientRef(clientId, ws?.user, ws?.screen);
    },
    // Only state/append/sample belong to a page; props, notify, dismiss go to everyone (#204 D4). A message for an id
    // that is not a widget (a notifier) passes. `_client` messages never come through here (hub.send).
    reaches(ws, obj) {
      if (!hub.sameDash(ws, obj.id) || !hub.seesWidget(ws, obj.id)) return false; // #186 its dashboard, #84 a page its user may see
      if (!ws.paged || !PER_PAGE.has(obj.t)) return true;
      const w = hub.widgets.get(obj.id);
      return !w || w.def.page === ws.page;
    },
    // #243: one beat. Terminate the sockets that went silent, ping the rest (a half-open connection never answers), and
    // tell every browser the link is up (terminate() leaves the socket CLOSING, so broadcast skips it). Not a PER_PAGE
    // type: a socket on a quiet page gets it too. `now` is injectable.
    beat(now = Date.now()) {
      for (const ws of hub.clients.values()) {
        // A send buffer that shrank since the last beat means bytes are leaving: a slow client mid-`init` is alive even
        // though its pong waits behind them. A stuck buffer (not shrinking) gets no credit and ages out after DEAD_MS.
        if (ws.bufferedAmount < ws.lastBuffered) ws.seen = now;
        if (now - ws.seen > DEAD_MS) ws.terminate();
        else if (ws.readyState === 1) ws.ping();
      }
      hub.broadcast({ t: 'hb' });
      for (const ws of hub.clients.values()) ws.lastBuffered = ws.bufferedAmount; // after the hb/ping: compared at the next beat
    },
    armBeat() {
      hub.beatTimer ??= setInterval(() => hub.beat(), hub.hb).unref();
    },
    // Forget a client; the last one out also stops the beat timer, so a runtime without browsers (and a test, or
    // Node-RED shutting down) leaves nothing running. `armBeat` starts it again with the next connection.
    dropClient(clientId) {
      hub.clients.delete(clientId);
      hub.uploads?.release(clientId); // #288: its upload tickets are of no use to anybody else
      if (hub.clients.size) return;
      clearInterval(hub.beatTimer);
      hub.beatTimer = null;
    },
    scheduleInit() {
      clearTimeout(hub.initTimer);
      hub.initTimer = setTimeout(() => {
        hub.flushPending(); // the snapshot below already carries those samples: send them once, never both (#203)
        // One snapshot per distinct dashboard, page (page undefined: the full one, for sockets without `page`) and set of
        // hidden pages (#84), shared by its sockets (#204 D9). A socket whose dashboard is gone gets nothing (#186).
        const sent = new Map();
        for (const [clientId, ws] of hub.clients) {
          const dash = hub.dashOfClient(ws);
          if (ws.readyState !== 1 || !dash) continue;
          // the page is gone, left its dashboard, or the client lost it (#84): the first one it can see
          if (ws.paged && (!hub.pages.has(ws.page) || hub.dashOfPage(ws.page) !== dash || !hub.seesPage(ws, ws.page)))
            ws.page = hub.pageOf('', dash, ws);
          hub.screens.moved(clientId, ws); // #454: also when the page has another path now
          const page = ws.paged ? ws.page : undefined;
          const key = JSON.stringify([dash, page, hub.hiddenPages(ws), [...(ws.picked ?? [])], hub.locksOf(ws, dash)]);
          if (!sent.has(key)) sent.set(key, JSON.stringify(hub.snapshot(page, dash, ws)));
          ws.send(sent.get(key));
          hub.greet(clientId);
        }
      }, 250);
    },
    // #336: what a widget tells one browser about itself right after an `init` (its first, or one sent after a deploy):
    // `w.greet(clientId)`, set by the widget's `setup`, answers with a per-client message (no new message type)
    greet(clientId, page) {
      for (const w of hub.widgets.values()) {
        if (page && w.def.page !== page) continue; // #461: only the instance the builder asked for
        try {
          w.greet?.(clientId);
        } catch (err) {
          w.node.error(err); // runs inside the connection or the init timer: it must not throw there
        }
      }
    },
    send(clientId, obj) {
      const ws = hub.clients.get(clientId);
      if (!ws || ws.readyState !== 1 || !hub.sameDash(ws, obj.id) || !hub.seesWidget(ws, obj.id)) return;
      const data = hub.framed(ws, obj, JSON.stringify(obj));
      if (data) ws.send(data);
    },
    broadcast(obj, exceptId) {
      const data = JSON.stringify(obj);
      for (const [id, ws] of hub.clients) {
        if (id === exceptId || ws.readyState !== 1 || !hub.reaches(ws, obj)) continue;
        const mine = hub.framed(ws, obj, data);
        if (mine) ws.send(mine);
      }
    },
    // Set a tag. Only a changed value or quality is processed; a changed value goes to the bound widgets like a wire would.
    // Any message, even an unchanged one, refreshes `seen` (the stale timeout) and brings a stale tag back.
    // deadband (absolute, 0 = off): a number that moved less than that from the stored one, with the same quality, is not
    // a change. It is compared with the STORED value (the one widgets show), never with the last one seen: a slow ramp
    // of small steps then still crosses the deadband, where comparing with the last seen one would hold it back forever.
    // Entry: value, quality (as the source sent it: good | bad | uncertain), ts (last change), seen (last message), owner (the
    // name of the tags node that last set or listed it: the stale sweeps and the removed lifecycle touch only their own),
    // stale (false here, true in expireTags), meta. What widgets show is `shown(tag)`: bad, stale or nothing.
    setTag(name, value, quality = 'good', deadband = 0, owner) {
      // The JSON a browser would get; it throws for a circular value or a BigInt, and a function or symbol has none:
      // all before the table is touched.
      const json = JSON.stringify(value);
      if (json === undefined && value !== undefined) throw new TypeError('not a JSON value');
      // Primitives as they are (NaN, Infinity and -0 stay exact); objects as a private copy, so a driver that
      // mutates one in place and sends it again is seen. A Buffer becomes { type: 'Buffer', data }, like on a wire.
      const stored = value !== null && typeof value === 'object' ? JSON.parse(json) : value;
      const known = hub.tags.get(name);
      const tag = known || { value: undefined, quality, ts: 0, meta: {} };
      const shownBefore = known ? hub.shown(known) : null;
      const qualityBefore = known ? known.quality : null;
      const staleBefore = known ? known.stale : false;
      // exact: NaN, null and undefined differ. Only finite numbers on both sides are subject to a deadband (Number.isFinite does not coerce)
      // (true -> false, "10" -> "10.5" and null are not small moves).
      const small =
        known &&
        deadband > 0 &&
        deadband < Infinity && // an infinite deadband is off, not "everything is small"
        known.quality === quality &&
        Number.isFinite(stored) &&
        Number.isFinite(known.value) &&
        Math.abs(stored - known.value) < deadband;
      const valueChanged = !known || (!small && !isDeepStrictEqual(known.value, stored));
      const now = Date.now();
      if (valueChanged || tag.quality !== quality) Object.assign(tag, { value: stored, quality, ts: now });
      tag.seen = now;
      tag.stale = false;
      if (owner !== undefined) tag.owner = owner;
      hub.tags.set(name, tag);
      const bound = hub.tagBindings.get(name) || [];
      if (valueChanged) for (const w of bound) hub.feedTag(w, name, stored);
      const shownNow = hub.shown(tag);
      if (shownNow !== shownBefore) for (const w of bound) hub.show(w, shownNow, name);
      // #262: alarm rules judge a changed value or quality, after the widgets; #263: also a stale tag that is back
      if (valueChanged || quality !== qualityBefore || staleBefore) hub.watchTag(name, tag);
    },
    // Call the watchers subscribed to a tag: the alarm rules (#262) by name, the history nodes (#266) also by prefix.
    // A throwing one must not stop the tag update or the others.
    watchTag(name, tag) {
      const run = (judge) => {
        try {
          judge(name, tag);
        } catch (err) {
          RED.log.warn(`[tessera] tag watcher on ${name}: ${err && err.message}`);
        }
      };
      for (const judge of hub.tagWatchers.get(name) || []) run(judge);
      for (const [prefix, watchers] of hub.prefixWatchers)
        if (name.startsWith(prefix)) for (const w of watchers) run(w);
    },
    // Quality overlay (#158 S13): what the widgets bound to a tag show instead of its value: 'bad', 'stale' or null (nothing).
    shown: (tag) => (tag.quality === 'bad' ? 'bad' : tag.stale ? 'stale' : null),
    // With `tags()` (several tags per widget) the widget gets it per tag through spec.quality, and the tile keeps no veil.
    show(w, quality, name) {
      if (w.multiTag) {
        try {
          return w.onQuality(w, name, quality);
        } catch (err) {
          return w.node.error(err); // a buggy quality() must not stop the update of the other widgets bound to the tag
        }
      }
      w.def.props.quality = quality; // like msg.ui: a browser opened later gets it in init
      hub.broadcast({ t: 'props', id: w.def.id, props: { quality } });
    },
    // Mark the tags owned by the node named `owner` that were not seen for `ms` as stale. Returns the ms until the next one would be, or null.
    // Ownership, not a name prefix: the node `plant` must not touch the tags of the node `plant/PLC1`.
    expireTags(owner, ms) {
      const now = Date.now();
      let next = null;
      for (const [name, tag] of hub.tags) {
        if (tag.stale || tag.owner !== owner) continue;
        const left = tag.seen + ms - now;
        if (left > 0) {
          next = next === null ? left : Math.min(next, left);
          continue;
        }
        hub.markStale(name, tag);
      }
      return next;
    },
    markStale(name, tag) {
      const shownBefore = hub.shown(tag);
      tag.stale = true;
      const shownNow = hub.shown(tag);
      if (shownNow !== shownBefore) for (const w of hub.tagBindings.get(name) || []) hub.show(w, shownNow, name);
      hub.watchTag(name, tag); // #263: the communication alarm
    },
    // A tags node that is gone or renamed (#158 T6): every tag it owns goes stale at once. They stay in the table.
    staleAll(owner) {
      for (const [name, tag] of hub.tags) if (tag.owner === owner && !tag.stale) hub.markStale(name, tag);
    },
    tagNodeNames: new Map(), // tags node id -> its last name: a rename shows as a start with another name

    // Known tags (#158 S6, `list` from cleanTagList): a new one has no value yet and is stale, so the "No data" overlay
    // shows until the first value (setTag clears it), also for a widget that is bound to it already. A tag that exists
    // keeps its value and takes the meta. `owner` is the node name, `prefix` is `<owner>/`.
    declareTags(owner, list) {
      const prefix = `${owner}/`;
      for (const { name, source, type, unit, description } of list) {
        const meta = Object.fromEntries(Object.entries({ source, type, unit, description }).filter(([, v]) => v));
        const known = hub.tags.get(prefix + name);
        if (known) known.meta = meta;
        else {
          const tag = { value: undefined, quality: 'uncertain', ts: 0, seen: 0, stale: false, owner, meta };
          hub.tags.set(prefix + name, tag);
          hub.markStale(prefix + name, tag); // tells the widgets bound to it
        }
      }
    },
    parseTagList,
    cleanTagList,
    // The same path as a wire: a msg with payload = value, topic = tag name, no _client (the state is stored).
    // One clone per widget: an input() may keep the payload as its state or change it, and the table's copy must stay as is.
    // The widget is fed every change (its stored state, and so a late `init`, is always the latest), but the `state` message
    // it produces is coalesced: see setState in defineWidget. An `append` (chart points, table rows) is never coalesced,
    // so no point is lost; that costs one message per point, as with a wire.
    feedTag(w, name, value) {
      w.fromTag = true;
      try {
        w.receive({ payload: structuredClone(value), topic: name });
      } catch (err) {
        w.node.error(err);
      } finally {
        w.fromTag = false;
      }
    },
    // Send the widget's coalesced message once, coalesceMs after the first change of a burst (so a first value waits
    // one window at most). It reads the current state, not the one that scheduled it: a wire message meanwhile is not
    // overwritten. A widget may define its own coalesced message: a stat sends one `sample` per window (#203).
    coalesce(w) {
      if (w.flushTimer) return;
      w.flushTimer = setTimeout(() => hub.flush(w), hub.coalesceMs);
      w.flushTimer.unref();
    },
    // Send a widget's pending coalesced burst now. The timer, the non-tag path of a stat (#203: its ring keeps
    // chronological order) and flushPending share this. A stat's burst goes out as `sample` (v2 sockets) or as its
    // full `state` (a bundle opened before the upgrade). No-op when nothing is pending.
    flush(w) {
      if (!w.flushTimer) return;
      clearTimeout(w.flushTimer);
      w.flushTimer = null;
      if (w.coalesceFlush) hub.deliverStat(null, w, w.coalesceFlush(), w.state);
      else hub.broadcast({ t: 'state', id: w.def.id, state: w.state });
    },
    // Before an `init` snapshot: send every pending burst, so a client that is not in `hub.clients` yet gets those
    // samples in its `init` only, never again in a flush (#203 §Decision.6). `snapshot()` itself stays side-effect
    // free: tests call it directly.
    flushPending() {
      for (const w of hub.widgets.values()) hub.flush(w);
    },
    // #203, temporary (one release): a stat update is `sample` for a socket that asked for v=2, and the pre-change
    // full `state` for an older bundle that still has a dashboard open across the upgrade. Everything else (charts,
    // props, notify…) keeps its own path. DELETE with the v1 clients; see the owner addendum on the card.
    deliverStat(msg, w, sample, state) {
      const data = JSON.stringify(sample);
      const old = { t: 'state', id: w.def.id, state };
      const legacy = JSON.stringify(old);
      const send = (ws) => {
        const mine = ws.readyState === 1 && (ws.v2 ? hub.framed(ws, sample, data) : hub.framed(ws, old, legacy));
        if (mine) ws.send(mine);
      };
      const everyone = (ws) => hub.reaches(ws, sample) && send(ws);
      const cid = msg && msg._client && msg._client.id;
      if (cid) {
        const ws = hub.clients.get(cid);
        if (ws && hub.sameDash(ws, sample.id) && hub.seesWidget(ws, sample.id)) send(ws);
        return;
      }
      for (const ws of hub.clients.values()) everyone(ws);
    },
    // Deliver to one client when msg._client.id is set, else to everyone.
    deliver(msg, obj) {
      const cid = msg && msg._client && msg._client.id;
      if (cid) hub.send(cid, obj);
      else hub.broadcast(obj);
    },
  };

  hub.screens = createScreens(hub);

  // ---------------------------------------------------------- transport
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: messageMax(RED.settings), // of the inflated message
    perMessageDeflate: deflate(RED.settings),
  });
  const refusedOrigins = new Set(); // warned once each: a refused browser tries again every few seconds
  const nodeRoot = (RED.settings.httpNodeRoot || '/').replace(/\/$/, '');

  // Each dashboard has its own socket at /<path>/ws; the connection belongs to that path (`ws.path`).
  function onUpgrade(req, socket, head) {
    const pathname = (req.url || '').split('?')[0];
    const e = [...hub.owned.values()].find((o) => pathname === `${nodeRoot}/${o.app.path}/ws`);
    if (!e) return; // let other listeners (editor comms...) handle it
    if (!access.originAllowed(req, RED.settings)) {
      const origin = String(req.headers.origin).slice(0, 200);
      if (!refusedOrigins.has(origin) && refusedOrigins.size < 50) {
        refusedOrigins.add(origin);
        RED.log.warn(
          `[tessera] WebSocket refused: the page is on ${JSON.stringify(origin)} but the request was for ${JSON.stringify(String(req.headers.host))}. If that is your dashboard behind a proxy, forward the Host header or add the origin to tessera.allowedOrigins in settings.js`,
        );
      }
      socket.on('error', () => {});
      return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    }
    // #84: who the browser is, before the handshake; one that cannot be told (a hook that throws, a middleware that
    // answers) is refused, never let in as an anonymous one.
    const quiet = () => {}; // nobody listens to the socket until the handshake starts
    socket.on('error', quiet);
    access.identify(req, RED.settings, { timeoutMs: hub.authMs }).then(
      (user) => {
        socket.off('error', quiet);
        wss.handleUpgrade(req, socket, head, (ws) => {
          ws.path = e.app.path;
          wss.emit('connection', ws, req, user);
        });
      },
      (err) => {
        RED.log.warn(`[tessera] WebSocket refused: ${(err && err.message) || err}`);
        socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      },
    );
  }

  if (RED.server) {
    // Survive module reloads: drop a previous listener if present.
    if (RED.server.__tesseraUpgrade) RED.server.removeListener('upgrade', RED.server.__tesseraUpgrade);
    RED.server.__tesseraUpgrade = onUpgrade;
    RED.server.on('upgrade', onUpgrade);
  }

  wss.on('connection', (ws, req, user) => {
    if (user) ws.user = user; // #84: absent = anonymous
    // #203, temporary (one release): the SPA asks for `?v=2`; a socket without it is a tab opened before the
    // upgrade (old bundle, no `case 'sample'`) and keeps receiving the full `state` for stats. DELETE with v1.
    ws.v2 = /[?&]v=2(?:&|$)/.test((req && req.url) || '');
    // A pending coalesced burst goes to the clients already connected; this one is not one of them yet, so its
    // `init` below is the only place it gets those samples (#203 §Decision.6: once, never in a flush too).
    hub.flushPending();
    // #204: `page=<route>` opts in to per-page state (the SPA sends it, the builder and old bundles do not); an empty or
    // unknown route is the first page. Such a socket never gets a full `init`.
    const query = new URLSearchParams(((req && req.url) || '').split('?')[1] || '');
    const route = query.get('page');
    ws.paged = route !== null;
    // #454: a screen that was cut off for a moment keeps the id it had
    const clientId = hub.screens.claim(ws, query) ?? `c${++hub.seq}-${Date.now().toString(36)}`;
    const dash = hub.dashOfClient(ws);
    if (ws.paged) ws.page = hub.pageOf(route, dash, ws);
    hub.clients.set(clientId, ws);
    ws.seen = ws.since = Date.now(); // #243: last sign of life; #304: and when it connected
    hub.armBeat();
    ws.on('pong', () => (ws.seen = Date.now()));
    ws.send(JSON.stringify({ ...hub.snapshot(ws.paged ? ws.page : undefined, dash, ws), clientId }));
    hub.greet(clientId);
    hub.screens.join(clientId, ws);

    ws.on('message', (raw) => {
      ws.seen = Date.now(); // any frame proves the peer is alive
      let m;
      try {
        m = JSON.parse(raw);
      } catch {
        return;
      }
      if (m.t === 'page') {
        // Switch (#204): deliver a pending burst to the sockets that had the page before this one joins it, then the
        // reply; every later update of the page is written after it, on this one ordered stream.
        if (typeof m.path !== 'string') return;
        if (!ws.paged) return hub.pick(clientId, ws, m.path); // #461: the builder
        hub.flushPending();
        const dash = hub.dashOfClient(ws);
        if (!dash) return; // nobody owns its path any more
        ws.page = hub.pageOf(m.path, dash, ws);
        ws.send(JSON.stringify(hub.pageReply(ws.page)));
        hub.screens.moved(clientId, ws);
        return;
      }
      if (m.t === 'diag') {
        // #305 (D5): what this browser measured; only the last one is kept, never broadcast nor persisted
        const d = doctor.validDiag(m);
        if (d) ws.diag = { ...d, at: Date.now() };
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
      let w = hub.widgets.get(m.id);
      if (!w && !ws.paged)
        // #461: see framed
        w = [...hub.widgets.values()].find((x) => x.node.id === m.id && x.instance === hub.pickedBy(ws, x.config.page));
      // #186 its dashboard, #84 a page its user may see: an event for anything else is dropped here, not only hidden in the browser
      if (w && w.onEvent && hub.dashOfWidget(w) === hub.dashOfClient(ws) && hub.seesPage(ws, w.def.page)) {
        try {
          w.onEvent(m.event, m.value, clientId);
        } catch (err) {
          w.node.error(err);
        }
      }
    });
    // not when another socket has taken the id (#454)
    const drop = () => {
      if (hub.clients.get(clientId) !== ws) return;
      hub.dropClient(clientId);
      hub.screens.left(clientId);
    };
    ws.on('close', drop);
    ws.on('error', (err) => {
      if (err && err.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH')
        RED.log.warn(
          `[tessera] a browser sent a message over ${messageMax(RED.settings)} bytes and was disconnected (tessera.messageMaxSize in settings.js)`,
        );
      drop();
    });
  });

  // Types registered by the sets that loaded (disabled sets never register).
  const registered = new Set();
  // #288: the upload route answers only while a tessera-file-input is registered (its set is enabled)
  hub.uploads = createUploads(RED, hub, () => registered.has('tessera-file-input'));

  // ------------------------------------------------------- static files
  const mounted = new Set();
  const readEntry = entryReader(path.join(DIST, 'index.html')); // #235, per snapshot like the sw.js route reads the page
  // The first tessera-history node that records a tag answers for it
  const historyOf = (name) => [...hub.history.values()].find((e) => e.has(name));
  // The recorded samples of `names` (all of them recorded) between two times, reduced to `points` rows each, for the
  // HTTP endpoint and the public API (#315). `truncated` and `reduced` (#306) name the tags with more than the rows given.
  async function readHistory(names, { from, to, points = HISTORY_MAX_POINTS, agg, before }) {
    const tags = Object.create(null); // a tag may be called __proto__
    const first = before ? Object.create(null) : undefined;
    const truncated = [];
    const reduced = [];
    const owners = names.map(historyOf); // before any read: a deploy meanwhile takes a node out of the hub
    for (const [i, name] of names.entries()) {
      // one tag at a time: a request never fans out into 50 reads of the same disk
      const owner = owners[i];
      const how = agg ?? owner.aggOf?.(name) ?? 'minmax'; // #299: the row's, unless asked
      const rows = reduceRows(await owner.query(name, from, to, points, how), from, to, points, how);
      tags[name] = rows;
      if (rows.truncated) truncated.push(name);
      if (rows.reduced) reduced.push(name);
      const last = before && (await owner.last?.(name, from));
      if (last) first[name] = last;
    }
    return { tags, before: first, truncated, reduced };
  }

  function mountStatic(p) {
    if (mounted.has(p)) return;
    mounted.add(p);
    // A route answers only while a base is on its path (#186): a path no base is on (its bases were closed or moved) falls
    // through to the 404 instead of serving a stale dashboard. The handler gets the owning entry as 4th argument.
    // #342: through a redeploy too (hub.served); `live`: only while a base is on the path (the health report)
    const own = (fn, live) => (req, res, next) => {
      const e = live ? hub.owned.get(p) : hub.served(p);
      return e ? fn(req, res, next, e) : next();
    };
    // The catalog lists only the widget types whose set is enabled: tools
    // (e.g. an MCP server) must not create nodes Node-RED can't load.
    RED.httpNode.get(
      `/${p}/catalog.json`,
      own((req, res, next) => {
        fs.readFile(path.join(DIST, 'catalog.json'), 'utf8', (err, text) => {
          if (err) return next();
          try {
            res.json(withExtensions(filterCatalog(JSON.parse(text), registered), hub.extensions));
          } catch {
            next();
          }
        });
      }),
    );
    // Tag history (#267, part 2 of #160): ?tag=…(repeatable)&from=ms&to=ms&points=n → { tags: { name: [[ts, value, quality]] } }.
    // `before=1` (#306) adds `before`: { name: [ts, value, quality] }, the last sample older than `from` of each tag that has one.
    // Only tags a tessera-history node records are answered: the query goes through that node's store, and a name
    // is never turned into a path here. Open like the dashboard itself (#84 adds the access rules).
    RED.httpNode.get(
      `/${p}/history`,
      own(async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const fail = (status, error, extra) => res.status(status).json({ error, ...extra });
        const q = req.query;
        const ms = (v) => (typeof v === 'string' && /^\d{1,16}$/.test(v) ? Number(v) : NaN);
        const names = [].concat(q.tag ?? []);
        if (!names.length || names.some((n) => typeof n !== 'string' || !n))
          return fail(400, 'tag: at least one tag name');
        const wanted = [...new Set(names)];
        if (wanted.length > HISTORY_MAX_TAGS) return fail(400, `tag: at most ${HISTORY_MAX_TAGS} tags per request`);
        const from = ms(q.from);
        if (from !== from) return fail(400, 'from: a time in ms since the epoch is required');
        const to = q.to === undefined ? Date.now() : ms(q.to);
        if (to !== to) return fail(400, 'to: a time in ms since the epoch');
        if (from > to) return fail(400, 'from must not be after to');
        if (to - from > HISTORY_MAX_SPAN) return fail(400, 'the range is at most 366 days');
        const asked = q.points === undefined ? HISTORY_MAX_POINTS : ms(q.points);
        if (asked !== asked) return fail(400, 'points: a whole number');
        const points = Math.min(HISTORY_MAX_POINTS, Math.max(3, asked)); // the store reduces to 3 rows at the least
        if (q.before !== undefined && q.before !== '1') return fail(400, 'before: 1 or nothing');
        if (q.agg !== undefined && !AGGS.includes(q.agg)) return fail(400, 'agg: minmax, avg, min or max');
        try {
          // a tag no node records fails the request before any read
          const unknown = wanted.filter((name) => !historyOf(name));
          if (unknown.length) return fail(404, 'tag: not recorded by any history node', { unknown });
          const { tags, before, truncated, reduced } = await readHistory(wanted, {
            from,
            to,
            points,
            agg: q.agg,
            before: !!q.before,
          });
          res.json({
            tags,
            ...(before && { before }),
            ...(truncated.length && { truncated }),
            ...(reduced.length && { reduced }),
          });
        } catch (err) {
          RED.log.warn(`[tessera] history query failed: ${(err && err.message) || err}`);
          fail(500, 'the history could not be read');
        }
      }),
    );
    // The last shifts (#306): { now, schedules: [{ id, name, shifts: [{ slot, from, to }] }] }, newest first, in ms; `to` of the
    // running one is still to come. `now` is the server's clock: the browser's may be off. Open like the history.
    RED.httpNode.get(
      `/${p}/shifts`,
      own((req, res) => {
        res.set('Cache-Control', 'no-store');
        const schedules = [...hub.schedules].map(([id, s]) => ({ id, name: s.name, shifts: s.recent() }));
        res.json({ now: Date.now(), schedules });
      }),
    );
    // Branding (#93): one same-origin stylesheet; `app.brand` (a hash of it) is in its URL, so a deploy refreshes it.
    RED.httpNode.get(
      `/${p}/brand.css`,
      own((req, res, next, e) => {
        res.set({ 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-cache' }).send(e.brand);
      }),
    );
    // Installable dashboard (#232): the manifest, built per request from the live app (icons are static files in dist/pwa/).
    RED.httpNode.get(
      `/${p}/manifest.webmanifest`,
      own((req, res, next, e) => {
        res
          .set({
            'Content-Type': 'application/manifest+json',
            'Cache-Control': 'no-cache',
            'X-Content-Type-Options': 'nosniff',
          })
          .send(JSON.stringify(buildManifest(e.app, { nodeRoot, p })));
      }),
    );
    // Offline shell (#233): the service worker, stamped with the build of dist/index.html (read per request, a small file).
    RED.httpNode.get(
      `/${p}/sw.js`,
      own((req, res, next) => {
        fs.readFile(path.join(DIST, 'index.html'), 'utf8', (err, html) => {
          if (err) return next();
          res
            .set({
              'Content-Type': 'text/javascript; charset=utf-8',
              'Cache-Control': 'no-cache',
              'X-Content-Type-Options': 'nosniff',
            })
            .send(stampSw(SW_SRC, html));
        });
      }),
    );
    // Extension packages' browser modules (and the files next to them): /<path>/ext/<type>/<file>
    RED.httpNode.use(
      `/${p}/ext`,
      own((req, res, next) => {
        const m = /^\/([^/]+)(\/.*)$/.exec(req.url);
        const ext = m && hub.extensions.get(decodeURIComponent(m[1]));
        if (!ext) return next();
        req.url = m[2];
        ext.serve(req, res, next);
      }),
    );
    // Synoptic symbols (#112): the index (core from the build + packs), and the packs' files from memory. Core SVGs
    // are plain files in dist/symbols/core, served by the static handler below.
    RED.httpNode.get(
      `/${p}/symbols/index.json`,
      own((req, res, next) => {
        let core = new Map();
        try {
          core = symbols.loadDir(hub.symbolsCore, 'core', (m) => RED.log.warn(m)); // shortcut: re-read per request, a handful of small files
        } catch {} // dist/ not built: only the packs
        const list = [...symbols.entries('core', core)];
        for (const [id, pack] of hub.symbolPacks) list.push(...symbols.entries(id, pack));
        res.set('Cache-Control', 'no-cache').json({ symbols: list });
      }),
    );
    RED.httpNode.get(
      `/${p}/symbols/:pack/:file`,
      own((req, res, next) => {
        const m = /^([a-z][a-z0-9-]*)\.(svg|json)$/.exec(req.params.file);
        const s = m && hub.symbolPacks.get(req.params.pack)?.get(m[1]);
        if (!s) return next();
        res
          .set({
            'Content-Type': m[2] === 'svg' ? 'image/svg+xml' : 'application/json; charset=utf-8',
            'Cache-Control': 'no-cache',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; sandbox",
          })
          .send(m[2] === 'svg' ? s.svg : s.json);
      }),
    );
    // Template packs (#312): the index the builder's palette reads, documents included, and their pictures. From memory.
    RED.httpNode.get(
      `/${p}/templates/index.json`,
      own((req, res) => {
        const list = [...hub.templatePacks].flatMap(([id, pack]) => templatePacks.entries(id, pack));
        res.set('Cache-Control', 'no-cache').json({ templates: list });
      }),
    );
    RED.httpNode.get(
      `/${p}/templates/:pack/:name/screenshot`,
      own((req, res, next) => {
        const image = hub.templatePacks.get(req.params.pack)?.get(req.params.name)?.image;
        if (!image) return next();
        res
          .set({ 'Content-Type': image.type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' })
          .send(image.data);
      }),
    );
    // A synoptic's diagram (#112): the clean one, from memory (w.synoptic, set by nodes/hmi.js). The id is checked by its
    // pattern and looked up in the hub, never used as a path. The URL carries a hash of the content, so it caches forever.
    RED.httpNode.get(
      `/${p}/synoptic/:id.json`,
      own(async (req, res) => {
        const w = /^[A-Za-z0-9_~-]{1,128}$/.test(req.params.id) ? hub.widgets.get(req.params.id) : null;
        if (!w || !w.synoptic || hub.dashOfWidget(w) !== p) return res.sendStatus(404); // another dashboard's diagram
        // #84: the diagram of a page with roles is for those users only (Node-RED already ran httpNodeAuth on this request);
        // a hidden one answers like an unknown id, and nothing of it may sit in a shared cache
        const restricted = hub.pages.get(w.def.page)?.roles;
        if (restricted) {
          let user;
          try {
            user = await access.identify(req, RED.settings, { ranMiddleware: true, timeoutMs: hub.authMs });
          } catch {
            return res.sendStatus(401);
          }
          if (!access.canSee(user, restricted)) return res.sendStatus(404);
        }
        res
          .set({
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': restricted
              ? 'private, no-store'
              : req.query.v === w.synoptic.hash
                ? 'public, max-age=31536000, immutable'
                : 'no-cache',
            'X-Content-Type-Options': 'nosniff',
          })
          .send(w.synoptic.json);
      }),
    );
    // Health and version (#304): for monitors. Only this machine, or a request with settings.js `tessera.health.token`.
    RED.httpNode.get(
      `/${p}/health`,
      own((req, res) => {
        res.set('Cache-Control', 'no-store');
        if (
          !health.allowed(
            req,
            health.tokenOf(RED.settings, (m) => RED.log.warn(m)),
          )
        )
          return res.set('WWW-Authenticate', 'Bearer').sendStatus(401);
        fs.readFile(path.join(DIST, 'index.html'), 'utf8', (err, html) => {
          try {
            const nodeRed = typeof RED.version === 'function' ? RED.version() : null;
            res.json(health.report(hub, p, { build: err ? null : shellBuild(html), nodeRed }));
          } catch (e) {
            // past the async read express catches nothing: a throw here would take Node-RED down
            RED.log.warn(`[tessera] health report failed: ${(e && e.message) || e}`);
            res.status(500).json({ error: 'the health report could not be made' });
          }
        });
      }, true),
    );
    // Uploaded media (#108): the folder is per Node-RED, the route per dashboard path.
    RED.httpNode.get(`/${p}/media/:name`, own(media.serve(RED)));
    // File input uploads (#288): POST only, a one-time token from the widget is the credential (see upload.js).
    RED.httpNode.use(
      `/${p}/upload`,
      own((req, res, next, e) => hub.uploads.handle(req, res, next, e)),
    );
    const files = serveFiles(DIST, { index: 'index.html', cache: distCache });
    RED.httpNode.use(
      `/${p}`,
      own((req, res, next, e) => {
        // the app page carries the brand stylesheet's version (#93) and the install tags (#232); a path without the slash is the static server's redirect
        const url = req.originalUrl.split('?')[0];
        if (url !== `${nodeRoot}/${p}/` && url !== `${nodeRoot}/${p}/index.html`) return files(req, res, next);
        fs.readFile(path.join(DIST, 'index.html'), 'utf8', (err, html) => {
          if (err) return next();
          const manifest = buildManifest(e.app, { nodeRoot, p });
          res
            .set('Cache-Control', 'no-cache')
            .type('html')
            .send(withInstallHtml(withBrandVersion(html, e.app.brand ?? ''), manifest, manifestVersion(manifest)));
        });
      }),
    );
    if (!fs.existsSync(path.join(DIST, 'index.html'))) {
      RED.log.warn('[tessera] dist/ not built: run `npm run build`');
    }
  }

  // Icons for the editor picker (list + preview), served under the admin API. Not at /tessera/icons: with the default
  // roots that is where the dashboard has its own, and the admin API answers first. Without a permission, as an <img>
  // cannot send the editor's token; they are the public Lucide icons, which the dashboard serves to anyone too.
  const ICONS = path.join(DIST, 'icons');
  RED.httpAdmin.get('/tessera/editor-icons/:file', (req, res) => {
    const f = req.params.file;
    if (!/^[a-z0-9-]+\.svg$/.test(f) && f !== 'index.json') return res.sendStatus(404);
    res.sendFile(path.join(ICONS, f), (err) => err && res.sendStatus(404));
  });

  // Known tags for the editor's Tag field (#158 S7): read-only, flows.read. At most 100 come back
  // (names containing ?q in any case, sorted); `total` says how many matched. ?offset=N&limit=M pages through them
  // (#158 S16): a page is 50 unless ?limit says otherwise (capped at 100); a request with neither returns the first 100. ?value=1 adds each tag's current value
  // (the builder's Tags panel, through the editor: admin-only like the rest); the Tag field does not ask for it.
  // The editor's import of a tag list (the dialog reads the file and sends its text here, so the parser is the
  // runtime's one): { text } -> { tags, rejected, error }. Nothing is stored; the dialog keeps the list in the node.
  RED.httpAdmin.post('/tessera/tags/import', RED.auth.needsPermission('flows.write'), (req, res) =>
    res.json(parseTagList(req.body?.text)),
  );

  // The type a tag's current value has for the editor and the builder (JSON names, plus `array` and `null`).
  const valueType = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);

  // A query value that must be a non-negative integer: `fallback` when absent, null when it is anything else.
  const count = (v, fallback) =>
    v === undefined ? fallback : typeof v === 'string' && /^\d{1,9}$/.test(v) ? Number(v) : null;

  RED.httpAdmin.get('/tessera/tags', RED.auth.needsPermission('flows.read'), (req, res) => {
    const offset = count(req.query.offset, 0);
    const limit = count(req.query.limit, req.query.offset === undefined ? 100 : 50);
    if (offset === null || limit === null)
      return res.status(400).json({ error: 'offset and limit must be non-negative integers' });
    const q = String(req.query.q ?? '').toLowerCase();
    const first = String(req.query.first ?? ''); // #461: the tags of the instance being edited go before the rest
    const found = [...hub.tags]
      .filter(([name]) => name.toLowerCase().includes(q))
      .sort(([a], [b]) => b.startsWith(first) - a.startsWith(first) || a.localeCompare(b));
    const tags = found.slice(offset, offset + Math.min(limit, 100)).map(([name, t]) => ({
      name,
      // stale wins over a stored `bad` here (the list shows what is wrong now); the widget overlay (hub.shown) names `bad` first
      quality: t.stale ? 'stale' : t.quality,
      // a listed tag with no value yet has the type it was listed with, or none (JSON drops the key)
      type: t.ts === 0 ? t.meta.type : valueType(t.value),
      ...(req.query.value === '1' ? { value: t.value } : {}),
      ...(Object.keys(t.meta).length ? { meta: t.meta } : {}),
    }));
    res.json({ total: found.length, tags });
  });

  // Panel doctor (#305): what is wrong with the dashboards at runtime; the editor merges it with its own checks.
  RED.httpAdmin.get('/tessera/doctor', RED.auth.needsPermission('flows.read'), (req, res) =>
    res.json(doctor.report(hub, readEntry())),
  );

  // Media manager (#108): the library the builder uploads images to. Write access needs flows.write, like
  // every editor action; the files are served to dashboards by the route in mountStatic, unauthenticated.
  // POST for everything that writes: the body is the raw file, so no body parser is needed.
  const mediaWrite = RED.auth.needsPermission('flows.write');
  RED.httpAdmin.get('/tessera/media', mediaWrite, media.list(RED));
  RED.httpAdmin.post('/tessera/media/:name', mediaWrite, media.upload(RED));
  RED.httpAdmin.post('/tessera/media/:name/rename', mediaWrite, media.rename(RED));
  RED.httpAdmin.post('/tessera/media/:name/delete', mediaWrite, media.removeOne(RED));

  // Version history (#109): a snapshot of every dashboard on each deploy, and its admin endpoints.
  versions.init(RED, hub);
  // Audit log (#301): who changed which widget, page or setting; hub.audit(entry) appends for the other parts.
  hub.audit = audit.init(RED, {
    collect: versions.collect,
    isWidgetType: (t) => (typeof t === 'string' && t.startsWith('tessera-')) || hub.extensions.has(t),
  });

  // --------------------------------------------------------- config nodes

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

  // #83: throttle window for the context write of a widget state: a chart's points change many times a second.
  const PERSIST_MS = 5000;

  // -------------------------------------------------------- widget factory
  // spec: { props(config) -> props, initial(config) -> state,
  //         input(msg, w) -> {state?} | {append?}, event(ev, value, w, clientId),
  //         tags(config) -> full tag names (several tags per widget, instead of config.tag),
  //         quality(w, name, 'bad' | 'stale' | null) -> per-tag quality (only with tags(); no props.quality),
  //         setup(w) -> called once the widget is registered, before it is fed any tag value,
  //         stateless(config) -> true when the state is a view of another node's (nothing is kept with #83) }
  // Extension packages (#69) add `client` (the path of the browser module) and
  // `catalog` (the builder palette entry): see nodes/lib/api.js.
  function defineWidget(RED, type, spec) {
    const ext = spec.client ? extension(type, spec) : null;
    function Widget(config) {
      RED.nodes.createNode(this, config);
      const node = this;
      if (!config.page) {
        node.status({ fill: 'red', shape: 'ring', text: 'no page' });
        return;
      }
      // #461: on a page with instances the node has one widget per instance, each with its config, state and tags
      const instances = hub.instanced.get(config.page)?.instances ?? [null];
      let fanOut = null; // while one message goes to every instance: { passed } (see w.pass)
      // tags() runs in build, before any widget is registered: if it throws, nothing is left behind
      if (spec.orders && orders.waitMs(config.waitFor) === null)
        node.warn(`${type}: waitFor must be a number of seconds over 0 and up to 3600; the node does not wait`);
      if (spec.orders?.same && orders.waitMs(config.waitFor) && !(Number(config.tolerance || 0) >= 0))
        node.warn(`${type}: tolerance must be a number, 0 or more; half a step is used`);
      const all = instances.map((i) =>
        build(node, i ? configFor({ ...config, id: node.id }, i) : config, i, () => fanOut),
      );
      for (const w of all) w.siblings = all;
      if (instances[0]) forgetGone(node, instances);
      for (const w of all) start(w);

      node.on('input', (msg, send, done) => {
        try {
          deliver(msg);
          done();
        } catch (err) {
          done(err);
        }
      });
      // `msg.instance` picks one instance; without it, all of them get the message
      function deliver(msg) {
        if (!instances[0]) return all[0].receive(msg);
        if (msg.instance !== undefined && msg.instance !== null) {
          const w = all.find((x) => x.instance === String(msg.instance));
          if (w) return w.receive(msg);
          const known = instances.map((i) => i.id);
          throw new Error(
            `${type}: the page has no instance "${String(msg.instance).slice(0, 80)}" (it has ${known.slice(0, 5).join(', ')}${known.length > 5 ? '…' : ''})`,
          );
        }
        // one copy each, made before any widget can change or keep the message
        const copies = all.map((_, i) => (i ? RED.util.cloneMessage(msg) : msg));
        let failed;
        fanOut = { passed: false };
        try {
          all.forEach((w, i) => {
            try {
              w.receive(copies[i]);
            } catch (err) {
              failed ??= err; // the other instances still get it
            }
          });
        } finally {
          fanOut = null;
        }
        if (failed) throw failed;
      }

      node.on('close', (removed, done) => {
        const late = []; // the writes to wait for
        for (const w of all) {
          clearTimeout(w.flushTimer); // a pending coalesced feed must not fire for a closed widget
          w.wait?.close(); // #479: a redeploy leaves no order waiting
          hub.widgets.delete(w.def.id);
          for (const tag of w.boundTags) {
            const bound = hub.tagBindings.get(tag);
            bound.delete(w);
            if (!bound.size) hub.tagBindings.delete(tag);
          }
          // #83: the state of a write still inside its throttle window must not be lost, except for a deleted node (#230):
          // Node-RED clears its context after this, and a late write would bring it back.
          if (w.persistTimer && !(removed && deleted(RED, node))) late.push(w);
          else clearTimeout(w.persistTimer);
          if (!late.includes(w)) w.persistTimer = null;
        }
        hub.scheduleInit();
        // `done` can be missing (an odd harness): a write is then fire-and-forget
        let left = late.length;
        if (!left) return done?.();
        for (const w of late) w.writeState(done && ((err) => --left || done(err)));
      });
    }

    // The stored state of an instance that is no longer in the page goes, as the one of a deleted node does.
    function forgetGone(node, instances) {
      const ctx = typeof node.context === 'function' ? node.context() : null;
      if (typeof ctx?.keys !== 'function') return;
      try {
        for (const k of ctx.keys())
          if (k.startsWith('state~') && !instances.some((i) => k === `state~${i.id}`)) ctx.set(k, undefined);
      } catch {} // a store that only answers with a callback: what is left does no harm
    }

    // One widget of a node: the only one, or the one of `inst` (#461). Not registered yet: see start.
    function build(node, config, inst, fan) {
      const w = {
        node,
        config,
        ...(inst && { instance: inst.id }),
        def: {
          id: inst ? config.id : node.id,
          type: ext ? type : type.replace(/^tessera-/, ''),
          page: inst ? instanceKey(config.page, inst.id) : config.page,
          order: Number(config.order) || 0,
          // in the dashboard's grid units: up to 48 columns (#148); the browser keeps it inside the grid
          width: clamp(Number(config.width) || 3, LIMITS.width),
          height: Math.max(1, Number(config.height) || 1),
          // free placement (#73): grid cell of the top-left corner, or null (auto-flow by order)
          col: cellIn(config.col, LIMITS.col),
          row: cellIn(config.row, LIMITS.row),
          // per-device layout (#105): hidden on these devices; position and height (rows) on phones
          hideOn: cleanHideOn(config.hideOn),
          phoneOrder: cellIn(config.phoneOrder, LIMITS.phoneOrder),
          phoneHeight: cellIn(config.phoneHeight, [0, LIMITS.phoneHeight[1]]) || null, // 0 = automatic
          region: REGION_IDS.includes(config.region) ? config.region : 'main',
          // the card look every widget has (#386); an extension's `card` prop, if it has one, is its own business
          props: ext ? spec.props(config) : { ...spec.props(config), ...rules.cardProps(config) },
        },
        state: spec.initial ? spec.initial(config) : null,
      };

      // #83: keep the last state in the node context (`contextStorage` decides where), restored before the first init.
      // `persist` '' inherits the dashboard default; 'yes' / 'no' override it. No context store (an odd harness, an
      // extension's fake node) → keep nothing.
      const ctx = typeof node.context === 'function' ? node.context() : null;
      const persist =
        !!ctx &&
        !(spec.stateless && spec.stateless(config)) && // a view of another node's state (the alarm list's Source, #264)
        (config.persist === 'yes'
          ? true
          : config.persist === 'no'
            ? false
            : hub.appOfPage(config.page)?.persistDefault !== false);
      const stateKey = inst ? `state~${inst.id}` : 'state';
      if (persist) {
        const saved = ctx.get(stateKey);
        const state = restorable(saved, w.state); // #230: anything else (corrupt) is ignored
        if (spec.orders) {
          delete state?.order; // #479: an order never survives a restart
          delete state?.orders;
        }
        if (state !== undefined) w.state = spec.restore ? spec.restore(state) : state;
        else if (saved !== undefined && saved !== null)
          RED.log.warn(`[tessera] ${type} ${w.def.id}: the stored state is not valid, starting without it`);
      }

      // #83: a trailing write, so continuous updates cost one context write per window.
      const writeState = (done) => {
        clearTimeout(w.persistTimer);
        w.persistTimer = null;
        let kept = w.state;
        if (spec.orders && (kept?.order || kept?.orders)) {
          const { order, orders: several, ...rest } = kept; // #479
          kept = rest;
        }
        ctx.set(stateKey, kept, done);
      };
      w.writeState = writeState;
      const persistSoon = () => {
        if (w.persistTimer) return;
        w.persistTimer = setTimeout(() => writeState(), PERSIST_MS);
        w.persistTimer.unref();
      };

      // msg._client.id → that browser only; otherwise everyone, the sender of an event included (#140):
      // its echo comes after any `init` built before the event arrived, so it corrects a stale one.
      w.setState = (state, msg) => {
        const perClient = !!(msg && msg._client && msg._client.id);
        // #479: the order stays beside the value until confirmed; with no tag to confirm it, the flow's own value does
        const order = w.wait && w.state.order;
        // (as it came: a switch keeps an empty payload as off, but that is not an answer)
        const arrived = order && !perClient && !w.wait.tag && w.wait.confirm(msg ? msg.payload : state.value);
        if (order && !arrived) state = { ...state, order };
        if (!perClient) w.state = state; // per-client msgs aren't persisted
        if (!perClient && persist) persistSoon(); // #83
        if (!perClient) w.stateSet = true; // #230: `receive` has nothing left to write
        if (w.fromTag) return hub.coalesce(w); // fed from the tag table (never per client)
        hub.deliver(msg, { t: 'state', id: w.def.id, state });
      };
      w.emit = (payload, clientId, extra) => {
        node.send({
          payload,
          topic: config.topic || undefined,
          ...(inst && { instance: inst.id }),
          _client: hub.clientRef(clientId),
          ...extra,
        });
      };
      // #479: what a control calls with the value a browser sends. With `waitFor` the real value stays, `order` goes beside
      // it until the value comes back, and the second output hears of one that did not.
      w.sendOrder = (value, clientId) => {
        if (!w.wait) {
          w.setState({ value });
          return w.emit(value, clientId);
        }
        const _client = hub.clientRef(clientId); // that browser may be gone when the time ends
        w.wait.start(value, () => {
          w.state = { ...w.state, order: { value, state: 'unconfirmed' } };
          hub.broadcast({ t: 'state', id: w.def.id, state: w.state });
          const payload = { state: 'unconfirmed', sent: value, value: w.state.value };
          const topic = config.topic || undefined;
          node.send([null, { payload, topic, ...(inst && { instance: inst.id }), _client }]);
        });
        w.state = { ...w.state, order: { value, state: 'waiting' } };
        if (w.wait.already()) settle(value);
        hub.broadcast({ t: 'state', id: w.def.id, state: w.state });
        w.emit(value, clientId);
      };
      // the order was obeyed
      const settle = (value) => {
        const { order, ...state } = w.state;
        // a state tag with no tag: nothing else would ever show the new value
        if (String(config.stateTag ?? '').trim() && !w.boundTags[0]) state.value = value;
        w.state = state;
        if (persist) persistSoon();
      };
      // `passthru`: the message as it came. One that goes to every instance leaves the node once, not once per instance.
      w.pass = (msg) => {
        const turn = fan();
        if (turn?.passed) return;
        if (turn) turn.passed = true;
        node.send(inst && !turn ? { ...msg, instance: inst.id } : msg);
      };
      // #250 (design note on #90): one generic `export` handler for every built-in widget whose props declare
      // `exportable` — the prop is the opt-in, no new spec field. The payload is built here, never trusted
      // from the browser: { widget, what, count, ts } on the widget's wire, like select/ack/send.
      // Not for an extension (#251 review): its own `exportable` prop and `export` event are its business.
      const exportsCsv = !ext && !!w.def.props && Object.prototype.hasOwnProperty.call(w.def.props, 'exportable');
      if (spec.event || exportsCsv) {
        w.onEvent = (ev, value, clientId) => {
          if (ev === 'export' && exportsCsv) {
            if (w.def.props.exportable === false) return; // hidden in the browser, refused here too
            const n = Math.trunc(Number(value && value.count));
            const count = Number.isFinite(n) && n > 0 ? n : 0;
            w.emit({ widget: node.id, what: w.def.type, count, ts: Date.now() }, clientId);
            return;
          }
          if (w.roles && !access.canSee(hub.clients.get(clientId)?.user, w.roles)) return; // the browser says why
          if (spec.event) spec.event(ev, value, w, clientId);
        };
      }
      // #478: who may send. `spec.roles`: the node's `roles` are for the whole widget; `spec.locks(w, lacks)` answers part
      // by part, and its `event` checks. `lacks(roles)`: the ones the user needs, or undefined when it may.
      if (spec.roles) w.roles = access.pageRoles(config.roles);
      if (spec.roles || spec.locks)
        w.locks = (user) => {
          const lacks = (roles) => (access.canSee(user, roles) ? undefined : roles);
          return spec.locks ? spec.locks(w, lacks) : lacks(w.roles);
        };

      let names = []; // the tags the widget follows
      if (spec.input && typeof spec.tags === 'function') {
        const list = spec.tags(config);
        names = [
          ...new Set((Array.isArray(list) ? list : []).filter((n) => typeof n === 'string').map((n) => n.trim())),
        ];
        w.multiTag = true;
        w.onQuality = spec.quality || (() => {});
      } else if (spec.input && typeof config.tag === 'string') names = [config.tag.trim()];
      w.boundTags = names.filter(Boolean);

      const ms = spec.orders?.same ? orders.waitMs(config.waitFor) : 0; // without `same`, the set has its own waits
      if (ms)
        w.wait = orders.createWait(hub, {
          ms,
          tag: String(config.stateTag ?? '').trim() || w.boundTags[0] || '',
          same: (real, sent) => spec.orders.same(real, sent, w),
          shown: () => w.state.value,
          // coalesced: the tag's own feed has updated the value by the time a browser hears of it
          confirmed(sent) {
            settle(sent);
            hub.coalesce(w);
          },
        });

      // a message from a wire or from the tag table
      w.receive = (msg) => {
        if (msg.ui && typeof msg.ui === 'object') {
          const ui = spec.cleanUi ? spec.cleanUi(msg.ui, msg, w) : msg.ui; // #338: cleaned before it is stored or sent
          if (!(msg._client && msg._client.id)) Object.assign(w.def.props, ui); // per-client msgs aren't persisted
          if (!spec.cleanUi || Object.keys(ui).length) hub.deliver(msg, { t: 'props', id: w.def.id, props: ui });
        }
        if (spec.message) spec.message(msg, w); // widget-specific msg properties (msg.options…)
        if (!spec.input || !Object.prototype.hasOwnProperty.call(msg, 'payload')) return; // #230: no data, nothing to write
        w.stateSet = false;
        spec.input(msg, w);
        // #83: an append (chart points) changes w.state without setState; a per-client msg never persists
        if (persist && !w.stateSet && !(msg._client && msg._client.id)) persistSoon();
      };

      return w;
    }

    function start(w) {
      hub.widgets.set(w.def.id, w);
      hub.scheduleInit();
      if (spec.setup) spec.setup(w); // before any tag value is fed: the widget's own per-node data, status, timers

      // Optional tags (#158): the hub feeds the widget their values, now if a tag already has one (e.g. after a deploy).
      // `tags(config)` (a list, deduplicated) replaces the single `config.tag` and moves the quality to spec.quality per tag.
      // A widget without input() (button, section) ignores payload, so a `tag` there (hand-edited flow) is ignored too.
      for (const tag of w.boundTags) {
        if (!hub.tagBindings.has(tag)) hub.tagBindings.set(tag, new Set());
        hub.tagBindings.get(tag).add(w);
        const known = hub.tags.get(tag);
        if (known) {
          if (known.ts) hub.feedTag(w, tag, known.value); // a listed tag has no value yet (ts 0)
          // the broadcast is harmless: a browser that does not know this widget yet ignores a props message
          if (hub.shown(known)) hub.show(w, hub.shown(known), tag);
        }
      }
    }
    RED.nodes.registerType(type, Widget);
    registered.add(type);
    if (ext) hub.extensions.set(type, ext);
  }

  // An extension widget type: its browser module is served from its folder.
  function extension(type, spec) {
    if (typeof type !== 'string' || !WIDGET_TYPE.test(type) || type.startsWith('tessera-'))
      throw new Error(
        `[tessera] extension widget type "${type}": start with a lowercase letter, then use lowercase letters, digits and dashes, not the tessera- prefix`,
      );
    const file = path.resolve(String(spec.client));
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      throw new Error(`[tessera] ${type}: client module not found: ${file}`);
    }
    const dir = path.dirname(file);
    return {
      type,
      dir,
      file: path.basename(file),
      version: Math.round(stat.mtimeMs).toString(36), // a new file → a new URL (no stale cache)
      catalog: cleanEntry(spec.catalog),
      serve: serveFiles(dir, { index: false, dotfiles: 'ignore' }),
    };
  }

  // A symbol pack (#112): a folder of `<name>.svg` + `<name>.json`, cited by diagrams as `<pack>/<name>`.
  function defineSymbolPack(id, spec) {
    if (typeof id !== 'string' || !symbols.NAME.test(id) || id === 'core')
      throw new Error(
        `[tessera] symbol pack "${id}": start with a lowercase letter, then use lowercase letters, digits and dashes; "core" is reserved`,
      );
    if (!spec || typeof spec.dir !== 'string')
      throw new Error(`[tessera] symbol pack ${id}: spec.dir (the folder of symbols) is required`);
    let pack;
    try {
      pack = symbols.loadDir(path.resolve(spec.dir), id, (m) => RED.log.warn(m));
    } catch {
      throw new Error(`[tessera] symbol pack ${id}: dir not found or not readable: ${spec.dir}`);
    }
    hub.symbolPacks.set(id, pack);
  }

  // A template pack (#312): a folder of page templates and blocks for the builder's palette.
  function defineTemplatePack(id, spec) {
    if (typeof id !== 'string' || !symbols.NAME.test(id))
      throw new Error(
        `[tessera] template pack "${id}": start with a lowercase letter, then use lowercase letters, digits and dashes`,
      );
    if (!spec || typeof spec.dir !== 'string')
      throw new Error(`[tessera] template pack ${id}: spec.dir (the folder of templates) is required`);
    let pack;
    try {
      pack = templatePacks.loadDir(path.resolve(spec.dir), id, (m) => RED.log.warn(m));
    } catch {
      throw new Error(`[tessera] template pack ${id}: dir not found or not readable: ${spec.dir}`);
    }
    hub.templatePacks.set(id, pack);
  }

  return {
    hub,
    registered,
    mountStatic,
    historyOf,
    readHistory,
    HISTORY_MAX_POINTS,
    cleanRegions,
    defineWidget,
    defineSymbolPack,
    defineTemplatePack,
    PAGE_LAYOUTS,
    REGION_IDS,
  };
}

/** What the browser needs about each extension type: its module URL and palette entry. */
function extSnapshot(extensions) {
  const out = {};
  for (const e of extensions.values())
    out[e.type] = { url: `ext/${encodeURIComponent(e.type)}/${e.file}?v=${e.version}`, catalog: e.catalog };
  return out;
}

const ENTRY_KEYS = [
  'label',
  'icon',
  'category',
  'description',
  'tags',
  'size',
  'outputs',
  'messages',
  'props',
  'sample',
  'fields',
  'placement',
  'style',
  'inline',
];
// A list of prop keys (`style`, `inline`): the strings of an array, once each; anything else is dropped.
const keyList = (v) => (Array.isArray(v) ? [...new Set(v.filter((k) => typeof k === 'string' && k))] : []);

/**
 * An extension's palette entry, as plain JSON (it is sent to browsers): the same
 * shape as the built-in entries in ui/src/lib/catalog.js, but `sample` is the
 * preview state itself (not a function) and `fields` the inspector fields.
 */
function cleanEntry(raw) {
  const c = {};
  for (const k of ENTRY_KEYS) if (raw && raw[k] !== undefined && typeof raw[k] !== 'function') c[k] = raw[k];
  const json = JSON.parse(JSON.stringify(c));
  const int = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : d);
  const size = Array.isArray(json.size) ? json.size : [];
  return {
    ...json,
    label: typeof json.label === 'string' && json.label ? json.label : 'Widget',
    icon: typeof json.icon === 'string' && json.icon ? json.icon : 'puzzle',
    category: typeof json.category === 'string' && json.category ? json.category : 'extensions',
    description: typeof json.description === 'string' ? json.description : '',
    tags: Array.isArray(json.tags) ? json.tags.map(String) : [],
    size: [int(size[0], 1, 12, 3), int(size[1], 1, 12, 2)],
    outputs: int(json.outputs, 0, 1, 0),
    props: json.props && typeof json.props === 'object' && !Array.isArray(json.props) ? json.props : {},
    sample: json.sample === undefined ? null : json.sample,
    fields: Array.isArray(json.fields) ? json.fields.filter((f) => f && typeof f.key === 'string') : null,
    style: keyList(json.style),
    inline: keyList(json.inline),
  };
}

/** catalog.json with the extension types (and their own node sets) added. */
function withExtensions(catalog, extensions) {
  const ext = [...extensions.values()].map((e) => ({
    type: e.type,
    node: e.type,
    extension: true,
    label: e.catalog.label,
    category: e.catalog.category,
    description: e.catalog.description,
    tags: e.catalog.tags,
    placement: 'grid',
    size: { width: e.catalog.size[0], height: e.catalog.size[1] },
    outputs: e.catalog.outputs,
    messages: e.catalog.messages,
    props: e.catalog.props,
    style: e.catalog.style,
    inline: e.catalog.inline,
    fields: (e.catalog.fields ?? []).map(({ key, ...f }) => ({ prop: key, config: key, ...f })),
  }));
  return ext.length ? { ...catalog, widgets: [...catalog.widgets, ...ext] } : catalog;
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

const num = (v, d) => (v === '' || v === undefined || isNaN(Number(v)) ? d : Number(v));
// A reading: a finite number or a numeric string, else null (Number() would turn null, '' and true into 0 and 1).
const reading = (v) =>
  typeof v === 'number'
    ? Number.isFinite(v)
      ? v
      : null
    : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))
      ? Number(v)
      : null;
const pick = (v, list, dflt) => (list.includes(v) ? v : dflt);

/**
 * The shared API for one node set. `RED` is that set's runtime API: types must be
 * registered through it so Node-RED knows which set each type belongs to.
 */
module.exports = function tessera(RED) {
  const shared = (globalThis[SHARED] ??= init(RED));
  return {
    ...shared,
    defineWidget: (type, spec) => shared.defineWidget(RED, type, spec),
    deleted: (node) => deleted(RED, node),
    num,
    reading,
    toBool,
    pick,
  };
};
module.exports.filterCatalog = filterCatalog;
module.exports.cleanEntry = cleanEntry;
module.exports.withExtensions = withExtensions;
module.exports.parseTagList = parseTagList; // pure: the CSV export test proves its output round-trips (#250)
