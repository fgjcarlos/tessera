<script>
  import { Tween } from 'svelte/motion';
  import { cubicOut } from 'svelte/easing';
  import { t } from '../lib/i18n.js';
  import { fmt, level, levelColor } from '../lib/format.js';

  let { w } = $props();
  const p = $derived(w.props);
  const v = $derived(w.state?.value);
  const has = $derived(typeof v === 'number' && Number.isFinite(v));
  const lvl = $derived(level(v, p.warn, p.alarm));

  // 240° sweep, angles in degrees clockwise from 12 o'clock.
  const A0 = -120,
    A1 = 120,
    CX = 100,
    CY = 96,
    R = 78;
  const frac = (x) => Math.min(1, Math.max(0, (x - p.min) / (p.max - p.min || 1)));
  const ang = (f) => A0 + (A1 - A0) * f;
  const pt = (a, r = R) => [CX + r * Math.sin((a * Math.PI) / 180), CY - r * Math.cos((a * Math.PI) / 180)];
  function arc(a0, a1, r = R) {
    if (a1 - a0 < 0.01) return '';
    const [x0, y0] = pt(a0, r),
      [x1, y1] = pt(a1, r);
    return `M${x0},${y0}A${r},${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1},${y1}`;
  }

  const tw = new Tween(0, { duration: 500, easing: cubicOut });
  $effect(() => {
    tw.target = has ? frac(v) : 0;
  });

  const zones = $derived.by(() => {
    const z = [];
    if (p.warn != null) z.push({ from: frac(p.warn), to: p.alarm != null ? frac(p.alarm) : 1, c: 'var(--warn)' });
    if (p.alarm != null) z.push({ from: frac(p.alarm), to: 1, c: 'var(--alarm)' });
    return z;
  });
</script>

<div class="tile flex h-full flex-col px-(--pad-lg) pt-(--pad) pb-(--pad-sm)">
  <div class="flex items-center justify-between gap-2">
    <span class="truncate text-[13px] font-medium text-muted" data-inline="label">{p.label}</span>
    {#if lvl !== 'ok'}
      <span
        class="rounded-(--r-4) px-1.5 py-px text-[10px] font-semibold tracking-wide uppercase"
        style:color={levelColor[lvl]}
        style:background="color-mix(in srgb, {levelColor[lvl]} 15%, transparent)"
      >
        {t(lvl)}
      </span>
    {/if}
  </div>
  <div class="relative min-h-0 flex-1">
    <svg
      viewBox="8 8 184 150"
      class="absolute inset-0 size-full"
      role="img"
      aria-label="{p.label}: {fmt(v, p.decimals)} {p.unit}"
    >
      <path d={arc(A0, A1)} fill="none" stroke="var(--surface-3)" stroke-width="12" stroke-linecap="round" />
      {#each zones as z}
        <path
          d={arc(ang(z.from), ang(z.to), R - 13)}
          fill="none"
          stroke={z.c}
          stroke-width="2.5"
          stroke-linecap="round"
          opacity="0.8"
        />
      {/each}
      {#if has}
        <path
          d={arc(A0, ang(tw.current))}
          fill="none"
          stroke={levelColor[lvl]}
          stroke-width="12"
          stroke-linecap="round"
          class="transition-[stroke] duration-300"
        />
      {/if}
      <text
        x={CX}
        y={CY + 6}
        text-anchor="middle"
        class="num"
        fill="var(--fg)"
        font-size="34"
        font-weight="600"
        letter-spacing="-0.5"
      >
        {fmt(v, p.decimals)}
      </text>
      <text x={CX} y={CY + 26} text-anchor="middle" fill="var(--muted)" font-size="12">{p.unit}</text>
      <text x={pt(A0)[0]} y={pt(A0)[1] + 20} text-anchor="middle" class="num" fill="var(--faint)" font-size="10.5">
        {fmt(p.min, 0)}
      </text>
      <text x={pt(A1)[0]} y={pt(A1)[1] + 20} text-anchor="middle" class="num" fill="var(--faint)" font-size="10.5">
        {fmt(p.max, 0)}
      </text>
    </svg>
  </div>
</div>
