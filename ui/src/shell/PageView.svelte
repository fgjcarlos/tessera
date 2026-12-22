<script>
  // A page: its regions and widgets. In edit mode the builder (loaded on
  // demand, see builder/index.js) adds the drag, resize and region handles.
  import { flip } from 'svelte/animate';
  import Widget from '../widgets/Widget.svelte';
  import { preload } from '../widgets/index.svelte.js';
  import { layout, geom, pageGeom, appGeom } from '../lib/edit-state.svelte.js';
  import { ui } from '../lib/store.svelte.js';
  import { gapOf, phoneGapOf, tabletSpan, phoneSpan } from '../lib/grid.js';
  import { phoneRanks, phoneItem } from '../lib/device.js';
  import { REGIONS, template, gridStyle, regionFor, isScreen } from '../lib/regions.js';
  import { t } from '../lib/i18n.js';

  // builder: the builder module in edit mode (null for plain dashboards).
  // appCfg: the settings (grid, theme…) of the dashboard being shown when it is not the live one: the builder's
  // read-only preview of a saved version (#109). Without an id, so no builder draft applies to it.
  let { page, widgets, builder = null, appCfg = null } = $props();

  const pg = $derived(pageGeom(page));
  const tpl = $derived(template(pg.layout));
  const regionIds = $derived(tpl.stack);
  const grid = $derived(gridStyle(pg.layout, pg.regions));
  // Process screen: the first widget fills the area under the header; the rest stack below it, one column, no cells.
  // "Fit to screen" has nothing left to do there.
  const screen = $derived(isScreen(pg.layout));
  const fit = $derived(pg.fit && !screen);
  const rowsTemplate = $derived(
    tpl.rows.map((r) => (r.every((id) => id === 'band') ? 'auto' : fit ? 'minmax(0, 1fr)' : 'auto')).join(' '),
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
  const stacked = (id) => isStack(id) || screen;
  // Per-device layout (#105): the phone order of each region (CSS `order`).
  // Sections (#106): a header and its members are one block on phones and in a tablet flow (the flow follows reading order).
  const rank = (flow) =>
    Object.assign(
      {},
      ...regionIds.map((id) =>
        phoneRanks(
          byRegion[id].map(({ w, g }) => phoneItem(w, g)),
          flow,
        ),
      ),
    );
  const ranks = $derived(rank(false));

  // Start loading every widget type on the page at once (not one after another).
  $effect(() => {
    preload(widgets.map((w) => w.type));
  });

  // The dashboard grid (#74, #148): columns, row height and gap; the tablet's columns (its own, or the desktop's).
  const app = $derived(appGeom(appCfg ?? ui.app));
  const ROW = $derived(app.rowHeight);
  const tc = $derived(app.tabletCols || app.gridCols);
  const flowRanks = $derived(tc === app.gridCols ? {} : rank(true));
  // the gap between cells (#385), one source for the CSS (--cell-gap* below) and the JS: the desktop grid's, a tablet's own
  // columns (at most 16, so never the fine gap) and a phone's
  const gapPx = $derived({
    desktop: gapOf(app.gridCols, app.gap),
    tablet: gapOf(app.tabletCols, app.gap),
    phone: phoneGapOf(app.gap),
  });
  // rows a section header takes where rows are halves (widgets/Section.svelte): its ~28 px plus one gap, counted in
  // half rows (hence 2 ×). Measured with the tablet gap, the larger of tablet and phone (16 vs 12 px at Normal), so the
  // header never comes out a row short on either
  const hdrRows = $derived(Math.max(1, Math.ceil((2 * (28 + gapPx.tablet)) / (ROW + gapPx.tablet))));

  // Mobile (phoneCols columns, 4 by default): narrow, compact widgets (a quarter of the grid, one
  // 104 px row or less) take half; the rest full width.
  const compact = new Set(['stat', 'switch', 'button']);
  const spanSm = (w, g) => phoneSpan(g, app.gridCols, ROW, app.phoneCols, compact.has(w.type), app.gap);

  const minHeight = (id) => {
    let n = pg.regions?.[id]?.minRows ?? 0;
    // editing: one free row below the last widget, to drop there
    // (not in the phone preview, where the desktop rows don't apply)
    if (editing && !stacked(id) && !fit && device !== 'phone')
      n = Math.max(n, ...byRegion[id].map(({ g }) => (g.row ?? -1) + g.height + 1));
    return !fit && n ? `${n * ROW + (n - 1) * gapPx.desktop}px` : undefined;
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
  // Per-device keys (#105) apply on the dashboard and in the builder's tablet and phone previews, where
  // what is hidden on that device shows as a ghost (CellOverlay) instead of disappearing. The desktop
  // preview shows every widget in reading order, as it always did.
  const device = $derived(editing ? builder.shown() : null);
  const perDevice = $derived(!editing || device !== 'desktop');
</script>

{#snippet board(items, region)}
  <!-- pointer-only convenience: clicking the background clears the selection (keyboard: Esc) -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="board {region}"
    class:stack={stacked(region)}
    class:screen
    class:editing
    class:empty={!items.length}
    class:framed={items.some(({ w }) => w.type === 'section')}
    class:fill={fit && region !== 'band'}
    data-region={editing ? region : undefined}
    style:min-height={minHeight(region)}
    onpointerdown={(e) => editing && e.target === e.currentTarget && builder.clearSelection()}
  >
    {#each items as { w, g }, i (w.id)}
      {@const v = editing ? builder.view(w) : w}
      <div
        class="cell"
        class:pending={w.pending}
        class:frame={w.type === 'section'}
        class:bare={!editing && w.type === 'section' && !w.props.label && !w.props.icon}
        class:placed={placed(g) && !stacked(region)}
        class:screen-first={screen && i === 0}
        class:hide-phone={!editing && g.hideOn.includes('phone')}
        class:hide-tablet={!editing && g.hideOn.includes('tablet')}
        data-cell={w.id}
        data-card={v.props.card || null}
        data-card-color={v.props.cardColor || null}
        style:--cs={g.col != null ? g.col + 1 : null}
        style:--rs={g.row != null ? g.row + 1 : null}
        style:--w={g.width}
        style:--w-sm={spanSm(w, g)}
        style:--w-tb={tabletSpan(g.width, app.gridCols, tc)}
        style:--h={g.height}
        style:--h-sm={perDevice ? g.phoneHeight : null}
        style:--po={perDevice ? ranks[w.id] : null}
        style:--pt={perDevice ? flowRanks[w.id] : null}
        animate:flip={{ duration: editing ? 180 : 0 }}
      >
        <Widget w={v} />
        {#if editing}<builder.CellOverlay
            {w}
            {g}
            {region}
            {ed}
            stack={stacked(region)}
            fills={screen && i === 0}
          />{/if}
      </div>
    {/each}
    {#if editing && !items.length}
      <p class="drop-hint">{t('Drop widgets here')}</p>
    {/if}
  </div>
{/snippet}

<div
  class="page-grid"
  class:fit
  class:screen
  class:editing
  class:tflow={tc !== app.gridCols}
  style:--areas={grid.areas}
  style:--areas-sm={grid.areasSm}
  style:--cols={grid.cols}
  style:--rows={rowsTemplate}
  style:--grid-cols={app.gridCols}
  style:--tablet-cols={tc}
  style:--phone-cols={app.phoneCols}
  style:--row-h="{ROW}px"
  style:--cell-gap="{gapPx.desktop}px"
  style:--cell-gap-t="{gapPx.tablet}px"
  style:--cell-gap-sm="{gapPx.phone}px"
  style:--hs={hdrRows}
>
  {#each regionIds as id (id)}
    <section class="region" class:sticky-side={isStack(id) && !fit && !editing} style:grid-area={id}>
      {@render board(byRegion[id], id)}
      {#if editing}<builder.RegionChrome {id} fit={fit || screen} {ed} />{/if}
    </section>
  {/each}
</div>

{#if !editing && !widgets.length}
  <p class="text-muted">{t('No widgets on this page yet.')}</p>
{/if}

{#if editing}<builder.DragGhost {ed} />{/if}

<style>
  /* ---------------------------------------------------------- page grid */
  /* Breakpoints follow the window (@media). The builder's tablet and phone preview frame (#104) lays the
     page out by its own width with !important rules of its own: builder/DeviceFrame.svelte, which has
     to list every property set here and in tokens.css. Change one, change the other (an e2e spec
     compares the preview with a real window of the same width). The section rules for phones and tablet flow
     (#106) are in widgets/Section.svelte, so the core does not carry them: DeviceFrame repeats them too. */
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
    /* .region.sticky-side: must outrank `.region { position: relative }` below, or `top` shifts the column */
    .region.sticky-side {
      position: sticky;
      top: calc(var(--chrome, 56px) + 24px);
      align-self: start;
    }
  }
  /* process screen: the first widget of main is the whole page below the header and navigation. Desktop: the viewport
     height less the chrome (App.svelte) and the 8 px page padding; no scroll unless more widgets follow it. Phone and
     tablet (< 1024 px): full width at 4:3, and the page scrolls. The builder keeps its usual padding, title and toolbar,
     so it gets less room. builder/DeviceFrame.svelte repeats the narrow rules for the device previews. */
  .page-grid.screen {
    --screen-h: calc(100dvh - var(--chrome, 56px) - 16px);
  }
  .page-grid.screen.editing {
    --screen-h: max(320px, calc(100dvh - var(--chrome, 56px) - 260px));
  }
  .board.screen {
    grid-template-rows: auto;
  }
  .board.screen > .screen-first {
    grid-row: 1;
    order: -1;
    justify-self: stretch;
    aspect-ratio: 4 / 3;
  }
  /* minimal chrome: the graphic uses the tile edge to edge (the media frame's inset goes) */
  .board.screen > .screen-first :global(.media) {
    margin: 0;
    border-radius: 0;
  }
  @media (min-width: 1024px) {
    .board.screen {
      grid-template-rows: var(--screen-h);
    }
    .board.screen > .screen-first {
      aspect-ratio: auto;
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
  /* sections (#106): the frame shares cells with its widgets and is painted under them. The board makes its own
     stacking context so the frame stays above the page background; the live dashboard never captures the pointer. */
  .board.framed {
    isolation: isolate;
  }
  .cell.frame {
    z-index: -1;
  }
  .board:not(.editing) > .cell.frame {
    pointer-events: none;
  }
  /* per-device layout (#105): every device rule is here. Phone < 768 px, tablet 768–1023 px. */
  @media (max-width: 767px) {
    .cell {
      order: var(--po);
      grid-row: span var(--h-sm, var(--h));
    }
    .cell.hide-phone {
      display: none;
    }
  }
  /* free placement (#73): from tablet width up, a placed widget sits in its cell */
  @media (min-width: 768px) {
    .cell.placed {
      grid-column: var(--cs) / span var(--wd);
      grid-row: var(--rs) / span var(--h);
    }
    /* a section's border runs through the middle of the gap around its cells, so the members (which fill
       the cells) sit inside it and its title shows above them */
    .cell.frame.placed {
      margin: calc(var(--bgap) / -2);
    }
  }
  /* tablet (768–1023 px, #148): its own columns, widths scaled to them. With a count of its own (.tflow)
     the widgets auto-flow in reading order and the gap is the one of a grid up to 24 columns (--cell-gap-t, 16 px Normal); following the desktop grid they keep their
     cells and its gap. builder/DeviceFrame.svelte repeats this for the tablet preview. */
  @media (min-width: 768px) and (max-width: 1023px) {
    .board {
      --bcols: var(--tablet-cols);
    }
    .tflow .board {
      --bgap: var(--cell-gap-t, 16px);
    }
    .cell {
      --wd: var(--w-tb);
    }
    .tflow .cell.placed {
      grid-column: span var(--wd);
      grid-row: span var(--h);
    }
    .cell.hide-tablet {
      display: none;
    }
  }
</style>
