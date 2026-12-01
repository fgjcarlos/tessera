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

<style>
  .sec {
    box-sizing: border-box;
    height: 100%;
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    border-radius: 14px;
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
</style>
