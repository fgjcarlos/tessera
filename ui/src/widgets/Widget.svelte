<script>
  // Renders a widget, or a skeleton of the same size while its component loads.
  import { components, failed, load, known } from './index.svelte.js';
  import { t } from '../lib/i18n.js';
  import { ui } from '../lib/store.svelte.js';
  import Icon from '../lib/Icon.svelte';
  import { needs } from '../lib/lock.js';
  import { orderOf } from '../lib/order.js';

  let { w } = $props();
  const C = $derived(components[w.type]);
  // #478: this user may not send it (a list; an object is about parts, and the widget reads it). Not a prop of the
  // widget: `msg.ui.disabled: false` does not unlock it.
  const lock = $derived(Array.isArray(ui.locks[w.id]) ? ui.locks[w.id] : null);
  // #479: while an order waits, the widget shows what was sent; the runtime keeps the real value.
  const order = $derived(orderOf(w));
  const view = $derived.by(() => {
    const v = order?.state === 'waiting' ? { ...w, state: { ...w.state, value: order.value } } : w;
    return lock ? { ...v, props: { ...v.props, disabled: true } } : v;
  });
  let unmarked = $state(false); // it did not load: the value sent must not look done
  let Mark = $state.raw(null); // stays once loaded: a screen reader needs its live region to be there already
  $effect(() => {
    if (!C) load(w.type);
  });
  $effect(() => {
    if (order && !Mark)
      import('./OrderMark.svelte').then(
        (m) => (Mark = m.default),
        () => (unmarked = true),
      );
  });
</script>

{#if C && !w.loading}
  <C w={view} />
  {#if Mark}<Mark {w} />{:else if order && unmarked && w.type !== 'equipment'}
    <div class="nodata"><span>{t("Couldn't load this widget.")}</span></div>
  {/if}
  {#if lock}
    <p class="lock" title={needs(lock)}>
      <Icon name="lock" size={11} />
      <span aria-hidden="true">{lock.join(', ') || needs(lock)}</span>
      <span class="sr-only">{w.props?.label}: {needs(lock)}</span>
    </p>
  {/if}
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
  /* on the edge of the tile, clear of what the control shows */
  .lock {
    position: absolute;
    top: -8px;
    right: 10px;
    display: flex;
    align-items: center;
    gap: 4px;
    max-width: calc(100% - 20px);
    margin: 0;
    padding: 0 7px;
    border: 1px solid var(--line-strong);
    border-radius: 999px;
    background: var(--surface);
    color: var(--muted);
    font-size: 11px;
    font-weight: 600;
    line-height: 17px;
  }
  .lock span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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
