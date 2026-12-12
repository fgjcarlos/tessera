import { ui } from '../lib/store.svelte.js';

// Widget components, loaded on demand (issue #55): each type is its own chunk,
// so the dashboard downloads only the widgets its pages use. Render them with
// <Widget {w} />, which shows a skeleton until the component is loaded.
const LOADERS = {
  button: () => import('./Button.svelte'),
  switch: () => import('./Switch.svelte'),
  slider: () => import('./Slider.svelte'),
  segmented: () => import('./Segmented.svelte'),
  color: () => import('./Color.svelte'),
  stat: () => import('./Stat.svelte'),
  gauge: () => import('./Gauge.svelte'),
  chart: () => import('./Chart.svelte'),
  text: () => import('./Text.svelte'),
  status: () => import('./Status.svelte'),
  audio: () => import('./Audio.svelte'),
  progress: () => import('./Progress.svelte'),
  dropdown: () => import('./Dropdown.svelte'),
  input: () => import('./Input.svelte'),
  table: () => import('./Table.svelte'),
  form: () => import('./Form.svelte'),
  datetime: () => import('./DateTime.svelte'),
  'file-input': () => import('./FileInput.svelte'),
  image: () => import('./Image.svelte'),
  camera: () => import('./Camera.svelte'),
  embed: () => import('./Embed.svelte'),
  alarms: () => import('./Alarms.svelte'),
  bar: () => import('./Bar.svelte'),
  pie: () => import('./Pie.svelte'),
  'state-timeline': () => import('./StateTimeline.svelte'),
  template: () => import('./Template.svelte'),
  section: () => import('./Section.svelte'),
  synoptic: () => import('./Synoptic.svelte'),
  equipment: () => import('./Equipment.svelte'),
};
// Extension packages' types (#69, ui.ext) all render with Extension.svelte,
// which loads the package's own module.
const loader = (type) => LOADERS[type] ?? (ui.ext[type] ? () => import('./Extension.svelte') : null);

/** type → component, filled in as components load. */
export const components = $state({});
/** type → error message, when a chunk failed to load (e.g. the server was upgraded). */
export const failed = $state({});
const pending = {};

export const known = (type) => !!loader(type);

/** Loads one widget type (once; concurrent calls share the request). */
export function load(type) {
  if (components[type] || !loader(type)) return Promise.resolve(components[type]);
  pending[type] ??= loader(type)().then(
    (m) => {
      delete failed[type];
      return (components[type] = m.default);
    },
    (e) => {
      delete pending[type]; // let a later render retry
      failed[type] = String(e?.message ?? e);
    },
  );
  return pending[type];
}

/** Loads several types in parallel (a page's widgets, or all of them in the builder). */
export const preload = (types) => Promise.all([...new Set(types)].map(load));
export const preloadAll = () => preload([...Object.keys(LOADERS), ...Object.keys(ui.ext)]);
