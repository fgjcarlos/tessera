// Synoptic viewer framing (S2): the box the viewer shows is what is drawn plus a small margin, not the whole canvas.
// Pure (no DOM, no Svelte) and from the stored geometry only, so it is stable while values change. The viewer imports it,
// so keep it small and free of the builder.

const MARGIN = 16; // units; also 4% of the larger side when that is more

// Item boxes before rotation. Text sizes are estimates (the editor's, with a wider value: its live text is not known here).
function itemBox(it) {
  if (it.type === 'pipe') {
    const xs = it.pts.map((p) => p[0]);
    const ys = it.pts.map((p) => p[1]);
    const [x, y] = [Math.min(...xs), Math.min(...ys)];
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }
  if (it.type === 'text') return { x: it.x, y: it.y, w: Math.max(12, (it.text?.length ?? 0) * 8), h: 18 };
  if (it.type === 'value') return { x: it.x, y: it.y, w: 90, h: 24 };
  if (it.type === 'command') return { x: it.x, y: it.y, w: Math.max(60, (it.label?.length ?? 0) * 8 + 24), h: 28 };
  return { x: it.x, y: it.y, w: it.w, h: it.h }; // symbol, image
}

/** `{ x, y, w, h }` in canvas units for the viewer's viewBox. An empty diagram, or one with a picture behind it, is the canvas. */
export function frame(d) {
  const [cw, ch] = [d?.canvas?.w || 1200, d?.canvas?.h || 700];
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  if (!d?.canvas?.bg)
    for (const it of d?.items ?? []) {
      const b = itemBox(it);
      if (![b.x, b.y, b.w, b.h].every(Number.isFinite)) continue;
      const a = ((it.rot || 0) * Math.PI) / 180;
      const [c, s] = [Math.abs(Math.cos(a)), Math.abs(Math.sin(a))];
      const [w, h] = [b.w * c + b.h * s, b.w * s + b.h * c];
      const [cx, cy] = [b.x + b.w / 2, b.y + b.h / 2];
      [x0, y0, x1, y1] = [
        Math.min(x0, cx - w / 2),
        Math.min(y0, cy - h / 2),
        Math.max(x1, cx + w / 2),
        Math.max(y1, cy + h / 2),
      ];
    }
  if (x0 === Infinity) return { x: 0, y: 0, w: cw, h: ch };
  const m = Math.max(MARGIN, 0.04 * Math.max(x1 - x0, y1 - y0));
  return { x: x0 - m, y: y0 - m, w: x1 - x0 + 2 * m, h: y1 - y0 + 2 * m };
}
