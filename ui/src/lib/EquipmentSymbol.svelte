<script module>
  // A symbol of the synoptic library (ui/symbols/core, S2) as the picture of an equipment card. Its own chunk: a tank
  // or pump card draws its glyph inline (EquipmentGlyph) and never loads this. The SVGs are fetched once per id.
  import { iconConfig } from './Icon.svelte';

  const cache = new Map();
  const load = (name) => {
    if (!cache.has(name))
      cache.set(
        name,
        /^[a-z][a-z0-9-]*$/.test(name)
          ? fetch(`${iconConfig.base.replace(/icons\/$/, '')}symbols/core/${name}.svg`)
              .then((r) => (r.ok ? r.text() : ''))
              .then((t) => t.match(/<svg[^>]*viewBox="([^"]+)"[^>]*>([\s\S]*)<\/svg>/))
              .then((m) => (m ? { vb: m[1], inner: m[2] } : null))
              .catch(() => null)
          : Promise.resolve(null),
      );
    return cache.get(name);
  };
</script>

<script>
  // Bound to the state like the synoptic's symbols: its colour is the card's (`--c`, through the parts' --sym-state),
  // a `level` part fills with `level` (0–1) and a rotor turns while `running`.
  let { symbol, level, running = false } = $props();
  let sym = $state(null);
  $effect(() => {
    let live = true;
    load(symbol).then((v) => live && (sym = v));
    return () => (live = false);
  });
</script>

{#if sym}
  <svg viewBox={sym.vb} aria-hidden="true" class:run={running} style:--lv={level ?? 0}>{@html sym.inner}</svg>
{:else}
  <svg viewBox="0 0 80 90" aria-hidden="true"></svg>
{/if}

<style>
  svg {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    --sym-state: var(--c);
  }
  svg :global([data-part='level']) {
    scale: 1 var(--lv);
    transform-box: fill-box;
    transform-origin: 50% 100%;
    transition: scale 0.7s cubic-bezier(0.16, 1, 0.3, 1);
  }
  :global([data-eq]) svg :global([data-part='level']) {
    fill: var(--series-5) !important; /* the water is blue in the classic theme, as in the tank */
    fill-opacity: 0.6 !important;
  }
  svg :global([data-part='rotor']) {
    transform-box: fill-box;
    transform-origin: 50% 50%;
  }
  svg.run :global([data-part='rotor']) {
    animation: sym-spin 2.4s linear infinite;
  }
  @keyframes sym-spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    svg.run :global([data-part='rotor']),
    svg :global([data-part='level']) {
      animation: none;
      transition: none;
    }
  }
</style>
