<script>
  import { Tween } from 'svelte/motion';
  import { cubicOut } from 'svelte/easing';
  import { fmt, level, levelColor } from '../lib/format.js';
  import Icon from '../lib/Icon.svelte';
  import { t } from '../lib/i18n.js';

  let { w } = $props();
  const p = $derived(w.props);
  const v = $derived(w.state?.value);
  const has = $derived(typeof v === 'number' && Number.isFinite(v));
  const lvl = $derived(level(v, p.warn, p.alarm));
  const color = $derived(levelColor[lvl]);
  const onColor = { ok: 'var(--accent-fg)', warn: 'var(--warn-fg)', alarm: 'var(--alarm-fg)' };
  const vertical = $derived(p.orientation === 'vertical');

  const frac = (x) => Math.min(1, Math.max(0, (x - p.min) / (p.max - p.min || 1)));
  const tw = new Tween(0, { duration: 500, easing: cubicOut });
  $effect(() => {
    tw.target = has ? frac(v) : 0;
  });
  const pct = $derived(`${(tw.current * 100).toFixed(2)}%`);

  const ticks = $derived(
    [
      p.warn != null && { at: frac(p.warn), c: 'var(--warn)' },
      p.alarm != null && { at: frac(p.alarm), c: 'var(--alarm)' },
    ].filter(Boolean),
  );
  const text = $derived(has ? fmt(v, p.decimals) : '—');
</script>

{#snippet head()}
  <div class="flex min-w-0 items-center gap-2">
    {#if p.icon}<Icon name={p.icon} size={15} class="-mr-0.5 shrink-0 text-muted" />{/if}
    <span class="truncate text-[13px] font-medium text-muted" data-inline="label">{p.label}</span>
    {#if lvl !== 'ok'}
      <span
        class="rounded-(--r-4) px-1.5 py-px text-[10px] font-semibold tracking-wide uppercase"
        style:color
        style:background="color-mix(in srgb, {color} 15%, transparent)"
      >
        {t(lvl)}
      </span>
    {/if}
  </div>
{/snippet}

{#snippet value(cls = '')}
  <span class="num {cls}" style:color={lvl === 'ok' ? 'var(--fg)' : color}>
    {text}{#if p.unit && has}<span class="unit">{p.unit}</span>{/if}
  </span>
{/snippet}

<div
  class="tile @container h-full overflow-hidden"
  style:--c={color}
  role="meter"
  aria-label={p.label}
  aria-valuemin={p.min}
  aria-valuemax={p.max}
  aria-valuenow={has ? v : undefined}
  aria-valuetext={has ? `${text} ${p.unit ?? ''}`.trim() : t('no data')}
>
  {#if !vertical}
    <div class="flex h-full flex-col justify-center gap-2.5 px-(--pad-lg)">
      <div class="flex items-end justify-between gap-3">
        {@render head()}
        {#if !p.showValue}{@render value('text-[22px] @max-[180px]:text-[18px]')}{/if}
      </div>
      <div class="track h" class:thick={p.showValue}>
        <div class="bar" style:width={pct}></div>
        {#each ticks as k (k.c)}<span class="tick" style:left="{k.at * 100}%" style:--t={k.c}></span>{/each}
        {#if p.showValue}
          <span class="inside" class:out={tw.current < 0.22} style:left={pct} style:--on={onColor[lvl]}>
            {text}{has ? ` ${p.unit}` : ''}
          </span>
        {/if}
      </div>
      <div class="rng flex justify-between">
        <span>{fmt(p.min, 0)}</span><span>{fmt(p.max, 0)}</span>
      </div>
    </div>
  {:else}
    <div class="flex h-full flex-col gap-3 px-(--pad-lg) py-(--pad)">
      {@render head()}
      <div class="flex min-h-0 flex-1 items-stretch gap-4">
        <div class="track v">
          <div class="bar" style:height={pct}></div>
          {#each ticks as k (k.c)}<span class="tick" style:bottom="{k.at * 100}%" style:--t={k.c}></span>{/each}
        </div>
        <div class="flex min-w-0 flex-col justify-between py-0.5">
          <span class="rng">{fmt(p.max, 0)}</span>
          {@render value('text-[26px] @max-[160px]:text-[20px]')}
          <span class="rng">{fmt(p.min, 0)}</span>
        </div>
      </div>
    </div>
  {/if}
</div>

<style>
  .num {
    font-weight: 600;
    line-height: 1;
    letter-spacing: -0.02em;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .unit {
    margin-left: 4px;
    font-size: 13px;
    font-weight: 400;
    letter-spacing: 0;
    color: var(--muted);
  }
  .rng {
    font-size: 11px;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
  }
  .track {
    position: relative;
    border-radius: 999px;
    background: var(--surface-3);
    overflow: hidden;
  }
  .track.h {
    height: 10px;
  }
  .track.h.thick {
    height: 24px;
    border-radius: var(--r-8);
  }
  .track.v {
    flex-shrink: 0;
    width: clamp(36px, 30%, 64px);
    border-radius: var(--r-12);
    box-shadow: inset 0 0 0 1px var(--line);
  }
  .bar {
    position: absolute;
    border-radius: inherit;
    background: linear-gradient(var(--dir, 90deg), color-mix(in srgb, var(--c) 70%, transparent), var(--c));
    transition: background-color 0.3s;
  }
  .h .bar {
    inset: 0 auto 0 0;
  }
  .v .bar {
    --dir: 0deg;
    inset: auto 0 0 0;
    border-radius: 0 0 var(--r-12) var(--r-12);
    box-shadow: inset 0 2px 0 color-mix(in srgb, white 35%, transparent);
  }
  .tick {
    position: absolute;
    background: var(--t);
    opacity: 0.9;
  }
  .h .tick {
    top: 0;
    bottom: 0;
    width: 2px;
    margin-left: -1px;
  }
  .v .tick {
    left: 0;
    right: 0;
    height: 2px;
    margin-bottom: -1px;
  }
  .inside {
    position: absolute;
    top: 50%;
    padding: 0 8px;
    transform: translate(-100%, -50%);
    font-size: 12px;
    font-weight: 650;
    color: var(--on);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .inside.out {
    transform: translate(0, -50%);
    color: var(--fg);
  }
</style>
