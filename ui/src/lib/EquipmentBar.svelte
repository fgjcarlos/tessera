<script>
  // An analog bar (ISA-101): the scale of a signal with its normal band and limit ticks, and the value as a marker.
  // The ticks are grey until the value is beyond them: colour only asks for attention (priority 2 beyond a lolo/hihi
  // limit, 3 beyond a lo/hi one). `scale` adds the numbers under the bar (faceplate).
  import { fraction, fmtVal, priVar } from './equipment.js';

  /** def: a signal definition (equipment.js); ev: its evaluation */
  let { def, ev, scale = false } = $props();
  const pct = (v) => `${(fraction(def, v) * 100).toFixed(2)}%`;
  const keys = ['lolo', 'lo', 'hi', 'hihi'];
  const ticks = $derived(
    keys
      .filter((k) => Number.isFinite(def[k]) && def[k] >= def.min && def[k] <= def.max)
      .map((k) => {
        const v = ev.v;
        const crossed = Number.isFinite(v) && (k[0] === 'h' ? v > def[k] : v < def[k]);
        return { k, at: pct(def[k]), color: crossed ? priVar(k.length === 4 ? 2 : 3) : undefined };
      }),
  );
  const band = $derived(
    def.band && def.band[1] > def.min && def.band[0] < def.max
      ? { left: pct(Math.max(def.min, def.band[0])), right: `${100 - fraction(def, def.band[1]) * 100}%` }
      : null,
  );
  const shown = $derived(ev.status === 'good' || ev.status === 'stale');
  const name = { lolo: 'LL', lo: 'L', hi: 'H', hihi: 'HH' };
  const limits = $derived(ticks.map((t) => `${name[t.k]} ${fmtVal(def, def[t.k])}`).join(' · '));
</script>

<div class="eb">
  <div class="track" class:none={!shown} role="img" aria-label="{def.label} {fmtVal(def, ev.v)} {def.unit ?? ''}">
    {#if band}<i class="band" style:left={band.left} style:right={band.right}></i>{/if}
    {#each ticks as t (t.k)}
      <i class="tick" class:hot={t.color} style:--tc={t.color}></i>
    {/each}
    {#if shown}
      <i
        class="mk"
        class:stale={ev.status === 'stale'}
        style:left={pct(ev.v)}
        style:--mc={ev.pri ? priVar(ev.pri) : undefined}
      ></i>
    {/if}
  </div>
  {#if scale}
    <div class="scale num">
      <span>{fmtVal(def, def.min)}</span><span>{limits}</span><span>{fmtVal(def, def.max)}</span>
    </div>
  {/if}
</div>

<style>
  .eb {
    min-width: 0;
  }
  .track {
    position: relative;
    height: 8px;
    margin: 7px 0 10px;
    border-radius: 4px;
    background: var(--surface-3);
  }
  .track.none {
    background: repeating-linear-gradient(135deg, var(--surface-3) 0 4px, transparent 4px 8px);
    box-shadow: inset 0 0 0 1px var(--line);
  }
  .band {
    position: absolute;
    top: 0;
    bottom: 0;
    background: color-mix(in srgb, var(--fg) 16%, transparent);
  }
  .tick {
    position: absolute;
    top: -3px;
    width: 2px;
    height: 14px;
    margin-left: -1px;
    border-radius: 1px;
    background: var(--tc, var(--muted));
    opacity: 0.85;
  }
  .tick.hot {
    opacity: 1;
  }
  .mk {
    position: absolute;
    top: -5px;
    width: 2px;
    height: 18px;
    margin-left: -1px;
    background: var(--mc, var(--fg));
    transition: left 0.6s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .mk::after {
    content: '';
    position: absolute;
    top: 100%;
    left: 50%;
    width: 9px;
    height: 6px;
    margin-left: -4.5px;
    background: var(--mc, var(--fg));
    clip-path: polygon(50% 0, 100% 100%, 0 100%);
  }
  .mk.stale {
    opacity: 0.45;
  }
  .scale {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    margin-top: 10px;
    font-size: 10.5px;
    color: var(--muted);
  }
  @media (prefers-reduced-motion: reduce) {
    .mk {
      transition: none;
    }
  }
</style>
