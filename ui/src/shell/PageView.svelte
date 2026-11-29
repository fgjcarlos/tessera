<script>
  import { flip } from 'svelte/animate';
  import { untrack } from 'svelte';
  import { registry } from '../widgets/index.js';
  import {
    layout,
    geom,
    pageGeom,
    begin,
    end,
    set,
    setRegion,
    reorder,
    cancelCreate,
    discardCreated,
    select,
    clearSelection,
  } from '../lib/layout.svelte.js';
  import { REGIONS, STEPS, template, gridStyle, regionFor, sizeOf, snap } from '../lib/regions.js';

  let { page, widgets } = $props();

  const pg = $derived(pageGeom(page));
  const tpl = $derived(template(pg.layout));
  const regionIds = $derived(tpl.stack);
  const grid = $derived(gridStyle(pg.layout, pg.regions));
  const rowsTemplate = $derived(
    tpl.rows.map((r) => (r.every((id) => id === 'band') ? 'auto' : pg.fit ? 'minmax(0, 1fr)' : 'auto')).join(' '),
  );

  const sorted = $derived(widgets.map((w) => ({ w, g: geom(w) })).sort((a, b) => a.g.order - b.g.order));
  const byRegion = $derived(
    Object.fromEntries(regionIds.map((id) => [id, sorted.filter((x) => regionFor(x.g.region, pg.layout) === id)])),
  );
  const isStack = (id) => REGIONS[id].kind === 'stack';

  // Mobile (4-column grid): narrow, compact widgets take half; the rest full width.
  const compact = new Set(['stat', 'switch', 'button']);
  const spanSm = (w, g) => (g.width <= 3 && g.height === 1 && compact.has(w.type) ? 2 : 4);

  const ROW = 104;
  const GAP = 16;
  const minHeight = (id) => {
    const n = pg.regions?.[id]?.minRows;
    return !pg.fit && n ? `${n * ROW + (n - 1) * GAP}px` : undefined;
  };

  /** Which edge of a region faces the main region ('left' | 'right' | null). */
  function innerEdge(id) {
    if (pg.layout === 'two-columns') return id === 'main' ? 'right' : null;
    if (!isStack(id)) return null;
    const row = tpl.rows.find((r) => r.includes(id) && r.includes('main'));
    if (!row) return null;
    return row.indexOf(id) < row.indexOf('main') ? 'right' : 'left';
  }

  function sizeLabel(id) {
    if (pg.layout === 'two-columns' && (id === 'main' || id === 'col2')) {
      const s = sizeOf(pg.regions, 'main', pg.layout);
      return `${id === 'main' ? s : 100 - s}%`;
    }
    if (isStack(id)) return `${sizeOf(pg.regions, id, pg.layout)} px`;
    return '';
  }

  // ------------------------------------------------------------ widgets
  let ghost = $state(null); // floating label while dragging

  const label = (w) => w.props.label || w.type;
  const allIds = () => regionIds.flatMap((r) => byRegion[r].map((x) => x.w.id));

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

  /** fromPalette: the widget was just created by a palette drag (history already started). */
  function startMove(e, w, fromPalette = false) {
    if (e.button !== 0) return;
    e.preventDefault();
    if (!fromPalette) begin(w.id);
    let lastKey = '';
    let moved = fromPalette;
    let shift = e.shiftKey;
    const x0 = e.clientX;
    const y0 = e.clientY;
    if (moved) ghost = { x: x0, y: y0, text: label(w) };

    const move = (ev) => {
      // a click (no real movement) selects instead of moving
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      moved = true;
      ghost = { x: ev.clientX, y: ev.clientY, text: label(w) };

      // over a page link (navigation): move the widget to that page on release
      const link = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-page-drop]');
      const dropTo = link?.dataset.pageDrop;
      if (dropTo && dropTo !== page.id) {
        layout.dropPage = dropTo;
        ghost = { ...ghost, text: `Move to ${link.textContent.trim()}` };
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
      const rects = [...zone.querySelectorAll(':scope > [data-cell]')].map((c) => ({
        id: c.dataset.cell,
        left: zr.left + c.offsetLeft - zone.scrollLeft,
        top: zr.top + c.offsetTop - zone.scrollTop,
        right: zr.left + c.offsetLeft - zone.scrollLeft + c.offsetWidth,
        bottom: zr.top + c.offsetTop - zone.scrollTop + c.offsetHeight,
      }));
      const inside = (r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      if (rects.some((r) => r.id === w.id && inside(r))) return;
      const others = rects.filter((r) => r.id !== w.id);
      let target = others.find(inside);
      // Over a gap or the board background: use the nearest cell, unless the
      // pointer is below every cell (then append to the end of the region).
      if (!target && !others.every((r) => y > r.bottom)) {
        const dist = (r) => Math.max(r.left - x, 0, x - r.right) ** 2 + Math.max(r.top - y, 0, y - r.bottom) ** 2;
        target = others.sort((p, q) => dist(p) - dist(q))[0];
      }
      const targetId = target?.id;

      let after = true;
      if (target) {
        const vertical = isStack(region) || target.right - target.left > zr.width * 0.8;
        after = vertical ? y > (target.top + target.bottom) / 2 : x > (target.left + target.right) / 2;
      }
      const key = `${region}:${targetId ?? 'end'}:${after}`;
      if (key === lastKey) return;
      lastKey = key;

      // Rebuild the page order following the regions' phone order.
      const ids = allIds().filter((id) => id !== w.id);
      let at;
      if (targetId) at = ids.indexOf(targetId) + (after ? 1 : 0);
      else {
        const inRegion = byRegion[region].map((it) => it.w.id).filter((id) => id !== w.id);
        if (inRegion.length) at = ids.indexOf(inRegion.at(-1)) + 1;
        else {
          // empty region: insert after the last widget of the regions before it
          const before = regionIds
            .slice(0, regionIds.indexOf(region))
            .flatMap((r) => byRegion[r].map((it) => it.w.id))
            .filter((id) => id !== w.id);
          at = before.length ? ids.indexOf(before.at(-1)) + 1 : 0;
        }
      }
      ids.splice(at, 0, w.id);
      if (geom(w).region !== region) set(w.id, { region });
      reorder(ids);
    };
    track(move, () => {
      ghost = null;
      const dropPage = layout.dropPage;
      layout.dropPage = null;
      if (dropPage) {
        set(w.id, { page: dropPage, region: 'main', order: 99999 });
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
    const board = e.currentTarget.closest('.board');
    const cs = getComputedStyle(board);
    const cols = cs.gridTemplateColumns.split(' ').length;
    const colGap = parseFloat(cs.columnGap) || GAP;
    const rowGap = parseFloat(cs.rowGap) || colGap;
    const colW = (board.clientWidth - colGap * (cols - 1)) / cols;
    const g0 = geom(w);
    const cellEl = e.currentTarget.closest('[data-cell]');
    const rowH = pg.fit ? (cellEl.offsetHeight - rowGap * (g0.height - 1)) / g0.height : ROW;
    const fixedWidth = isStack(region);
    const x0 = e.clientX;
    const y0 = e.clientY;
    begin(w.id);

    track((ev) => {
      const dc = Math.round((ev.clientX - x0) / (colW + colGap));
      const dr = Math.round((ev.clientY - y0) / (rowH + rowGap));
      const width = fixedWidth ? g0.width : Math.min(12, Math.max(1, g0.width + dc * (12 / cols)));
      const height = Math.min(12, Math.max(1, g0.height + dr));
      const g = geom(w);
      if (g.width !== width || g.height !== height) set(w.id, { width, height });
    });
  }

  // A palette drag creates the widget, then continues as a normal move.
  $effect(() => {
    const p = layout.pendingDrag;
    if (!p) return;
    const w = widgets.find((x) => x.id === p.id);
    if (!w) return;
    layout.pendingDrag = null;
    untrack(() => startMove({ button: 0, clientX: p.x, clientY: p.y, preventDefault() {} }, w, true));
  });

  // ------------------------------------------------------------ regions
  let regionDrag = $state(null); // { id, kind: 'width' | 'height', text } while resizing a region

  function startSplit(e, id) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const W = e.currentTarget.closest('.page-grid').clientWidth;
    const edge = innerEdge(id);
    const two = pg.layout === 'two-columns';
    const s0 = sizeOf(pg.regions, two ? 'main' : id, pg.layout);
    const x0 = e.clientX;
    begin(`region:${id}`);
    regionDrag = { id, kind: 'width', text: sizeLabel(id) };

    track(
      (ev) => {
        const dx = ev.clientX - x0;
        if (two) {
          const split = snap(s0 + (dx / W) * 100, STEPS.split);
          if (split !== sizeOf(pg.regions, 'main', pg.layout)) setRegion(page.id, 'main', { size: split });
        } else {
          const size = snap(edge === 'right' ? s0 + dx : s0 - dx, STEPS.px);
          if (size !== sizeOf(pg.regions, id, pg.layout)) setRegion(page.id, id, { size });
        }
        regionDrag = { id, kind: 'width', text: sizeLabel(id) };
      },
      () => (regionDrag = null),
    );
  }

  const rowsText = (n) => (n ? `min ${n} row${n > 1 ? 's' : ''}` : 'auto height');

  function startHeight(e, id) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const h0 = e.currentTarget.closest('.region').querySelector('.board').offsetHeight;
    const y0 = e.clientY;
    begin(`region:${id}`);
    regionDrag = { id, kind: 'height', text: rowsText(pg.regions?.[id]?.minRows ?? 0) };

    track(
      (ev) => {
        const rows = Math.max(0, Math.min(30, Math.round((h0 + ev.clientY - y0 + GAP) / (ROW + GAP))));
        if (rows !== (pg.regions?.[id]?.minRows ?? 0)) setRegion(page.id, id, { minRows: rows || undefined });
        regionDrag = { id, kind: 'height', text: rowsText(rows) };
      },
      () => (regionDrag = null),
    );
  }

  function resetHeight(id) {
    begin(`region:${id}`);
    setRegion(page.id, id, { minRows: undefined });
    end();
  }
</script>

{#snippet board(items, region)}
  <!-- pointer-only convenience: clicking the background clears the selection (keyboard: Esc) -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="board {region}"
    class:stack={isStack(region)}
    class:editing={layout.active}
    class:empty={!items.length}
    class:fill={pg.fit && region !== 'band'}
    data-region={layout.active ? region : undefined}
    style:min-height={minHeight(region)}
    onpointerdown={(e) => layout.active && e.target === e.currentTarget && clearSelection()}
  >
    {#each items as { w, g } (w.id)}
      {@const C = registry[w.type]}
      <div
        class="cell"
        class:pending={w.pending}
        data-cell={w.id}
        style:--w={g.width}
        style:--w-sm={spanSm(w, g)}
        style:--h={g.height}
        animate:flip={{ duration: layout.active ? 180 : 0 }}
      >
        {#if C}<C {w} />{/if}
        {#if layout.active}
          <div
            class="edit-overlay"
            class:active={layout.dragging === w.id}
            class:selected={layout.selected.includes(w.id)}
            onpointerdown={(e) => startMove(e, w)}
            role="button"
            tabindex="-1"
            aria-label="Move {label(w)}"
          >
            <span class="chip" class:show={w.pending}>
              {#if w.pending}<span class="badge">{w.applied ? 'not deployed' : 'new'}</span>{/if}
              <span class="chip-type">{w.type}</span>
              <span class="chip-name">{label(w)}</span>
              <span class="chip-size">{isStack(region) ? `↕${g.height}` : `${g.width}×${g.height}`}</span>
            </span>
            {#if w.pending && !w.applied}
              <button
                class="discard"
                onpointerdown={(e) => e.stopPropagation()}
                onclick={() => discardCreated(w.id)}
                title="Discard this new widget"
                aria-label="Discard {label(w)}"
              >
                ×
              </button>
            {/if}
            <span
              class="resize"
              onpointerdown={(e) => startResize(e, w, region)}
              role="button"
              tabindex="-1"
              aria-label="Resize {label(w)}"
            ></span>
          </div>
        {/if}
      </div>
    {/each}
    {#if layout.active && !items.length}
      <p class="drop-hint">Drop widgets here</p>
    {/if}
  </div>
{/snippet}

<div
  class="page-grid"
  class:fit={pg.fit}
  class:editing={layout.active}
  style:--areas={grid.areas}
  style:--areas-sm={grid.areasSm}
  style:--cols={grid.cols}
  style:--rows={rowsTemplate}
>
  {#each regionIds as id (id)}
    {@const edge = layout.active ? innerEdge(id) : null}
    {@const live = regionDrag?.id === id}
    <section class="region" class:sticky-side={isStack(id) && !pg.fit && !layout.active} style:grid-area={id}>
      {#if layout.active}
        <span class="region-tag" class:live>
          {REGIONS[id].label}
          {#if sizeLabel(id) || (live && regionDrag.kind === 'height')}
            <span class="region-size">{live ? regionDrag.text : sizeLabel(id)}</span>
          {/if}
        </span>
      {/if}
      {@render board(byRegion[id], id)}
      {#if edge}
        <span
          class="splitter {edge}"
          class:live={live && regionDrag.kind === 'width'}
          onpointerdown={(e) => startSplit(e, id)}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize {REGIONS[id].label}"
          tabindex="-1"
        ></span>
      {/if}
      {#if layout.active && !pg.fit}
        <span
          class="height-handle"
          class:live={live && regionDrag.kind === 'height'}
          onpointerdown={(e) => startHeight(e, id)}
          ondblclick={() => resetHeight(id)}
          role="separator"
          aria-orientation="horizontal"
          aria-label="Minimum height of {REGIONS[id].label}"
          title="Drag to set a minimum height · double-click to reset"
          tabindex="-1"
        ></span>
      {/if}
    </section>
  {/each}
</div>

{#if !layout.active && !widgets.length}
  <p class="text-muted">No widgets on this page yet.</p>
{/if}

{#if ghost}
  <div class="ghost" style:left="{ghost.x + 14}px" style:top="{ghost.y + 14}px">{ghost.text}</div>
{/if}

<style>
  /* ---------------------------------------------------------- page grid */
  .page-grid {
    display: grid;
    gap: 16px;
    grid-template-areas: var(--areas-sm);
    grid-template-columns: minmax(0, 1fr);
  }
  @media (min-width: 1024px) {
    .page-grid {
      grid-template-areas: var(--areas);
      grid-template-columns: var(--cols);
      grid-template-rows: var(--rows);
    }
    .page-grid.fit {
      flex: 1;
      min-height: 0;
    }
    .page-grid.fit .region {
      min-height: 0;
      display: flex;
      flex-direction: column;
    }
    .page-grid.fit .board.fill {
      flex: 1;
      min-height: 0;
      overflow: auto;
      grid-auto-rows: minmax(56px, 1fr);
    }
    .sticky-side {
      position: sticky;
      top: calc(var(--chrome, 56px) + 24px);
      align-self: start;
    }
  }
  .page-grid.editing {
    padding-top: 24px;
    gap: 44px 32px;
  }
  .region {
    position: relative;
    min-width: 0;
  }
  :global(.board.stack) {
    grid-template-columns: minmax(0, 1fr) !important;
  }
  :global(.board.stack > .cell) {
    grid-column: span 1 !important;
  }

  /* ---------------------------------------------------------- editing */
  .board {
    position: relative;
  }
  .board.editing {
    min-height: 104px;
    border-radius: 16px;
    outline: 1px dashed var(--line-strong);
    outline-offset: 8px;
  }
  @media (min-width: 768px) {
    .board.editing:not(.stack) {
      /* 12 column guides: each tile is one column plus its gap */
      background-image: linear-gradient(
        to right,
        color-mix(in srgb, var(--accent) 6%, transparent) 0 calc(100% - 16px),
        transparent 0
      );
      background-size: calc((100% + 16px) / 12) 100%;
    }
  }
  .board.editing.empty {
    display: grid;
    place-items: center;
  }
  .drop-hint {
    grid-column: 1 / -1;
    font-size: 13px;
    color: var(--faint);
  }
  .region-tag {
    position: absolute;
    top: -32px;
    left: -8px;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--faint);
    white-space: nowrap;
  }
  .region-tag.live {
    color: var(--accent);
  }
  .region-size {
    padding: 1px 6px;
    border-radius: 6px;
    background: var(--surface-2);
    border: 1px solid var(--line);
    font-variant-numeric: tabular-nums;
    text-transform: none;
    letter-spacing: 0;
    color: var(--muted);
  }
  .region-tag.live .region-size {
    color: var(--accent);
    border-color: var(--accent);
  }
  /* width splitter: sits in the gap between the region and the main grid */
  .splitter {
    position: absolute;
    top: -8px;
    bottom: -8px;
    z-index: 6;
    width: 24px;
    cursor: col-resize;
    touch-action: none;
  }
  .splitter.right {
    right: -28px;
  }
  .splitter.left {
    left: -28px;
  }
  .splitter::after {
    content: '';
    position: absolute;
    top: 50%;
    left: 50%;
    width: 4px;
    height: 48px;
    border-radius: 4px;
    transform: translate(-50%, -50%);
    background: var(--line-strong);
    transition:
      background-color 0.15s,
      height 0.15s;
  }
  .splitter:hover::after,
  .splitter.live::after {
    height: 80px;
    background: var(--accent);
  }
  /* height handle: on the dashed outline's bottom edge */
  .height-handle {
    position: absolute;
    left: 50%;
    bottom: -14px;
    z-index: 6;
    width: 48px;
    height: 12px;
    transform: translateX(-50%);
    cursor: row-resize;
    touch-action: none;
  }
  .height-handle::after {
    content: '';
    position: absolute;
    inset: 4px 0;
    border-radius: 4px;
    background: var(--line-strong);
    transition:
      background-color 0.15s,
      inset 0.15s;
  }
  .height-handle:hover::after,
  .height-handle.live::after {
    inset: 3px -12px;
    background: var(--accent);
  }
  .cell {
    position: relative;
  }
  .edit-overlay {
    position: absolute;
    inset: 0;
    z-index: 5;
    border-radius: 14px;
    cursor: grab;
    touch-action: none;
    outline: 1.5px dashed transparent;
    outline-offset: -1px;
    transition:
      outline-color 0.15s,
      background-color 0.15s,
      box-shadow 0.15s;
  }
  .edit-overlay:hover {
    outline-color: color-mix(in srgb, var(--accent) 70%, transparent);
    background: color-mix(in srgb, var(--accent) 4%, transparent);
  }
  .edit-overlay.selected {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
    background: color-mix(in srgb, var(--accent) 7%, transparent);
  }
  .edit-overlay.selected .chip,
  .edit-overlay.selected .resize {
    opacity: 1;
  }
  .edit-overlay.active {
    cursor: grabbing;
    outline: 2px solid var(--accent);
    background: color-mix(in srgb, var(--accent) 8%, transparent);
    box-shadow: 0 18px 40px -12px rgb(0 0 0 / 0.45);
  }
  .chip {
    position: absolute;
    top: 8px;
    left: 8px;
    display: flex;
    align-items: center;
    gap: 6px;
    max-width: calc(100% - 16px);
    padding: 3px 8px;
    border-radius: 999px;
    background: var(--surface-3);
    border: 1px solid var(--line-strong);
    font-size: 11px;
    line-height: 1.4;
    color: var(--muted);
    pointer-events: none;
    white-space: nowrap;
    opacity: 0;
    transition: opacity 0.15s;
  }
  .edit-overlay:hover .chip,
  .edit-overlay.active .chip {
    opacity: 1;
  }
  .chip.show {
    opacity: 1;
  }
  .badge {
    padding: 0 6px;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-fg);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .cell.pending > .edit-overlay {
    outline: 1.5px dashed color-mix(in srgb, var(--accent) 80%, transparent);
    background: color-mix(in srgb, var(--accent) 5%, transparent);
  }
  .discard {
    position: absolute;
    top: 6px;
    right: 6px;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    background: var(--surface-3);
    color: var(--muted);
    font-size: 16px;
    line-height: 1;
    cursor: pointer;
  }
  .discard:hover {
    border-color: var(--alarm);
    color: var(--alarm);
  }
  .chip-type {
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--accent);
  }
  .chip-name {
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--fg);
  }
  .chip-size {
    font-variant-numeric: tabular-nums;
  }
  .resize {
    position: absolute;
    right: 4px;
    bottom: 4px;
    width: 18px;
    height: 18px;
    border-radius: 6px;
    cursor: nwse-resize;
    background:
      linear-gradient(
          135deg,
          transparent 0 55%,
          var(--muted) 55% 62%,
          transparent 62% 72%,
          var(--muted) 72% 79%,
          transparent 79%
        )
        no-repeat center / 12px 12px,
      var(--surface-3);
    border: 1px solid var(--line-strong);
    opacity: 0;
    transition: opacity 0.15s;
  }
  .edit-overlay:hover .resize,
  .edit-overlay.active .resize {
    opacity: 1;
  }
  .resize:hover {
    border-color: var(--accent);
  }
  .ghost {
    position: fixed;
    z-index: 50;
    pointer-events: none;
    padding: 4px 10px;
    border-radius: 8px;
    background: var(--accent);
    color: var(--accent-fg);
    font-size: 12px;
    font-weight: 600;
    box-shadow: 0 8px 24px -6px rgb(0 0 0 / 0.4);
  }
</style>
