<script>
  import { fmt, level, levelColor } from '../lib/format.js';
  import Icon from '../lib/Icon.svelte';

  let { w } = $props();
  const p = $derived(w.props);
  const v = $derived(w.state?.value);
  const lvl = $derived(level(v, p.warn, p.alarm));
  const color = $derived(levelColor[lvl]);
  const gid = $derived(`g-${w.id}`);

  const spark = $derived.by(() => {
    const h = w.state?.history ?? [];
    if (h.length < 2) return null;
    const min = Math.min(...h),
      max = Math.max(...h);
    const span = max - min || 1;
    const pts = h.map((y, i) => [(i / (h.length - 1)) * 100, 28 - ((y - min) / span) * 26]);
    const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`).join('');
    return { line, area: `${line}L100,30L0,30Z` };
  });
</script>

<div class="tile @container flex h-full items-center gap-4 overflow-hidden px-(--pad-lg)">
  <div class="min-w-0 flex-1">
    <div class="flex items-center gap-2">
      {#if p.icon}<Icon name={p.icon} size={15} class="-mr-0.5 text-muted" />{/if}
      <span class="truncate text-[13px] font-medium text-muted" data-inline="label">{p.label}</span>
      {#if lvl !== 'ok'}
        <span
          class="rounded-(--r-4) px-1.5 py-px text-[10px] font-semibold tracking-wide uppercase"
          style:color
          style:background="color-mix(in srgb, {color} 15%, transparent)"
        >
          {lvl}
        </span>
      {/if}
    </div>
    <div
      class="num mt-1 truncate text-[28px] leading-none font-semibold tracking-tight @max-[200px]:text-[22px] @max-[150px]:text-[18px]"
      style:color={lvl === 'ok' ? 'var(--fg)' : color}
    >
      {fmt(v, p.decimals)}<span class="ml-1 text-sm font-normal tracking-normal text-muted">{p.unit}</span>
    </div>
  </div>
  {#if spark && p.sparkline !== false}
    <svg
      viewBox="0 0 100 30"
      preserveAspectRatio="none"
      class="hidden h-11 w-[42%] max-w-40 shrink-0 overflow-visible @[240px]:block"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stop-color={color} stop-opacity="0.28" />
          <stop offset="100%" stop-color={color} stop-opacity="0" />
        </linearGradient>
      </defs>
      <path d={spark.area} fill="url(#{gid})" />
      <path
        d={spark.line}
        fill="none"
        stroke={color}
        stroke-width="1.75"
        vector-effect="non-scaling-stroke"
        stroke-linejoin="round"
      />
    </svg>
  {/if}
</div>
