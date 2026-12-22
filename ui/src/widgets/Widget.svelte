<script>
  // Renders a widget, or a skeleton of the same size while its component loads.
  import { components, failed, load, known } from './index.svelte.js';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const C = $derived(components[w.type]);
  $effect(() => {
    if (!C) load(w.type);
  });
</script>

{#if C && !w.loading}
  <C {w} />
  {#if w.props?.quality === 'stale' || w.props?.quality === 'bad'}
    <!-- #158: a stale or bad tag is never shown as its last good value -->
    <div class="nodata"><span>{t('No data')}</span></div>
  {/if}
{:else if known(w.type)}
  <div class="tile skel" class:failed={failed[w.type]} aria-busy={!failed[w.type]} aria-label={w.props?.label}>
    {#if failed[w.type]}
      <span>{t("Couldn't load this widget.")}</span>
      <button onclick={() => location.reload()}>{t('Reload')}</button>
    {/if}
  </div>
{/if}

<style>
  .nodata {
    position: absolute;
    inset: 0;
    display: flex;
    justify-content: flex-end;
    align-items: flex-start;
    padding: 6px;
    border-radius: var(--r-8);
    background: color-mix(in srgb, var(--bg) 60%, transparent);
    backdrop-filter: grayscale(1); /* the status colour goes: a dead tag never looks green */
    pointer-events: none;
  }
  .nodata span {
    padding: 1px 7px;
    border-radius: var(--r-6);
    border: 1px solid var(--warn);
    background: var(--surface);
    color: var(--fg);
    font-size: 11px;
    font-weight: 600;
  }
  .skel {
    position: relative;
    height: 100%;
    overflow: hidden;
  }
  .skel:not(.failed)::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(100deg, transparent 30%, var(--surface-2) 50%, transparent 70%);
    background-size: 200% 100%;
    animation: skel 1.4s ease-in-out infinite;
    opacity: 0.7;
  }
  @keyframes skel {
    from {
      background-position: 150% 0;
    }
    to {
      background-position: -50% 0;
    }
  }
  .failed {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    font-size: 12.5px;
    color: var(--muted);
  }
  .failed button {
    color: var(--accent);
    font-weight: 600;
  }
</style>
