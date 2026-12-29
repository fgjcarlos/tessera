// Builder only: drag, resize and region editing for a page view. Loaded with
// the rest of the builder (see builder/index.js), never by plain dashboards.
import { untrack } from 'svelte';
import {
  layout,
  geom,
  begin,
  end,
  set,
  setRegion,
  reorder,
  settle,
  sendToPage,
  moveTo,
  keepMembers,
  cancelCreate,
  select,
  clearSelection,
  frozen,
  hint,
  landsOnLocked,
  lockedHint,
} from '../lib/layout.svelte.js';
import { REGIONS, sizeOf, regionFor, isScreen } from '../lib/regions.js';
import { STEPS, snap } from '../lib/regions-edit.js';
import { phoneIds, phoneItem } from '../lib/device.js';
import { movePhone, phoneRows, phoneBlock } from '../lib/device-edit.js';
import { shown } from './preview.svelte.js';

import { ui } from '../lib/store.svelte.js';
import { appGeom } from '../lib/edit-state.svelte.js';
import { gapOf } from '../lib/grid.js';
import { t } from '../lib/i18n.js';

// the dashboard grid (#74): columns and row height
const grid = () => appGeom(ui.app);
const MAX_ROWS = 60; // the most a region's minimum height can be
const isStack = (id) => REGIONS[id].kind === 'stack';

/** Animates each cell from the box it had (`from`: element -> rect) to the one it has now. */
function glide(from) {
  const cells = [...from].filter(([cell]) => cell.isConnected);
  // `from` was measured with these on: the new ones start where the eye left them
  for (const [cell] of cells) cell.glide?.cancel();
  // all the reads before the first write: one layout, not one per cell
  const boxes = cells.map(([cell, a]) => [cell, a, cell.getBoundingClientRect(), cell.offsetWidth]);
  for (const [cell, a, b, width] of boxes) {
    if (!a.width || !b.width || !a.height || !b.height) continue; // hidden before or now
    if (a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height) continue;
    const zoom = width / b.width; // a device preview may be drawn smaller
    const x = (a.left + a.width / 2 - b.left - b.width / 2) * zoom;
    const y = (a.top + a.height / 2 - b.top - b.height / 2) * zoom;
    const start = `translate(${x}px, ${y}px) scale(${a.width / b.width}, ${a.height / b.height})`;
    cell.glide = cell.animate([{ transform: start }, { transform: 'none' }], {
      duration: 180,
      easing: 'cubic-bezier(0.215, 0.61, 0.355, 1)',
    });
  }
}

/**
 * ctx: getters for the page view's current values
 * { page, pg, tpl, widgets, byRegion, regionIds }.
 * Call during component init (it registers an effect).
 */
export function createPageEditor(ctx) {
  // Cells glide to their new place (`animate:flip` in PageView would put Svelte's animation code in every dashboard).
  // The pre effect runs before the DOM changes, the other one after.
  let from = new Map();
  $effect.pre(() => {
    void ctx.byRegion;
    from = new Map(
      [...document.querySelectorAll('.page-grid.editing .cell')].map((c) => [c, c.getBoundingClientRect()]),
    );
  });
  $effect(() => {
    void ctx.byRegion;
    glide(from);
  });

  const s = $state({ ghost: null, regionDrag: null }); // floating drag label; region being resized
  // the process screen lays `main` out as one column: widgets reorder by dragging, no cells and no widths
  const stacked = (id) => isStack(id) || isScreen(ctx.pg.layout);

  /** Which edge of a region faces the main region ('left' | 'right' | null). */
  function innerEdge(id) {
    if (ctx.pg.layout === 'two-columns') return id === 'main' ? 'right' : null;
    if (!isStack(id)) return null;
    const row = ctx.tpl.rows.find((r) => r.includes(id) && r.includes('main'));
    if (!row) return null;
    return row.indexOf(id) < row.indexOf('main') ? 'right' : 'left';
  }

  function sizeLabel(id) {
    if (ctx.pg.layout === 'two-columns' && (id === 'main' || id === 'col2')) {
      const pct = sizeOf(ctx.pg.regions, 'main', ctx.pg.layout);
      return `${id === 'main' ? pct : 100 - pct}%`;
    }
    if (isStack(id)) return `${sizeOf(ctx.pg.regions, id, ctx.pg.layout)} px`;
    return '';
  }

  // ------------------------------------------------------------ widgets

  const label = (w) => w.props.label || w.type;
  const allIds = () => ctx.regionIds.flatMap((r) => ctx.byRegion[r].map((x) => x.w.id));

  function track(move, up) {
    const done = () => {
      up?.();
      end();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', done);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', done);
  }

  /** Grid metrics of a board: column width, row height, gaps (fit mode: measured rows). */
  function metrics(board) {
    const cs = getComputedStyle(board);
    const cols = cs.gridTemplateColumns.split(' ').length;
    // a gap of 0 is a gap (#385): only a missing one ('normal') falls back
    const numberOr = (v, def) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : def);
    const colGap = numberOr(cs.columnGap, gapOf(grid().gridCols, grid().gap));
    const rowGap = numberOr(cs.rowGap, colGap);
    const colW = (board.clientWidth - colGap * (cols - 1)) / cols;
    let rowH = grid().rowHeight;
    if (ctx.pg.fit) {
      const rows = cs.gridTemplateRows
        .split(' ')
        .map(parseFloat)
        .filter((n) => n > 0);
      if (rows.length) rowH = rows[0];
    }
    return { cols, colGap, rowGap, colW, rowH };
  }

  // Positions of every widget of the page when a gesture starts: each step of
  // a drag starts again from these, so what was pushed aside comes back.
  function snapshotDrafts() {
    settle(ctx.page.id); // pages made before free placement get their cells now (nothing moves)
    return Object.fromEntries(ctx.widgets.map((x) => [x.id, { ...layout.draft[x.id] }]));
  }
  function restore(base) {
    for (const [id, d] of Object.entries(base)) layout.draft[id] = { ...d };
  }

  /**
   * Where a drag over a stack-like board would drop widget `id`: the cell it lands next to and the side,
   * or null when the pointer is over the widget itself. Hit-tests each cell's final grid position
   * (offsetLeft/Top ignore the FLIP transforms), so fast drags don't react to cells mid-animation.
   */
  function dropAt(zone, x, y, id, region) {
    const zr = zone.getBoundingClientRect();
    const rects = [...zone.querySelectorAll(':scope > [data-cell]')].map((c) => ({
      id: c.dataset.cell,
      left: zr.left + c.offsetLeft - zone.scrollLeft,
      top: zr.top + c.offsetTop - zone.scrollTop,
      right: zr.left + c.offsetLeft - zone.scrollLeft + c.offsetWidth,
      bottom: zr.top + c.offsetTop - zone.scrollTop + c.offsetHeight,
    }));
    const inside = (r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    if (rects.some((r) => r.id === id && inside(r))) return null;
    const others = rects.filter((r) => r.id !== id);
    let target = others.find(inside);
    // Over a gap or the board background: use the nearest cell, unless the
    // pointer is below every cell (then append to the end of the region).
    if (!target && !others.every((r) => y > r.bottom)) {
      const dist = (r) => Math.max(r.left - x, 0, x - r.right) ** 2 + Math.max(r.top - y, 0, y - r.bottom) ** 2;
      target = others.sort((p, q) => dist(p) - dist(q))[0];
    }
    let after = true;
    if (target) {
      const vertical = stacked(region) || target.right - target.left > zr.width * 0.8;
      after = vertical ? y > (target.top + target.bottom) / 2 : x > (target.left + target.right) / 2;
    }
    return { targetId: target?.id, after };
  }

  // preventDefault keeps the focus in a field being typed in, or in a select of the toolbar, and the shortcuts (Delete,
  // Ctrl+D…) are not for the canvas then
  const leaveField = () => document.activeElement?.matches('input, textarea, select') && document.activeElement.blur();

  /**
   * Tablet and phone previews (#105). Phone: the drag reorders the widget inside its region and writes
   * `phoneOrder` (movePhone renumbers the region so it is the order shown); col/row/order are never
   * touched. Tablet has no layout of its own: a click selects, a drag only shows a hint. Palette drags
   * need the desktop (they create a widget with a desktop place).
   */
  function startDeviceMove(e, w, fromPalette) {
    if (e.button !== 0) return;
    e.preventDefault();
    if (!fromPalette) (leaveField(), begin(w.id));
    const phone = shown() === 'phone' && !fromPalette;
    const locked = !fromPalette && frozen(w.id); // a click selects it, a drag only says why
    const tip = fromPalette
      ? t('Switch to Desktop to add widgets')
      : t('Tablet shows the desktop layout: edit it on Desktop');
    const region = regionFor(geom(w).region, ctx.pg.layout);
    const items = (ctx.byRegion[region] ?? []).map((it) => phoneItem(it.w, it.g));
    // a section travels with its members (a block on phones): they are not drop targets for it
    const block = phoneBlock(items, w.id);
    const others = phoneIds(items).filter((id) => !block.includes(id));
    const { clientX: x0, clientY: y0, shiftKey: shift } = e;
    let moved = fromPalette;
    let lastKey = '';
    if (moved) s.ghost = { x: x0, y: y0, text: tip };

    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      if (locked) {
        if (!moved) hint(lockedHint());
        moved = true;
        return;
      }
      moved = true;
      s.ghost = { x: ev.clientX, y: ev.clientY, text: phone ? label(w) : tip };
      if (!phone) return;
      const zone = document.querySelector(`[data-region="${region}"]`);
      if (!zone) return;
      const hit = dropAt(zone, ev.clientX, ev.clientY, w.id, region);
      if (!hit || block.includes(hit.targetId)) return;
      const key = `${hit.targetId}:${hit.after}`;
      if (key === lastKey) return;
      lastKey = key;
      const at = hit.targetId ? others.indexOf(hit.targetId) + (hit.after ? 1 : 0) : others.length;
      for (const [id, phoneOrder] of Object.entries(movePhone(items, w.id, at))) set(id, { phoneOrder });
    };
    track(move, () => {
      s.ghost = null;
      if (fromPalette) cancelCreate(w.id);
      else if (!moved) select(w.id, shift);
    });
  }

  /** fromPalette: the widget was just created by a palette drag (history already started). */
  function startMove(e, w, fromPalette = false) {
    if (shown() !== 'desktop') return startDeviceMove(e, w, fromPalette);
    if (e.button !== 0) return;
    e.preventDefault();
    if (!fromPalette) (leaveField(), begin(w.id));
    const locked = !fromPalette && frozen(w.id); // a click selects it, a drag only says why
    let lastKey = '';
    let moved = fromPalette;
    let shift = e.shiftKey;
    const x0 = e.clientX;
    const y0 = e.clientY;
    if (moved) s.ghost = { x: x0, y: y0, text: label(w) };
    const base = snapshotDrafts();
    // the last cell that was not on a locked widget (a drop there is refused: the widget waits at that cell)
    let good = { region: base[w.id]?.region ?? 'main', col: base[w.id]?.col, row: base[w.id]?.row };
    // which cell of the widget the pointer holds (a palette drag holds the top-left one)
    let grab = { col: 0, row: 0 };
    const own = !fromPalette && e.currentTarget?.closest?.('[data-cell]');
    if (own) {
      const m = metrics(own.parentElement);
      const r = own.getBoundingClientRect();
      grab = {
        col: Math.floor((x0 - r.left) / (m.colW + m.colGap)),
        row: Math.floor((y0 - r.top) / (m.rowH + m.rowGap)),
      };
    }

    const move = (ev) => {
      // a click (no real movement) selects instead of moving
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      if (locked) {
        if (!moved) hint(lockedHint());
        moved = true;
        return;
      }
      moved = true;
      s.ghost = { x: ev.clientX, y: ev.clientY, text: label(w) };

      // over a page link (navigation): move the widget to that page on release
      const link = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-page-drop]');
      const dropTo = link?.dataset.pageDrop;
      if (dropTo && dropTo !== ctx.page.id) {
        layout.dropPage = dropTo;
        s.ghost = { ...s.ghost, text: t('Move to {page}', { page: link.textContent.trim() }) };
        return;
      }
      layout.dropPage = null;
      // Hit-test against each cell's final grid position (offsetLeft/Top ignore
      // the FLIP transforms), so fast drags don't react to cells mid-animation.
      const x = ev.clientX;
      const y = ev.clientY;
      const zone = [...document.querySelectorAll('[data-region]')].find((z) => {
        const r = z.getBoundingClientRect();
        return x >= r.left - 24 && x <= r.right + 24 && y >= r.top - 24 && y <= r.bottom + 24;
      });
      if (!zone) return;
      const region = zone.dataset.region;
      const zr = zone.getBoundingClientRect();

      // Grid regions: the widget goes to the cell under the pointer (#73).
      if (!stacked(region)) {
        const m = metrics(zone);
        const COLS = grid().gridCols;
        if (m.cols !== COLS) {
          // fewer columns than the desktop grid: a narrow window (as before); more: a tablet of its own
          const text =
            m.cols < COLS ? t('Widen the window to arrange widgets') : t('Arrange widgets in the Desktop view');
          s.ghost = { ...s.ghost, text };
          return;
        }
        const g = base[w.id] ?? geom(w);
        const width = Math.min(COLS, g.width);
        const col = Math.max(0, Math.min(COLS - width, Math.floor((x - zr.left) / (m.colW + m.colGap)) - grab.col));
        const row = Math.max(0, Math.floor((y - zr.top + zone.scrollTop) / (m.rowH + m.rowGap)) - grab.row);
        const key = `${region}:${col}:${row}`;
        if (key === lastKey) return;
        lastKey = key;
        restore(base);
        // a section's members move with it (the drafts are back at where they started)
        const to = { region, col, row, ...(geom(w).region !== region ? { phoneOrder: null } : {}) };
        let kids = moveTo(w.id, to);
        if (landsOnLocked([w.id, ...kids])) {
          restore(base);
          kids = moveTo(w.id, good);
        } else good = to;
        settle(ctx.page.id, [w.id, ...kids]);
        return;
      }
      if (w.type === 'section') {
        s.ghost = { ...s.ghost, text: t('Sections go in grid regions') };
        return;
      }

      const hit = dropAt(zone, x, y, w.id, region);
      if (!hit) return;
      const { targetId, after } = hit;
      const key = `${region}:${targetId ?? 'end'}:${after}`;
      if (key === lastKey) return;
      lastKey = key;
      restore(base);

      // Rebuild the page order following the regions' phone order.
      const ids = allIds().filter((id) => id !== w.id);
      let at;
      if (targetId) at = ids.indexOf(targetId) + (after ? 1 : 0);
      else {
        const inRegion = ctx.byRegion[region].map((it) => it.w.id).filter((id) => id !== w.id);
        if (inRegion.length) at = ids.indexOf(inRegion.at(-1)) + 1;
        else {
          // empty region: insert after the last widget of the regions before it
          const before = ctx.regionIds
            .slice(0, ctx.regionIds.indexOf(region))
            .flatMap((r) => ctx.byRegion[r].map((it) => it.w.id))
            .filter((id) => id !== w.id);
          at = before.length ? ids.indexOf(before.at(-1)) + 1 : 0;
        }
      }
      ids.splice(at, 0, w.id);
      if (geom(w).region !== region) set(w.id, { region, phoneOrder: null }); // the phone position was in the old region
      reorder(ids);
      settle(ctx.page.id); // stack: no cell; the rest keep theirs
    };
    track(move, () => {
      s.ghost = null;
      const dropPage = layout.dropPage;
      layout.dropPage = null;
      if (dropPage) {
        restore(base);
        sendToPage([w.id], dropPage); // below everything on that page, a section with its members
        clearSelection();
      } else if (fromPalette && !lastKey) {
        cancelCreate(w.id); // dropped outside the page: the palette drag creates nothing
      } else if (!moved) {
        select(w.id, shift);
      }
    });
  }

  function startResize(e, w, region) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (frozen(w.id)) return hint(lockedHint());
    const board = e.currentTarget.closest('.board');
    const { cols, colGap, rowGap, colW } = metrics(board);
    begin(w.id);
    if (shown() === 'phone') {
      // phone preview (#105): only the rows on phones change; width stays full, desktop geometry untouched
      const { phoneHeight, height } = geom(w);
      const y0 = e.clientY;
      track((ev) => {
        const rows = phoneRows(phoneHeight ?? height, ev.clientY - y0, grid().rowHeight + rowGap);
        set(w.id, { phoneHeight: phoneHeight == null && rows === height ? null : rows });
      });
      return;
    }
    if (shown() === 'tablet') return end(); // no size of its own (the handle is hidden there)
    const base = snapshotDrafts();
    const g0 = geom(w);
    const cellEl = e.currentTarget.closest('[data-cell]');
    const COLS = grid().gridCols;
    const rowH = ctx.pg.fit ? (cellEl.offsetHeight - rowGap * (g0.height - 1)) / g0.height : grid().rowHeight;
    const fixedWidth = stacked(region);
    const x0 = e.clientX;
    const y0 = e.clientY;
    // a placed widget can't grow past the right edge of the grid
    const maxW = !fixedWidth && cols === COLS && g0.col != null ? COLS - g0.col : COLS;
    let fit = { width: g0.width, height: g0.height };

    track((ev) => {
      const dc = Math.round((ev.clientX - x0) / (colW + colGap));
      const dr = Math.round((ev.clientY - y0) / (rowH + rowGap));
      const width = fixedWidth ? g0.width : Math.min(maxW, Math.max(1, g0.width + dc * (COLS / cols)));
      const height = Math.min(99, Math.max(1, g0.height + dr));
      const g = geom(w);
      if (g.width === width && g.height === height) return;
      restore(base);
      const size = w.type === 'section' ? keepMembers(w.id, { width, height }) : { width, height }; // a section keeps its members
      set(w.id, size);
      if (landsOnLocked([w.id])) {
        restore(base);
        set(w.id, fit); // refused: it keeps the last size that was clear of locked widgets
      } else fit = size;
      settle(ctx.page.id, [w.id]); // what it now covers is pushed down
    });
  }

  // A palette drag creates the widget, then continues as a normal move.
  $effect(() => {
    const p = layout.pendingDrag;
    if (!p) return;
    const w = ctx.widgets.find((x) => x.id === p.id);
    if (!w) return;
    layout.pendingDrag = null;
    untrack(() => startMove({ button: 0, clientX: p.x, clientY: p.y, preventDefault() {} }, w, true));
  });

  // ------------------------------------------------------------ regions

  function startSplit(e, id) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const W = e.currentTarget.closest('.page-grid').clientWidth;
    const edge = innerEdge(id);
    const two = ctx.pg.layout === 'two-columns';
    const s0 = sizeOf(ctx.pg.regions, two ? 'main' : id, ctx.pg.layout);
    const x0 = e.clientX;
    begin(`region:${id}`);
    s.regionDrag = { id, kind: 'width', text: sizeLabel(id) };

    track(
      (ev) => {
        const dx = ev.clientX - x0;
        if (two) {
          const split = snap(s0 + (dx / W) * 100, STEPS.split);
          if (split !== sizeOf(ctx.pg.regions, 'main', ctx.pg.layout)) setRegion(ctx.page.id, 'main', { size: split });
        } else {
          const size = snap(edge === 'right' ? s0 + dx : s0 - dx, STEPS.px);
          if (size !== sizeOf(ctx.pg.regions, id, ctx.pg.layout)) setRegion(ctx.page.id, id, { size });
        }
        s.regionDrag = { id, kind: 'width', text: sizeLabel(id) };
      },
      () => (s.regionDrag = null),
    );
  }

  const rowsText = (n) => (n ? t(n > 1 ? 'min {n} rows' : 'min {n} row', { n }) : t('auto height'));

  function startHeight(e, id) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const h0 = e.currentTarget.closest('.region').querySelector('.board').offsetHeight;
    const y0 = e.clientY;
    begin(`region:${id}`);
    s.regionDrag = { id, kind: 'height', text: rowsText(ctx.pg.regions?.[id]?.minRows ?? 0) };

    track(
      (ev) => {
        const ROW = grid().rowHeight;
        const GAP = gapOf(grid().gridCols, grid().gap);
        const rows = Math.max(0, Math.min(MAX_ROWS, Math.round((h0 + ev.clientY - y0 + GAP) / (ROW + GAP))));
        if (rows !== (ctx.pg.regions?.[id]?.minRows ?? 0)) setRegion(ctx.page.id, id, { minRows: rows || undefined });
        s.regionDrag = { id, kind: 'height', text: rowsText(rows) };
      },
      () => (s.regionDrag = null),
    );
  }

  function resetHeight(id) {
    begin(`region:${id}`);
    setRegion(ctx.page.id, id, { minRows: undefined });
    end();
  }

  // The same two handles from the keyboard (#97): the arrows, one step each; one undo per key. The key stops here, or it
  // would move the selected widgets too.
  const arrow = (e, minus, plus) => (e.key === minus ? -1 : e.key === plus ? 1 : 0);
  function keySplit(e, id) {
    const d = arrow(e, 'ArrowLeft', 'ArrowRight');
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const two = ctx.pg.layout === 'two-columns';
    const steps = two ? STEPS.split : STEPS.px;
    const at = steps.indexOf(snap(widthOf(id), steps)) + (two || innerEdge(id) === 'right' ? d : -d);
    const size = steps[at];
    if (!size) return; // already the narrowest or the widest
    begin(`region:${id}`);
    setRegion(ctx.page.id, two ? 'main' : id, { size });
    end();
  }
  function keyHeight(e, id) {
    const d = arrow(e, 'ArrowUp', 'ArrowDown');
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const rows = Math.max(0, Math.min(MAX_ROWS, minRows(id) + d));
    begin(`region:${id}`);
    setRegion(ctx.page.id, id, { minRows: rows || undefined });
    end();
  }
  const minRows = (id) => ctx.pg.regions?.[id]?.minRows ?? 0;
  const widthOf = (id) => sizeOf(ctx.pg.regions, ctx.pg.layout === 'two-columns' ? 'main' : id, ctx.pg.layout);
  /** What a separator says: its value, limits and text. */
  const split = (id) => {
    const steps = ctx.pg.layout === 'two-columns' ? STEPS.split : STEPS.px;
    return { now: widthOf(id), min: steps[0], max: steps.at(-1), text: sizeLabel(id) };
  };
  const height = (id) => ({ now: minRows(id), min: 0, max: MAX_ROWS, text: rowsText(minRows(id)) });

  return {
    s,
    startMove,
    startResize,
    startSplit,
    startHeight,
    resetHeight,
    keySplit,
    keyHeight,
    split,
    height,
    innerEdge,
    sizeLabel,
    label,
  };
}
