// Device preview (#104, #136): which device the builder (and the dashboard's ?preview, #150) shows the page in, and its size.

/**
 * Preview devices: `width` × `height` is the frame's content box in px (portrait; the page's container
 * size). `quick` ones are the buttons of the toolbar, the others are in its list (`kind`: its group; the size is in the width × height fields). Desktop has no frame.
 */
export const DEVICES = [
  { id: 'desktop', label: 'Desktop', title: 'Desktop', icon: 'monitor', width: null, quick: true },
  { id: 'tablet', label: 'Tablet', title: 'Tablet (768 px)', icon: 'tablet', width: 768, height: 1024, quick: true },
  { id: 'phone', label: 'Phone', title: 'Phone (390 px)', icon: 'smartphone', width: 390, height: 844, quick: true },
  { id: 'iphone-se', label: 'iPhone SE', kind: 'phone', width: 375, height: 667 },
  { id: 'iphone-15', label: 'iPhone 15', kind: 'phone', width: 393, height: 852 },
  { id: 'pixel-8', label: 'Pixel 8', kind: 'phone', width: 412, height: 915 },
  { id: 'galaxy-s24', label: 'Galaxy S24', kind: 'phone', width: 360, height: 780 },
  { id: 'ipad-mini', label: 'iPad mini', kind: 'tablet', width: 744, height: 1133 },
  { id: 'ipad-air', label: 'iPad Air', kind: 'tablet', width: 820, height: 1180 },
  { id: 'galaxy-tab-s9', label: 'Galaxy Tab S9', kind: 'tablet', width: 800, height: 1280 },
];

export const MIN = 240;
export const MAX = 3840;
const KEY = 'tessera.preview';
const clamp = (n) => Math.min(MAX, Math.max(MIN, Math.round(n)));
const size = (n) => Number.isFinite(n) && n >= MIN && n <= MAX;

// The choice is remembered in this browser: a device id or 'custom' (then width and height are its own).
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    const known = s?.device === 'custom' || DEVICES.some((d) => d.id === s?.device && d.width);
    if (known && size(s.width) && size(s.height)) return { device: s.device, width: s.width, height: s.height };
  } catch {
    /* no storage or not JSON: Desktop */
  }
  return { device: 'desktop', width: null, height: null };
}

export const preview = $state(load());

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ device: preview.device, width: preview.width, height: preview.height }));
  } catch {
    /* private mode: not remembered */
  }
}

/** Pick a device: its portrait size. */
export function setDevice(id) {
  const d = DEVICES.find((x) => x.id === id);
  if (!d) return;
  Object.assign(preview, { device: d.id, width: d.width ?? null, height: d.height ?? null });
  save();
}

/** A size of its own (typed, dragged or rotated): the device becomes 'custom'. Values are clamped. */
export function setSize(width = preview.width, height = preview.height) {
  if (preview.device === 'desktop') return;
  Object.assign(preview, { device: 'custom', width: clamp(width), height: clamp(height) });
  save();
}

/** Rotate: width and height swap (a device keeps its identity). */
export function rotate() {
  if (preview.device === 'desktop') return;
  [preview.width, preview.height] = [preview.height, preview.width];
  save();
}

/** True when the frame is wider than tall. */
export const landscape = () => preview.device !== 'desktop' && preview.width > preview.height;

/** Width of the frame now (null: no frame, Desktop). */
export const frameWidth = () => (preview.device === 'desktop' ? null : preview.width);

/**
 * The layout the frame shows, by its width (the page's breakpoints: phone < 768, tablet < 1024):
 * a landscape phone shows the tablet layout and a landscape tablet the desktop one. Editing follows
 * this, not the device chosen.
 */
export function shown() {
  const w = frameWidth();
  return w == null || w >= 1024 ? 'desktop' : w >= 768 ? 'tablet' : 'phone';
}
