'use strict';
// Branding (#93), computed on the server so the browser bundle pays nothing (the core is at its size
// budget): a custom accent colour becomes the token ramp for both themes, kept AA (WCAG 4.5:1), and goes
// out as one same-origin stylesheet with the author's CSS hook. Pure: no Node-RED, no I/O.

const crypto = require('crypto');

const PRESETS = ['teal', 'blue', 'violet', 'amber'];
const MAX_CSS = 50000;
const MAX_URL = 2000;

// The surfaces the accent is drawn on, from ui/src/tokens.css (--bg, --surface, --surface-2, --surface-3).
const SURFACES = {
  dark: ['#0a0c0f', '#121519', '#191d22', '#22272e'].map(parse),
  light: ['#f4f5f7', '#ffffff', '#f6f7f9', '#eceef2'].map(parse),
};
const SOFT_ALPHA = { dark: 0.14, light: 0.1 }; // the presets' --accent-soft

function parse(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}
const hex = (rgb) => '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

function lum(rgb) {
  const [r, g, b] = rgb.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function toHsl([r, g, b]) {
  [r, g, b] = [r / 255, g / 255, b / 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function fromHsl([h, s, l]) {
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t) => {
    t = (t + 1) % 1;
    return 255 * (t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p);
  };
  return s === 0 ? [l * 255, l * 255, l * 255] : [f(h + 1 / 3), f(h), f(h - 1 / 3)];
}

/** Accent legible on every surface of the theme, also over its own soft tint. */
function legible(rgb, theme) {
  const a = SOFT_ALPHA[theme];
  return SURFACES[theme].every((bg) => {
    const tint = bg.map((v, i) => v * (1 - a) + rgb[i] * a);
    return contrast(rgb, bg) >= 4.5 && contrast(rgb, tint) >= 4.5;
  });
}

/** The theme's accent: the colour itself when it passes, else the same hue lightened (dark) or darkened (light). */
function fit(rgb, theme) {
  if (legible(rgb, theme)) return rgb;
  const [h, s, l] = toHsl(rgb);
  const step = theme === 'dark' ? 0.01 : -0.01;
  for (let x = l + step; x >= 0 && x <= 1; x += step) {
    const c = fromHsl([h, s, x]).map(Math.round);
    if (legible(c, theme)) return c;
  }
  return theme === 'dark' ? [255, 255, 255] : [0, 0, 0];
}

/** Text on the accent: white or a dark tint of its hue, whichever reads better; pure black if neither reaches AA. */
function textOn(rgb) {
  const [h, s] = toHsl(rgb);
  const dark = fromHsl([h, Math.min(s, 0.5), 0.1]).map(Math.round);
  const best = [[255, 255, 255], dark].sort((x, y) => contrast(y, rgb) - contrast(x, rgb))[0];
  return contrast(best, rgb) >= 4.5 ? best : [0, 0, 0];
}

/** { dark, light }: { accent, fg, soft } for a #rrggbb colour, AA in both themes. */
function accentRamp(color) {
  const out = {};
  for (const theme of ['dark', 'light']) {
    const rgb = fit(parse(color), theme);
    out[theme] = { accent: hex(rgb), fg: hex(textOn(rgb)), soft: `rgb(${rgb.join(' ')} / ${SOFT_ALPHA[theme]})` };
  }
  return out;
}

/** A preset name or a #rrggbb colour (#rgb allowed); anything else is the default, teal. */
function cleanAccent(v) {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (PRESETS.includes(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return '#' + [...s.slice(1)].map((c) => c + c).join('');
  return /^#[0-9a-f]{6}$/.test(s) ? s : 'teal';
}

/** An image URL: relative to the dashboard or http(s). Anything else ('' ) is dropped: no scripts, no data:, no //host. */
function cleanLogo(v) {
  const u = typeof v === 'string' ? v.trim() : '';
  if (!u || u.length > MAX_URL || /[\s\\\u0000-\u001f]/.test(u)) return '';
  if (/^https?:\/\//i.test(u)) return /^https?:\/\/[^/?#]+/i.test(u) && URL.canParse(u) ? u : ''; // https:///x has no host
  return /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(u) ? '' : u;
}

const rule = (theme, t) =>
  `[data-theme='${theme}'][data-accent^='#']{--accent:${t.accent};--accent-fg:${t.fg};--accent-soft:${t.soft};--series-1:${t.accent}}`;

/**
 * What tessera-base's branding fields become: `app` (merged into the `init` app object, only what is set),
 * `sheet` (the stylesheet text, '' when there is none) and `rejected` (the fields that were dropped).
 * `app.brand` is a hash of the sheet ('' when there is none): the browser puts it in the stylesheet URL, so a deploy refreshes it.
 */
function cleanBrand(config) {
  const accent = cleanAccent(config.accent);
  const css = typeof config.css === 'string' ? config.css.trim() : '';
  const rejected = [];
  const app = { accent };
  for (const k of ['logo', 'logoDark']) {
    const u = cleanLogo(config[k]);
    if (u) app[k] = u;
    else if (config[k]) rejected.push(k);
  }
  const shortName = typeof config.shortName === 'string' ? config.shortName.trim().slice(0, 30) : '';
  if (shortName) app.shortName = shortName;
  if (css.length > MAX_CSS) rejected.push('css');

  const hook = css.length > MAX_CSS ? '' : css;
  const ramp = accent.startsWith('#') ? accentRamp(accent) : null;
  const sheet = [ramp && rule('dark', ramp.dark), ramp && rule('light', ramp.light), hook].filter(Boolean).join('\n');
  app.brand = sheet ? crypto.createHash('sha1').update(sheet).digest('hex').slice(0, 8) : ''; // '': no stylesheet
  return { app, sheet, rejected };
}

/** index.html with the stylesheet version in the URL of its brand link (ui/index.html): the first paint is already branded. */
const withBrandVersion = (html, version) => html.replace('href="brand.css"', `href="brand.css?v=${version}"`);

module.exports = { withBrandVersion, accentRamp, cleanAccent, cleanLogo, cleanBrand };
