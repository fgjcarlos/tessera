<script>
  // A section (#106): a frame on the grid, painted under the widgets that share its cells (PageView).
  // A fieldset, so the title is a real legend that cuts the top border and the frame is a labelled group.
  import Icon from '../lib/Icon.svelte';

  let { w } = $props();
  const p = $derived(w.props);
  const fills = { surface: 'var(--surface)', tint: 'var(--accent-soft)' };
</script>

<fieldset
  class="sec"
  class:titled={p.label || p.icon}
  style:background={fills[p.background] ?? 'transparent'}
  style:border={p.border ? '1px solid var(--line-strong)' : '0'}
>
  {#if p.label || p.icon}
    <legend class="flex items-center gap-1.5 text-[13px] font-medium text-muted">
      {#if p.icon}<Icon name={p.icon} size={14} class="shrink-0" />{/if}
      {#if p.label}<span class="truncate" data-inline="label">{p.label}</span>{/if}
    </legend>
  {/if}
</fieldset>
<!-- phones and tablet flow (PageView sets --sf and --sh): no frame, a header the members follow -->
<div class="sec-head">
  {#if p.icon}<Icon name={p.icon} size={14} class="shrink-0" />{/if}
  {#if p.label}<span class="truncate" data-inline="label">{p.label}</span>{/if}
</div>

<style>
  .sec {
    display: var(--sf, block);
    box-sizing: border-box;
    height: 100%;
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    border-radius: var(--r-14);
  }
  .sec-head {
    display: var(--sh, none);
    align-items: flex-end;
    gap: 6px;
    height: 100%;
    padding: 0 4px 2px;
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--muted);
  }
  /* legend style: the title sits on the top border and takes no cells. The browser draws that border through
     the middle of the 16 px legend, so the box starts 8 px higher to keep the border on the frame's edge. */
  .titled {
    margin-top: -8px;
    height: calc(100% + 8px);
  }
  legend {
    height: 16px;
    line-height: 16px;
    margin-left: 14px;
    padding: 0 8px;
    max-width: calc(100% - 28px);
  }

  /* Phones and tablet flow (#106, D8): no frame, a full-width header (this component's .sec-head) and the members
     right after it (PageView orders the cells: --po phones, --pt flow). They are global rules on the page's board and
     cells (this chunk loads with the first section; the core stays small) and builder/DeviceFrame.svelte repeats
     them per frame width. The board's rows are halves (--k: 2, a gap of --g) so the header is not a whole row
     high: a widget spans twice its rows, the header --hs half rows (PageView). */
  :global(.board.framed) {
    grid-auto-rows: calc((var(--row-h) + var(--g, 0px)) / var(--k, 1) - var(--g, 0px));
  }
  :global(.cell.bare) {
    display: var(--sb, block);
  }
  @media (max-width: 767px) {
    :global(.board.framed) {
      --k: 2;
      --g: var(--cell-gap-sm, 12px);
      --sf: none;
      --sh: flex;
      --sb: none;
    }
    :global(.page-grid .board.framed .cell) {
      grid-row: span calc(var(--k) * var(--h-sm, var(--h)));
    }
    :global(.page-grid .board.framed .cell.frame) {
      grid-column: 1 / -1;
      grid-row: span var(--hs);
      margin: 0;
    }
  }
  @media (min-width: 768px) and (max-width: 1023px) {
    :global(.tflow .board.framed) {
      --k: 2;
      --g: var(--cell-gap-t, 16px);
      --sf: none;
      --sh: flex;
      --sb: none;
    }
    :global(.page-grid.tflow .board.framed .cell) {
      order: var(--pt);
      grid-row: span calc(var(--k) * var(--h));
    }
    :global(.page-grid.tflow .board.framed .cell.frame) {
      grid-column: 1 / -1;
      grid-row: span var(--hs);
      margin: 0;
    }
  }
</style>
