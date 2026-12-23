<script>
  // Builder only: a region's label and its resize handles in edit mode.
  import { REGIONS } from '../lib/regions.js';
  import { shown } from './preview.svelte.js';
  import { t } from '../lib/i18n.js';

  let { id, fit, ed } = $props();
  const edge = $derived(ed.innerEdge(id));
  const live = $derived(ed.s.regionDrag?.id === id);
  const drag = $derived(ed.s.regionDrag);
  const split = $derived(ed.split(id));
  const height = $derived(ed.height(id));
</script>

<span class="region-tag" class:live>
  {t(REGIONS[id].label)}
  {#if (shown() === 'desktop' && ed.sizeLabel(id)) || (live && drag.kind === 'height')}
    <span class="region-size">{live ? drag.text : ed.sizeLabel(id)}</span>
  {/if}
</span>
<!-- the width splitters are desktop chrome: tablet and phone show one column, and they would stick out of the frame -->
{#if edge && shown() === 'desktop'}
  <span
    class="splitter {edge}"
    class:live={live && drag.kind === 'width'}
    onpointerdown={(e) => ed.startSplit(e, id)}
    role="separator"
    aria-orientation="vertical"
    aria-label={t('Resize {name}', { name: t(REGIONS[id].label) })}
    aria-valuenow={split.now}
    aria-valuemin={split.min}
    aria-valuemax={split.max}
    aria-valuetext={split.text}
    onkeydown={(e) => ed.keySplit(e, id)}
    tabindex="0"
  ></span>
{/if}
{#if !fit}
  <span
    class="height-handle"
    class:live={live && drag.kind === 'height'}
    onpointerdown={(e) => ed.startHeight(e, id)}
    ondblclick={() => ed.resetHeight(id)}
    role="separator"
    aria-orientation="horizontal"
    aria-label={t('Minimum height of {name}', { name: t(REGIONS[id].label) })}
    aria-valuenow={height.now}
    aria-valuemin={height.min}
    aria-valuemax={height.max}
    aria-valuetext={height.text}
    title={t('Drag to set a minimum height, or ↑ ↓ · double-click to reset')}
    onkeydown={(e) => ed.keyHeight(e, id)}
    tabindex="0"
  ></span>
{/if}

<style>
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
  .splitter:focus-visible::after,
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
  .height-handle:focus-visible::after,
  .height-handle.live::after {
    inset: 3px -12px;
    background: var(--accent);
  }
</style>
