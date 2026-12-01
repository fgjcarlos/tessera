// Device preview (#104): which device the builder shows the page in. Builder chunk only.

/**
 * Preview devices: `width` is the frame's content width in px (the page's container width), `landscape`
 * the one when rotated.
 */
export const DEVICES = [
  { id: 'desktop', label: 'Desktop', title: 'Desktop', icon: 'monitor', width: null },
  { id: 'tablet', label: 'Tablet', title: 'Tablet (768 px)', icon: 'tablet', width: 768, landscape: 1024 },
  { id: 'phone', label: 'Phone', title: 'Phone (390 px)', icon: 'smartphone', width: 390, landscape: 844 },
];

export const preview = $state({ device: 'desktop', landscape: false });

/** Width of the frame now (null: no frame, Desktop). */
export function frameWidth() {
  const d = DEVICES.find((x) => x.id === preview.device);
  return d?.width ? (preview.landscape ? d.landscape : d.width) : null;
}

/**
 * The layout the frame shows, by its width (the page's breakpoints: phone < 768, tablet < 1024):
 * a landscape phone shows the tablet layout and a landscape tablet the desktop one. Editing follows
 * this, not the device chosen.
 */
export function shown() {
  const w = frameWidth();
  return w == null || w >= 1024 ? 'desktop' : w >= 768 ? 'tablet' : 'phone';
}
