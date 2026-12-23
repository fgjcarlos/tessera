// Branding in the builder (#93): what the dashboard settings accept and the live accent preview. Builder chunk
// only (the dashboard core must not grow). The rules mirror nodes/lib/brand.js (the runtime) and the editor bridge
// in nodes/tessera.html; test/brand-edit.test.js checks that the three agree.

import { cleanGap } from './grid.js';
import { seriesCss } from './series.js';
import { t } from './i18n.js';

export const PRESETS = ['teal', 'blue', 'violet', 'amber'];
export const MAX_CSS = 50000;
export const MAX_URL = 2000;
export const MAX_SHORT = 30;
/** The branding keys of tessera-base the builder edits (title and accent are app keys too). */
export const BRAND_KEYS = ['logo', 'logoDark', 'shortName', 'css'];
/** The style keys (#165) of tessera-base the builder edits: '' is the default look (nothing is served for it). */
export const DESIGN_KEYS = ['font', 'fontFamily', 'fontUrl', 'density', 'radius', 'card'];

/** Draft defaults for the branding fields of an app (`ui.app` or the editor's state). */
export const pickBrand = (a) => ({
  logo: a.logo ?? '',
  logoDark: a.logoDark ?? '',
  shortName: a.shortName ?? '',
  css: a.css ?? '',
});

/** Draft defaults for the style fields (#165) of an app. */
export const pickDesign = (a) => Object.fromEntries(DESIGN_KEYS.map((k) => [k, typeof a[k] === 'string' ? a[k] : '']));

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

// Dashboard style (#165): the table and the rules below mirror nodes/lib/brand.js (test/design-edit.test.js).
export const STYLE = {
  base: "'Inter Variable', ui-sans-serif, system-ui, sans-serif",
  fonts: {
    humanist: "Seravek, 'Gill Sans Nova', Ubuntu, Calibri, 'DejaVu Sans', source-sans-pro, sans-serif",
    geometric: "Avenir, Montserrat, Corbel, 'URW Gothic', source-sans-pro, sans-serif",
    serif: "Charter, 'Bitstream Charter', 'Sitka Text', Cambria, serif",
    mono: "ui-monospace, 'Cascadia Code', 'Source Code Pro', Menlo, Consolas, 'DejaVu Sans Mono', monospace",
  },
  density: { compact: { '--pad-k': '.625', '--gap-k': '.67', '--ctl-k': '.82' } },
  radius: { none: '0', small: '.45', large: '1.55' },
  // The tile's three tokens (#385; .tile reads them in ui/src/tokens.css). '' = Outlined: --surface, a 1px --line border
  // and --shadow, which emit nothing. `none` for the border, not a transparent 1px one: .tile.eq tints border-color. An
  // empty shadow, not `none`: .tile.eq lists the token after its status stripe, and `none` in a list drops it all.
  card: {
    flat: { '--tile-bg': 'var(--surface)', '--tile-border': 'none', '--tile-shadow': '0 0 #0000' },
    none: { '--tile-bg': 'transparent', '--tile-border': 'none', '--tile-shadow': '0 0 #0000' },
  },
};
/** The font chips of the dialog: [draft value, label]. */
export const FONT_CHIPS = [
  ['', 'System'],
  ['humanist', 'Humanist'],
  ['geometric', 'Geometric'],
  ['serif', 'Serif'],
  ['mono', 'Monospace'],
  ['custom', 'Custom (woff2)'],
];
const RADIUS_LABELS = { none: 'No corners', small: 'Small corners', large: 'Large corners' };
const CARD_LABELS = { flat: 'Flat cards', none: 'No cards' }; // '' = Outlined
// the gap between widgets (#385) is a grid key (grid.js), not a stylesheet rule: the sample's factor and the caption only
const GAP_CELL = { '': '1', tight: '.5', none: '0' };
const GAP_LABELS = { '': 'Normal gap', tight: 'Tight gap', none: 'No gap' };

/** A same-origin .woff2 path, '' for anything else (it goes into a stylesheet: an allow-list). */
export function cleanFontUrl(v) {
  const u = typeof v === 'string' ? v.trim() : '';
  return u.length <= MAX_URL && !u.startsWith('//') && /^[A-Za-z0-9._~/%+@-]*[A-Za-z0-9_~%+@-]\.woff2$/i.test(u)
    ? u
    : '';
}
/** The custom font's family name: 1-60 letters, digits, spaces, - and _; '' otherwise. */
export function cleanFontFamily(v) {
  const f = typeof v === 'string' ? v.trim() : '';
  return /^[A-Za-z0-9 _-]{1,60}$/.test(f) ? f : '';
}

/** The style rules a tessera-base config becomes: { css: [rule…], rejected: [key…] }, the same as the runtime's. */
export function cleanStyle(config) {
  const css = [];
  const rejected = [];
  const pick = (key, table) => {
    const v = config[key];
    if (v === undefined || v === null || v === '') return undefined;
    if (typeof v === 'string' && Object.hasOwn(table, v)) return table[v];
    rejected.push(key);
  };
  if (config.font === 'custom') {
    const family = cleanFontFamily(config.fontFamily);
    const url = cleanFontUrl(config.fontUrl);
    if (!family) rejected.push('fontFamily');
    if (!url) rejected.push('fontUrl');
    if (family && url)
      css.push(
        `@font-face{font-family:"${family}";src:url("${url}") format("woff2");font-display:swap}`,
        `:root{--font-sans:"${family}", ${STYLE.base}}`,
      );
  } else {
    const stack = pick('font', STYLE.fonts);
    if (stack) css.push(`:root{--font-sans:${stack}}`);
  }
  const density = pick('density', STYLE.density);
  if (density)
    css.push(
      `:root{${Object.entries(density)
        .map(([k, v]) => `${k}:${v}`)
        .join(';')}}`,
    );
  const radius = pick('radius', STYLE.radius);
  if (radius) css.push(`:root{--radius-k:${radius}}`);
  const card = pick('card', STYLE.card);
  if (card)
    css.push(
      `:root{${Object.entries(card)
        .map(([k, v]) => `${k}:${v}`)
        .join(';')}}`,
    );
  return { css, rejected };
}

/** The dashboard's own wrappers in App.svelte (the builder's panels are outside them). */
export const CANVAS = '.chrome-side,.chrome-top';
const GROUPS = { font: ['font', 'fontFamily', 'fontUrl'], density: ['density'], radius: ['radius'], card: ['card'] };
const RESET = {
  font: `${CANVAS}{font-family:var(--font-sans);--font-sans:${STYLE.base}}`,
  density: ':root{--pad-k:1;--gap-k:1;--ctl-k:1}',
  radius: ':root{--radius-k:1}',
  card: ':root{--tile-bg:var(--surface);--tile-border:1px solid var(--line);--tile-shadow:var(--shadow)}',
};

/**
 * The stylesheet that previews a draft style on the canvas: the rules the runtime serves, in a style element after
 * the dashboard's own sheet. The font is scoped to the dashboard wrappers (the builder's panels keep theirs: they
 * inherit it from <html>); density and radius are `:root` tokens that only the dashboard reads. A group that is the
 * default and was not changed adds nothing (the deployed sheet, author CSS included, stays); one that went back to
 * the default overrides what the baseline had.
 */
export function previewStyle(d, baseline) {
  const out = [];
  const rules = (c, keys) => cleanStyle(Object.fromEntries(keys.map((k) => [k, c?.[k]]))).css;
  for (const [group, keys] of Object.entries(GROUPS)) {
    const css = rules(d, keys);
    if (css.length)
      out.push(
        ...css.map((r) =>
          r.replace(/^:root\{--font-sans:(.*)\}$/, `${CANVAS}{font-family:var(--font-sans);--font-sans:$1}`),
        ),
      );
    else if (rules(baseline, keys).length) out.push(RESET[group]); // back to the default: what was deployed is overridden
  }
  return out.join('\n');
}

/** The font stack of a draft as the runtime serves it (the default one when it would be rejected). */
export function fontStack(d) {
  const fonts = cleanStyle({ font: d?.font, fontFamily: d?.fontFamily, fontUrl: d?.fontUrl }).css;
  return fonts.at(-1)?.match(/^:root\{--font-sans:(.*)\}$/)?.[1] ?? STYLE.base;
}
/** The size factors and tile look a draft's density, radius and card give (the sample's own variables). */
export function factors(d) {
  const dens =
    typeof d?.density === 'string' && Object.hasOwn(STYLE.density, d.density) ? STYLE.density[d.density] : {};
  const radius = typeof d?.radius === 'string' && Object.hasOwn(STYLE.radius, d.radius) ? STYLE.radius[d.radius] : '1';
  const card = typeof d?.card === 'string' && Object.hasOwn(STYLE.card, d.card) ? d.card : '';
  return {
    radius,
    pad: dens['--pad-k'] ?? '1',
    gap: dens['--gap-k'] ?? '1',
    ctl: dens['--ctl-k'] ?? '1',
    cell: GAP_CELL[cleanGap(d?.gap)],
    // the sample's own tile (--surface-2 on the panel's --surface): Flat has no border, None no fill either
    bg: card === 'none' ? 'transparent' : 'var(--surface-2)',
    border: card ? 'none' : '1px solid var(--line)',
  };
}
/** One line for the sample: "Serif · Compact · Large corners · Flat cards · Tight gap". */
export function styleCaption(d) {
  const chip = FONT_CHIPS.find(([v]) => v === d?.font);
  const font =
    d?.font === 'custom'
      ? fontStack(d) === STYLE.base
        ? t('Custom (not applied)')
        : t('Custom ({name})', { name: cleanFontFamily(d.fontFamily) })
      : t((chip && chip[1]) || 'System');
  const radius =
    typeof d?.radius === 'string' && Object.hasOwn(STYLE.radius, d.radius) ? RADIUS_LABELS[d.radius] : 'Normal corners';
  const card =
    typeof d?.card === 'string' && Object.hasOwn(STYLE.card, d.card) ? CARD_LABELS[d.card] : 'Outlined cards';
  return [
    font,
    t(factors(d).pad === '1' ? 'Normal' : 'Compact'),
    t(radius),
    t(card),
    t(GAP_LABELS[cleanGap(d?.gap)]),
  ].join(' · ');
}

const ERRORS = {
  accent: 'Use teal, blue, violet, amber or a colour like #1a73e8.',
  logo: 'Use a path such as /logo.svg or an http(s) address.',
  shortName: ['At most {n} characters.', { n: MAX_SHORT }],
  css: ['At most {n} characters.', { n: MAX_CSS }],
  title: 'The title cannot be empty.',
  fontUrl: 'Use a path that starts with /, such as /fonts/plant.woff2 served by Node-RED',
  fontFamily: 'Use 1 to 60 letters, digits, spaces, - or _',
  font: 'Pick one of the fonts.',
  density: 'Pick Compact or Normal.',
  radius: 'Pick None, Small, Normal or Large.',
  card: 'Pick Outlined, Flat or None.',
};
ERRORS.logoDark = ERRORS.logo;
const errorOf = (key) => t(...[ERRORS[key]].flat());

/** What a branding field takes from the form: `{ value }` to put in the draft, or `{ error }` to show and drop. */
export function checkBrand(key, raw) {
  if (typeof raw !== 'string' && key in ERRORS) return { error: errorOf(key) }; // never a field cleared by a wrong type
  const v = raw;
  const s = v.trim();
  let value;
  if (key === 'accent') {
    value = cleanAccent(s);
    if (value === 'teal' && s.toLowerCase() !== 'teal') value = null;
  } else if (key === 'logo' || key === 'logoDark') value = s ? cleanLogo(s) || null : '';
  else if (key === 'shortName') value = s.length > MAX_SHORT ? null : s;
  else if (key === 'css') value = v.length > MAX_CSS ? null : v;
  else if (key === 'title') value = s || null;
  else if (key === 'fontUrl') value = s ? cleanFontUrl(s) || null : '';
  else if (key === 'fontFamily') value = s ? cleanFontFamily(s) || null : '';
  else if (key === 'font') value = v === '' || v === 'custom' || Object.hasOwn(STYLE.fonts, v) ? v : null;
  else if (key === 'density') value = v === '' || Object.hasOwn(STYLE.density, v) ? v : null;
  else if (key === 'radius') value = v === '' || Object.hasOwn(STYLE.radius, v) ? v : null;
  else if (key === 'card') value = v === '' || Object.hasOwn(STYLE.card, v) ? v : null;
  else throw new Error(`not a branding field: ${key}`);
  return value === null ? { error: errorOf(key) } : { value };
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
  const f = (x) => {
    x = (x + 1) % 1;
    return 255 * (x < 1 / 6 ? p + (q - p) * 6 * x : x < 1 / 2 ? q : x < 2 / 3 ? p + (q - p) * (2 / 3 - x) * 6 : p);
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
      return `[data-theme='${th}'][data-accent^='#']{--accent:${t.accent};--accent-fg:${t.fg};--accent-soft:${t.soft};${seriesCss(t.accent, th)}}`;
    })
    .join('\n');
}
