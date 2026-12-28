'use strict';
// #461: a page with a list of instances is one page each, with its own copy of every widget. The protocol does not know.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { create, input, sleep, close, start, client, stop } = require('./helpers/per-page-hub');
const { cleanInstances, instanceId, MAX_INSTANCES } = require('../nodes/lib/shared/instances');
const { configFor, full } = require('../nodes/lib/instances');
const doctor = require('../nodes/lib/doctor');

let hub, port;
const nodes = [];
const make = (type, config) => (nodes.push(create(type, config)), nodes.at(-1));
const TANKS = [
  { id: 'tank-1', name: 'Tank 1', prefix: 'RAS1/T101' },
  { id: 'tank-2', name: 'Tank 2', prefix: 'RAS1/T102' },
];
const of = (node, i) => hub.widgets.get(`${node.id}~${i}`);

before(async () => {
  ({ hub, port } = await start({ hash: '#/' }));
  hub.coalesceMs = 5;
  make('tessera-page', { id: 'home', title: 'Home', path: 'home', order: 0 });
  make('tessera-page', { id: 'tank', title: 'Tanks', path: 'tank', order: 1, instances: TANKS });
});
after(() => {
  for (const n of nodes) close(n);
  stop();
});

test('cleanInstances: ids from the names, prefixes without a last slash, and a reason for each row left out', () => {
  assert.equal(instanceId('  Depósito nº 1 '), 'deposito-n-1');
  const r = cleanInstances([
    { name: 'Tank 1', prefix: 'RAS1/T101/' },
    { id: 'tank-1', name: 'Another' },
    { id: 'Not valid', name: 'x' },
    null,
    { id: 't9' },
  ]);
  assert.deepEqual(r.instances, [
    { id: 'tank-1', name: 'Tank 1', prefix: 'RAS1/T101' },
    { id: 't9', name: 't9', prefix: '' },
  ]);
  assert.deepEqual(r.dropped, ['row 2 repeats the id tank-1', 'row 3 has no valid id', 'row 4 has no valid id']);
  const many = cleanInstances(Array.from({ length: MAX_INSTANCES + 1 }, (_, i) => ({ name: `m ${i}` })));
  assert.equal(many.instances.length, MAX_INSTANCES);
  assert.equal(many.dropped.length, 1);
  for (const bad of [undefined, null, '', 'x', {}, 3])
    assert.deepEqual(cleanInstances(bad), { instances: [], dropped: [] });
});

test('`~/` is completed in everything that names a tag, and nowhere else', () => {
  assert.equal(full('~/Oxygen', 'A/1'), 'A/1/Oxygen');
  assert.equal(full('~/', 'A/1'), 'A/1', 'the prefix alone, for an equipment card');
  assert.equal(full('~/Oxygen', ''), 'Oxygen');
  assert.equal(full('Plant/Air', 'A/1'), 'Plant/Air');
  const config = {
    id: 'w',
    label: '~/ is not a tag here',
    tag: '~/a',
    topic: '~/b',
    prefix: '~/pump',
    tags: { Level: '~/c', Air: 'Plant/Air' },
    diagram: { v: 1, items: [{ id: 'x', label: '~/d', bind: { fill: { tag: '~/d' } }, cmd: { tag: '~/e' } }] },
  };
  const before = structuredClone(config);
  const c = configFor(config, TANKS[0]);
  assert.deepEqual(config, before, 'the config of the node is not touched');
  assert.equal(c.id, 'w~tank-1');
  assert.equal(c.label, '~/ is not a tag here');
  assert.deepEqual([c.tag, c.topic, c.prefix], ['RAS1/T101/a', 'RAS1/T101/b', 'RAS1/T101/pump']);
  assert.deepEqual(c.tags, { Level: 'RAS1/T101/c', Air: 'Plant/Air' });
  assert.equal(c.diagram.items[0].label, '~/d');
  assert.equal(c.diagram.items[0].bind.fill.tag, 'RAS1/T101/d');
  assert.equal(c.diagram.items[0].cmd.tag, 'RAS1/T101/e');
  assert.deepEqual(configFor({ id: 'w', tags: ['~/a', 'b'] }, TANKS[1]).tags, ['RAS1/T102/a', 'b']);
});

test('a browser gets one page per instance, with an address of its own, and only the state of the one it shows', async () => {
  const stat = make('tessera-stat', { page: 'tank', tag: '~/Oxygen' });
  hub.setTag('RAS1/T101/Oxygen', 7.1);
  hub.setTag('RAS1/T102/Oxygen', 8.2);
  await sleep(20);
  const a = await client(port, { page: 'tank/tank-2' });
  const init = a.inbox[0];
  assert.deepEqual(
    init.pages.map((p) => [p.id, p.path, p.title, p.instance]),
    [
      ['home', 'home', 'Home', undefined],
      ['tank~tank-1', 'tank/tank-1', 'Tank 1', 'tank-1'],
      ['tank~tank-2', 'tank/tank-2', 'Tank 2', 'tank-2'],
    ],
  );
  assert.equal(init.page, 'tank~tank-2');
  const mine = init.widgets.filter((w) => w.id.startsWith(stat.id));
  assert.deepEqual(
    mine.map((w) => [w.id, w.page, w.state?.value]),
    [
      [`${stat.id}~tank-1`, 'tank~tank-1', undefined],
      [`${stat.id}~tank-2`, 'tank~tank-2', 8.2],
    ],
  );
  // live values: those of its instance only
  a.inbox.length = 0;
  hub.setTag('RAS1/T101/Oxygen', 1);
  hub.setTag('RAS1/T102/Oxygen', 2);
  await sleep(40);
  assert.deepEqual(
    a.inbox.filter((m) => m.t === 'sample').map((m) => [m.id, m.value]),
    [[`${stat.id}~tank-2`, 2]],
  );
  // the address of the page before it had instances, on a tablet that was left there
  const old = await client(port, { page: 'tank' });
  assert.equal(old.inbox[0].page, 'tank~tank-1');
});

test('msg.instance picks an instance; without it, all of them; an unknown one is an error and changes nothing', async () => {
  const text = make('tessera-text', { page: 'tank' });
  await input(text, { payload: 'both' });
  assert.deepEqual([of(text, 'tank-1').state, of(text, 'tank-2').state].map(JSON.stringify), [
    JSON.stringify(of(text, 'tank-1').state),
    JSON.stringify(of(text, 'tank-1').state),
  ]);
  const before = JSON.stringify(of(text, 'tank-1').state);
  await input(text, { payload: 'one', instance: 'tank-2' });
  assert.equal(JSON.stringify(of(text, 'tank-1').state), before);
  assert.notEqual(JSON.stringify(of(text, 'tank-2').state), before);
  await assert.rejects(
    input(text, { payload: 'x', instance: 'tank-9' }),
    /no instance "tank-9" \(it has tank-1, tank-2\)/,
  );
  await assert.rejects(input(text, { payload: 'x', instance: '' }), /no instance ""/, 'a blank is not everybody');
  assert.equal(JSON.stringify(of(text, 'tank-1').state), before);
  // msg.ui too
  await input(text, { ui: { label: 'Mine' }, instance: 'tank-1' });
  assert.equal(of(text, 'tank-1').def.props.label, 'Mine');
  assert.notEqual(of(text, 'tank-2').def.props.label, 'Mine');
});

test('a payload sent to every instance is not shared: changing one table leaves the others', async () => {
  const table = make('tessera-table', { page: 'tank', mode: 'update', rowKey: 'id' });
  await input(table, { payload: [] });
  await input(table, { payload: [{ id: 'a', n: 1 }] });
  await input(table, { payload: { id: 'a', n: 2 }, instance: 'tank-1' });
  assert.equal(of(table, 'tank-1').state.rows[0].n, 2);
  assert.equal(of(table, 'tank-2').state.rows[0].n, 1);
  assert.notEqual(of(table, 'tank-1').state.rows, of(table, 'tank-2').state.rows);
  // an error in every instance is one error for the flow, and none of them changes
  await assert.rejects(input(table, { payload: { n: 5 } }), /no "id"/);
  assert.equal(of(table, 'tank-2').state.rows[0].n, 1);
});

test('an output says its instance and has the full topic, so an answer goes back to it', async () => {
  const button = make('tessera-button', { page: 'tank', topic: '~/Start', payload: 'go', payloadType: 'str' });
  const ws = await client(port, { page: 'tank/tank-2' });
  ws.send(JSON.stringify({ t: 'event', id: `${button.id}~tank-2`, event: 'click' }));
  await sleep(40);
  assert.equal(button.sent.length, 1);
  const { payload, topic, instance, _client } = button.sent[0];
  assert.deepEqual([payload, topic, instance], ['go', 'RAS1/T102/Start', 'tank-2']);
  assert.equal(_client.id, ws.clientId);
});

test('passthru: a message for every instance leaves the node once; one from a tag says its instance', async () => {
  const sw = make('tessera-switch', { page: 'tank', passthru: true, tag: '~/Run' });
  await input(sw, { payload: true });
  assert.equal(sw.sent.length, 1);
  assert.equal(sw.sent[0].instance, undefined);
  await input(sw, { payload: false, instance: 'tank-2' });
  assert.deepEqual(
    sw.sent.slice(1).map((m) => m.instance),
    ['tank-2'],
  );
  sw.sent.length = 0;
  hub.setTag('RAS1/T101/Run', true);
  assert.deepEqual(
    sw.sent.map((m) => [m.payload, m.instance]),
    [[true, 'tank-1']],
  );
});

test('the builder (a socket without `page`) gets the page once, with the ids of its nodes and the first instance', async () => {
  const stat = make('tessera-stat', { page: 'tank', tag: '~/Flow' });
  const button = make('tessera-button', { page: 'tank', payload: 'go', payloadType: 'str' });
  hub.setTag('RAS1/T101/Flow', 11);
  hub.setTag('RAS1/T102/Flow', 22);
  await sleep(20);
  const b = await client(port);
  const init = b.inbox[0];
  assert.deepEqual(
    init.pages.map((p) => [p.id, p.path, p.title]),
    [
      ['home', 'home', 'Home'],
      ['tank', 'tank', 'Tanks'],
    ],
  );
  assert.deepEqual(init.pages[1].instances, TANKS);
  assert.equal(init.pages[0].instances, undefined);
  assert.ok(!init.widgets.some((w) => w.id.includes('~') || w.page.includes('~')));
  assert.equal(init.widgets.filter((w) => w.id === stat.id).length, 1);
  assert.equal(init.widgets.find((w) => w.id === stat.id).state.value, 11);
  b.inbox.length = 0;
  hub.setTag('RAS1/T101/Flow', 12);
  hub.setTag('RAS1/T102/Flow', 23);
  await input(stat, { ui: { label: 'New' } });
  await sleep(40);
  const about = b.inbox.filter((m) => m.id);
  assert.deepEqual([...new Set(about.map((m) => m.id))], [stat.id]);
  assert.deepEqual(
    about.filter((m) => m.t === 'sample').map((m) => m.value),
    [12],
  );
  assert.equal(about.filter((m) => m.t === 'props').length, 1);
  b.send(JSON.stringify({ t: 'event', id: button.id, event: 'click' }));
  await sleep(40);
  assert.equal(button.sent[0].instance, 'tank-1');
});

test('the roles of the page are those of every instance', async () => {
  make('tessera-page', { id: 'secret', title: 'S', path: 'secret', order: 5, roles: 'admin', instances: TANKS });
  const w = make('tessera-text', { page: 'secret' });
  for (const opts of [{ page: 'secret/tank-1' }, undefined]) {
    const c = await client(port, opts);
    assert.ok(!JSON.stringify(c.inbox[0]).includes('secret'));
    assert.ok(!JSON.stringify(c.inbox[0]).includes(w.id));
  }
});

test('the state is kept per instance, a new name keeps it, and that of an instance taken out goes', async () => {
  const data = {};
  const store = {
    get: (k) => data[k],
    set: (k, v, cb) => (v === undefined ? delete data[k] : (data[k] = v), cb?.()),
    keys: () => Object.keys(data),
  };
  make('tessera-page', { id: 'kept', title: 'K', path: 'kept', order: 6, instances: TANKS });
  const cfg = { id: 'keeper', page: 'kept', store };
  let text = create('tessera-text', cfg);
  await input(text, { payload: 'one', instance: 'tank-1' });
  await input(text, { payload: 'two', instance: 'tank-2' });
  const was = [of(text, 'tank-1').state, of(text, 'tank-2').state];
  let closed = 0;
  text.emit('close', false, () => closed++);
  assert.equal(closed, 1, 'done is called once, after every write');
  assert.deepEqual(Object.keys(data).sort(), ['state~tank-1', 'state~tank-2']);
  assert.equal(of(text, 'tank-1'), undefined);
  hub.dropPage('kept');
  make('tessera-page', { id: 'kept', path: 'kept', order: 6, instances: [{ ...TANKS[1], name: 'Renamed' }] });
  text = make('tessera-text', cfg);
  assert.deepEqual(of(text, 'tank-2').state, was[1]);
  assert.equal(of(text, 'tank-1'), undefined);
  assert.deepEqual(Object.keys(data), ['state~tank-2']);
});

test('closing the page and its widgets leaves nothing in the hub', () => {
  const bound = hub.tagBindings.size;
  const page = create('tessera-page', { id: 'gone', path: 'gone', order: 9, instances: TANKS });
  const w = create('tessera-stat', { page: 'gone', tag: '~/Gone' });
  assert.equal(hub.tagBindings.size, bound + 2);
  close(w);
  close(page);
  assert.equal(hub.tagBindings.size, bound);
  for (const map of [hub.pages, hub.pageBases, hub.widgets, hub.instanced])
    assert.ok(![...map.keys()].some((k) => k.startsWith('gone') || k.startsWith(w.id)));
});

test('the doctor names the nodes the editor has, and says once what the instances share', () => {
  const w = make('tessera-stat', { page: 'tank', tag: 'Plant/Never' });
  const found = doctor.findings(hub).filter((f) => f.tag === 'Plant/Never');
  assert.deepEqual(
    found.map((f) => [f.widget, f.page]),
    [[w.id, 'tank']],
  );
});

test('a page without instances is what it was', async () => {
  const text = make('tessera-text', { page: 'home', topic: '~/raw' });
  assert.equal(hub.widgets.get(text.id).config.topic, '~/raw');
  await input(text, { payload: 'x', instance: 'whatever' });
  assert.ok(JSON.stringify(hub.widgets.get(text.id).state).includes('x'), 'msg.instance is the flow’s own business');
  assert.deepEqual(
    Object.keys(hub.pages.get('home')).filter((k) => ['instance', 'of', 'instances'].includes(k)),
    [],
  );
});

test('a link of a diagram goes to the same instance of the other page, else to the first', async () => {
  const { linkOf, pageFor } = await import('../ui/src/lib/synoptic.js');
  const pages = [...hub.pages.values()];
  const it = { click: { page: 'tank' } };
  assert.equal(linkOf(it, pages, 'tank-2').path, 'tank/tank-2');
  assert.equal(linkOf(it, pages).path, 'tank/tank-1');
  assert.equal(pageFor('tank', pages, 'other').path, 'tank/tank-1');
  assert.equal(pageFor('tank/tank-2', pages, 'tank-1').path, 'tank/tank-2');
  assert.equal(pageFor('home', pages, 'tank-1').path, 'home');
  assert.equal(pageFor('nowhere', pages), undefined);
});
