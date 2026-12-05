// Page layout templates. Each template is a small CSS grid of named regions;
// widgets pick a region with their `region` property. Pure data + helpers,
// shared by the dashboard, the layout editor and the docs. The ids of regions, navigation styles and layouts
// live in rules.js, which the runtime and the Node-RED editor use too.

import { REGIONS, NAV_STYLES } from './rules.js';

export { REGIONS, NAV_STYLES };

/** rows: desktop grid-template-areas. stack: phone order (single column). */
export const TEMPLATES = {
  grid: { label: 'Grid', rows: [['main']], stack: ['main'] },
  'sidebar-left': { label: 'Sidebar left', rows: [['side', 'main']], stack: ['side', 'main'] },
  'sidebar-right': { label: 'Sidebar right', rows: [['main', 'side']], stack: ['main', 'side'] },
  band: { label: 'Top band', rows: [['band'], ['main']], stack: ['band', 'main'] },
  'band-sidebar': {
    label: 'Band + sidebar',
    rows: [
      ['band', 'band'],
      ['main', 'side'],
    ],
    stack: ['band', 'main', 'side'],
  },
  'three-columns': { label: 'Three columns', rows: [['left', 'main', 'right']], stack: ['left', 'main', 'right'] },
  'two-columns': { label: 'Two columns', rows: [['main', 'col2']], stack: ['main', 'col2'] },
  // Process screen: the first widget of `main` fills the area under the header (PageView.svelte), the rest stack below it
  screen: { label: 'Process screen', rows: [['main']], stack: ['main'] },
};

/** The process screen: its `main` region is laid out as one column, not as a grid (no cells, no widths). */
export const isScreen = (templateId) => templateId === 'screen';

export const THEMES = ['dark', 'light', 'system'];
export const ACCENTS = ['teal', 'blue', 'violet', 'amber'];

/** Snap steps: px for stack regions, % of the page for the two-column split. */
export const STEPS = {
  px: [240, 280, 320, 340, 400, 480, 560],
  split: [25, 33, 40, 50, 60, 67, 75],
};
export const DEFAULTS = { side: 340, left: 300, right: 300, split: 50 };

export const snap = (value, steps) => steps.reduce((a, b) => (Math.abs(b - value) < Math.abs(a - value) ? b : a));

export function template(id) {
  return TEMPLATES[id] ?? TEMPLATES.grid;
}

/** Regions present in a template, in phone order. */
export function regionsOf(id) {
  return template(id).stack;
}

/** Region size: px width for stack regions, split % for two columns (stored on the `main` region). */
export function sizeOf(regions, id, templateId) {
  if (templateId === 'two-columns' && id === 'main') return regions?.main?.size ?? DEFAULTS.split;
  return regions?.[id]?.size ?? DEFAULTS[id];
}

/** CSS variables for the page grid: areas and columns (desktop) and areas (phone). */
export function gridStyle(templateId, regions) {
  const t = template(templateId);
  const quote = (row) => `"${row.join(' ')}"`;
  // The row with the most distinct regions: a band row repeats its area (`band band`) and must not win.
  const count = (r) => new Set(r).size;
  const widest = t.rows.reduce((a, r) => (count(r) > count(a) ? r : a), []);
  const cols = widest.map((id) => {
    if (templateId === 'two-columns') {
      const split = sizeOf(regions, 'main', templateId);
      return `minmax(0, ${id === 'main' ? split : 100 - split}fr)`;
    }
    return REGIONS[id].kind === 'stack' ? `${sizeOf(regions, id, templateId)}px` : 'minmax(0, 1fr)';
  });
  return {
    areas: t.rows.map(quote).join(' '),
    cols: cols.join(' '),
    areasSm: t.stack.map((id) => `"${id}"`).join(' '),
  };
}

/** Region a widget renders in on this template (unknown regions fall back to main). */
export function regionFor(widgetRegion, templateId) {
  return regionsOf(templateId).includes(widgetRegion) ? widgetRegion : 'main';
}

/** Schematic of a template for thumbnails: one rect per region in a 48×32 box. */
export function thumbRects(id) {
  const rows = template(id).rows;
  const W = 48;
  const H = 32;
  const g = 3;
  const widths = (row) => {
    if (id === 'two-columns') return [0.5, 0.5];
    const units = row.map((r) => (REGIONS[r].kind === 'stack' ? 1 : 2.6));
    const sum = units.reduce((a, b) => a + b, 0);
    return units.map((u) => u / sum);
  };
  const rects = [];
  const rowH = rows.map((r) => (r.every((x) => x === 'band') ? 0.28 : 1));
  const totalH = rowH.reduce((a, b) => a + b, 0);
  let y = 0;
  rows.forEach((row, ri) => {
    const h = (H - g * (rows.length - 1)) * (rowH[ri] / totalH);
    const uniq = row.filter((r, i) => row.indexOf(r) === i);
    const ws = uniq.length === row.length ? widths(row) : [1];
    let x = 0;
    uniq.forEach((r, ci) => {
      const w = (W - g * (uniq.length - 1)) * ws[ci];
      rects.push({ x, y, w, h, main: r === 'main' || r === 'col2' });
      x += w + g;
    });
    y += h + g;
  });
  return rects;
}
