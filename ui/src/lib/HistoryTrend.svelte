<script>
  // The main trend of a faceplate (#481): the ranges when a history node records something of it, the trend, the times
  // of a fixed window and where the values come from.
  import EquipmentTrend from './EquipmentTrend.svelte';
  import { TREND_RANGES } from './trend-history.js';
  import { t, locale } from './i18n.js';

  /** `history`: trendHistory(); `view`: its of(tag); `live(time)`: the caption of the browser's own values. */
  let { history, tag, view, def, now, height, color, replay, live } = $props();

  // how much the trend holds: the caption says it, not a promise of five minutes
  const held = $derived.by(() => {
    const ms = Math.min(view.span, now - (view.samples[0]?.[0] ?? now));
    return ms < 90000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60000)} min`;
  });
  const caption = $derived.by(() => {
    if (replay) return t('Recorded values, up to the moment shown');
    if (view.fixed) return t('From the tag history');
    if (view.recorded) return t('Last {time} · from the tag history', { time: held });
    if (history.missing(tag)) return t('Not recorded · last {time}', { time: held });
    return live(held);
  });
  const time = (ms) =>
    new Date(ms).toLocaleString(locale(), {
      ...(view.span >= 86400000 && { day: 'numeric', month: 'short' }),
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
</script>

{#if history.shown}
  <div class="rg" role="group" aria-label={t('Time range')}>
    {#each TREND_RANGES as r (r)}
      <button type="button" aria-pressed={history.range === r} onclick={() => history.pick(r)}>
        {r === '5m' ? '5 min' : r}
      </button>
    {/each}
  </div>
{/if}
<EquipmentTrend samples={view.samples} {def} {now} span={view.span} fixed={view.fixed} {height} {color} />
{#if view.fixed}
  <div class="ax num"><span>{time(now - view.span)}</span><span>{time(now)}</span></div>
{/if}
<p class="cap">{caption}</p>
<!-- always there: a live region that arrives filled is not announced -->
<p class="cap err" role="status">{history.failed ? t('The history could not be loaded') : ''}</p>

<style>
  .rg {
    display: flex;
    gap: 4px;
    margin-top: 10px;
  }
  .rg button {
    flex: 1;
    min-width: 0;
    height: 32px;
    border: 1px solid var(--line);
    border-radius: var(--r-8);
    font-size: 12px;
    color: var(--muted);
    white-space: nowrap;
  }
  .rg button:hover {
    color: var(--fg);
  }
  .rg button[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
  }
  .ax {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    margin-top: 2px;
    font-size: 10.5px;
    color: var(--muted);
  }
  .cap.err {
    color: var(--muted);
  }
  .cap.err:empty {
    margin: 0;
  }
</style>
