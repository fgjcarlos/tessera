/** Insert a chart point [ts, topic, y] by timestamp, after any equal ones. In order is a plain append; same rule as nodes/charts.js. */
export function insertPoint(pts, p) {
  let i = pts.length;
  // shortcut: linear walk-back is O(n) per late point, so a fully reversed backfill is O(n²) in maxPoints (fine at the default 2000), upgrade to binary search or collect the batch and sort once if a very large maxPoints gets reversed history
  while (i && pts[i - 1][0] > p[0]) i--;
  pts.splice(i, 0, p);
}
