'use strict';
// #204 (client side): a socket that opted in to per-page state gets a paged `init` (state only for the shown page) and
// `page` replies; the store marks the other pages' widgets `loading` (a skeleton, never stale values) and frees their
// chart points. `connect()` needs Vite's import.meta.env, so the socket is a stand-in handed to `attach()`.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let S;
const handlers = {};
test.before(async () => {
  globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
  globalThis.window = { addEventListener: (t, f) => (handlers[t] = f) };
  globalThis.location = { hash: '#/a', search: '', protocol: 'http:', host: 'h', pathname: '/tessera/' };
  S = await import('../ui/src/lib/store.svelte.js');
});

const PAGES = [
  { id: 'p1', path: 'a' },
  { id: 'p2', path: 'b' },
  { id: 'p3', path: 'c' },
];
const gauge = (id, page, state) => ({ id, type: 'gauge', page, props: {}, ...(state && { state }) });
const chart = (id, page, points) => ({ id, type: 'chart', page, props: {}, ...(points && { state: { points } }) });
const peek = (id) => {
  let got;
  S.subscribe(id, (pts) => (got = pts))();
  return got;
};
// A live socket stand-in: what the store sends lands in `sent`.
function socket(readyState = 1) {
  const sock = { readyState, sent: [], send: (d) => sock.sent.push(JSON.parse(d)) };
  S.attach(sock);
  return sock;
}
const recv = (sock, m) => sock.onmessage({ data: JSON.stringify(m) });
const go = (hash) => {
  location.hash = hash;
  handlers.hashchange();
};
// paged init for page `page`, as the hub builds it: state only on that page's widgets
const pagedInit = (page, widgets = []) => ({
  t: 'init',
  app: {},
  pages: PAGES,
  page,
  widgets: [
    gauge('g1', 'p1', { v: 1 }),
    gauge('g2', 'p2', { v: 2 }),
    chart('c1', 'p1', [[1, 't', 1]]),
    chart('c2', 'p2'),
    ...widgets,
  ].map((w) => (w.page === page ? w : (({ state, ...rest }) => rest)(w))),
});

test('the connect query: v=2 plus the page the screen is on, never in edit mode', () => {
  assert.equal(S.socketQuery('a', false, '?preview'), 'v=2&page=a');
  assert.equal(S.socketQuery('', false, '?preview'), 'v=2&page=', 'no hash yet: paged, first page');
  assert.equal(S.socketQuery('a b/ü', false, '?preview'), 'v=2&page=a%20b%2F%C3%BC');
  assert.equal(S.socketQuery('a', true), 'v=2', 'the builder keeps the full stream');
});

test('the connect query says which screen it is (#454): its name and a key that stays, not in the builder or a preview', () => {
  const q = (search, edit = false) => new URLSearchParams(S.socketQuery('a', edit, search));
  const one = q('?kiosk=1&screen=wall%201');
  assert.equal(one.get('screen'), 'wall 1');
  assert.match(one.get('key'), /^[\w-]{16,64}$/);
  assert.equal(q('').get('key'), one.get('key'), 'the same page, the same key');
  assert.equal(q('').get('screen'), '');
  for (const search of ['?preview&screen=x', '?device=phone']) assert.equal(q(search).has('key'), false, search);
  assert.equal(q('?screen=x', true).has('key'), false);
});

test('a paged init marks the other pages loading, keeps the shown page, creates no series for the others', () => {
  go('#/a');
  const sock = socket();
  recv(sock, pagedInit('p1'));
  const w = S.ui.widgets;
  assert.equal(w.g1.loading, undefined);
  assert.deepEqual(w.g1.state, { v: 1 });
  assert.equal(w.g2.loading, true);
  assert.equal(w.c2.loading, true);
  assert.equal(w.c1.loading, undefined);
  assert.equal(peek('c1').length, 1, 'the shown page keeps its points');
  assert.equal(peek('c2').length, 0, 'no series for a page that is not shown');
  assert.deepEqual(sock.sent, [], 'the shown page is the one the init is for: nothing to ask');
});

test('an init without `page` (old hub, builder) sets no flags and sends nothing, even on navigation', () => {
  go('#/a');
  const sock = socket();
  recv(sock, {
    ...pagedInit('p1'),
    page: undefined,
    widgets: [gauge('g1', 'p1', { v: 1 }), gauge('g2', 'p2', { v: 2 })],
  });
  assert.equal(S.ui.widgets.g2.loading, undefined);
  assert.deepEqual(S.ui.widgets.g2.state, { v: 2 });
  go('#/b');
  assert.deepEqual(sock.sent, []);
  assert.equal(S.ui.widgets.g2.loading, undefined);
});

test('navigating sends `page`, shows a skeleton for every widget until the reply, then the new states', () => {
  go('#/a');
  const sock = socket();
  recv(sock, pagedInit('p1'));
  go('#/b');
  assert.deepEqual(sock.sent, [{ t: 'page', path: 'b' }]);
  for (const id of ['g1', 'g2', 'c1', 'c2']) assert.equal(S.ui.widgets[id].loading, true, id);
  assert.equal(S.ui.widgets.g2.state, undefined, 'no old value for the page being fetched');

  recv(sock, {
    t: 'page',
    page: 'p2',
    states: {
      g2: { v: 22 },
      c2: {
        points: [
          [1, 't', 5],
          [2, 't', 6],
        ],
      },
    },
  });
  assert.equal(S.ui.widgets.g2.loading, false);
  assert.deepEqual(S.ui.widgets.g2.state, { v: 22 });
  assert.equal(S.ui.widgets.c2.loading, false);
  assert.equal(peek('c2').length, 2);
  assert.equal(S.ui.widgets.g1.loading, true, 'the page left stays a skeleton');
  assert.equal(peek('c1').length, 0, 'the points of the page left are freed');
});

test('a reply for a page that is no longer the wanted one is ignored (A → B → C)', () => {
  go('#/a');
  const sock = socket();
  recv(sock, pagedInit('p1', [gauge('g3', 'p3')]));
  go('#/b');
  go('#/c');
  assert.deepEqual(sock.sent, [
    { t: 'page', path: 'b' },
    { t: 'page', path: 'c' },
  ]);
  recv(sock, { t: 'page', page: 'p2', states: { g2: { v: 22 } } });
  assert.equal(S.ui.widgets.g2.loading, true);
  assert.equal(S.ui.widgets.g2.state, undefined);
  recv(sock, { t: 'page', page: 'p3', states: { g3: { v: 3 } } });
  assert.equal(S.ui.widgets.g3.loading, false);
  assert.deepEqual(S.ui.widgets.g3.state, { v: 3 });
});

test('an init for another page than the one shown asks for the right one (route changed in flight, page deleted)', () => {
  go('#/b');
  const sock = socket();
  recv(sock, pagedInit('p1'));
  assert.deepEqual(sock.sent, [{ t: 'page', path: 'b' }]);
  assert.equal(S.ui.widgets.g2.loading, true);

  // the shown page was deleted by a deploy: the store falls back to the first page, which the init is for
  go('#/gone');
  const again = socket();
  recv(again, pagedInit('p1'));
  assert.deepEqual(again.sent, []);
  assert.equal(S.ui.route, 'a');
});

test('navigating to the page already shown, or without an open paged socket, sends nothing', () => {
  go('#/a');
  const sock = socket();
  go('#/b');
  assert.deepEqual(sock.sent, [], 'before the first init the init itself carries the check');
  recv(sock, pagedInit('p2'));
  assert.deepEqual(sock.sent, []);
  go('#/b');
  go('#/gone'); // unknown route: shows the first page, a different one
  assert.deepEqual(sock.sent, [{ t: 'page', path: 'a' }]);

  go('#/b');
  const closed = socket(3);
  recv(closed, pagedInit('p2'));
  assert.doesNotThrow(() => go('#/c'));
  assert.deepEqual(closed.sent, []);
});

test('state, append and props still apply to a widget as before (docs Demo, full stream)', () => {
  const sock = socket();
  recv(sock, { t: 'init', app: {}, pages: PAGES, widgets: [gauge('g1', 'p1', { v: 1 }), chart('c1', 'p1', [])] });
  S.dispatch({ t: 'state', id: 'g1', state: { v: 9 } });
  S.dispatch({ t: 'props', id: 'g1', props: { label: 'x' } });
  S.dispatch({ t: 'append', id: 'c1', points: [[1, 't', 1]] });
  assert.deepEqual(S.ui.widgets.g1.state, { v: 9 });
  assert.equal(S.ui.widgets.g1.props.label, 'x');
  assert.equal(peek('c1').length, 1);
  assert.equal(S.ui.widgets.g1.loading, undefined);
});

test('goto (#454): the page changes, unless something typed is not sent: then a notice offers it', () => {
  let typed = null;
  globalThis.document = { querySelector: (q) => (q === '[data-unsent]' ? typed : null) };
  const sock = socket();
  go('#/a');
  recv(sock, pagedInit('p1'));
  recv(sock, { t: 'goto', path: 'b' });
  assert.equal(location.hash, '#/b');
  handlers.hashchange(); // the browser's
  assert.equal(S.ui.route, 'b');

  typed = {};
  recv(sock, { t: 'goto', path: 'c' });
  recv(sock, { t: 'goto', path: 'a' });
  assert.equal(location.hash, '#/b', 'it stays');
  assert.deepEqual(
    S.ui.notices.map((n) => n.goto),
    ['a'],
    'one notice, for the last page asked for',
  );
  recv(sock, { t: 'goto', path: 'b' });
  assert.deepEqual(S.ui.notices, [], 'the page shown is the one wanted now');
  delete globalThis.document;
});

test('a page the flow hides (#463): the browser goes to the first one, and stays while something typed is not sent', () => {
  let typed = null;
  globalThis.document = { querySelector: (q) => (q === '[data-unsent]' ? typed : null) };
  globalThis.history = { replaceState: (_s, _t, url) => (location.hash = url) };
  // what the hub sends to a browser that shows `page`: a hidden page is there only while it is the one shown
  const hiding = (id, page) => ({
    ...pagedInit(page),
    pages: PAGES.filter((p) => p.id !== id || p.id === page).map((p) => (p.id === id ? { ...p, hidden: true } : p)),
  });
  const sock = socket();
  S.ui.notices = [];
  go('#/b');
  recv(sock, pagedInit('p2'));
  sock.sent.length = 0;

  typed = {};
  recv(sock, hiding('p2', 'p2'));
  recv(sock, hiding('p2', 'p2')); // a deploy
  assert.deepEqual([S.ui.route, location.hash, sock.sent.length], ['b', '#/b', 0], 'it stays');
  assert.deepEqual(
    S.ui.notices.map((n) => [n.goto, n.hidden]),
    [['a', true]],
  );
  recv(sock, pagedInit('p2'));
  assert.deepEqual(S.ui.notices, [], 'shown again: nothing to say');

  typed = null;
  recv(sock, hiding('p2', 'p2'));
  assert.deepEqual([S.ui.route, location.hash], ['a', '#/a']);
  assert.deepEqual(sock.sent, [{ t: 'page', path: 'a' }]);
  assert.deepEqual(
    S.ui.pages.map((p) => p.path),
    ['a', 'c'],
  );

  // it left by itself, with the notice: Back does not open it
  go('#/b');
  recv(sock, pagedInit('p2'));
  typed = {};
  recv(sock, hiding('p2', 'p2'));
  go('#/a');
  typed = null;
  sock.sent.length = 0;
  go('#/b');
  assert.deepEqual(
    S.ui.pages.map((p) => p.path),
    ['a', 'c'],
  );
  assert.deepEqual(sock.sent, []);

  // the only page there is
  recv(sock, { ...pagedInit('p1'), pages: [{ ...PAGES[0], hidden: true }] });
  go('#/a');
  recv(sock, { ...pagedInit('p1'), pages: [{ ...PAGES[0], hidden: true }] });
  assert.deepEqual([S.ui.pages, S.ui.route], [[], '']);

  // the builder has them all, and stays where it is
  recv(sock, { t: 'init', app: {}, pages: [PAGES[0], { ...PAGES[1], hidden: true }], widgets: [] });
  go('#/b');
  assert.deepEqual([S.ui.route, S.ui.pages.length], ['b', 2]);
  delete globalThis.document;
  delete globalThis.history;
});
