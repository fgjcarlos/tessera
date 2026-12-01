// Device preview (#104): which device the builder shows the page in. Builder chunk only.

/** Preview devices: `width` is the frame's content width in px (the page's container width). */
export const DEVICES = [
  { id: 'desktop', label: 'Desktop', title: 'Desktop', icon: 'monitor', width: null },
  { id: 'tablet', label: 'Tablet', title: 'Tablet (768 px)', icon: 'tablet', width: 768 },
  { id: 'phone', label: 'Phone', title: 'Phone (390 px)', icon: 'smartphone', width: 390 },
];

export const preview = $state({ device: 'desktop' });
