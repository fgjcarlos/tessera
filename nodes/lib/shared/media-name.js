'use strict';
// Generated from ui/src/lib/media-name.js by ui/scripts/build-shared.mjs: do not edit.

// Media library file names (#108, T3). The store only accepts `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.[A-Za-z0-9]{1,5}$`
// (nodes/lib/media.js, NAME_RE: one extension, no dot inside the base), so a dropped file's name is turned into one
// before the upload and a name already taken gets a suffix instead of a 409. Pure: no DOM, no fetch.

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.[A-Za-z0-9]{1,5}$/;
// The types the store accepts (S2); the content decides the real one on the server.
const EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'];
const MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
};
const BASE_MAX = 64; // the store's limit for the part before the extension

/** Everything the store would refuse, folded into one `-`. */
const cleanBase = (raw) =>
  String(raw ?? '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')
    .slice(0, BASE_MAX)
    .replace(/[^A-Za-z0-9]+$/, '');

/**
 * The name to upload `fileName` as, e.g. `My logo.v2.PNG` → `My-logo-v2.png`; '' when the type is not one the
 * store accepts (the caller says why). `mimeType` names the extension of a file without one.
 */
function mediaName(fileName, mimeType = '') {
  const full = String(fileName ?? '');
  const dot = full.lastIndexOf('.');
  const ext = (dot > -1 ? full.slice(dot + 1) : MIME_EXT[mimeType] || '').toLowerCase();
  if (!EXT.includes(ext)) return '';
  return `${cleanBase(dot > -1 ? full.slice(0, dot) : full) || 'image'}.${ext}`;
}

/** `logo.png` → `logo-2.png` … until `taken` (the library's names) does not have it. */
function uniqueName(name, taken = []) {
  const used = new Set(taken);
  if (!used.has(name)) return name;
  const dot = name.lastIndexOf('.');
  const base = name.slice(0, dot);
  const ext = name.slice(dot + 1);
  for (let i = 2; ; i++) {
    const suffix = `-${i}`;
    const candidate = `${base.slice(0, BASE_MAX - suffix.length)}${suffix}.${ext}`;
    if (!used.has(candidate)) return candidate;
  }
}

module.exports = {
  NAME_RE,
  mediaName,
  uniqueName,
};
