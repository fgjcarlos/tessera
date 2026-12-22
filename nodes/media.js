'use strict';
// Node set `tessera-media`: image, camera, embed.
// See nodes/lib/hub.js for the shared hub and widget factory.

const tessera = require('./lib/hub');

const MAX_IMAGE = 5 * 1024 * 1024; // bytes of an image sent as Buffer/base64 (it is stored and replayed)

/** http(s) or relative URLs only: never javascript:, data:, file:… (empty string when refused). */
function safeUrl(u) {
  if (typeof u !== 'string') return '';
  const s = u.trim();
  if (!s) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^https?:\/\//i.test(s)) return '';
  if (/^\/\//.test(s)) return ''; // protocol-relative: ambiguous on plant networks
  return s;
}

/** Image type from the first bytes. */
function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length > 2 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 3 && buf.toString('ascii', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.length > 11 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP')
    return 'image/webp';
  if (buf.length > 1 && buf[0] === 0x42 && buf[1] === 0x4d) return 'image/bmp';
  const head = buf.toString('utf8', 0, Math.min(buf.length, 256)).trimStart();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  return null;
}

/**
 * msg.payload of an image → { src } or { error }.
 * A URL, a data:image URI, a Buffer, or a base64 string (its type is sniffed).
 * msg.mimetype names the type when sniffing can't.
 */
function imageSource(payload, mimetype) {
  if (payload === null || payload === undefined || payload === '') return { src: '' };
  let buf = null;
  if (Buffer.isBuffer(payload)) buf = payload;
  else if (payload && payload.type === 'Buffer' && Array.isArray(payload.data)) buf = Buffer.from(payload.data);
  else if (typeof payload === 'string') {
    const s = payload.trim();
    if (/^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=\s]+$/i.test(s)) {
      return s.length * 0.75 > MAX_IMAGE ? { error: 'image over 5 MB' } : { src: s.replace(/\s+/g, '') };
    }
    if (s.length > 64 && /^[A-Za-z0-9+/=\s]+$/.test(s)) buf = Buffer.from(s, 'base64');
    else {
      const url = safeUrl(s);
      return url ? { src: url } : { error: 'only http(s) or relative URLs, data:image URIs, Buffers or base64' };
    }
  } else return { error: 'payload must be a URL, a Buffer or base64' };
  if (buf.length > MAX_IMAGE) return { error: 'image over 5 MB' };
  const type = typeof mimetype === 'string' && /^image\/[\w.+-]+$/.test(mimetype) ? mimetype : sniff(buf);
  if (!type) return { error: 'not an image (PNG, JPEG, GIF, WebP, BMP or SVG), or set msg.mimetype' };
  return { src: `data:${type};base64,${buf.toString('base64')}` };
}

module.exports = function (RED) {
  const { defineWidget, num, pick } = tessera(RED);
  const FITS = ['contain', 'cover'];

  // Image: a URL (optionally reloaded every N s) or an image sent by the flow.
  defineWidget('tessera-image', {
    props: (c) => ({
      label: c.label || '',
      icon: c.uiIcon || '',
      fit: pick(c.fit, FITS, 'contain'),
      refresh: Math.max(0, num(c.refresh, 0)),
      alt: c.alt || '',
    }),
    initial: (c) => ({ src: safeUrl(c.src) }),
    input(msg, w) {
      const r = imageSource(msg.payload, msg.mimetype);
      if (r.error) return w.node.warn(`tessera image: ${r.error}`);
      w.setState({ src: r.src }, msg);
    },
  });

  // Camera: MJPEG (an <img>), HLS (.m3u8) or a video file/stream, reconnecting on errors.
  defineWidget('tessera-camera', {
    props: (c) => ({
      label: c.label || '',
      icon: c.uiIcon || '',
      kind: pick(c.kind, ['auto', 'mjpeg', 'hls', 'video'], 'auto'),
      fit: pick(c.fit, FITS, 'contain'),
      showPower: c.showPower !== false,
    }),
    initial: (c) => ({ src: safeUrl(c.src) }),
    restore: (s) => ({ src: safeUrl(s.src) }), // #230
    input(msg, w) {
      const v = msg.payload;
      if (v !== null && v !== '' && !safeUrl(v))
        return w.node.warn('tessera camera: payload must be an http(s) or relative URL');
      w.setState({ src: v ? safeUrl(v) : '' }, msg);
    },
  });

  // Embed: another page in a sandboxed iframe.
  defineWidget('tessera-embed', {
    props: (c) => ({
      label: c.label || '',
      icon: c.uiIcon || '',
      allowScripts: c.allowScripts !== false,
      allowForms: c.allowForms !== false,
      allowPopups: c.allowPopups === true,
      allowSameOrigin: c.allowSameOrigin === true,
    }),
    initial: (c) => ({ src: safeUrl(c.src) }),
    restore: (s) => ({ src: safeUrl(s.src) }), // #230
    input(msg, w) {
      const v = msg.payload;
      if (v !== null && v !== '' && !safeUrl(v))
        return w.node.warn('tessera embed: payload must be an http(s) or relative URL');
      w.setState({ src: v ? safeUrl(v) : '' }, msg);
    },
  });
};

// For tests.
module.exports.media = { safeUrl, imageSource };
