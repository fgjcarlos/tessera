// Image, camera and embed widgets: pure helpers shared by the widgets and the tests.

/** The URL with a cache-busting parameter (reloads an image or reconnects a stream). */
export function bust(url, t) {
  if (!url || url.startsWith('data:')) return url;
  const [base, hash = ''] = url.split('#');
  return `${base}${base.includes('?') ? '&' : '?'}_t=${t}${hash ? `#${hash}` : ''}`;
}

/** auto → what the URL looks like: .m3u8 is HLS, video files are video, anything else MJPEG. */
export function cameraKind(src, kind = 'auto') {
  if (kind && kind !== 'auto') return kind;
  const path = String(src || '')
    .split(/[?#]/)[0]
    .toLowerCase();
  if (path.endsWith('.m3u8')) return 'hls';
  if (/\.(mp4|webm|ogv|ogg|mov)$/.test(path)) return 'video';
  return 'mjpeg';
}

/** The iframe sandbox attribute from the embed's toggles. */
export function sandbox(p = {}) {
  return [
    p.allowScripts !== false && 'allow-scripts',
    p.allowForms !== false && 'allow-forms',
    p.allowPopups && 'allow-popups',
    p.allowSameOrigin && 'allow-same-origin',
  ]
    .filter(Boolean)
    .join(' ');
}

/** Wait before the next reconnection attempt: 2, 4, 8, 16, then every 30 s. */
export const backoff = (attempt) => Math.min(30, 2 ** Math.min(attempt + 1, 5)) * 1000;
