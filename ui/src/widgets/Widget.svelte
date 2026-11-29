<script>
  // Renders a widget, or a skeleton of the same size while its component loads.
  import { components, failed, load, known } from './index.svelte.js';

  let { w } = $props();
  const C = $derived(components[w.type]);
  $effect(() => {
    if (!C) load(w.type);
  });
</script>

{#if C}
  <C {w} />
{:else if known(w.type)}
  <div class="tile skel" class:failed={failed[w.type]} aria-busy={!failed[w.type]} aria-label={w.props?.label}>
    {#if failed[w.type]}
      <span>Couldn't load this widget.</span>
      <button onclick={() => location.reload()}>Reload</button>
    {/if}
  </div>
{/if}

<style>
  .skel {
    position: relative;
    height: 100%;
    overflow: hidden;
  }
  .skel:not(.failed)::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(100deg, transparent 30%, var(--surface-2) 50%, transparent 70%);
    background-size: 200% 100%;
    animation: skel 1.4s ease-in-out infinite;
    opacity: 0.7;
  }
  @keyframes skel {
    from {
      background-position: 150% 0;
    }
    to {
      background-position: -50% 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .skel::after {
      animation: none;
    }
  }
  .failed {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    font-size: 12.5px;
    color: var(--muted);
  }
  .failed button {
    color: var(--accent);
    font-weight: 600;
  }
</style>
