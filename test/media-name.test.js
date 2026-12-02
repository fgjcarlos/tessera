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
