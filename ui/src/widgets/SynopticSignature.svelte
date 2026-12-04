<script>
  // State signature B · Rail (#113 S10, DESIGN.md "HMI: sinópticos" §3): a bar under the symbol. Colour only means alarm;
  // priority and acknowledgement have their own cue. A lazy chunk: Synoptic.svelte imports it on the first item that needs it.
  //   alarm   four segments, lit = urgency (P1 4 … P4 1); unacknowledged: solid and chasing, acknowledged: outlined, still
  //   bad     dashed empty rail   stale  fading dots   manual  solid rail and an M   locked  solid rail with end stops
  let { kind, pri = 0, unack = false, stale = false, x, y, w, h, style = '' } = $props();
  const label = {
    bad: 'No data',
    stale: 'Stale value',
    manual: 'Manual mode',
    locked: 'Interlocked',
  };
  const top = $derived(y + h + 5);
  const seg = $derived(Math.max(2, (w - 14) / 4));
</script>

<g
  class="r"
  class:ack={!unack}
  class:still={stale}
  {style}
  role="img"
  aria-label={kind === 'alarm' ? `Alarm priority ${pri}, ${unack ? 'unacknowledged' : 'acknowledged'}` : label[kind]}
>
  {#if kind === 'locked'}
    <rect class="solid" x={x + 4} y={top + 0.5} width={w - 8} height="2.5" rx="1.25" />
    <path class="tick" d="M{x + 4} {top - 3}V{top + 6.5}M{x + w - 4} {top - 3}V{top + 6.5}" />
  {:else if kind === 'manual'}
    <rect class="solid" x={x + 4} y={top + 0.5} width={Math.max(2, w - 22)} height="2.5" rx="1.25" />
    <text class="m" x={x + w - 4} y={top + 2.4} text-anchor="end" dominant-baseline="central">M</text>
  {:else}
    {#each [0, 1, 2, 3] as i}
      <rect
        class={kind === 'alarm' ? (i < 5 - pri ? 'on' : 'off') : kind}
        x={x + 4 + i * (seg + 2)}
        y={top}
        width={seg}
        height="3.5"
        rx="1.75"
        style="--i:{i}"
      />
    {/each}
  {/if}
</g>

<style>
  .r {
    pointer-events: none;
  }
  .on {
    fill: var(--sym-state);
  }
  .off {
    fill: var(--line-strong);
  }
  .ack .on {
    fill: color-mix(in srgb, var(--sym-state) 28%, var(--surface));
    stroke: var(--sym-state);
    stroke-width: 1;
  }
  .bad {
    fill: none;
    stroke: var(--faint);
    stroke-width: 1;
    stroke-dasharray: 2 2;
  }
  .stale {
    fill: var(--muted);
    opacity: calc(0.7 - var(--i) * 0.19);
  }
  .solid {
    fill: var(--fg);
    opacity: 0.75;
  }
  .tick {
    fill: none;
    stroke: var(--fg);
    stroke-width: 1.5;
    stroke-linecap: round;
  }
  .m {
    fill: var(--fg);
    font-size: 8px;
    font-weight: 700;
  }
  @media (prefers-reduced-motion: no-preference) {
    .r:not(.ack):not(.still) .on {
      animation: chase 1.4s ease-in-out infinite;
      animation-delay: calc(var(--i) * 0.14s);
    }
    @keyframes chase {
      50% {
        opacity: 0.3;
      }
    }
  }

  /* no data (the dashed rail is the cue): a dashed contour and a hatched tint, on the item itself */
  :global(.sy-item.is-bad [data-part='body']) {
    stroke-dasharray: 4 3;
  }
  :global(.sy-item.is-bad [data-part='fill']),
  :global(.sy-item.is-bad [data-part='level']) {
    fill: var(--hatch) !important;
    fill-opacity: 1 !important;
  }
</style>
