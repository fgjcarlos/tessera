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
