<script>
  import { flip } from 'svelte/animate';
  import { registry } from '../widgets/index.js';
  import { layout, geom, begin, end, set, reorder } from '../lib/layout.svelte.js';

  let { page, widgets } = $props();

  const hasSide = $derived(page.layout === 'sidebar-left' || page.layout === 'sidebar-right');
  const sorted = $derived(widgets.map((w) => ({ w, g: geom(w) })).sort((a, b) => a.g.order - b.g.order));
  // Without a page sidebar, side widgets simply flow at the end of the main grid.
  const main = $derived(sorted.filter((x) => !hasSide || x.g.region !== 'side'));
  const side = $derived(hasSide ? sorted.filter((x) => x.g.region === 'side') : []);

  // Mobile (4-column grid): narrow, compact widgets take half; the rest full width.
  const compact = new Set(['stat', 'switch', 'button']);
  const spanSm = (w, g) => (g.width <= 3 && g.height === 1 && compact.has(w.type) ? 2 : 4);

  // ------------------------------------------------------------ editing
  let ghost = $state(null); // floating label while dragging

  const label = (w) => w.props.label || w.type;

  function startMove(e, w) {
    if (e.button !== 0) return;
    e.preventDefault();
    begin(w.id);
    let lastKey = '';
    ghost = { x: e.clientX, y: e.clientY, text: label(w) };

    const move = (ev) => {
      ghost = { ...ghost, x: ev.clientX, y: ev.clientY };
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
        left: zr.left + c.offsetLeft,
        top: zr.top + c.offsetTop,
        right: zr.left + c.offsetLeft + c.offsetWidth,
        bottom: zr.top + c.offsetTop + c.offsetHeight,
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
        const vertical = region === 'side' || target.right - target.left > zr.width * 0.8;
        after = vertical ? y > (target.top + target.bottom) / 2 : x > (target.left + target.right) / 2;
      }
      const key = `${region}:${targetId ?? 'end'}:${after}`;
      if (key === lastKey) return;
      lastKey = key;

      // Rebuild the page order: main region first, then side.
      const ids = [...main, ...side].map((it) => it.w.id).filter((id) => id !== w.id);
      let at;
      if (targetId) at = ids.indexOf(targetId) + (after ? 1 : 0);
      else {
        const inRegion = (region === 'side' ? side : main).map((it) => it.w.id).filter((id) => id !== w.id);
        at = inRegion.length ? ids.indexOf(inRegion.at(-1)) + 1 : region === 'side' ? ids.length : 0;
      }
      ids.splice(at, 0, w.id);
      if (geom(w).region !== region) set(w.id, { region });
      reorder(ids);
    };
    const up = () => {
      ghost = null;
      end();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function startResize(e, w) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const board = e.currentTarget.closest('.board');
    const cs = getComputedStyle(board);
    const cols = cs.gridTemplateColumns.split(' ').length;
    const colGap = parseFloat(cs.columnGap) || 16;
    const rowGap = parseFloat(cs.rowGap) || colGap;
    const colW = (board.clientWidth - colGap * (cols - 1)) / cols;
    const rowH = parseFloat(cs.gridAutoRows) || 104;
    const g0 = geom(w);
    const fixedWidth = g0.region === 'side' && hasSide;
    const x0 = e.clientX;
    const y0 = e.clientY;
    begin(w.id);

    const move = (ev) => {
      const dc = Math.round((ev.clientX - x0) / (colW + colGap));
      const dr = Math.round((ev.clientY - y0) / (rowH + rowGap));
      const width = fixedWidth ? g0.width : Math.min(12, Math.max(1, g0.width + dc * (12 / cols)));
      const height = Math.min(12, Math.max(1, g0.height + dr));
      const g = geom(w);
      if (g.width !== width || g.height !== height) set(w.id, { width, height });
    };
    const up = () => {
      end();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
</script>

{#snippet board(items, region)}
  <div
    class="board {region}"
    class:editing={layout.active}
    class:empty={!items.length}
    data-region={layout.active ? region : undefined}
  >
    {#each items as { w, g } (w.id)}
      {@const C = registry[w.type]}
      <div
        class="cell"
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
            onpointerdown={(e) => startMove(e, w)}
            role="button"
            tabindex="-1"
            aria-label="Move {label(w)}"
          >
            <span class="chip">
              <span class="chip-type">{w.type}</span>
              <span class="chip-name">{label(w)}</span>
              <span class="chip-size">{region === 'side' && hasSide ? `↕${g.height}` : `${g.width}×${g.height}`}</span>
            </span>
            <span
              class="resize"
              onpointerdown={(e) => startResize(e, w)}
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

{#if hasSide}
  <div class="page-split {page.layout}">
    <aside class="side-region">{@render board(side, 'side')}</aside>
    <section class="min-w-0">{@render board(main, 'main')}</section>
  </div>
{:else if main.length || layout.active}
  {@render board(main, 'main')}
{:else}
  <p class="text-muted">No widgets on this page yet.</p>
{/if}

{#if ghost}
  <div class="ghost" style:left="{ghost.x + 14}px" style:top="{ghost.y + 14}px">{ghost.text}</div>
{/if}

<style>
  /* ---------------------------------------------------------- regions */
  .page-split {
    display: grid;
    gap: 16px;
  }
  .side-region {
    min-width: 0;
  }
  @media (min-width: 1024px) {
    .page-split.sidebar-left {
      grid-template-columns: 340px minmax(0, 1fr);
    }
    .page-split.sidebar-right {
      grid-template-columns: minmax(0, 1fr) 340px;
    }
    .page-split.sidebar-right .side-region {
      order: 2;
    }
    .side-region {
      position: sticky;
      top: 88px;
      align-self: start;
    }
  }
  @media (max-width: 1023px) {
    .page-split.sidebar-right .side-region {
      order: 2;
    }
  }
  :global(.board.side) {
    grid-template-columns: minmax(0, 1fr) !important;
  }
  :global(.board.side > .cell) {
    grid-column: span 1 !important;
  }

  /* ---------------------------------------------------------- editing */
  .board.editing {
    min-height: 104px;
    border-radius: 16px;
    outline: 1px dashed var(--line-strong);
    outline-offset: 8px;
  }
  @media (min-width: 768px) {
    .board.main.editing {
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
  .cell {
    position: relative;
  }
  .board {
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
