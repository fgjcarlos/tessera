'use strict';
// Generated from ui/src/lib/rules.js by ui/scripts/build-shared.mjs: do not edit.

// Ids and bounds the dashboard, the runtime and the Node-RED editor all rely on (#149): regions, navigation
// styles, page layouts, devices and the limits of widget geometry in node config. The runtime and the editor use
// generated copies of this file (ui/scripts/build-shared.mjs, test/shared.test.js).

/**
 * Widget type names (#192): a lowercase letter first, then lowercase letters, digits and dashes.
 * `defineWidget` (nodes/lib/hub.js), the editor's template validator and the template library use this one rule;
 * the runtime copies it to nodes/lib/shared/rules.js and the editor inlines it (ui/scripts/build-shared.mjs).
 */
const WIDGET_TYPE = /^[a-z][a-z0-9-]*$/;

/** Regions, in the order the editor lists them: `grid` regions are boards, `stack` regions one column. */
const REGIONS = {
  main: { label: 'Main', kind: 'grid' },
  side: { label: 'Sidebar', kind: 'stack' },
  band: { label: 'Top band', kind: 'grid' },
  left: { label: 'Left column', kind: 'stack' },
  right: { label: 'Right column', kind: 'stack' },
  col2: { label: 'Second column', kind: 'grid' },
};

/** App navigation styles (tessera-base `nav`). Kiosk is a display mode, not a style (#151): see cleanNav. */
const NAV_STYLES = [
  { id: 'topbar', label: 'Top bar' },
  { id: 'sidebar', label: 'Sidebar' },
  { id: 'sidebar-topbar', label: 'Sidebar + bar' },
];

/** Page layout ids: the keys of TEMPLATES in regions.js (test/shared.test.js compares them). One per line: the generated copy keeps the shape. */
// prettier-ignore
const PAGE_LAYOUTS = [
  'grid',
  'sidebar-left',
  'sidebar-right',
  'band',
  'band-sidebar',
  'three-columns',
  'two-columns',
  'screen',
];

// Per-device layout (#105). Devices follow the breakpoints of PageView.svelte:
// phone < 768 px, tablet 768–1023 px, desktop from 1024 px.
const DEVICES = ['phone', 'tablet'];

/** `hideOn` as the runtime sends it: a list of known devices (anything else dropped). */
const cleanHideOn = (v) => (Array.isArray(v) ? DEVICES.filter((d) => v.includes(d)) : []);

// The look of one widget's card (#386): '' (not listed) is the dashboard's. Applied by `[data-card]` and `[data-card-color]`
// in tokens.css. The colours are tokens; the last four are soft tints of them, on which every text keeps its contrast.
const CARDS = ['outlined', 'flat', 'none'];
const CARD_COLORS = ['surface', 'surface-2', 'accent-soft', 'ok', 'warn', 'alarm'];

/** The `card` and `cardColor` props of a node's config: only what is set and known. */
const cardProps = (c) => ({
  ...(CARDS.includes(c?.card) && { card: c.card }),
  ...(CARD_COLORS.includes(c?.cardColor) && { cardColor: c.cardColor }),
});

/** [min, max] of each geometry key in node config (width and col in grid units; the grid has up to 48 columns). */
const LIMITS = {
  width: [1, 48],
  height: [1, 99],
  order: [0, 99],
  col: [0, 47],
  row: [0, 999],
  phoneOrder: [0, 999],
  phoneHeight: [1, 99],
};

const clamp = (n, [min, max]) => Math.max(min, Math.min(max, n));

/** An integer inside `range` from node config, or null when unset (empty) or not a number. */
const cellIn = (v, range) => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? clamp(n, range) : null;
};

/** The languages of the interface (#98): the dashboard's `lang`; empty = each browser's. */
const LANGS = [
  { id: '', label: "Browser's language" },
  { id: 'en', label: 'English' },
  { id: 'es', label: 'Español' },
  { id: 'pt', label: 'Português (Brasil)' },
];
const cleanLang = (v) => (LANGS.some((l) => l.id === v) ? v : '');

const toBool = (v) => v === true || v === 1 || v === 'true' || v === 'on' || v === '1';

/** `nav` and `kioskDefault` from node config. The old `nav: 'kiosk'` (≤0.4) is the top bar, in kiosk by default; so is anything unknown (`'tabs'`, ≤0.1) without the kiosk. */
const cleanNav = (c) => ({
  nav: NAV_STYLES.some((n) => n.id === c.nav) ? c.nav : 'topbar',
  kioskDefault: c.nav === 'kiosk' || toBool(c.kioskDefault),
});

module.exports = {
  WIDGET_TYPE,
  REGIONS,
  NAV_STYLES,
  PAGE_LAYOUTS,
  DEVICES,
  cleanHideOn,
  CARDS,
  CARD_COLORS,
  cardProps,
  LIMITS,
  clamp,
  cellIn,
  LANGS,
  cleanLang,
  toBool,
  cleanNav,
};
