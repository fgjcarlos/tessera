'use strict';
// #461: a page with a list of instances is one page each, with its own copy of every widget. The protocol does not know.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { create, input, sleep, close, start, client, stop } = require('./helpers/per-page-hub');
const { cleanInstances, instanceId, MAX_INSTANCES, fullTag, shortTag } = require('../nodes/lib/shared/instances');
const { configFor } = require('../nodes/lib/instances');
const doctor = require('../nodes/lib/doctor');

let hub, port, S;
const nodes = [];
const make = (type, config) => (nodes.push(create(type, config)), nodes.at(-1));
const TANKS = [
  { id: 'tank-1', name: 'Tank 1', prefix: 'RAS1/T101' },
  { id: 'tank-2', name: 'Tank 2', prefix: 'RAS1/T102' },
];
const of = (node, i) => hub.widgets.get(`${node.id}~${i}`);

before(async () => {
  ({ hub, port, S } = await start({ hash: '#/' }));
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
  assert.equal(fullTag('~/Oxygen', 'A/1'), 'A/1/Oxygen');
  assert.equal(fullTag('~/', 'A/1'), 'A/1', 'the prefix alone, for an equipment card');
  assert.equal(fullTag('~/Oxygen', ''), 'Oxygen');
  assert.equal(fullTag('Plant/Air', 'A/1'), 'Plant/Air');
  for (const name of ['~/Oxygen', '~/', '~/pump/Run']) assert.equal(shortTag(fullTag(name, 'A/1'), 'A/1'), name);
  assert.equal(shortTag('A/10/Oxygen', 'A/1'), 'A/10/Oxygen', 'another machine whose name starts the same');
  assert.equal(shortTag('Oxygen', ''), 'Oxygen', 'without a prefix nothing is under it');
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

test('the builder asks for another instance with the `page` message: its values and props, then its updates only', async () => {
  const stat = make('tessera-stat', { page: 'tank', tag: '~/Pick' });
  const chart = make('tessera-chart', { page: 'tank', tags: ['~/Pick'] });
  const button = make('tessera-button', { page: 'tank', payload: 'go', payloadType: 'str' });
  hub.setTag('RAS1/T101/Pick', 1);
  hub.setTag('RAS1/T102/Pick', 2);
  await input(stat, { ui: { label: 'Two' }, instance: 'tank-2' });
  await sleep(20);
  const b = await client(port);
  const other = await client(port); // a second builder keeps its own
  b.inbox.length = other.inbox.length = 0;
  const ask = async (path) => {
    b.send(JSON.stringify({ t: 'page', path }));
    await sleep(40);
  };
  await ask('tank/tank-2');
  const reply = b.inbox.find((m) => m.t === 'page');
  assert.equal(reply.page, 'tank');
  assert.equal(reply.states[stat.id].value, 2);
  assert.equal(reply.props[stat.id].label, 'Two');
  assert.deepEqual(reply.props[chart.id].tags, ['RAS1/T102/Pick']);
  assert.ok(!Object.keys(reply.states).some((id) => id.includes('~')));
  b.inbox.length = 0;
  hub.setTag('RAS1/T101/Pick', 10);
  hub.setTag('RAS1/T102/Pick', 20);
  await sleep(40);
  const values = (c) => c.inbox.filter((m) => m.t === 'sample' && m.id === stat.id).map((m) => m.value);
  assert.deepEqual(values(b), [20]);
  assert.deepEqual(values(other), [10]);
  b.send(JSON.stringify({ t: 'event', id: button.id, event: 'click' }));
  await sleep(40);
  assert.equal(button.sent[0].instance, 'tank-2');
  // what is not the address of an instance is ignored
  b.inbox.length = 0;
  for (const path of ['tank', 'home', 'tank/tank-9', '', 5]) await ask(path);
  assert.deepEqual(
    b.inbox.filter((m) => m.t === 'page'),
    [],
  );
  // a deploy keeps the choice of each builder, until the instance is gone
  b.inbox.length = other.inbox.length = 0;
  hub.scheduleInit();
  await sleep(320);
  const shown = (c) => c.inbox.find((m) => m.t === 'init').widgets.find((w) => w.id === stat.id).state.value;
  assert.deepEqual([shown(b), shown(other)], [20, 10]);
  assert.equal(hub.pickedBy({ picked: new Map([['tank', 'tank-9']]) }, 'tank'), 'tank-1');
});

test('the builder cannot ask for a page its user may not see', async () => {
  make('tessera-page', { id: 'hidden', title: 'H', path: 'hidden', order: 7, roles: 'admin', instances: TANKS });
  const b = await client(port);
  b.inbox.length = 0;
  b.send(JSON.stringify({ t: 'page', path: 'hidden/tank-2' }));
  await sleep(40);
  assert.ok(!b.inbox.some((m) => m.t === 'page'));
});

test('the store takes the reply for the builder without losing the charts of the other pages', async () => {
  S.dispatch({
    t: 'init',
    app: {},
    pages: [
      { id: 'home', path: 'home', order: 0 },
      { id: 'tank', path: 'tank', order: 1 },
    ],
    widgets: [
      { id: 'far', type: 'chart', page: 'home', props: {}, state: { points: [[1, 'a', 1]] } },
      { id: 'near', type: 'chart', page: 'tank', props: { tags: ['A'] }, state: { points: [[1, 'a', 1]] } },
      { id: 'val', type: 'stat', page: 'tank', props: { label: 'One', disabled: true }, state: { value: 1 } },
    ],
  });
  const points = (id) => {
    let p;
    S.subscribe(id, (x) => (p = x))();
    return p;
  };
  S.dispatch({
    t: 'page',
    page: 'tank',
    states: { near: { points: [[5, 'b', 5]] }, val: { value: 2 } },
    props: { near: { tags: ['B'] }, val: { label: 'Two' } },
  });
  assert.deepEqual(points('near'), [[5, 'b', 5]]);
  assert.deepEqual(points('far'), [[1, 'a', 1]]);
  assert.deepEqual([S.ui.widgets.val.state.value, S.ui.widgets.val.props], [2, { label: 'Two' }]);
  assert.deepEqual(S.ui.widgets.near.props.tags, ['B']);
});

test('the synoptic editor finds a value by either name of a tag', async () => {
  const { bothNames } = await import('../ui/src/builder/synoptic/live.js');
  const map = { 'A/1/Level': 5, 'B/Air': 6 };
  assert.deepEqual(bothNames(map, 'A/1'), { ...map, '~/Level': 5 });
  assert.deepEqual(bothNames({ '~/Level': 7 }, 'A/1'), { '~/Level': 7, 'A/1/Level': 7 });
  assert.equal(bothNames(map, undefined), map);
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

test('an alarm list and an audio with `~/` are of the machine of each page', async () => {
  const over = (name) => ({ tag: name, when: '>', limit: 1, priority: 1 });
  const rules = make('tessera-alarm-rules', { rules: [over('RAS1/T101/Alarm'), over('RAS1/T102/Alarm')] });
  const list = make('tessera-alarms', { page: 'tank', source: rules.id, prefix: '~/' });
  const audio = make('tessera-audio', { page: 'tank', source: rules.id, prefix: '~/' });
  const all = make('tessera-alarms', { page: 'home', source: rules.id });
  hub.setTag('RAS1/T101/Alarm', 5);
  hub.setTag('RAS1/T102/Alarm', 5);
  const active = (w) => w.state.active.map((a) => [a.id, a.ack]);
  assert.deepEqual(active(of(list, 'tank-1')), [['RAS1/T101/Alarm:>1', false]]);
  // from the page of tank 2, by a real browser
  const ws = await client(port, { page: 'tank/tank-2' });
  const init = ws.inbox[0].widgets.find((w) => w.id === `${list.id}~tank-2`);
  assert.deepEqual(
    init.state.active.map((a) => a.id),
    ['RAS1/T102/Alarm:>1'],
  );
  ws.send(JSON.stringify({ t: 'event', id: `${list.id}~tank-2`, event: 'ack', value: '*' }));
  await sleep(40);
  assert.deepEqual(active(of(list, 'tank-1')), [['RAS1/T101/Alarm:>1', false]]);
  assert.deepEqual(active(of(list, 'tank-2')), [['RAS1/T102/Alarm:>1', true]]);
  assert.deepEqual([of(audio, 'tank-1').state.alarm, of(audio, 'tank-2').state.alarm], ['critical', null]);
  assert.equal(hub.widgets.get(all.id).state.active.length, 2);
  // the node has one status for all its machines: the one without rules is not hidden by the others
  assert.deepEqual(list.lastStatus, {});
  const half = make('tessera-alarm-rules', { rules: [over('RAS1/T102/Alarm')] });
  const some = make('tessera-alarms', { page: 'tank', source: half.id, prefix: '~/' });
  hub.setTag('RAS1/T102/Alarm', 6);
  assert.match(some.lastStatus.text, /under "RAS1\/T101"/);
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
