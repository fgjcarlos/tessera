'use strict';
// Media library (#108, T3): the names the builder sends and the shape of the messages it sends through the editor
// bridge. The store (nodes/lib/media.js, NAME_RE) accepts one extension and no dot inside the base, and the editor
// refuses anything else before it makes the admin call, so the browser must turn a dropped file's name into one.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const load = () => import('../ui/src/lib/media-name.js');
const STORE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.[A-Za-z0-9]{1,5}$/;

// One name pattern lives in three places: the client (ui/src/lib/media-name.js), the runtime store
// (nodes/lib/media.js) and the editor bridge block of nodes/tessera.html. They must accept and refuse the same
// names, or a name the dialog offers is refused by the store (#108 R2-MediaNamePatternTripled).
test('the name pattern of the client, the store and the editor bridge agree', async () => {
  const { NAME_RE } = await load();
  const { NAME_RE: storeRe } = require('../nodes/lib/media.js');
  const m = read('nodes/tessera.html').match(/\/\/ media:names\n([\s\S]*?)\/\/ \/media:names/);
  assert.ok(m, 'nodes/tessera.html has a `// media:names` block');
  const { MEDIA_NAME_RE } = new Function(`${m[1]}; return { MEDIA_NAME_RE };`)();

  assert.equal(NAME_RE.source, STORE.source, 'the client pattern');
  assert.equal(
    storeRe.source.replace(/[()]/g, ''),
    STORE.source,
    'the store pattern (its groups make the match readable)',
  );
  assert.equal(MEDIA_NAME_RE.source, STORE.source, 'the editor bridge pattern');

  const names = [
    'logo.png',
    'a.svg',
    'My-logo-v2.png',
    'x.jpeg',
    'A_1-2.webp',
    'a'.repeat(64) + '.png',
    'a'.repeat(65) + '.png',
    'a.b.png',
    'a.png.bak',
    '.hidden',
    '.png',
    '-a.png',
    '_a.png',
    'a b.png',
    'a/b.png',
    'a\\b.png',
    '../x.png',
    'a..png',
    'a.verylong',
    'a.pn',
    'a.PNG',
    'ñ.png',
    '',
  ];
  for (const name of names) {
    const verdict = [NAME_RE.test(name), storeRe.test(name), MEDIA_NAME_RE.test(name)];
    assert.deepEqual(verdict, [verdict[0], verdict[0], verdict[0]], `the three patterns disagree on ${name}`);
  }
});

test('mediaName turns a file name into one the store accepts', async () => {
  const { mediaName } = await load();
  assert.equal(mediaName('My logo.v2.PNG'), 'My-logo-v2.png', 'dots and spaces, extension lowercased');
  assert.equal(mediaName('photo.png'), 'photo.png');
  assert.equal(mediaName('plan-2_west.JPG'), 'plan-2_west.jpg');
  assert.equal(mediaName('.hidden.png'), 'hidden.png', 'no leading dot');
  assert.equal(mediaName('..png'), 'image.png', 'no empty base');
  assert.equal(mediaName('a b/c\\d.png'), 'a-b-c-d.png', 'separators collapse');
  assert.equal(mediaName('', 'image/png'), 'image.png', 'empty name, type from the mime');
  assert.equal(mediaName('', 'image/jpeg'), 'image.jpg');
  assert.equal(mediaName('shot', 'image/webp'), 'shot.webp', 'no extension: the mime type names it');
  assert.equal(mediaName('ñandú.png'), 'and.png', 'nothing outside the whitelist survives');
  for (const bad of ['notes.txt', 'evil.html', 'x.svgz', 'noext', '../../etc/passwd'])
    assert.equal(mediaName(bad), '', `${bad}: not an image type of the store`);
  const long = mediaName(`${'a'.repeat(90)}.png`);
  assert.equal(long, `${'a'.repeat(64)}.png`);
  assert.match(long, STORE);
  for (const name of ['My logo.v2.PNG', 'x.jpeg', '.x.gif', 'ç.png', `${'b'.repeat(80)}.webp`])
    assert.match(mediaName(name), STORE, `${name} → a name the store accepts`);
});

test('uniqueName offers the next free name instead of a 409', async () => {
  const { uniqueName } = await load();
  assert.equal(uniqueName('logo.png', []), 'logo.png');
  assert.equal(uniqueName('logo.png', ['logo.png']), 'logo-2.png');
  assert.equal(uniqueName('logo.png', ['logo.png', 'logo-2.png']), 'logo-3.png');
  assert.equal(uniqueName('logo.png', ['logo-2.png']), 'logo.png', 'only the taken name matters');
  const long = uniqueName(`${'a'.repeat(64)}.png`, [`${'a'.repeat(64)}.png`]);
  assert.match(long, STORE);
  assert.equal(long, `${'a'.repeat(62)}-2.png`);
});

test('the editor bridge checks the same names and only the four media operations', () => {
  const html = read('nodes/tessera.html');
  const m = html.match(/\/\/ media:names\n([\s\S]*?)\/\/ \/media:names/);
  assert.ok(m, 'nodes/tessera.html has a `// media:names` block');
  const { mediaMessageOk, MEDIA_NAME_RE } = new Function(`${m[1]}; return { mediaMessageOk, MEDIA_NAME_RE };`)();
  assert.equal(MEDIA_NAME_RE.source, STORE.source, 'the same pattern as the store and ui/src/lib/media-name.js');

  assert.equal(mediaMessageOk({ op: 'list' }), true);
  assert.equal(mediaMessageOk({ op: 'delete', name: 'logo.png' }), true);
  assert.equal(mediaMessageOk({ op: 'rename', name: 'logo.png', to: 'brand.png' }), true);
  assert.equal(mediaMessageOk({ op: 'upload', name: 'logo.png', body: new ArrayBuffer(8) }), true);

  assert.equal(mediaMessageOk({ op: 'upload', name: 'logo.png' }), false, 'no bytes');
  assert.equal(mediaMessageOk({ op: 'upload', name: 'logo.png', body: new ArrayBuffer(0) }), false, 'empty body');
  assert.equal(mediaMessageOk({ op: 'upload', name: 'logo.png', body: 'not bytes' }), false);
  assert.equal(
    mediaMessageOk({ op: 'upload', name: 'logo.png', body: new ArrayBuffer(64 * 1024 * 1024 + 1) }),
    false,
    'a body over the message cap',
  );
  assert.equal(mediaMessageOk({ op: 'rename', name: 'logo.png', to: 'logo.png' }), false, 'rename to itself');
  // the store keeps the type: a new extension is refused before the call (the dialog keeps the old one)
  assert.equal(mediaMessageOk({ op: 'rename', name: 'logo.png', to: 'brand.gif' }), false, 'a new extension');
  assert.equal(mediaMessageOk({ op: 'rename', name: 'logo.png', to: 'brand' }), false, 'no extension at all');
  assert.equal(mediaMessageOk({ op: 'rename', name: 'logo.png', to: 'brand.PNG' }), true, 'the same extension');
  for (const bad of ['', '../x.png', '/etc/passwd', 'a.b.png', '.png', 'x.png/../y', 'a'.repeat(70) + '.png'])
    assert.equal(mediaMessageOk({ op: 'delete', name: bad }), false, `delete ${bad}`);
  assert.equal(mediaMessageOk({ op: 'rename', name: 'logo.png', to: '../x.png' }), false);
  assert.equal(mediaMessageOk({ op: 'write', name: 'logo.png' }), false, 'an operation nobody asked for');
  assert.equal(mediaMessageOk({ op: 'list', name: 'x.png' }), true, 'list takes no name');

  // the admin call goes through the editor, with its token, under httpAdminRoot
  assert.match(m[1], /Node-RED-API-Version/, 'the editor API version header');
  assert.match(m[1], /auth-tokens/);
  assert.match(html, /type === 'media'/);
  assert.match(html, /source: 'tessera', type: 'media'/);
});

test('media calls need a builder the editor pinned to a dashboard: the window name is not a credential', () => {
  const html = read('nodes/tessera.html');
  const m = html.match(/\/\/ media:names\n([\s\S]*?)\/\/ \/media:names/);
  assert.ok(m, 'nodes/tessera.html has a `// media:names` block');
  const { mediaGateOk } = new Function(`${m[1]}; return { mediaGateOk };`)();
  assert.equal(typeof mediaGateOk, 'function');
  const pinned = new Map();
  const builder = { name: 'tessera-layout' };
  const forged = { name: 'tessera-layout' }; // a same-origin window that only took the name
  assert.equal(mediaGateOk({ op: 'list', appId: 'base' }, builder, pinned), false, 'it never said hello');
  pinned.set(builder, 'base');
  assert.equal(mediaGateOk({ op: 'list', appId: 'base' }, builder, pinned), true);
  assert.equal(mediaGateOk({ op: 'list', appId: 'other' }, builder, pinned), false, 'a builder of another dashboard');
  assert.equal(mediaGateOk({ op: 'list' }, builder, pinned), false, 'no appId');
  assert.equal(mediaGateOk({ op: 'list', appId: '' }, builder, pinned), false, 'empty appId');
  assert.equal(mediaGateOk({ op: 'delete', name: 'logo.png', appId: 'base' }, forged, pinned), false, 'the name alone');
  assert.equal(mediaGateOk(null, builder, pinned), false);
});

// A picked image is stored as `media/<name>`, relative to the dashboard page (S4: the logos of the app config node
// and the image widget share the value). The dashboard is hash-routed and its base ends in `/`, so the browser
// resolves it to /<path>/media/<name>; the editor's `logo` field must accept it and the runtime must keep it.
test('a picked image is a logo the editor accepts and the runtime keeps', async () => {
  const path = require('node:path');
  const { editorDefaults } = await import('../ui/scripts/build-catalog.mjs');
  const defaults = editorDefaults(read('nodes/tessera.html'))['tessera-base'];
  const { cleanBrand } = require('../nodes/lib/brand.js');
  const value = 'media/My-logo-v2.png';

  for (const key of ['logo', 'logoDark']) {
    assert.equal(defaults[key].validate(value), true, `${key} takes the library's value`);
    assert.equal(defaults[key].validate('/logo.svg'), true, 'a path served by Node-RED still works');
    assert.equal(defaults[key].validate('https://example.com/logo.png'), true, 'and a full URL');
    for (const bad of ['javascript:alert(1)', '//evil.example/x.png', '/a b.png', 'data:image/png;base64,AA'])
      assert.equal(defaults[key].validate(bad), false, `${key} refuses ${bad}`);
    assert.equal(cleanBrand({ [key]: value }).app[key], value, `the runtime keeps ${key}`);
  }

  // how it resolves: the document the dashboard is served as (hash-routed, the path ending in `/`)
  assert.equal(new URL(value, 'http://h/tessera/#/media-library').pathname, '/tessera/media/My-logo-v2.png');
  assert.equal(new URL(value, 'http://h/tessera/?edit=1#/overview').pathname, '/tessera/media/My-logo-v2.png');
});
