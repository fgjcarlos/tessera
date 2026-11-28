<script>
  import Demo from './Demo.svelte';

  /** mode: 'variants' (variant × color matrix) | 'sizes' | 'icons' */
  let { mode = 'variants' } = $props();
  const variants = ['solid', 'soft', 'outline', 'ghost'];
  const colors = ['accent', 'neutral', 'success', 'warning', 'danger'];
  const sizes = ['sm', 'md', 'lg', 'xl'];
</script>

<div class="not-content gallery">
  {#if mode === 'variants'}
    <div class="matrix" style:--cols={colors.length}>
      <span></span>
      {#each colors as c}<span class="head">{c}</span>{/each}
      {#each variants as v}
        <span class="head row">{v}</span>
        {#each colors as c}
          <Demo
            type="button"
            bare
            log={false}
            width={400}
            props={{ label: 'Button', variant: v, color: c, size: 'md' }}
          />
        {/each}
      {/each}
    </div>
  {:else if mode === 'sizes'}
    <div class="row-flex">
      {#each sizes as s}
        <div class="item">
          <Demo
            type="button"
            bare
            log={false}
            width={400}
            props={{ label: s.toUpperCase(), icon: 'zap', size: s, fullWidth: false }}
          />
        </div>
      {/each}
    </div>
  {:else}
    <div class="row-flex">
      <div class="item">
        <Demo type="button" bare log={false} props={{ label: 'Start', icon: 'play', fullWidth: false }} />
      </div>
      <div class="item">
        <Demo
          type="button"
          bare
          log={false}
          props={{ label: 'Next', iconRight: 'arrow-right', variant: 'outline', color: 'neutral', fullWidth: false }}
        />
      </div>
      <div class="item">
        <Demo
          type="button"
          bare
          log={false}
          props={{ label: 'Saving', loading: true, variant: 'soft', fullWidth: false }}
        />
      </div>
      <div class="item">
        <Demo type="button" bare log={false} props={{ icon: 'power', variant: 'soft', color: 'danger' }} />
      </div>
      <div class="item">
        <Demo type="button" bare log={false} props={{ icon: 'settings', variant: 'ghost', color: 'neutral' }} />
      </div>
      <div class="item">
        <Demo
          type="button"
          bare
          log={false}
          props={{ icon: 'refresh-cw', variant: 'outline', color: 'neutral', size: 'sm' }}
        />
      </div>
    </div>
  {/if}
</div>

<style>
  .gallery {
    margin-block: 1.25rem;
    padding: 20px;
    border: 1px solid var(--sl-color-gray-5, var(--line));
    border-radius: 12px;
    background: var(--bg);
    overflow-x: auto;
  }
  .matrix {
    display: grid;
    grid-template-columns: 70px repeat(var(--cols), minmax(104px, 1fr));
    gap: 10px 12px;
    align-items: center;
    min-width: 620px;
  }
  .head {
    font: 600 11px/1 var(--font-sans);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--faint);
    text-align: center;
  }
  .head.row {
    text-align: left;
  }
  .row-flex {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px;
  }
  .gallery :global(.tessera-demo) {
    margin: 0;
  }
  .gallery :global(.tessera-demo .stage > div) {
    height: auto !important;
  }
</style>
