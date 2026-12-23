<script>
  // The symbol of an equipment card (the core tank and pump drawings, inline so the card needs no fetch; any other
  // library symbol comes from its own lazy chunk, EquipmentSymbol): in the
  // colour of its state (`tone`: grey, green for classic, the priority's when abnormal; the water is blue in the
  // classic theme, see `[data-eq]` in equipment.css), plus a rail of four segments that says how urgent it is without
  // colour (DESIGN.md "Firma de estado": P1 four … P4 one). A tank shows its level; a running pump turns its rotor.
  import { priVar } from './equipment.js';

  /** symbol: a library id ('tank' and 'pump' are drawn here); level 0–1; running; pri 0–3; tone: a CSS colour; width in px */
  let { symbol = 'tank', level, running = false, pri = 0, tone, width = 44, quiet = false } = $props();
  const color = $derived(tone ?? priVar(pri));
  const tank = $derived(symbol === 'tank');
  const pump = $derived(symbol === 'pump');
  let Sym = $state(null);
  $effect(() => {
    if (!tank && !pump && !Sym) import('./EquipmentSymbol.svelte').then((m) => (Sym = m.default));
  });
  const lit = $derived(pri ? 5 - pri : 0);
</script>

<span class="gl" class:alarm={pri > 0} style:--c={color} style:width="{width}px" class:quiet>
  {#if tank}
    <svg viewBox="0 0 80 120" aria-hidden="true">
      <path class="fill" d="M10 28A30 18 0 0 1 70 28V92A30 18 0 0 1 10 92Z" />
      <path class="lvl fill" style:--lv={level ?? 0} d="M11 28H69V92A29 17 0 0 1 11 92Z" />
      <g class="line">
        <path d="M10 28A30 18 0 0 1 70 28V92A30 18 0 0 1 10 92Z" />
        <path d="M36 10.2V3M44 10.2V3M32 1.5H48M36 109.8V117M44 109.8V117M32 118.5H48" />
      </g>
      <path class="soft" d="M10 28H70M10 92H70" />
      <path class="ticks" d="M60 44H69M64 64H69M60 84H69" />
    </svg>
  {:else if pump}
    <svg viewBox="0 0 80 90" aria-hidden="true" class:run={running}>
      <g class="fill">
        <circle cx="40" cy="50" r="30" />
        <rect x="62" y="6" width="8" height="23.6" />
        <rect x="18" y="84" width="44" height="6" />
      </g>
      <g class="line">
        <circle cx="40" cy="50" r="30" />
        <path d="M0 46H10.3M0 54H10.3M3 42V58M70 50V6M62 29.6V6M58 5H74" />
        <path d="M29 77.9L24 84H56L51 77.9" />
        <rect x="18" y="84" width="44" height="6" />
      </g>
      <circle class="soft" cx="40" cy="50" r="22" />
      <g class="rotor line" stroke-width="1.2" stroke-linecap="round">
        <circle cx="40" cy="50" r="16" stroke-width="1" />
        <path d="M40 45C41 41 43 38 47 36.3" />
        <path d="M40 45C41 41 43 38 47 36.3" transform="rotate(60 40 50)" />
        <path d="M40 45C41 41 43 38 47 36.3" transform="rotate(120 40 50)" />
        <path d="M40 45C41 41 43 38 47 36.3" transform="rotate(180 40 50)" />
        <path d="M40 45C41 41 43 38 47 36.3" transform="rotate(240 40 50)" />
        <path d="M40 45C41 41 43 38 47 36.3" transform="rotate(300 40 50)" />
      </g>
      <circle cx="40" cy="50" r="3" fill="currentColor" stroke="none" />
    </svg>
  {:else if Sym}
    <Sym {symbol} {level} {running} />
  {:else}
    <svg viewBox="0 0 80 90" aria-hidden="true"></svg>
  {/if}
  <span class="rail" aria-hidden="true">
    {#each [0, 1, 2, 3] as i (i)}<i class:on={i < lit}></i>{/each}
  </span>
</span>

<style>
  .gl {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    flex: none;
    color: var(--fg);
  }
  svg {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
  }
  .fill {
    fill: var(--c);
    fill-opacity: 0.09;
    stroke: none;
  }
  .line {
    stroke: var(--c);
  }
  .soft {
    stroke: var(--c);
    stroke-opacity: 0.5;
    stroke-width: 1;
  }
  .ticks {
    stroke-width: 1;
    opacity: 0.65;
  }
  .lvl {
    fill-opacity: 0.38;
    transform-box: fill-box;
    transform-origin: 50% 100%;
    transform: scaleY(var(--lv, 0));
    transition: transform 0.7s cubic-bezier(0.16, 1, 0.3, 1);
  }
  svg.run .fill {
    fill-opacity: 0.2;
  }
  .rotor {
    transform-box: fill-box;
    transform-origin: 50% 50%;
  }
  svg.run .rotor {
    animation: eq-spin 2.4s linear infinite;
  }
  .quiet {
    opacity: 0.55;
  }
  .rail {
    display: flex;
    gap: 3px;
    height: 4px;
  }
  .gl:not(.alarm) .rail {
    visibility: hidden; /* the urgency rail only speaks when there is an alarm; its room stays */
  }
  .rail i {
    width: 8px;
    border-radius: 1.5px;
    background: var(--line-strong);
  }
  .rail i.on {
    background: var(--c);
  }
  @keyframes eq-spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    svg.run .rotor {
      animation: none;
    }
    .lvl {
      transition: none;
    }
  }
</style>
