'use strict';
// S5 (synoptic-style): a click on a symbol or a block goes to another page of the dashboard, `click: { page: '<page id>' }`.
// The schema, which page a link means (by id, so a renamed path still works) and what the editor stores and says.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const engine = () => import('../ui/src/lib/synoptic.js');
const schema = () => import('../ui/src/lib/synoptic-schema.js');
const bind = () => import('../ui/src/builder/synoptic/bind.js');

const sym = (o = {}) => ({ id: 'l1', type: 'symbol', sym: 'core/tank', x: 0, y: 0, w: 80, h: 90, ...o });
const text = (o = {}) => ({ id: 't', type: 'text', x: 0, y: 0, text: 'Line 1', ...o });
const pages = [
  { id: 'p_plant', title: 'Plant', path: 'plant' },
  { id: 'p_l1', title: 'Line 1', path: 'line-one' },
];
const bound = { level: { tag: 'A' } };
const toggle = { action: 'toggle', tag: 'A' };

test('schema: { page } is kept on a symbol and on every block that is not a pipe, trimmed; a link wins over auto', async () => {
  const { cleanDiagram } = await schema();
  const items = [
    sym({ click: { page: ' p_l1 ' } }),
    text({ click: { page: 'p_l1' } }),
    { id: 'v', type: 'value', x: 0, y: 0, click: { page: 'p_l1' } },
    { id: 'b', type: 'command', x: 0, y: 0, label: 'Back', click: { page: 'p_plant' } },
    { id: 'i', type: 'image', x: 0, y: 0, w: 10, h: 10, src: 'media/logo.png', click: { page: 'p_plant' } },
  ];
  const r = cleanDiagram({ v: 1, items });
  assert.equal(r.error, undefined);
  assert.deepEqual(
    r.diagram.items.map((i) => i.click),
    [{ page: 'p_l1' }, { page: 'p_l1' }, { page: 'p_l1' }, { page: 'p_plant' }, { page: 'p_plant' }],
  );
  const keep = cleanDiagram({ v: 1, items: [sym({ click: { page: 'p_l1', junk: 1 }, bind: bound, cmd: toggle })] });
  assert.deepEqual(keep.diagram.items[0].click, { page: 'p_l1' }); // nothing else is stored; bind and cmd stay
  assert.deepEqual(keep.diagram.items[0].cmd, toggle);
});

test('schema: a bad link is rejected whole, with the reason', async () => {
  const { cleanDiagram } = await schema();
  const err = (it) => cleanDiagram({ v: 1, items: [it] }).error;
  assert.equal(err(sym({ click: { page: '' } })), 'item l1: click.page must not be empty');
  assert.equal(err(sym({ click: { page: '  ' } })), 'item l1: click.page must not be empty');
  assert.equal(err(sym({ click: { page: 5 } })), 'item l1: click.page must be text');
  assert.equal(err(sym({ click: {} })), 'item l1: click.page must be text');
  assert.match(
    err(text({ click: { page: 'x'.repeat(201) } })),
    /^text too long in item t: click\.page: 201 characters, limit 200$/,
  );
  assert.equal(
    err({
      id: 'p',
      type: 'pipe',
      pts: [
        [0, 0],
        [5, 5],
      ],
      click: { page: 'a' },
    }),
    'item p: click is only for symbols',
  );
  assert.equal(err(text({ click: 'faceplate' })), 'item t: click is only for symbols'); // the other actions stay symbol-only
  assert.equal(err(sym({ click: 'bogus' })), 'item l1: click must be one of auto, faceplate, command, none');
});

test('linkOf: the page of a link by its id (so a renamed path still works); none for a missing page or no link', async () => {
  const { linkOf } = await engine();
  assert.deepEqual(linkOf(sym({ click: { page: 'p_l1' } }), pages), pages[1]);
  assert.equal(linkOf(sym({ click: { page: 'gone' } }), pages), undefined);
  assert.equal(linkOf(sym({ click: { page: 'line-one' } }), pages), undefined); // an id, not a path
  assert.equal(linkOf(sym({ click: 'faceplate' }), pages), undefined);
  assert.equal(linkOf(sym(), pages), undefined);
  assert.equal(linkOf(sym({ click: { page: 'p_l1' } }), []), undefined);
  assert.equal(linkOf(sym({ click: { page: 'p_l1' } })), undefined);
});

test('clickOf: a link to an existing page is `page` and wins over auto, bound tags and a command; a missing page is `none`', async () => {
  const { clickOf } = await engine();
  const link = { page: 'p_l1' };
  assert.equal(clickOf(sym({ click: link }), pages), 'page');
  assert.equal(clickOf(sym({ click: link, bind: bound, cmd: toggle }), pages), 'page');
  assert.equal(clickOf(text({ click: link }), pages), 'page');
  assert.equal(clickOf({ id: 'b', type: 'command', x: 0, y: 0, cmd: toggle, click: link }), 'none'); // no pages given
  // a link to a page that does not exist is not clickable, and does not fall back to the faceplate or the command
  const gone = { page: 'gone' };
  assert.equal(clickOf(sym({ click: gone, bind: bound, cmd: toggle }), pages), 'none');
  assert.equal(clickOf(sym({ click: gone, cmd: toggle }), pages), 'none');
  // PRESERVE: without a link nothing changed, with or without the page list
  assert.equal(clickOf(sym({ bind: bound }), pages), 'faceplate');
  assert.equal(clickOf(sym({ bind: bound })), 'faceplate');
  assert.equal(clickOf(sym({ cmd: toggle }), pages), 'command');
  assert.equal(clickOf(sym({ click: 'none', bind: bound }), pages), 'none');
});

test('editor: "Go to page" is an option, setting it stores { page } through the schema, Auto removes it', async () => {
  const { CLICKS, clicksOf, clickKind, setClick, check } = await bind();
  assert.deepEqual(
    CLICKS.map(([v]) => v),
    ['auto', 'faceplate', 'command', 'page', 'none'],
  );
  assert.deepEqual(
    CLICKS.find(([v]) => v === 'page'),
    ['page', 'Go to page'],
  );
  assert.deepEqual(
    clicksOf(sym()).map(([v]) => v),
    ['auto', 'faceplate', 'command', 'page', 'none'],
  );
  assert.deepEqual(
    clicksOf(text()).map(([v]) => v),
    ['auto', 'page'], // a block has no faceplate and no command of its own
  );
  assert.equal(clickKind(sym()), 'auto');
  assert.equal(clickKind(sym({ click: 'none' })), 'none');
  assert.equal(clickKind(sym({ click: { page: 'p_l1' } })), 'page');
  const it = sym({ bind: bound });
  setClick(it, 'page', 'p_l1');
  assert.deepEqual(it.click, { page: 'p_l1' });
  assert.equal(clickKind(it), 'page');
  setClick(it, 'page', 'p_plant'); // another page keeps it a link
  assert.deepEqual(it.click, { page: 'p_plant' });
  setClick(it, 'auto');
  assert.equal('click' in it, false);
  setClick(it, 'faceplate');
  assert.equal(it.click, 'faceplate');
  assert.equal(
    check(it, (x) => setClick(x, 'page', 'p_l1')),
    '',
  );
  assert.equal(
    check(it, (x) => setClick(x, 'page', '')),
    'item l1: click.page must not be empty',
  ); // refused with the schema's words
  assert.equal(
    check(text(), (x) => setClick(x, 'page', 'p_l1')),
    '',
  );
});

test('editor: the hint says where the click goes, or that the page is gone', async () => {
  const { clickHint } = await bind();
  assert.equal(clickHint(sym({ click: { page: 'p_l1' } }), pages), 'Goes to the page “Line 1”');
  assert.equal(
    clickHint(sym({ click: { page: 'gone' } }), pages),
    'That page does not exist (deleted or not deployed): a click does nothing',
  );
  // PRESERVE: the other hints do not change
  assert.equal(clickHint(sym({ bind: bound }), pages), 'Auto: opens its faceplate (it has bound tags)');
  assert.equal(clickHint(sym({ click: 'none' })), 'None: a click does nothing');
});
