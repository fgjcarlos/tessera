<script>
  // Over a widget a replay does not play (#306): its value is the current one, so it is not shown.
  import { t } from '../lib/i18n.js';
  import { REPLAYED } from './engine.js';

  let { w } = $props();
  // a section is a frame, with no value
  const on = $derived(!REPLAYED.includes(w.type) && w.type !== 'section');
</script>

{#if on}
  <div class="tile rp-cover" data-replay="off">
    {#if w.props?.label}<b>{w.props.label}</b>{/if}
    <span>{t('Not replayed')}</span>
  </div>
{/if}

<style>
  .rp-cover {
    position: absolute;
    inset: 0;
    z-index: 2;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: 2px;
    overflow: hidden;
    border-style: dashed;
    background: var(--surface);
    text-align: center;
    font-size: 12px;
    color: var(--muted);
  }
  .rp-cover b {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 500;
  }
  /* still there (a camera, a half-filled form), out of sight and out of reach */
  :global(.cell:has(> .rp-cover) > :not(.rp-cover)) {
    visibility: hidden;
  }
</style>
