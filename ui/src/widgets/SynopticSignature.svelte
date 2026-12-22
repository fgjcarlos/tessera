<script>
  import { t } from '../lib/i18n.js';
  // State signature B · Rail (#113 S10, DESIGN.md "HMI: sinópticos" §3): a bar under the symbol. Colour only means alarm;
  // priority and acknowledgement have their own cue. A lazy chunk: Synoptic.svelte imports it on the first item that needs it.
  //   alarm   four segments, lit = urgency (P1 4 … P4 1); unacknowledged: solid and chasing, acknowledged: outlined, still
  //   bad     dashed empty rail   stale  fading dots   manual  solid rail and an M   locked  solid rail with end stops
  //   fault   solid red rail, an octagon ✖ badge on the corner and the word (the contour and tint are synoptic.css)
  //   #332 marks (`engine` from engineOf: small chips on the top edge): L<n> escalation level, 1st first-out, ‖ shelved (no urgency)
  let { kind, pri = 0, unack = false, stale = false, engine, x, y, w, h, style = '' } = $props();
  const label = {
    fault: 'Fault',
    bad: 'No data',
    stale: 'Stale value',
    manual: 'Manual mode',
    locked: 'Interlocked',
  };
  const chips = $derived([
    ...(engine?.level ? [{ t: `L${engine.level}`, l: t('Escalation level {n}', { n: engine.level }) }] : []),
    ...(engine?.firstOut ? [{ t: '1st', l: t('First-out') }] : []),
    ...(engine?.shelved ? [{ t: 'sh', l: t('Shelved') }] : []),
  ]);
  const marks = $derived(chips.map((c) => c.l).join(', '));
  const top = $derived(y + h + 5);
  const seg = $derived(Math.max(2, (w - 14) / 4));
  const k = $derived(Math.max(0.6, Math.min(1, Math.min(w, h) / 80))); // the badge shrinks with a small symbol
</script>

<g
  class="r"
  class:ack={!unack}
  class:still={stale}
  {style}
  role={kind === 'marks' ? undefined : 'img'}
  aria-label={kind === 'alarm'
    ? t(unack ? 'Alarm priority {n}, unacknowledged' : 'Alarm priority {n}, acknowledged', { n: pri })
    : kind === 'marks'
      ? undefined
      : t(label[kind])}
>
  {#if kind === 'marks'}
    <!-- marks only -->
  {:else if kind === 'fault'}
    <rect class="flt" x={x + 4} y={top} width={w - 8} height="3.5" rx="1.75" />
    <g class="bdg" transform="translate({x + w - 2} {y + 6}) scale({k})">
      <polygon points="-3.8,-9.2 3.8,-9.2 9.2,-3.8 9.2,3.8 3.8,9.2 -3.8,9.2 -9.2,3.8 -9.2,-3.8" />
      <path d="M-3.4-3.4L3.4 3.4M3.4-3.4L-3.4 3.4" />
    </g>
    <text class="word" x={x + w / 2} y={top + 14} text-anchor="middle">{t('Fault')}</text>
  {:else if kind === 'locked'}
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
{#if chips.length}
  <g class="mk" role="img" aria-label={marks}>
    {#each chips as c, i (c.t)}
      <g transform="translate({x + 2 + i * 26} {y - 13})">
        <rect class="chip" class:sh={c.t === 'sh'} width="24" height="11" rx="3" />
        {#if c.t === 'sh'}
          <path class="pause" d="M9.5 3V8M14.5 3V8" />
        {:else}
          <text class="ct" x="12" y="5.8" text-anchor="middle" dominant-baseline="central">{c.t}</text>
        {/if}
      </g>
    {/each}
  </g>
{/if}

<style>
  .r,
  .mk {
    pointer-events: none;
  }
  .chip {
    fill: var(--surface);
    stroke: var(--line-strong);
    stroke-width: 1;
  }
  .chip.sh {
    stroke-dasharray: 2 2;
  }
  .ct {
    fill: var(--fg);
    font-size: 8px;
    font-weight: 700;
  }
  .pause {
    fill: none;
    stroke: var(--muted);
    stroke-width: 1.6;
    stroke-linecap: round;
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
  /* a fault is always the priority 1 red, whatever the item's own colour */
  .flt {
    fill: var(--hmi-alarm-1);
  }
  .bdg polygon {
    fill: var(--hmi-alarm-1);
    stroke: var(--surface);
    stroke-width: 1.5;
  }
  .bdg path {
    fill: none;
    stroke: var(--alarm-fg);
    stroke-width: 1.9;
    stroke-linecap: round;
  }
  .word {
    fill: var(--fg);
    font-size: 9px;
    font-weight: 700;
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
