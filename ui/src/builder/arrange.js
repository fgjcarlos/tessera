// Align, distribute and match size (#102) as data: the toolbar bar and the context menu list the same actions.
// Entry: [icon, title, run(ids), needs 3+ widgets]; groups are separated.
import { alignTo, distributeTo, matchTo } from '../lib/layout.svelte.js';

export const ARRANGE = [
  [
    ['align-start-vertical', 'Align left edges', (ids) => alignTo(ids, 'left')],
    ['align-center-vertical', 'Center horizontally', (ids) => alignTo(ids, 'hcenter')],
    ['align-end-vertical', 'Align right edges', (ids) => alignTo(ids, 'right')],
  ],
  [
    ['align-start-horizontal', 'Align top edges', (ids) => alignTo(ids, 'top')],
    ['align-center-horizontal', 'Center vertically', (ids) => alignTo(ids, 'vcenter')],
    ['align-end-horizontal', 'Align bottom edges', (ids) => alignTo(ids, 'bottom')],
  ],
  [
    ['align-horizontal-space-between', 'Distribute horizontally', (ids) => distributeTo(ids, 'x'), true],
    ['align-vertical-space-between', 'Distribute vertically', (ids) => distributeTo(ids, 'y'), true],
  ],
  [
    ['move-horizontal', 'Match width to the first selected', (ids) => matchTo(ids, 'width')],
    ['move-vertical', 'Match height to the first selected', (ids) => matchTo(ids, 'height')],
    ['scaling', 'Match width and height to the first selected', (ids) => matchTo(ids, 'both')],
  ],
];
