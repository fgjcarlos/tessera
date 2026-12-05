// What the synoptic editor's side panes show (#114 U9). Wide: the library on the left and the inspector on the right.
// Below 1280 px the library is an icon rail whose icons open a flyout over the canvas, and the inspector is a drawer that
// opens on demand. Tab (the `hidden` flag) takes every side pane away, the canvas then has the full width.

export const NARROW = '(max-width: 1279.98px)'; // a media query: the viewport is narrower than 1280 px

// the sections of the left pane, as rail icons
export const RAIL = [
  { key: 'symbols', label: 'Symbols', icon: 'shapes' },
  { key: 'tags', label: 'Tags', icon: 'tag' },
  { key: 'layers', label: 'Layers', icon: 'layers' },
];

/** left: 'pane' | 'rail' | 'none'; right: 'pane' | 'drawer' | 'none'. */
export function panes({ narrow, hidden, drawer }) {
  if (hidden) return { left: 'none', right: 'none' };
  return narrow ? { left: 'rail', right: drawer ? 'drawer' : 'none' } : { left: 'pane', right: 'pane' };
}
