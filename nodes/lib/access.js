'use strict';
// Users and roles (#84): who a browser is, and which pages it may see. Pure helpers, no hub state: the hub keeps the
// identity on the socket (`ws.user`) and asks `canSee` before it sends or accepts anything of a page.
//
// Identity is read once, on the WebSocket upgrade (and per request on the synoptic route), from the first source that
// answers, in this order:
//   1. `settings.tessera.auth(req)` -> { name, roles } | null (sync or async). It throws or answers anything else: refused.
//   2. `req.user`, after running `settings.httpNodeAuth` (a function or an array: the middleware Node-RED puts in
//      front of the dashboard; an upgrade never goes through Express, so it is run here). It ends the response or calls
//      next(err): refused. Not `httpNodeMiddleware`: Node-RED applies that to http-in nodes only, not to the dashboard.
//   3. `X-Forwarded-User` (or `X-Forwarded-Preferred-Username`) + `X-Forwarded-Groups`, only when
//      `settings.tessera.trustProxyHeaders === true` (anyone can send those headers when Node-RED is reachable directly).
// No source gives a user: anonymous (null). A page with roles is then hidden (fail closed).

const DEFAULT_TIMEOUT_MS = 10000; // a hook or middleware that never answers must not hold a socket open

// A list of names: an array, or a comma-separated string. Trimmed, no empties, no duplicates.
const names = (v) => [
  ...new Set(
    (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [])
      .filter((r) => typeof r === 'string')
      .map((r) => r.trim())
      .filter(Boolean),
  ),
];

// A page whose roles are set but name no role (a typo such as ", ," or a hand-edited `roles: 5`) is for nobody.
const NOBODY = Object.freeze([]);
const unset = (v) =>
  v === undefined || v === null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);

/** The roles of a page: the editor's comma-separated text or a list. [] = everyone (not set); NOBODY when set but
 * naming no role (fails closed). */
const pageRoles = (v) => {
  if (unset(v)) return [];
  const list = names(v);
  return list.length ? list : NOBODY;
};

// A user-ish object (the hook's answer, req.user) -> { name, roles } | null. name: username, name or id; roles: `roles`
// as a list, else `groups`. Anything that is not a list of text is dropped, never guessed.
function toUser(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = [raw.username, raw.name, raw.id].find(
    (v) => (typeof v === 'string' && v.trim()) || typeof v === 'number',
  );
  if (name === undefined) return null;
  return { name: String(name).trim(), roles: names(Array.isArray(raw.roles) ? raw.roles : raw.groups) };
}

// Run Express middleware on a request that never went through Express (an upgrade), with a stand-in for the response:
// anything that answers it is a refusal. Resolves when the last one called next(); rejects when one answered or failed.
function runMiddleware(list, req) {
  const fns = (Array.isArray(list) ? list.flat(Infinity) : [list]).filter((f) => typeof f === 'function');
  return new Promise((resolve, reject) => {
    let over = false;
    const finish = (err) => {
      if (over) return;
      over = true;
      err ? reject(err) : resolve();
    };
    const stop = () => finish(new Error('refused by the authentication middleware'));
    const same = () => res;
    const res = {
      locals: {},
      headersSent: false,
      statusCode: 200,
      get: () => undefined,
      getHeader: () => undefined,
    };
    for (const k of [
      'set',
      'header',
      'setHeader',
      'append',
      'status',
      'type',
      'cookie',
      'clearCookie',
      'vary',
      'on',
      'once',
    ])
      res[k] = same;
    for (const k of ['end', 'send', 'json', 'sendStatus', 'redirect', 'sendFile', 'write', 'render']) res[k] = stop;
    req.originalUrl ??= req.url;
    const step = (i, err) => {
      if (over) return;
      if (err) return finish(err instanceof Error ? err : new Error(String(err)));
      if (i === fns.length) return finish();
      try {
        fns[i](req, res, (e) => step(i + 1, e));
      } catch (e) {
        finish(e);
      }
    };
    step(0);
  });
}

/**
 * The user of a request, or null for an anonymous one. Rejects when the request must be refused (a hook that throws or
 * answers something that is not a user, a middleware that answers or fails, no answer in `timeoutMs`).
 * `settings` is RED.settings; `ranMiddleware`: the request already went through Node-RED's httpNodeAuth (an HTTP route).
 */
async function identify(req, settings, { ranMiddleware = false, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const cfg = (settings && settings.tessera) || {};
  const auth = settings && settings.httpNodeAuth;
  const hook = typeof cfg.auth === 'function';
  const middleware = !ranMiddleware && (typeof auth === 'function' || Array.isArray(auth));
  const headers = cfg.trustProxyHeaders === true;
  if (!hook && !middleware && !headers && !req.user) return null; // nothing configured: today's path
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('the authentication did not answer in time')), timeoutMs);
    timer.unref();
  });
  const work = (async () => {
    if (hook) {
      const answer = await cfg.auth(req);
      if (answer !== null && answer !== undefined) {
        const user = toUser(answer);
        if (!user) throw new Error('tessera.auth must answer { name, roles } or null');
        return user;
      }
    }
    if (middleware) await runMiddleware(auth, req);
    const fromReq = toUser(req.user);
    if (fromReq) return fromReq;
    if (headers) {
      const h = req.headers || {};
      const name = [h['x-forwarded-user'], h['x-forwarded-preferred-username']].find(
        (v) => typeof v === 'string' && v.trim(),
      );
      if (name) return { name: name.trim(), roles: names(h['x-forwarded-groups']) };
    }
    return null;
  })();
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** Can a client with `user` (undefined/null: anonymous) see a page with `roles` (a clean list; empty: everyone)? */
const canSee = (user, roles) =>
  roles !== NOBODY && (!roles || !roles.length || (!!user && roles.some((r) => user.roles.includes(r))));

/** The `_client` of an output: { id } alone, plus the name of its screen (#454) and a copy of the user when there are. */
const clientRef = (id, user, screen) => ({
  id,
  ...(screen && { screen }),
  ...(user && { user: { name: user.name, roles: [...user.roles] } }),
});

/** Whether a page's roles restrict it at all (listed roles, or set but naming none: nobody). */
const restricts = (roles) => roles === NOBODY || roles.length > 0;

const hostOf = (v) => {
  try {
    return new URL(v).hostname;
  } catch {
    return '';
  }
};

/**
 * May the page that opens this WebSocket do it? Browsers let any site open a socket to any host and always say which site
 * it is (`Origin`), so without this a page open in an operator's browser could read and drive a dashboard it reaches.
 * Allowed: no Origin (not a browser), the host the request was sent to (`Host`, or `X-Forwarded-Host` behind a proxy: a
 * page cannot set either), or an origin in `settings.tessera.allowedOrigins` ('*' = any). Ports are not compared: a proxy
 * often drops them from Host, and services on one host are the same site for a browser's cookies anyway.
 */
function originAllowed(req, settings) {
  const h = (req && req.headers) || {};
  if (h.origin === undefined) return true;
  const allowed = names(settings && settings.tessera && settings.tessera.allowedOrigins);
  if (allowed.includes('*') || allowed.some((o) => o.replace(/\/+$/, '').toLowerCase() === h.origin.toLowerCase()))
    return true;
  const from = hostOf(h.origin);
  return !!from && [h.host, ...names(h['x-forwarded-host'])].some((v) => v && hostOf(`http://${v}`) === from);
}

module.exports = {
  identify,
  canSee,
  clientRef,
  originAllowed,
  pageRoles,
  restricts,
  toUser,
  DEFAULT_TIMEOUT_MS,
};
