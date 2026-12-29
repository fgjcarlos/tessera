'use strict';
// Which screens are open (#454): what the tessera-screens nodes tell the flow. A screen is a browser that shows a
// dashboard; the builder and the device previews are not (they do not send `key`).
//
// A screen can have a name, from its address (`?screen=wall-1`). It is not an identity: anyone can type it.
//
// `key` is random and lives in the memory of the page, so the same key again is the same page after a cut in the network:
// it takes back its client id, and the flow hears nothing. Often the server has not noticed the cut yet (a half-open
// socket lasts up to 30 s): the old socket is then closed. A reload is another page, with another key. `key` never reaches
// a flow, unlike the client id, so nobody can ask for the id of somebody else.

const LEAVE_MS = 10000; // how long a screen may be away before it is reported as gone; the browser retries every 5 s at most
const GOTO_MS = 60000; // a page asked for is asked for again when the screen comes back within this; a cut is noticed in 45 s
const NAME_MAX = 64;
const KEY = /^[\w-]{16,64}$/;

/** The name of a screen, from its address: no control characters, trimmed, at most 64 characters. '' = no name. */
const cleanName = (v) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '') // eslint-disable-line no-control-regex
    .trim()
    .slice(0, NAME_MAX)
    .trim();

function createScreens(hub) {
  const open = new Map(); // client id -> { id, key, name, user, dash, page, timer, goto }: open, or away for less than leaveMs
  const nodes = new Set(); // functions (event, screen) of the tessera-screens nodes
  const pageOf = (ws) => hub.pages.get(ws.page)?.path ?? null;
  // the path is a page of its dashboard, its user may see it (#84) and the flow does not hide it (#463)
  const mayShow = (s, path) => hub.pagesOf(s.dash).some((p) => p.path === path && !p.hidden && hub.seesPage(s, p.id));
  const sameUser = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

  // `open`: the screens with the same name in that dashboard after the event, so a flow knows whether one is left
  const describe = (s) => ({
    ...s,
    open: [...open.values()].filter((o) => o.name === s.name && o.dash === s.dash).length,
  });
  const tell = (event, s) => {
    const about = describe(s);
    for (const fn of nodes) fn(event, about);
  };
  const gone = (s) => {
    clearTimeout(s.timer);
    open.delete(s.id);
    tell('leave', s);
  };

  const api = {
    leaveMs: LEAVE_MS, // a field so a test can shorten it
    size: () => open.size,

    /** Read the screen of a new socket; answers the client id it takes back, or undefined for a new one. */
    claim(ws, query) {
      const key = query.get('key');
      if (!ws.paged || !KEY.test(key ?? '')) return undefined;
      ws.key = key;
      ws.screen = cleanName(query.get('screen'));
      const s = [...open.values()].find((o) => o.key === key);
      if (!s || s.name !== ws.screen || s.dash !== ws.path || !sameUser(s.user, ws.user)) return undefined;
      const old = hub.clients.get(s.id);
      if (old) {
        hub.dropClient(s.id);
        old.terminate();
      }
      return s.id;
    },

    /** The socket is a client now. */
    join(id, ws) {
      if (!ws.key) return;
      const known = open.get(id);
      if (known) {
        clearTimeout(known.timer);
        known.timer = null;
        api.moved(id, ws);
        // asked for while it was away, or lost in a socket that only looked alive
        const { path, at } = known.goto ?? {};
        if (path && Date.now() - at < GOTO_MS && mayShow(known, path)) hub.send(id, { t: 'goto', path });
        return;
      }
      // a named screen that starts again: first the one that left, so the last thing the flow hears is that it is there
      if (ws.screen)
        for (const s of [...open.values()]) if (s.timer && s.name === ws.screen && s.dash === ws.path) gone(s);
      const s = { id, key: ws.key, name: ws.screen, user: ws.user, dash: ws.path, page: pageOf(ws), timer: null };
      open.set(id, s);
      tell('connect', s);
    },

    /** The page of the client may have changed. */
    moved(id, ws) {
      const s = open.get(id);
      const page = pageOf(ws);
      if (!s || s.page === page) return;
      s.page = page;
      s.goto = null; // it went there, or somebody chose another page
      tell('page', s);
    },

    /** The socket is closed. */
    left(id) {
      const s = open.get(id);
      if (!s || s.timer) return;
      s.timer = setTimeout(() => gone(s), api.leaveMs);
      s.timer.unref?.();
    },

    /** Ask screens to show the page `path` of their dashboard: the ones called `name`, the one with client id `id`, or all.
     * `found`: how many there are; `asked`: those that can show it. The browser decides (a form
     * with changes not sent stays) and says so as always, with `page`. */
    show(path, { name, id, dash } = {}) {
      const found = [...open.values()].filter(
        (s) => (name === undefined || s.name === name) && (!id || s.id === id) && (!dash || s.dash === dash),
      );
      const asked = found.filter((s) => mayShow(s, path));
      for (const s of asked) {
        s.goto = s.page === path ? null : { path, at: Date.now() };
        hub.send(s.id, { t: 'goto', path });
      }
      return { found: found.length, asked: asked.length };
    },

    /** Listen; answers the function that stops it. `fn` never throws. */
    listen(fn) {
      nodes.add(fn);
      return () => nodes.delete(fn);
    },

    /** Every screen, as an event tells it. */
    list: () => [...open.values()].map(describe),
  };
  return api;
}

module.exports = { createScreens, cleanName };
