'use strict';
// #243 (client side): the watchdog. `init.hb` arms it; 3 × hb of silence drops the socket (handlers detached, closed)
// and reconnects through the existing backoff; any message and a tab coming back reset it. Timers are node:test mock
// timers and the clock is a variable (so it can also step back). The reconnect goes through the real `connect()`,
// which needs Vite's `import.meta.env`: the module is loaded from a copy with that one expression replaced.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const LIB = path.join(__dirname, '..', 'ui', 'src', 'lib');
const handlers = {};
let S;
let made; // the sockets `new WebSocket()` created
let clock;

test.before(async () => {
  globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
  globalThis.window = { addEventListener: (t, f) => (handlers[t] = f) };
  globalThis.document = { hidden: false };
  globalThis.location = { hash: '#/a', search: '', protocol: 'http:', host: 'h', pathname: '/tessera/' };
  globalThis.WebSocket = function (url) {
    const s = { url, readyState: 1, closed: 0, close: () => s.closed++, send() {} };
    made.push(s);
    return s;
  };
  const src = fs
    .readFileSync(path.join(LIB, 'store.svelte.js'), 'utf8')
    .replace('import.meta.env.DEV', 'false')
    .replace(/from '\.\/([^']+)'/g, (_, f) => `from '${pathToFileURL(path.join(LIB, f))}'`);
  S = await import(`data:text/javascript,${encodeURIComponent(src)}`);
});

const PAGES = [{ id: 'p1', path: 'a' }];
const init = (hb, extra) => ({ t: 'init', app: {}, pages: PAGES, widgets: [], ...(hb && { hb }), ...extra });
const TWO_PAGES = { pages: [...PAGES, { id: 'p2', path: 'b' }], page: 'p1' }; // a paged init (#204): the server sends page `a`
const recv = (sock, m) => sock.onmessage({ data: JSON.stringify(m) });

/** Mock timers + a manual clock; `advance` moves both. Opens the first socket through connect(), like main.js. */
function setup(t, hb = 5000, extra) {
  made = [];
  clock = 1_000_000;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(Date, 'now', () => clock);
  document.hidden = false;
  t.after(() => S.attach({})); // disarm the watchdog timer while this test's mock timers are alive: a stale timer id cleared under the next test's mock would cancel one of its timers
  S.connect();
  const sock = made[0];
  sock.onopen();
  recv(sock, init(hb, extra));
  return sock;
}
const advance = (ms, t) => {
  clock += ms;
  t.mock.timers.tick(ms);
};
beforeEach(() => {
  S.ui.status = 'connecting';
});

test('without hb in init the watchdog is never armed: silence is never an error (old hub)', (t) => {
  const sock = setup(t, null);
  advance(10 * 60_000, t);
  assert.equal(S.ui.status, 'live');
  assert.equal(sock.closed, 0);
  assert.equal(made.length, 1);
});

test('hb 5000: live at 14.9 s of silence, at 15 s offline, handlers detached, closed once, reconnect after 300 ms', (t) => {
  const sock = setup(t);
  advance(14_999, t);
  assert.equal(S.ui.status, 'live');
  assert.equal(sock.closed, 0);
  advance(1, t);
  assert.equal(S.ui.status, 'offline', 'the pill says Reconnecting');
  assert.equal(sock.closed, 1, 'closed exactly once');
  assert.deepEqual([sock.onopen, sock.onmessage, sock.onclose], [null, null, null], 'nothing of it reaches the store');
  assert.equal(made.length, 1, 'the backoff has not elapsed');
  advance(299, t);
  assert.equal(made.length, 1);
  advance(1, t);
  assert.equal(made.length, 2, 'one new socket');
  assert.match(made[1].url, /\/tessera\/ws\?v=2&page=a&key=[\w-]+&screen=$/, 'the paged URL of the page shown (#204)');
  assert.equal(made[1].url, made[0].url, 'the same key: it is the same screen (#454)');
  made[1].onopen();
  assert.equal(S.ui.status, 'live', 'back to Live when the new socket opens');
});

test('every message resets the silence (the deadline is 15 s after the last one)', (t) => {
  const sock = setup(t);
  advance(14_000, t);
  recv(sock, { t: 'hb' });
  advance(14_999, t); // 28.999 s since init, 14.999 s since the message
  assert.equal(S.ui.status, 'live');
  advance(1, t);
  assert.equal(S.ui.status, 'offline');
  assert.equal(sock.closed, 1);
});

test('a tab coming back (visibilitychange, visible) gets a fresh 15 s; a hidden one does not', (t) => {
  const sock = setup(t);
  advance(14_000, t);
  document.hidden = true;
  handlers.visibilitychange();
  advance(999, t);
  assert.equal(S.ui.status, 'live', 'a timer firing late is not silence yet, the timestamps decide');
  document.hidden = false;
  handlers.visibilitychange();
  advance(14_999, t);
  assert.equal(S.ui.status, 'live');
  advance(1, t);
  assert.equal(S.ui.status, 'offline');
  assert.equal(sock.closed, 1);
});

test('a hidden tab (no reset) is dropped on time', (t) => {
  const sock = setup(t);
  document.hidden = true;
  handlers.visibilitychange();
  advance(15_000, t);
  assert.equal(S.ui.status, 'offline');
  assert.equal(sock.closed, 1);
});

test('a clock stepped back (NTP) does not stretch the silence', (t) => {
  const sock = setup(t);
  advance(10_000, t);
  recv(sock, { t: 'hb' });
  clock -= 3_600_000; // the clock jumps back an hour
  advance(5_000, t); // the timer armed at init fires: heard is in the future, so it restarts from now
  assert.equal(S.ui.status, 'live');
  advance(14_999, t);
  assert.equal(S.ui.status, 'live');
  advance(1, t);
  assert.equal(S.ui.status, 'offline', 'not an hour later');
  assert.equal(sock.closed, 1);
});

test('the dropped socket cannot start a second chain or feed the store: no late onclose, no stale message', (t) => {
  const old = setup(t);
  advance(15_000, t);
  assert.equal(old.onclose, null);
  assert.equal(old.onmessage, null);
  advance(300, t);
  assert.equal(made.length, 2);
  advance(60_000, t);
  assert.equal(made.length, 2, 'the new socket (not open yet) is the only one: no chain next to it');
});

test('after a reconnect the watchdog is armed again by the new init, and a refused connect backs off as before', (t) => {
  setup(t);
  advance(15_000, t);
  advance(300, t);
  const next = made[1];
  next.onclose(); // refused: no init, never armed; onclose → backoff (600 ms, retry was 1)
  assert.equal(S.ui.status, 'offline');
  advance(599, t);
  assert.equal(made.length, 2);
  advance(1, t);
  assert.equal(made.length, 3);
  const third = made[2];
  third.onopen();
  recv(third, init(5000));
  advance(15_000, t);
  assert.equal(third.closed, 1, 'watching again');
  assert.equal(made[1].closed, 0, 'a socket that closed by itself is never closed again');
});

test('a clean close clears the watchdog: no second reconnect from the old timer', (t) => {
  const sock = setup(t);
  advance(3_000, t);
  sock.onclose();
  assert.equal(S.ui.status, 'offline');
  advance(300, t);
  assert.equal(made.length, 2);
  advance(60_000, t);
  assert.equal(made.length, 2, 'the new socket never got an init: nothing watches, nothing reconnects');
  assert.equal(sock.closed, 0);
});

test('hb itself changes nothing in the store', (t) => {
  setup(t);
  const before = JSON.stringify(S.ui);
  S.dispatch({ t: 'hb' });
  assert.equal(JSON.stringify(S.ui), before);
});

test('a later init with another hb updates the silence window (3 × the new hb)', (t) => {
  const sock = setup(t); // hb 5000: 15 s
  advance(1_000, t);
  recv(sock, init(1000));
  advance(2_999, t);
  assert.equal(S.ui.status, 'live');
  advance(1, t);
  assert.equal(S.ui.status, 'offline', '3 s after the second init, not 15');
  assert.equal(sock.closed, 1);
});

test('after asking for another page the reply gets double the silence; the reply restores the normal window', (t) => {
  const sock = setup(t, 5000, TWO_PAGES);
  sock.send = () => (sock.asked = (sock.asked ?? 0) + 1);
  location.hash = '#/b';
  handlers.hashchange();
  assert.equal(sock.asked, 1, 'the page request went out');
  advance(29_999, t); // a ~261 KB reply on a slow link: no frame can arrive meanwhile
  assert.equal(S.ui.status, 'live');
  assert.equal(sock.closed, 0);
  recv(sock, { t: 'page', page: 'p2', states: {} });
  advance(14_999, t);
  assert.equal(S.ui.status, 'live', 'the window is 15 s again');
  advance(1, t);
  assert.equal(S.ui.status, 'offline');
  assert.equal(sock.closed, 1);
  location.hash = '#/a';
});

test('a page request that is never answered does not hold the watchdog forever: 30 s and the socket is dropped', (t) => {
  const sock = setup(t, 5000, TWO_PAGES);
  sock.send = () => {};
  location.hash = '#/b';
  handlers.hashchange();
  advance(30_000, t);
  assert.equal(S.ui.status, 'offline');
  assert.equal(sock.closed, 1);
  location.hash = '#/a';
});
