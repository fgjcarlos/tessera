<script>
  // #479: what became of the last order of a control or an equipment card: on its way, or not answered by the equipment.
  import Icon from '../lib/Icon.svelte';
  import { normalizeOptions, sameValue } from '../lib/options.js';
  import { fmt } from '../lib/format.js';
  import { orderOf } from '../lib/order.js';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const order = $derived(orderOf(w));
  const waiting = $derived(order?.state === 'waiting');
  const decimals = (n) => String(n).split('.')[1]?.length ?? 0;
  const card = $derived(w.type === 'equipment');

  function shown(v) {
    const p = w.props;
    if (card) return t(v ? 'Start' : 'Stop');
    if (w.type === 'switch') return t(v ? 'On' : 'Off');
    if (w.type === 'segmented' || w.type === 'dropdown') {
      const options = normalizeOptions(p.options);
      const label = (x) => options.find((o) => sameValue(o.value, x))?.label ?? String(x);
      return [v ?? []].flat().map(label).join(', ') || '—';
    }
    const text = fmt(v, decimals(w.type === 'slider' ? p.step : v));
    return p.unit && typeof v === 'number' ? `${text} ${p.unit}` : text;
  }
  const text = $derived(
    !order
      ? ''
      : waiting
        ? card
          ? t('Waiting for the equipment: {order}', { order: shown(order.value) })
          : t('Waiting for the equipment')
        : t('The equipment did not answer to {value}', { value: shown(order.value) }),
  );

  // A live region that arrives already filled is not announced.
  let ready = $state(false);
  $effect(() => {
    const timer = setTimeout(() => (ready = true), 100);
    return () => clearTimeout(timer);
  });
</script>

{#if order}
  <div class="frame" class:waiting></div>
  <p class="order" class:waiting title={text} aria-hidden="true">
    <span class="icon"><Icon name={waiting ? 'loader-circle' : 'triangle-alert'} size={11} /></span>
    <span class="text">{text}</span>
  </p>
{/if}
<span class="sr-only" role="status">
  {ready && order ? `${w.props.label || w.props.prefix?.split('/').pop() || ''} ${text}`.trim() : ''}
</span>

<style>
  /* dashed while it waits: the tile is not done, and not by colour alone */
  .frame {
    position: absolute;
    inset: 0;
    border: 1px solid var(--warn);
    border-radius: var(--r-14);
    pointer-events: none;
  }
  .frame.waiting {
    border: 2px dashed var(--muted);
  }
  /* on the lower edge of the tile: the upper one is the lock's */
  .order {
    position: absolute;
    bottom: -8px;
    right: 10px;
    display: flex;
    align-items: center;
    gap: 4px;
    max-width: calc(100% - 20px);
    margin: 0;
    padding: 0 7px;
    border: 1px solid var(--warn);
    border-radius: 999px;
    background: var(--surface);
    color: var(--fg);
    font-size: 11px;
    font-weight: 600;
    line-height: 17px;
  }
  .order.waiting {
    border-color: var(--line-strong);
  }
  .icon {
    display: inline-flex;
    flex-shrink: 0;
    color: var(--warn);
  }
  .waiting .icon {
    color: var(--muted);
    animation: turn 1.2s linear infinite;
  }
  .text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  @keyframes turn {
    to {
      rotate: 1turn;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .waiting .icon {
      animation: none;
    }
  }
</style>
