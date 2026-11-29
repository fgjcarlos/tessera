<script>
  // A page: its regions and widgets. In edit mode the builder (loaded on
  // demand, see builder/index.js) adds the drag, resize and region handles.
  import { flip } from 'svelte/animate';
  import Widget from '../widgets/Widget.svelte';
  import { preload } from '../widgets/index.svelte.js';
  import { layout, geom, pageGeom } from '../lib/edit-state.svelte.js';
  import { REGIONS, template, gridStyle, regionFor } from '../lib/regions.js';

  // builder: the builder module in edit mode (null for plain dashboards).
  let { page, widgets, builder = null } = $props();

  const pg = $derived(pageGeom(page));
  const tpl = $derived(template(pg.layout));
  const regionIds = $derived(tpl.stack);
  const grid = $derived(gridStyle(pg.layout, pg.regions));
  const rowsTemplate = $derived(
    tpl.rows.map((r) => (r.every((id) => id === 'band') ? 'auto' : pg.fit ? 'minmax(0, 1fr)' : 'auto')).join(' '),
  );

  // Placed widgets (#73) in reading order, the rest by `order` (the builder keeps both in step).
  const placed = (g) => g.col != null && g.row != null;
  const byPlace = (a, b) =>
    placed(a.g) && placed(b.g)
      ? a.g.row - b.g.row || a.g.col - b.g.col || a.g.order - b.g.order
      : a.g.order - b.g.order;
  const sorted = $derived(widgets.map((w) => ({ w, g: geom(w) })).sort(byPlace));
  const byRegion = $derived(
    Object.fromEntries(regionIds.map((id) => [id, sorted.filter((x) => regionFor(x.g.region, pg.layout) === id)])),
  );
  const isStack = (id) => REGIONS[id].kind === 'stack';

  // Start loading every widget type on the page at once (not one after another).
  $effect(() => {
    preload(widgets.map((w) => w.type));
  });

  // Mobile (4-column grid): narrow, compact widgets take half; the rest full width.
  const compact = new Set(['stat', 'switch', 'button']);
  const spanSm = (w, g) => (g.width <= 3 && g.height === 1 && compact.has(w.type) ? 2 : 4);

  const ROW = 104;
  const GAP = 16;
  const minHeight = (id) => {
    let n = pg.regions?.[id]?.minRows ?? 0;
    // editing: one free row below the last widget, to drop there
    if (editing && !isStack(id) && !pg.fit)
      n = Math.max(n, ...byRegion[id].map(({ g }) => (g.row ?? -1) + g.height + 1));
    return !pg.fit && n ? `${n * ROW + (n - 1) * GAP}px` : undefined;
  };

  // Set once: App only mounts the page view in edit mode after the builder has loaded.
  const ed = builder
    ? builder.createPageEditor({
        get page() {
          return page;
        },
        get pg() {
          return pg;
        },
        get tpl() {
          return tpl;
        },
        get widgets() {
          return widgets;
        },
        get byRegion() {
          return byRegion;
        },
        get regionIds() {
          return regionIds;
        },
      })
    : null;
  const editing = $derived(layout.active && !!ed);
</script>

{#snippet board(items, region)}
  <!-- pointer-only convenience: clicking the background clears the selection (keyboard: Esc) -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="board {region}"
    class:stack={isStack(region)}
    class:editing
    class:empty={!items.length}
    class:fill={pg.fit && region !== 'band'}
    data-region={editing ? region : undefined}
    style:min-height={minHeight(region)}
    onpointerdown={(e) => editing && e.target === e.currentTarget && builder.clearSelection()}
  >
    {#each items as { w, g } (w.id)}
      <div
        class="cell"
        class:pending={w.pending}
        class:placed={placed(g) && !isStack(region)}
        data-cell={w.id}
        style:--cs={g.col != null ? g.col + 1 : null}
        style:--rs={g.row != null ? g.row + 1 : null}
        style:--w={g.width}
        style:--w-sm={spanSm(w, g)}
        style:--h={g.height}
        animate:flip={{ duration: editing ? 180 : 0 }}
      >
        <Widget {w} />
        {#if editing}<builder.CellOverlay {w} {g} {region} {ed} />{/if}
      </div>
    {/each}
    {#if editing && !items.length}
      <p class="drop-hint">Drop widgets here</p>
    {/if}
  </div>
{/snippet}

<div
  class="page-grid"
  class:fit={pg.fit}
  class:editing
  style:--areas={grid.areas}
  style:--areas-sm={grid.areasSm}
  style:--cols={grid.cols}
  style:--rows={rowsTemplate}
>
  {#each regionIds as id (id)}
    <section class="region" class:sticky-side={isStack(id) && !pg.fit && !editing} style:grid-area={id}>
      {@render board(byRegion[id], id)}
      {#if editing}<builder.RegionChrome {id} fit={pg.fit} {ed} />{/if}
    </section>
  {/each}
</div>

{#if !editing && !widgets.length}
  <p class="text-muted">No widgets on this page yet.</p>
{/if}

{#if editing}<builder.DragGhost {ed} />{/if}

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
    /* row guides: the page background over each row gap */
    .board.editing:not(.stack):not(.fill) {
      background-image:
        linear-gradient(to bottom, transparent 0 104px, var(--bg) 104px 120px),
        linear-gradient(to right, color-mix(in srgb, var(--accent) 6%, transparent) 0 calc(100% - 16px), transparent 0);
      background-size:
        100% 120px,
        calc((100% + 16px) / 12) 100%;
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
  /* free placement (#73): from tablet width up, a placed widget sits in its cell */
  @media (min-width: 768px) {
    .cell.placed {
      grid-column: var(--cs) / span var(--w);
      grid-row: var(--rs) / span var(--h);
    }
  }
</style>
