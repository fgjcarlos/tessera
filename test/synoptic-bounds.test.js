'use strict';
// S2 (synoptic UX): the viewer frames what is drawn plus a small margin. Pure logic, no DOM.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let frame;
test.before(async () => {
  ({ frame } = await import('../ui/src/lib/synoptic-bounds.js'));
});

const canvas = { w: 1200, h: 700 };
const sym = (o) => ({ id: 's', type: 'symbol', sym: 'core/tank', x: 100, y: 100, w: 200, h: 100, ...o });

test('a symbol: its box plus the margin (16 units at least)', () => {
  assert.deepEqual(frame({ canvas, items: [sym()] }), { x: 84, y: 84, w: 232, h: 132 });
});

test('a rotated symbol: the box of what is drawn, about its center; a flip does not move it', () => {
  assert.deepEqual(frame({ canvas, items: [sym({ rot: 90 })] }), { x: 134, y: 34, w: 132, h: 232 });
  assert.deepEqual(frame({ canvas, items: [sym({ flip: 'hv' })] }), { x: 84, y: 84, w: 232, h: 132 });
  const r = frame({ canvas, items: [sym({ rot: 45 })] });
  const side = (200 + 100) * Math.SQRT1_2; // both sides of the turned box
  assert.ok(Math.abs(r.w - (side + 2 * 16)) < 1e-9 && Math.abs(r.h - (side + 2 * 16)) < 1e-9);
});

test('a pipe: all its points, whatever the route; the margin is 4% of the larger side when that is more', () => {
  const pipe = {
    id: 'p',
    type: 'pipe',
    pts: [
      [0, 0],
      [500, 0],
      [500, 300],
      [1000, 300],
    ],
  };
  assert.deepEqual(frame({ canvas, items: [pipe] }), { x: -40, y: -40, w: 1080, h: 380 });
  const flat = {
    id: 'p',
    type: 'pipe',
    pts: [
      [10, 50],
      [1010, 50],
    ],
  };
  assert.deepEqual(frame({ canvas, items: [flat] }), { x: -30, y: 10, w: 1080, h: 80 }); // no height of its own
});

test('mixed items: the union of symbol, pipe, text, value, command and image', () => {
  const items = [
    sym({ x: 200, y: 200, w: 100, h: 100 }),
    {
      id: 'p',
      type: 'pipe',
      pts: [
        [300, 250],
        [600, 250],
      ],
    },
    { id: 't', type: 'text', x: 600, y: 400, text: 'ten chars!' },
    { id: 'v', type: 'value', x: 50, y: 300 },
    { id: 'c', type: 'command', x: 650, y: 100, label: 'Go' },
    { id: 'i', type: 'image', src: 'media/a.png', x: 400, y: 450, w: 100, h: 100 },
  ];
  const f = frame({ canvas, items });
  for (const [x, y] of [
    [200, 200],
    [600, 250],
    [680, 418], // text 10 chars: at least 8 units each, 18 high
    [50, 300],
    [650, 100],
    [500, 550],
  ]) {
    assert.ok(f.x <= x && f.y <= y && f.x + f.w >= x && f.y + f.h >= y, `(${x}, ${y}) in ${JSON.stringify(f)}`);
  }
  assert.ok(f.w < 1200 && f.h < 700);
});

test('empty diagram, or a floor plan behind it: the whole canvas, as before', () => {
  assert.deepEqual(frame({ canvas, items: [] }), { x: 0, y: 0, w: 1200, h: 700 });
  assert.deepEqual(frame({ canvas: { w: 800, h: 400 } }), { x: 0, y: 0, w: 800, h: 400 });
  assert.deepEqual(frame({}), { x: 0, y: 0, w: 1200, h: 700 });
  assert.deepEqual(frame({ canvas: { ...canvas, bg: 'media/plan.png' }, items: [sym()] }), {
    x: 0,
    y: 0,
    w: 1200,
    h: 700,
  });
});

test('it does not depend on live values: only the stored geometry and text count', () => {
  const a = frame({ canvas, items: [sym({ bind: { level: { tag: 'A' } } })] });
  const b = frame({ canvas, items: [sym()] });
  assert.deepEqual(a, b);
});
