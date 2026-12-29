// The dashboard settings dialog (#166), builder chunk only: its tabs, which tab each field is in, and the changed
// fields and per-tab counts. They come from `changes()` (lib/layout.svelte.js: the draft against the applied
// baseline), the same data as the toolbar's "N changes", never a store of their own.

export const TABS = [
  { id: 'layout', label: 'Layout', icon: 'layout-grid' },
  { id: 'navigation', label: 'Navigation', icon: 'panel-left' },
  { id: 'appearance', label: 'Appearance', icon: 'droplet' },
  { id: 'advanced', label: 'Advanced', icon: 'code' },
];

/** field → tab. A field is one control (or one group of tiles) of the dialog. */
const TAB = {
  pageLayout: 'layout',
  fit: 'layout',
  fullWidth: 'layout',
  replay: 'layout', // of the recorded values (#306)
  startHidden: 'layout',
  grid: 'layout',
  tabletCols: 'layout',
  phoneCols: 'layout',
  nav: 'navigation',
  kioskDefault: 'navigation',
  theme: 'appearance',
  accent: 'appearance',
  title: 'appearance',
  lang: 'appearance', // of the interface (#98)
  shortName: 'appearance',
  logo: 'appearance',
  logoDark: 'appearance',
  font: 'appearance', // the dashboard style (#165)
  fontFamily: 'appearance',
  fontUrl: 'appearance',
  density: 'appearance',
  radius: 'appearance',
  card: 'appearance',
  gap: 'appearance', // between widgets (#385)
  css: 'advanced',
};
export const FIELDS = Object.keys(TAB);
export const tabOf = (field) => TAB[field];

// draft keys → field (the grid preset, the columns and the row height are one field)
const PAGE_KEY = {
  layout: 'pageLayout',
  fit: 'fit',
  fullWidth: 'fullWidth',
  replay: 'replay',
  startHidden: 'startHidden',
};
const APP_KEY = { gridCols: 'grid', rowHeight: 'grid' };

/** The fields that differ from the baseline, for this dashboard (app id) and the page being edited. */
export function settingsChanges(changes, appId, pageId) {
  const out = new Set();
  for (const k of Object.keys(changes.pages?.[pageId] ?? {})) if (PAGE_KEY[k]) out.add(PAGE_KEY[k]);
  for (const k of Object.keys(changes.apps?.[appId] ?? {})) {
    const f = APP_KEY[k] ?? k;
    if (f in TAB) out.add(f);
  }
  return out;
}

/** The id of a field's "changed" cue (ChangedDot), which the control points to with aria-describedby. */
export const changedId = (field) => `changed-${field}`;

/** An aria-describedby value: the given ids plus the field's "changed" cue while it differs from the baseline. */
export function describedBy(changed, field, ...ids) {
  const all = [...ids, changed.has(field) ? changedId(field) : null].filter(Boolean);
  return all.length ? all.join(' ') : undefined;
}

/** { tab id: number of changed fields } */
export function tabCounts(changed) {
  const n = Object.fromEntries(TABS.map((t) => [t.id, 0]));
  for (const f of changed) n[TAB[f]]++;
  return n;
}
