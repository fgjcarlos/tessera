// Page layout templates. Each template is a small CSS grid of named regions;
// widgets pick a region with their `region` property. Pure data + helpers,
// shared by the dashboard, the layout editor and the docs.

/** Region kinds: `grid` regions are 12-column boards, `stack` regions are one column. */
export const REGIONS = {
  main: { label: 'Main', kind: 'grid' },
  band: { label: 'Top band', kind: 'grid' },
  col2: { label: 'Second column', kind: 'grid' },
  side: { label: 'Sidebar', kind: 'stack' },
  left: { label: 'Left column', kind: 'stack' },
  right: { label: 'Right column', kind: 'stack' },
};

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
};

/** App navigation styles (tessera-base `nav`). Same ids as NAV_STYLES in nodes/tessera.js. */
export const NAV_STYLES = [
  { id: 'topbar', label: 'Top bar' },
  { id: 'sidebar', label: 'Sidebar' },
  { id: 'sidebar-topbar', label: 'Sidebar + bar' },
  { id: 'kiosk', label: 'Kiosk' },
];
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
  const widest = t.rows.reduce((a, r) => (r.length > a.length ? r : a), []);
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
