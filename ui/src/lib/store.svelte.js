// Client state + WebSocket transport.
// Chart points live outside the reactive tree (plain arrays + listeners):
// thousands of proxied points would be slow and charts redraw imperatively.

import { insertPoint } from './points.js';
import { trimChanges } from './timeline.js';
import { STAT_HISTORY } from './stat.js';
import { upgradeDue } from './upgrade.js';
import { layout } from './edit-state.svelte.js';
import { p95, entryOf } from './diag.js';

export const ui = $state({
  status: 'connecting', // 'connecting' | 'live' | 'offline'
  clientId: null,
  app: { title: 'tessera', theme: 'dark', accent: 'teal' },
  pages: [],
  widgets: {}, // id -> { id, type, page, order, width, height, props, state }
  route: '',
  notices: [], // toasts and dialogs from notification nodes, oldest first
  replay: null, // the player (replay/player.svelte.js) while the page shows recorded values (#306)
  locks: {}, // #478: what this browser may not send: widget id -> the roles it needs, or { part: roles }
  ext: {}, // type -> { url, catalog }: widget types from extension packages (#69)
});

const series = new Map(); // chart id -> points [[ts, topic, y], ...]; a state timeline's are [ts, topic, state]
const pointed = (type) => type === 'chart' || type === 'state-timeline'; // the types whose points live in `series`
const listeners = new Map(); // chart id -> Set<fn>

let ws;
let retry = 0;
// #243 watchdog: `lastFrameAt` is when the last frame arrived; `silenceLimitMs` (3 × the hub's beat, from `init.hb`) is how long
// without one drops the socket; `watchdogTimer` is armed by an `init` with `hb` (null: not watching); `awaitingPage`: a page
// request is in flight and its big reply (one frame, no progress visible to JS) gets double the limit.
let lastFrameAt = 0;
let silenceLimitMs = 0;
let watchdogTimer = null;
let awaitingPage = false;
// #305 panel doctor (D5): ms from handling a state/append/props to the next frame, sent as `diag` ~10 s after `init`, then every 60 s
let lags = [];
let lagGen = 0; // a hidden tab's frames are throttled: its samples are dropped
let diagTimer = null;
let serverPage = null; // #204: the page id whose state the server is sending this socket (the server's view, from `init.page`, moved on a switch); null: it sends everything

/** Hooks for the docs playground (observe emitted events without a server) and the builder's Sample preview (`mute`: send nothing). */
export const devtools = { onEmit: null, mute: false };

// #454: which page of a browser this is, so a cut in the network does not make it another screen. In memory only: a
// reload or a duplicated tab is another one. Not randomUUID, which plain HTTP does not have.
let key;
const ownKey = () => (key ??= [...crypto.getRandomValues(new Uint32Array(4))].map((n) => n.toString(36)).join('-'));

/** Connect query. `page` (#204) opts in to per-page state; the builder (`edit`) keeps the full stream. `search` (the query
 * of the address) can name the screen (#454); a preview is not a screen. */
export function socketQuery(route, edit, search = '') {
  if (edit) return 'v=2';
  const q = new URLSearchParams(search);
  const screen =
    q.has('preview') || q.has('device') ? '' : `&key=${ownKey()}&screen=${encodeURIComponent(q.get('screen') ?? '')}`;
  return `v=2&page=${encodeURIComponent(route)}${screen}`;
}

function wsUrl() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  // Built app is served at /<path>/ ; the socket lives at /<path>/ws
  const base = import.meta.env.DEV ? '/tessera/' : location.pathname.replace(/[^/]*$/, '');
  // #203, temporary: `v=2` says this bundle understands `sample`; the server sends a stat's full `state` to a tab
  // still running a bundle from before the upgrade. DELETE with the v1 clients.
  return `${proto}://${location.host}${base}ws?${socketQuery(ui.route, layout.active, location.search)}`;
}

/** A different build than this page's `own` entry chunk (null: dev): see upgrade.js. Reading `sessionStorage` can throw. */
function upgraded(entry, own) {
  try {
    return upgradeDue({ entry, own, edit: layout.active, storage: sessionStorage, now: Date.now() });
  } catch {
    return false;
  }
}

/** `own`: URL of the entry module (main.js passes `import.meta.url` in production), compared with `init.server.entry` (#235). */
export function connect(own = null) {
  attach(new WebSocket(wsUrl()), own);
}

/** Wire a socket to the store (exported for the tests: `connect` needs Vite's `import.meta.env`). */
export function attach(socket, own = null) {
  ws = socket;
  serverPage = null; // until its `init` says which page the server sends it
  clearTimeout(watchdogTimer);
  watchdogTimer = null;
  awaitingPage = false;
  clearTimeout(diagTimer);
  diagTimer = null;
  const lost = () => {
    clearTimeout(watchdogTimer);
    clearTimeout(diagTimer);
    watchdogTimer = null;
    ui.status = 'offline';
    setTimeout(() => connect(own), Math.min(5000, 300 * 2 ** retry++));
  };
  // #243: a Wi-Fi drop leaves a half-open socket that never fires `close`. Silence for `silenceLimitMs` drops it:
  // handlers detached first, so a late `close` cannot start a second reconnect and stale frames never arrive.
  const watch = () => {
    if (Date.now() < lastFrameAt) lastFrameAt = Date.now(); // the clock stepped back
    const left = silenceLimitMs * (awaitingPage ? 2 : 1) - (Date.now() - lastFrameAt);
    if (left > 0) {
      watchdogTimer = setTimeout(watch, left);
      return;
    }
    ws.onopen = ws.onmessage = ws.onclose = null;
    ws.close();
    lost();
  };
  ws.onopen = () => {
    retry = 0;
    ui.status = 'live';
  };
  ws.onclose = lost;
  ws.onmessage = (e) => {
    lastFrameAt = Date.now();
    const m = JSON.parse(e.data);
    if (m.t === 'page') awaitingPage = false;
    if (m.t === 'init' && m.hb) {
      // an old hub sends no `hb`: never watch. A later `init` may carry another `hb`: the window follows it.
      silenceLimitMs = 3 * m.hb;
      clearTimeout(watchdogTimer);
      watchdogTimer = setTimeout(watch, silenceLimitMs);
    }
    if (m.t === 'init' && upgraded(m.server?.entry, own)) location.reload();
    else {
      const timed = typeof requestAnimationFrame === 'function' && /^(state|append|props)$/.test(m.t);
      const t0 = performance.now();
      dispatch(m);
      if (timed) {
        const gen = lagGen;
        requestAnimationFrame(() => gen === lagGen && lags.length < 500 && lags.push(performance.now() - t0));
      }
    }
    if (m.t === 'init' && !diagTimer)
      diagTimer = setTimeout(function tick() {
        const lag = p95(lags);
        const entry = typeof document === 'undefined' ? null : entryOf(document);
        if (lag !== null && entry && socket.readyState === 1) socket.send(JSON.stringify({ t: 'diag', lag, entry }));
        lags = [];
        diagTimer = setTimeout(tick, 60000);
        diagTimer.unref?.(); // Node (the store tests) only: a tick must not keep the process alive
      }, 10000);
    diagTimer?.unref?.();
  };
}

/** Apply one server message. Exported so the docs can simulate the runtime. */
export function dispatch(m) {
  switch (m.t) {
    case 'init': {
      if (m.clientId) ui.clientId = m.clientId;
      ui.app = m.app;
      ui.pages = m.pages;
      ui.locks = m.locks ?? {};
      if (JSON.stringify(m.ext ?? {}) !== JSON.stringify(ui.ext)) ui.ext = m.ext ?? {};
      serverPage = m.page ?? null; // an init without `page` is the full stream: nothing is a skeleton, nothing to ask
      const widgets = {};
      for (const w of m.widgets) {
        if (serverPage && w.page !== serverPage) {
          // paged init (#204): no state for this page, so a skeleton until it is shown and answered; no points kept
          w.loading = true;
          series.delete(w.id);
        } else if (pointed(w.type)) {
          series.set(w.id, w.state?.points ?? []);
          notify(w.id, true);
          w.state = null;
        }
        widgets[w.id] = w;
      }
      // free the series of charts that are gone, except previews still mounted (`sample:<id>`, `new-*`)
      for (const id of series.keys()) if (!widgets[id] && !listeners.get(id)?.size) dropSeries(id);
      ui.widgets = widgets;
      const next = notHidden()[0]?.path;
      if (serverPage && ui.pages.find((p) => p.path === ui.route)?.hidden) {
        // #463: the flow hid the page shown. Not left while something typed here is not sent (#454): a notice says so.
        if (unsent()) {
          if (next && !ui.notices.some((n) => n.key === 'goto'))
            ui.notices.push({ key: 'goto', goto: next, hidden: true });
        } else {
          ui.pages = notHidden();
          ui.route = next ?? '';
          history.replaceState(null, '', `#/${ui.route}`); // or its link would do nothing once it is shown again
        }
      } else {
        ui.notices = ui.notices.filter((n) => !n.hidden);
        ui.route = pathOf(ui.route) ?? next ?? '';
      }
      switchPage(); // the page shown may not be the one this init is for
      break;
    }
    case 'page': {
      // #204: the states of the page asked for; a reply for a page that is not the wanted one any more is dropped.
      // #461: with `props` it is for the builder, which has every page and asked for another instance of this one.
      if (serverPage && m.page !== shown()?.id) return;
      for (const w of Object.values(ui.widgets)) {
        if (w.page !== m.page) {
          if (serverPage && pointed(w.type)) series.delete(w.id); // free what the page left held (late updates may have refilled it)
          continue;
        }
        w.props = m.props?.[w.id] ?? w.props;
        if (pointed(w.type)) {
          series.set(w.id, m.states[w.id]?.points ?? []);
          notify(w.id, true);
        } else {
          w.state = m.states[w.id];
        }
        w.loading = false;
      }
      break;
    }
    case 'state': {
      const w = ui.widgets[m.id];
      if (!w) return;
      if (pointed(w.type)) {
        series.set(m.id, m.state.points ?? []);
        notify(m.id, true);
      } else {
        w.state = m.state;
      }
      break;
    }
    case 'sample': {
      // #203: a stat sends only the new samples; the browser keeps its own ring, trimmed like the runtime's.
      const w = ui.widgets[m.id];
      if (!w) return;
      const h = [...(w.state?.history ?? []), ...m.samples];
      if (h.length > STAT_HISTORY) h.splice(0, h.length - STAT_HISTORY);
      w.state = { ...(w.state ?? {}), value: m.value, ts: m.ts, history: h };
      break;
    }
    case 'props': {
      const w = ui.widgets[m.id];
      if (w) Object.assign(w.props, m.props);
      break;
    }
    case 'notify': {
      // Same key twice (reconnect replays) is ignored; keep the list bounded.
      if (ui.notices.some((n) => n.key === m.key)) return;
      ui.notices.push({ ...m, at: Date.now() });
      if (ui.notices.length > 30) ui.notices.splice(0, ui.notices.length - 30);
      break;
    }
    case 'goto': {
      // #454: the flow asks for a page. Not while something typed here is not sent (`data-unsent`): a notice offers it.
      ui.notices = ui.notices.filter((n) => n.key !== 'goto');
      if (m.path === ui.route) break;
      if (unsent()) ui.notices.push({ key: 'goto', goto: m.path });
      else location.hash = `#/${m.path}`;
      break;
    }
    case 'dismiss': {
      ui.notices = ui.notices.filter((n) => (m.key ? n.key !== m.key : n.id !== m.id));
      break;
    }
    case 'append': {
      const w = ui.widgets[m.id];
      if (!w) return;
      if (w.type === 'table') {
        // new rows (with their server ids), trimmed to maxRows
        const st = w.state ?? { rows: [], ids: [] };
        const rows = [...st.rows, ...m.rows];
        const ids = [...st.ids, ...m.ids];
        const extra = rows.length - (m.max ?? w.props.maxRows ?? 500);
        if (extra > 0) (rows.splice(0, extra), ids.splice(0, extra));
        w.state = { ...st, rows, ids };
        return;
      }
      const pts = series.get(m.id) ?? [];
      for (const p of m.points) insertPoint(pts, p);
      if (w.type === 'state-timeline') {
        const kept = trimChanges(pts, w.props.maxChanges ?? 2000); // keeps each machine's current state
        if (kept !== pts) pts.splice(0, pts.length, ...kept);
      } else {
        const max = w.props.maxPoints ?? 2000;
        if (pts.length > max) pts.splice(0, pts.length - max);
      }
      series.set(m.id, pts);
      notify(m.id, false);
      break;
    }
  }
}

function notify(id, reset) {
  listeners.get(id)?.forEach((fn) => fn(series.get(id) ?? [], reset));
}

/** Give a chart sample points without a server message (builder previews). */
export function seedSeries(id, points) {
  series.set(id, points);
  notify(id, true);
}

/** Free a series and its listener set. */
export function dropSeries(id) {
  series.delete(id);
  listeners.delete(id);
}

/** Subscribe to a chart's points. Returns an unsubscribe function. */
export function subscribe(id, fn) {
  if (!listeners.has(id)) listeners.set(id, new Set());
  listeners.get(id).add(fn);
  fn(series.get(id) ?? [], true);
  return () => {
    const set = listeners.get(id);
    if (!set?.delete(fn) || set.size) return;
    // last one out: a preview id (not a widget) goes away with its points
    if (ui.widgets[id]) listeners.delete(id);
    else dropSeries(id);
  };
}

/** Send a message to the runtime; false without a connection. */
export const send = (m) => ws?.readyState === 1 && (ws.send(JSON.stringify(m)), true);

export function emit(id, event, value) {
  if (ui.replay && ui.widgets[id]) return; // #306: a replay sends nothing; a notification is not part of it
  devtools.onEmit?.(id, event, value);
  if (!devtools.mute) send({ t: 'event', id, event, value });
}

// ------------------------------------------------------------- routing
/** The page of an address: the one with that path, else (#461) the first instance of the page that has it. */
const pathOf = (r) =>
  (ui.pages.find((p) => p.path === r) ?? ui.pages.find((p) => p.instance && p.path === `${r}/${p.instance}`))?.path;

/** Without the page the flow hid (#463); it is in the list only while it is on screen. The builder has them all. */
const notHidden = () => ui.pages.filter((p) => !serverPage || !p.hidden);
const unsent = () => document.querySelector('[data-unsent]');

function readHash() {
  ui.pages = notHidden();
  const r = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  ui.route = pathOf(r) ?? (r || ui.pages[0]?.path || '');
  switchPage();
}

const shown = () => ui.pages.find((p) => p.path === ui.route) ?? ui.pages[0]; // the rule App.svelte uses

/** #204: ask the server for the page shown when it is not the one it sends; until it answers, nothing is shown (S7). */
function switchPage() {
  const p = shown();
  if (!serverPage || !p || p.id === serverPage || ws?.readyState !== 1) return;
  serverPage = p.id;
  awaitingPage = true; // the reply is the biggest frame there is: it may take longer than one silence window on a slow link
  for (const w of Object.values(ui.widgets)) w.loading = true;
  send({ t: 'page', path: p.path });
}
if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', readHash);
  window.addEventListener('visibilitychange', () => {
    lagGen++;
    lags = [];
    if (!document.hidden) lastFrameAt = Date.now(); // a tab waking up gets a fresh window
  });
  readHash();
}

/** Close a toast or dialog locally; dialogs send the answer to their node. */
export function closeNotice(key, action) {
  const n = ui.notices.find((x) => x.key === key);
  if (!n) return;
  ui.notices = ui.notices.filter((x) => x.key !== key);
  if (n.kind === 'dialog' && action) emit(n.id, 'action', { key, action });
}
