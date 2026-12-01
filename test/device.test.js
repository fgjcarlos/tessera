'use strict';
// Per-device layout (#105): the phone order of a region's widgets.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let D;
test.before(async () => {
  D = { ...(await import('../ui/src/lib/device.js')), ...(await import('../ui/src/lib/device-edit.js')) };
});

const ids = (items) => items.map((x) => x.id).join();
const rank = (items) => ids([...items].sort((a, b) => D.phoneRanks(items)[a.id] - D.phoneRanks(items)[b.id]));

test('phoneRanks: no phoneOrder → reading order (0, 1, 2…)', () => {
  assert.deepEqual(D.phoneRanks([{ id: 'a' }, { id: 'b' }, { id: 'c' }]), { a: 0, b: 1, c: 2 });
  assert.deepEqual(D.phoneRanks([]), {});
});

test('phoneOrder is the position on phones; unset widgets keep their reading position', () => {
  const abc = (po) => ['a', 'b', 'c', 'd'].map((id, i) => ({ id, phoneOrder: po[i] ?? null }));
  assert.equal(rank(abc([0])), 'a,b,c,d');
  assert.equal(rank(abc([null, null, null, 0])), 'd,a,b,c'); // d to the top
  assert.equal(rank(abc([3])), 'b,c,a,d'); // a goes to position 3: ties with d (unset, index 3), set wins
  assert.equal(rank(abc([2, 1, 0, 3])), 'c,b,a,d'); // all set: sorted by it
});

test('phoneOrder ties: set before unset, then reading order; ranks are always 0..n-1', () => {
  const items = [{ id: 'a' }, { id: 'b', phoneOrder: 0 }, { id: 'c', phoneOrder: 0 }];
  assert.deepEqual(D.phoneRanks(items), { b: 0, c: 1, a: 2 });
  const r = D.phoneRanks([{ id: 'x', phoneOrder: 99 }, { id: 'y' }, { id: 'z', phoneOrder: 5 }]);
  assert.deepEqual(Object.values(r).sort(), [0, 1, 2]);
});

test('cleanHideOn: only phone and tablet, anything else dropped', () => {
  assert.deepEqual(D.cleanHideOn(['tablet', 'desktop', 'phone', 'phone', 3, null]), ['phone', 'tablet']);
  assert.deepEqual(D.cleanHideOn('phone'), []);
  assert.deepEqual(D.cleanHideOn(undefined), []);
});

// ---- editing on the phone preview (#105, T3): ordering and rows are pure, the builder only applies them

const reading = (...ids) => ids.map((id) => ({ id, phoneOrder: null }));

test('movePhone: moving a widget writes the phoneOrder of those whose place changed, nothing else', () => {
  const items = reading('a', 'b', 'c', 'd');
  // c to the top: c 0, a 1, b 2; d keeps its reading position (3) so it stays automatic
  assert.deepEqual(D.movePhone(items, 'c', 0), { a: 1, b: 2, c: 0, d: null });
  // a to the end
  assert.deepEqual(D.movePhone(items, 'a', 3), { a: 3, b: 0, c: 1, d: 2 });
  // the result is the order the author sees: applying it gives the dragged order
  for (const [id, to, want] of [
    ['c', 0, 'c,a,b,d'],
    ['a', 3, 'b,c,d,a'],
    ['b', 2, 'a,c,b,d'],
    ['d', 1, 'a,d,b,c'],
  ]) {
    const out = D.movePhone(items, id, to);
    assert.equal(D.phoneIds(items.map((it) => ({ ...it, phoneOrder: out[it.id] }))).join(), want);
  }
});

test('movePhone: no change (or back to reading order) leaves every widget automatic', () => {
  const items = reading('a', 'b', 'c');
  assert.deepEqual(D.movePhone(items, 'b', 1), { a: null, b: null, c: null });
  const moved = reading('a', 'b', 'c').map((it, i) => ({ ...it, phoneOrder: [1, 2, 0][i] })); // c, a, b
  assert.deepEqual(D.movePhone(moved, 'c', 2), { a: null, b: null, c: null }); // c back to the end: clears them
});

test('movePhone: starts from the order shown now (explicit phoneOrder, ties and automatic widgets)', () => {
  const items = [
    { id: 'a', phoneOrder: null },
    { id: 'b', phoneOrder: 0 },
    { id: 'c', phoneOrder: null },
  ]; // shown: b, a, c
  assert.equal(D.phoneIds(items).join(), 'b,a,c');
  const out = D.movePhone(items, 'c', 0); // c first: c, b, a
  assert.equal(D.phoneIds(items.map((it) => ({ ...it, phoneOrder: out[it.id] }))).join(), 'c,b,a');
  assert.deepEqual(Object.keys(out).sort(), ['a', 'b', 'c']); // only phone order: nothing about col, row, width, height
  assert.ok(Object.values(out).every((v) => v === null || Number.isInteger(v)));
});

test('movePhone: the target is clamped; an unknown id changes nothing', () => {
  const items = reading('a', 'b');
  assert.deepEqual(D.movePhone(items, 'a', 99), { a: 1, b: 0 });
  assert.deepEqual(D.movePhone(items, 'a', -5), { a: null, b: null });
  assert.deepEqual(D.movePhone(items, 'zz', 0), { a: null, b: null });
});

test('phoneRows: whole rows from the drag distance, at least 1, at most 99', () => {
  assert.equal(D.phoneRows(2, 0, 120), 2);
  assert.equal(D.phoneRows(2, 130, 120), 3);
  assert.equal(D.phoneRows(2, 59, 120), 2); // rounds to the nearest row
  assert.equal(D.phoneRows(2, -400, 120), 1);
  assert.equal(D.phoneRows(98, 400, 120), 99);
});

// ---- sections (#106, D8): on phones a section is a header followed by its members, contiguous
// items are in reading order, as PageView builds them: { id, col, row, w, h, section?, phoneOrder }

const at = (id, col, row, w, h, extra = {}) => ({ id, col, row, w, h, phoneOrder: null, ...extra });
const sec = (id, col, row, w, h, extra) => at(id, col, row, w, h, { section: true, ...extra });
// P above the frame, the section Z (cols 0–5, rows 1–3) framing m1 (0,1), m2 (3,1) and m3 (0,2), X beside it, Q below
const page = (z = {}, m = {}) => [
  at('P', 0, 0, 3, 1),
  sec('Z', 0, 1, 6, 3, z),
  at('m1', 0, 1, 3, 1, m.m1),
  at('m2', 3, 1, 3, 1, m.m2),
  at('X', 6, 1, 3, 1),
  at('m3', 0, 2, 6, 1, m.m3),
  at('Q', 0, 4, 3, 1),
];

test('phoneIds: a section is followed by its members, contiguous, even when others lie between them in reading order', () => {
  assert.equal(D.phoneIds(page()).join(), 'P,Z,m1,m2,m3,X,Q');
});

test('phoneIds: members follow phoneOrder then reading order inside the block; the section places the block', () => {
  assert.equal(D.phoneIds(page({}, { m3: { phoneOrder: 0 } })).join(), 'P,Z,m3,m1,m2,X,Q');
  // the section's own phoneOrder moves the whole block (as for a widget: the position among the units)
  assert.equal(D.phoneIds(page({ phoneOrder: 4 })).join(), 'P,X,Q,Z,m1,m2,m3');
  assert.equal(D.phoneIds(page({ phoneOrder: 0 })).join(), 'Z,m1,m2,m3,P,X,Q');
});

test('phoneIds: a member does not leave its block through its own phoneOrder', () => {
  assert.equal(D.phoneIds(page({}, { m1: { phoneOrder: 0 }, m2: { phoneOrder: 99 } })).join(), 'P,Z,m1,m3,m2,X,Q');
});

test('phoneIds: widgets without cells are never members; a section without cells has no block', () => {
  const items = [
    at('a', null, null, 3, 1),
    sec('Z', 0, 0, 6, 2),
    at('m', 0, 0, 3, 1),
    at('b', 0, 0, 3, 1, { col: null }),
  ];
  assert.equal(D.phoneIds(items).join(), 'a,Z,m,b');
  assert.equal(D.phoneIds([sec('Z', null, null, 6, 2), at('m', 0, 0, 3, 1)]).join(), 'Z,m');
});

test('phoneIds: a widget only partly inside a section is not a member', () => {
  const items = [sec('Z', 0, 0, 3, 2), at('in', 0, 0, 3, 1), at('half', 2, 0, 3, 1), at('after', 0, 3, 3, 1)];
  assert.equal(D.phoneIds(items).join(), 'Z,in,half,after');
});

test('phoneIds: the tablet flow (flow = true) keeps reading order inside blocks and ignores phoneOrder', () => {
  const items = page({ phoneOrder: 0 }, { m3: { phoneOrder: 0 } });
  assert.equal(D.phoneIds(items, true).join(), 'P,Z,m1,m2,m3,X,Q');
  assert.deepEqual(D.phoneRanks(page(), true), { P: 0, Z: 1, m1: 2, m2: 3, m3: 4, X: 5, Q: 6 });
});

test('phoneIds: pages without sections order exactly as before', () => {
  const items = [at('a', 0, 0, 3, 1, { phoneOrder: 2 }), at('b', 3, 0, 3, 1), at('c', 0, 1, 3, 1)];
  assert.equal(D.phoneIds(items).join(), 'b,a,c');
});

test('movePhone: dragging a section moves its block and writes only phoneOrder of the units', () => {
  const items = page(); // flat: P,Z,m1,m2,m3,X,Q; units: P,Z,X,Q
  const out = D.movePhone(items, 'Z', 5); // the flat list without the block is P,X,Q: to the end
  assert.deepEqual(Object.keys(out).sort(), ['P', 'Q', 'X', 'Z']);
  const now = (o) => D.phoneIds(items.map((it) => (it.id in o ? { ...it, phoneOrder: o[it.id] } : it))).join();
  assert.equal(now(out), 'P,X,Q,Z,m1,m2,m3');
  assert.equal(now(D.movePhone(items, 'Z', 0)), 'Z,m1,m2,m3,P,X,Q');
});

test('movePhone: a member only reorders inside its block; a drop outside the block clamps to its ends', () => {
  const items = page();
  const now = (o) => D.phoneIds(items.map((it) => (it.id in o ? { ...it, phoneOrder: o[it.id] } : it))).join();
  const out = D.movePhone(items, 'm3', 2); // flat without m3: P,Z,m1,m2,X,Q → after Z: first of its block
  assert.deepEqual(Object.keys(out).sort(), ['m1', 'm2', 'm3']);
  assert.equal(now(out), 'P,Z,m3,m1,m2,X,Q');
  assert.equal(now(D.movePhone(items, 'm1', 99)), 'P,Z,m2,m3,m1,X,Q');
  assert.equal(now(D.movePhone(items, 'm2', 0)), 'P,Z,m2,m1,m3,X,Q');
});

test('movePhone: a widget dropped inside a block lands before or after the block, never between its members', () => {
  const items = page();
  const now = (o) => D.phoneIds(items.map((it) => (it.id in o ? { ...it, phoneOrder: o[it.id] } : it))).join();
  assert.equal(now(D.movePhone(items, 'Q', 2)), 'P,Q,Z,m1,m2,m3,X');
  assert.equal(now(D.movePhone(items, 'Q', 4)), 'P,Z,m1,m2,m3,Q,X');
});

test("the block of a section is the builder's membership: placement.js re-exports members.js (one rule)", async () => {
  const P = await import('../ui/src/lib/placement.js');
  const M = await import('../ui/src/lib/members.js');
  assert.equal(P.membersOf, M.membersOf);
});

// ---- a widget inside two sections belongs to the first one in reading order (hand-edited or imported flows)

test("phoneIds: a widget inside two overlapping or nested sections is in one block only, the first section's", () => {
  const items = [
    sec('Z1', 0, 0, 6, 3),
    sec('Z2', 0, 0, 3, 2), // nested in Z1: it is a unit of its own, never a member
    at('both', 0, 0, 3, 1), // inside Z1 and Z2
    at('only1', 3, 0, 3, 1),
    sec('Z3', 3, 0, 6, 2), // overlaps Z1 and holds only1 too, and 'late'
    at('late', 6, 1, 3, 1),
  ];
  const out = D.phoneIds(items);
  assert.deepEqual([...out].sort(), items.map((it) => it.id).sort(), 'a permutation: nobody twice, nobody lost');
  assert.equal(out.join(), 'Z1,both,only1,Z2,Z3,late');
  assert.deepEqual(Object.values(D.phoneRanks(items)).sort(), [0, 1, 2, 3, 4, 5]);
});

// ---- durable regression tests: pages without sections order as before, blocks stay together

// mulberry32: a small seeded generator, so a failure repeats
const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const reading_ = (items) => [...items].sort((a, b) => a.row - b.row || a.col - b.col || !!b.section - !!a.section);
// random items of one region on the 12-column grid, in reading order
function randomItems(rnd, { sections = 0, n = 8 } = {}) {
  const pick = (k) => Math.floor(rnd() * k);
  const items = [];
  for (let i = 0; i < n; i++) {
    const w = 1 + pick(4);
    const placed = rnd() > 0.15;
    items.push({
      id: `w${i}`,
      col: placed ? pick(13 - w) : null,
      row: placed ? pick(6) : null,
      w,
      h: 1 + pick(2),
      phoneOrder: rnd() > 0.6 ? pick(n + 2) : null,
    });
  }
  for (let i = 0; i < sections; i++) {
    const w = 3 + pick(8);
    items.push({
      id: `s${i}`,
      section: true,
      col: pick(13 - w),
      row: pick(4),
      w,
      h: 2 + pick(3),
      phoneOrder: rnd() > 0.7 ? pick(n) : null,
    });
  }
  // reading order as PageView sorts it: placed ones by place, the rest keep their place in the list
  return reading_(items.filter((it) => it.col != null)).concat(items.filter((it) => it.col == null));
}

// phoneIds as of 38cd28b, before sections
function phoneIdsBefore(items) {
  const key = (it, i) => (Number.isFinite(it.phoneOrder) ? [it.phoneOrder, 0, i] : [i, 1, i]);
  return items
    .map((it, i) => ({ id: it.id, k: key(it, i) }))
    .sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.k[2] - b.k[2])
    .map((x) => x.id);
}

test('phoneIds and phoneRanks: layouts without sections come out exactly as before sections (seeded random)', () => {
  const rnd = seeded(106);
  for (let k = 0; k < 500; k++) {
    const items = randomItems(rnd, { sections: 0, n: 1 + Math.floor(rnd() * 12) });
    const want = phoneIdsBefore(items);
    assert.deepEqual(D.phoneIds(items), want, `layout ${k}`);
    assert.deepEqual(
      D.phoneIds(items, true),
      items.map((it) => it.id),
      'the flow is reading order',
    );
    assert.deepEqual(D.phoneRanks(items), Object.fromEntries(want.map((id, r) => [id, r])));
  }
});

test('phoneIds with sections (seeded random): a permutation, members right after their section, flow in reading order', async () => {
  const { membersOf } = await import('../ui/src/lib/members.js');
  const rnd = seeded(2106);
  for (let k = 0; k < 500; k++) {
    const items = randomItems(rnd, { sections: 1 + Math.floor(rnd() * 3), n: 3 + Math.floor(rnd() * 9) });
    // the first section in reading order claims a widget (sections may overlap in imported flows)
    const claimed = new Set();
    const kids = {};
    for (const s of items.filter((it) => it.section && it.col != null)) {
      kids[s.id] = membersOf(items, s).filter((m) => !claimed.has(m.id));
      kids[s.id].forEach((m) => claimed.add(m.id));
    }
    for (const flow of [false, true]) {
      const out = D.phoneIds(items, flow);
      assert.deepEqual([...out].sort(), items.map((it) => it.id).sort(), `layout ${k}: a permutation`);
      for (const [sid, ms] of Object.entries(kids)) {
        const at0 = out.indexOf(sid);
        const block = out.slice(at0 + 1, at0 + 1 + ms.length);
        assert.deepEqual([...block].sort(), ms.map((m) => m.id).sort(), `layout ${k}: ${sid}'s members follow it`);
        if (flow) {
          const reading = items.filter((it) => ms.some((m) => m.id === it.id)).map((it) => it.id);
          assert.deepEqual(block, reading, `layout ${k}: flow keeps reading order in ${sid}`);
        }
      }
    }
    // movePhone: any widget or section to any place keeps every block together, and writes only phoneOrder
    const id = items[Math.floor(rnd() * items.length)].id;
    const out = D.movePhone(items, id, Math.floor(rnd() * (items.length + 2)) - 1);
    assert.ok(Object.values(out).every((v) => v === null || Number.isInteger(v)));
    const moved = D.phoneIds(items.map((it) => (it.id in out ? { ...it, phoneOrder: out[it.id] } : it)));
    assert.deepEqual([...moved].sort(), items.map((it) => it.id).sort(), `layout ${k}: move keeps a permutation`);
    for (const [sid, ms] of Object.entries(kids)) {
      const at0 = moved.indexOf(sid);
      const block = moved.slice(at0 + 1, at0 + 1 + ms.length);
      assert.deepEqual(
        [...block].sort(),
        ms.map((m) => m.id).sort(),
        `layout ${k}: move of ${id} keeps ${sid}'s block`,
      );
    }
  }
});
