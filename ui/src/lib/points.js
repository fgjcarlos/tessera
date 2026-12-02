/** Insert a chart point [ts, topic, y] by timestamp, after any equal ones. In order is a plain append; same rule as nodes/charts.js. */
export function insertPoint(pts, p) {
  let i = pts.length;
  while (i && pts[i - 1][0] > p[0]) i--;
  pts.splice(i, 0, p);
}
