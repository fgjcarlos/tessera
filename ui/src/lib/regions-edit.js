// The part of the page layouts only the builder needs (regions.js is in every dashboard).
import { REGIONS, template } from './regions.js';

/** Snap steps: px for stack regions, % of the page for the two-column split. */
export const STEPS = {
  px: [240, 280, 320, 340, 400, 480, 560],
  split: [25, 33, 40, 50, 60, 67, 75],
};

export const snap = (value, steps) => steps.reduce((a, b) => (Math.abs(b - value) < Math.abs(a - value) ? b : a));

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
