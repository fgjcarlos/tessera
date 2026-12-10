'use strict';
// Generated from ui/src/lib/members.js by ui/scripts/build-shared.mjs: do not edit.

// Which widgets a section frames (#106, D3): the placed widgets whose whole rectangle lies inside the section's.
// Its own file because the dashboard's core needs it for phones (device.js) and not the rest of placement.js,
// which the builder loads; the builder and the dashboard share this one rule. Items: { id, col, row, w, h, section? }.

/** Whether item `a` lies wholly inside the rectangle `s`. */
const inside = (a, s) => a.col >= s.col && a.row >= s.row && a.col + a.w <= s.col + s.w && a.row + a.h <= s.row + s.h;

/** The widgets (placed, not sections) whose whole rectangle is inside section `sec`. */
const membersOf = (items, sec) =>
  items.filter((it) => !it.section && it.col != null && it.row != null && inside(it, sec));

module.exports = {
  membersOf,
};
