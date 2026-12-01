// Branding in the builder (#93): what the dashboard settings accept and the live accent preview. Builder chunk
// only (the dashboard core must not grow). The rules mirror nodes/lib/brand.js (the runtime) and the editor bridge
// in nodes/tessera.html; test/brand-edit.test.js checks that the three agree.

export const PRESETS = ['teal', 'blue', 'violet', 'amber'];
export const MAX_CSS = 50000;
export const MAX_URL = 2000;
export const MAX_SHORT = 30;
/** The branding keys of tessera-base the builder edits (title and accent are app keys too). */
export const BRAND_KEYS = ['logo', 'logoDark', 'shortName', 'css'];

/** Draft defaults for the branding fields of an app (`ui.app` or the editor's state). */
export const pickBrand = (a) => ({
  logo: a.logo ?? '',
  logoDark: a.logoDark ?? '',
  shortName: a.shortName ?? '',
  css: a.css ?? '',
});

/** A preset name or a #rrggbb colour (#rgb allowed); anything else is the default, teal. */
export function cleanAccent(v) {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (PRESETS.includes(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return '#' + [...s.slice(1)].map((c) => c + c).join('');
  return /^#[0-9a-f]{6}$/.test(s) ? s : 'teal';
}

/** An image URL: relative to the dashboard or http(s); anything else is ''. */
export function cleanLogo(v) {
  const u = typeof v === 'string' ? v.trim() : '';
  if (!u || u.length > MAX_URL || /[\s\\\u0000-\u001f]/.test(u)) return '';
  if (/^https?:\/\//i.test(u)) return /^https?:\/\/[^/?#]+/i.test(u) && URL.canParse(u) ? u : '';
  return /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(u) ? '' : u;
}

const ERRORS = {
  accent: 'Use teal, blue, violet, amber or a colour like #1a73e8.',
  logo: 'Use a path such as /logo.svg or an http(s) address.',
  shortName: `At most ${MAX_SHORT} characters.`,
  css: `At most ${MAX_CSS} characters.`,
  title: 'The title cannot be empty.',
};
ERRORS.logoDark = ERRORS.logo;

/** What a branding field takes from the form: `{ value }` to put in the draft, or `{ error }` to show and drop. */
export function checkBrand(key, raw) {
  if (typeof raw !== 'string' && key in ERRORS) return { error: ERRORS[key] }; // never a field cleared by a wrong type
  const v = raw;
  const t = v.trim();
  let value;
  if (key === 'accent') {
    value = cleanAccent(t);
    if (value === 'teal' && t.toLowerCase() !== 'teal') value = null;
  } else if (key === 'logo' || key === 'logoDark') value = t ? cleanLogo(t) || null : '';
  else if (key === 'shortName') value = t.length > MAX_SHORT ? null : t;
  else if (key === 'css') value = v.length > MAX_CSS ? null : v;
  else if (key === 'title') value = t || null;
  else throw new Error(`not a branding field: ${key}`);
  return value === null ? { error: ERRORS[key] } : { value };
}

// ---- the accent ramp, for the preview (same as accentRamp in nodes/lib/brand.js)
const SURFACES = {
  dark: ['#0a0c0f', '#121519', '#191d22', '#22272e'].map(parse),
  light: ['#f4f5f7', '#ffffff', '#f6f7f9', '#eceef2'].map(parse),
};
const SOFT_ALPHA = { dark: 0.14, light: 0.1 };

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
function legible(rgb, theme) {
  const a = SOFT_ALPHA[theme];
  return SURFACES[theme].every((bg) => {
    const tint = bg.map((v, i) => v * (1 - a) + rgb[i] * a);
    return contrast(rgb, bg) >= 4.5 && contrast(rgb, tint) >= 4.5;
  });
}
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
function textOn(rgb) {
  const [h, s] = toHsl(rgb);
  const dark = fromHsl([h, Math.min(s, 0.5), 0.1]).map(Math.round);
  const best = [[255, 255, 255], dark].sort((x, y) => contrast(y, rgb) - contrast(x, rgb))[0];
  return contrast(best, rgb) >= 4.5 ? best : [0, 0, 0];
}

/** { dark, light }: { accent, fg, soft } for a #rrggbb colour, AA in both themes. */
export function accentRamp(color) {
  const out = {};
  for (const theme of ['dark', 'light']) {
    const rgb = fit(parse(color), theme);
    out[theme] = { accent: hex(rgb), fg: hex(textOn(rgb)), soft: `rgb(${rgb.join(' ')} / ${SOFT_ALPHA[theme]})` };
  }
  return out;
}

/** The stylesheet that previews a draft accent: the rules the runtime serves for it ('' for a preset). */
export function previewCss(accent) {
  const color = cleanAccent(accent); // the node may hold '#abc' or ' #ABC ': the runtime serves the cleaned colour
  if (!color.startsWith('#')) return '';
  const ramp = accentRamp(color);
  return ['dark', 'light']
    .map((th) => {
      const t = ramp[th];
      return `[data-theme='${th}'][data-accent^='#']{--accent:${t.accent};--accent-fg:${t.fg};--accent-soft:${t.soft};--series-1:${t.accent}}`;
    })
    .join('\n');
}
