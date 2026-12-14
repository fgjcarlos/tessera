'use strict';
// Health and version endpoint (#304): GET /<path>/health, for monitors that watch many panels. Who may read it and what it
// says; the hub mounts the route. Browsers are anonymous (no user, no IP): the report leaves the machine.
const crypto = require('crypto');
const { version } = require('../../package.json');

const SCHEMA = 1; // bump when a field changes meaning or goes away; adding one is not a change
const NAMES_MAX = 100; // stale tag names listed (the count is always complete)

const LOOPBACK = /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/;
const digest = (s) => crypto.createHash('sha256').update(s).digest();

let warned; // the bad token last warned about: a monitor polls, the log gets it once

/** The token of settings.js `tessera.health.token`: null when none is set (loopback only), the token when it is a
 * non-empty string with no spaces, else false: a token was meant but no header could carry it, so nobody gets in
 * (falling back to loopback would open it through a proxy on the same machine). `warn` names a bad one once. */
function tokenOf(settings, warn) {
  const t = settings && settings.tessera && settings.tessera.health && settings.tessera.health.token;
  if (t === undefined || t === null || t === '') return null;
  if (typeof t === 'string' && /^\S+$/.test(t)) return t;
  if (warned !== t)
    warn('[tessera] tessera.health.token must be a string without spaces: /health refuses every request');
  warned = t;
  return false;
}

/** Whether `req` may read the report. With a token, only a request that carries it (`Authorization: Bearer` or
 * `X-Tessera-Token`), from anywhere, loopback too: behind a reverse proxy every request comes from loopback.
 * Without one, only requests from this machine. */
function allowed(req, token) {
  if (token === false) return false;
  if (token === null) return LOOPBACK.test((req.socket && req.socket.remoteAddress) || '');
  const h = req.headers || {};
  const bearer = /^Bearer\s+(\S+)\s*$/i.exec(typeof h.authorization === 'string' ? h.authorization : '');
  // both are tried: httpNodeAuth may own the Authorization header
  return [bearer && bearer[1], h['x-tessera-token']].some(
    (given) => typeof given === 'string' && crypto.timingSafeEqual(digest(given), digest(token)),
  );
}

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

/** The report of the dashboard at path `p`. `build` is the app build id (null without dist/). */
function report(hub, p, { build, nodeRed, now = Date.now() }) {
  const e = hub.owned.get(p);
  const pages = hub.pagesOf(p).map((pg) => ({ id: pg.id, title: pg.title, path: pg.path }));
  // the tags this dashboard's widgets show; a bound tag that never arrived is as stale as one that stopped
  const bound = [];
  for (const [name, widgets] of hub.tagBindings)
    if ([...widgets].some((w) => hub.dashOfWidget(w) === p)) bound.push(name);
  const stale = bound.sort().filter((name) => {
    const tag = hub.tags.get(name);
    return !tag || tag.stale || !tag.seen;
  });
  const browsers = [...hub.clients]
    .filter(([, ws]) => ws.path === p)
    .map(([id, ws]) => ({ id, page: ws.page ?? null, connected: iso(ws.since), lastContact: iso(ws.seen) }));
  return {
    schema: SCHEMA,
    status: stale.length ? 'degraded' : 'ok',
    time: iso(now),
    dashboard: { title: e.app.title, path: p },
    version,
    build,
    nodeRed,
    node: process.version,
    uptime: Math.round(process.uptime()),
    pages,
    tags: { bound: bound.length, stale: stale.length, staleNames: stale.slice(0, NAMES_MAX) },
    browsers,
  };
}

module.exports = { SCHEMA, tokenOf, allowed, report };
