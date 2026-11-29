'use strict';
// Image, camera and embed (#36): URLs are filtered on the server, images sent
// by the flow become data URIs, and the browser helpers pick the right player.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { safeUrl, imageSource } = require('../nodes/media.js').media;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

test('safeUrl: http(s) and relative URLs only', () => {
  for (const ok of [
    'https://cam.local/video.mjpg',
    'http://10.0.0.5:8080/',
    '/grafana/d/x',
    'images/plan.png',
    './a.png',
  ]) {
    assert.equal(safeUrl(ok), ok);
  }
  for (const bad of [
    'javascript:alert(1)',
    'JaVaScRiPt:x',
    'data:text/html,<b>',
    'file:///etc/passwd',
    '//evil.com/x',
    'vbscript:x',
    '',
    null,
    42,
  ]) {
    assert.equal(safeUrl(bad), '', String(bad));
  }
});

test('imageSource: URLs, data URIs, Buffers and base64 become a safe src', () => {
  assert.deepEqual(imageSource('https://x/snap.jpg'), { src: 'https://x/snap.jpg' });
  assert.deepEqual(imageSource(PNG), { src: `data:image/png;base64,${PNG.toString('base64')}` });
  assert.deepEqual(imageSource({ type: 'Buffer', data: [...PNG] }), {
    src: `data:image/png;base64,${PNG.toString('base64')}`,
  });
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60)]);
  assert.equal(imageSource(jpeg.toString('base64')).src.slice(0, 23), 'data:image/jpeg;base64,');
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  assert.match(imageSource(svg).src, /^data:image\/svg\+xml;base64,/);
  assert.match(imageSource(Buffer.from('raw bytes')).error, /not an image/);
  assert.equal(imageSource(Buffer.from('raw bytes'), 'image/x-icon').src.slice(0, 20), 'data:image/x-icon;ba');
  assert.ok(imageSource('data:text/html;base64,PGI+').error, 'only data:image');
  assert.ok(imageSource('javascript:alert(1)').error);
  assert.ok(imageSource(Buffer.alloc(5 * 1024 * 1024 + 1)).error, 'over 5 MB');
  assert.deepEqual(imageSource(null), { src: '' });
});

test('browser helpers: cache busting, stream kind, sandbox, backoff', async () => {
  const { bust, cameraKind, sandbox, backoff } = await import('../ui/src/lib/media.js');
  assert.equal(bust('http://c/v.mjpg', 5), 'http://c/v.mjpg?_t=5');
  assert.equal(bust('http://c/v?a=1#x', 5), 'http://c/v?a=1&_t=5#x');
  assert.equal(bust('data:image/png;base64,AA', 5), 'data:image/png;base64,AA');
  assert.deepEqual(
    ['http://c/live.m3u8?t=1', 'http://c/a.MP4', 'http://c/video', 'http://c/x.m3u8'].map((u, i) =>
      cameraKind(u, i === 3 ? 'mjpeg' : 'auto'),
    ),
    ['hls', 'video', 'mjpeg', 'mjpeg'],
  );
  assert.equal(sandbox({}), 'allow-scripts allow-forms');
  assert.equal(
    sandbox({ allowScripts: false, allowForms: false, allowPopups: true, allowSameOrigin: true }),
    'allow-popups allow-same-origin',
  );
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(backoff), [2000, 4000, 8000, 16000, 30000, 30000]);
});
