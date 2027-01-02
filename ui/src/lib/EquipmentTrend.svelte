<script>
  // An inline trend of one signal from the browser's own history (equipment.js, nothing comes from the server): the
  // normal band behind it, the limits that fall in the drawn range as dashed lines, the newest sample as a dot.
  import { trendGeometry } from './equipment.js';

  /** samples [[t, v]]; def: the signal; now: ms of the last sample drawn at the right edge; color: the line */
  let { samples = [], def, now, span, fixed, height = 34, color = 'var(--muted)' } = $props();
  const gid = $props.id();
  let w = $state(0);
  const g = $derived(w > 20 ? trendGeometry(samples, def, { now, span, fixed, w, h: height }) : null);
</script>

<div class="tr" bind:clientWidth={w} style:height="{height}px" style:color>
  {#if g}
    <svg width={w} {height} viewBox="0 0 {w} {height}" aria-hidden="true">
      {#if g.band}<rect x="0" y={g.band.y} width={w} height={g.band.h} class="band" />{/if}
      {#each g.lines as l (l.key)}
        <line x1="0" x2={w} y1={l.y} y2={l.y} class="lim" class:x={l.key.length === 4} />
      {/each}
      {#if g.path}
        <defs>
          <linearGradient id="eq-g-{gid}" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stop-color="currentColor" stop-opacity="0.22" />
            <stop offset="1" stop-color="currentColor" stop-opacity="0" />
          </linearGradient>
        </defs>
        <path d={g.area} fill="url(#eq-g-{gid})" />
        <path d={g.path} class="ln" />
        {#if g.last}<circle cx={g.last[0]} cy={g.last[1]} r="2.6" fill="currentColor" />{/if}
      {:else}
        <line x1="0" x2={w} y1={height - 3} y2={height - 3} class="lim" />
      {/if}
    </svg>
  {/if}
</div>

<style>
  .tr {
    min-width: 0;
  }
  svg {
    display: block;
    overflow: visible;
  }
  .band {
    fill: var(--fg);
    opacity: 0.055;
  }
  .lim {
    stroke: var(--line-strong);
    stroke-dasharray: 3 3;
  }
  .ln {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
</style>
