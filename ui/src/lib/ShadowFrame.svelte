<script module>
  /** The base style of the Shadow DOM: the theme's text, inherited. */
  export const BASE =
    ':host{display:block;overflow:auto;color:var(--fg);font:inherit;font-size:14px;line-height:1.4}' +
    '*,*::before,*::after{box-sizing:border-box}';
</script>

<script>
  // The tile around code that is not ours (Template, Extension): label, the element its Shadow DOM goes in, and its error.
  import Icon from './Icon.svelte';

  /** `p.frame: false`: no background, border or padding, the content is the tile. `error`: { title?, text }. */
  let { p, host = $bindable(), loading = '', error = null } = $props();
  const header = $derived(!!(p.label || p.icon));
  const framed = $derived(p.frame !== false);
</script>

<div class="frame" class:tile={framed} class:opacity-50={p.disabled}>
  {#if header}
    <header>
      {#if p.icon}<Icon name={p.icon} size={15} class="shrink-0 text-muted" />{/if}
      <span class="title" data-inline="label">{p.label}</span>
    </header>
  {/if}
  <div class="body" class:under={header} class:bare={!framed} bind:this={host}></div>
  {#if loading}
    <div class="loading" aria-live="polite">{loading}</div>
  {/if}
  {#if error}
    <div class="err" role="alert">
      <Icon name="circle-alert" size={14} class="shrink-0" />
      <span>
        {#if error.title}<b>{error.title}:</b>{/if}
        {error.text}
      </span>
    </div>
  {/if}
</div>

<style>
  .frame {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
  }
  .frame:not(.tile) header {
    padding-inline: 2px;
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 16px 4px;
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    font-size: 13px;
    font-weight: 500;
    color: var(--muted);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  /* the page's reset wins over :host, so the padding lives here; the content
     sets :host { --tile-pad: 0 } to go edge to edge */
  .body {
    flex: 1;
    min-height: 0;
    padding: var(--tile-pad, calc(14px * var(--pad-k)) calc(16px * var(--pad-k)));
  }
  .body.under {
    padding: var(--tile-pad, calc(2px * var(--pad-k)) calc(16px * var(--pad-k)) calc(14px * var(--pad-k)));
  }
  .body.bare {
    padding: var(--tile-pad, 0);
  }
  .loading {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    font-size: 12.5px;
    color: var(--faint);
    pointer-events: none;
  }
  .err {
    position: absolute;
    inset: auto 8px 8px;
    display: flex;
    align-items: flex-start;
    gap: 6px;
    max-height: calc(100% - 16px);
    overflow: auto;
    padding: 8px 10px;
    border-radius: var(--r-8);
    border: 1px solid color-mix(in srgb, var(--alarm) 45%, transparent);
    background: color-mix(in srgb, var(--alarm) 12%, var(--surface));
    color: var(--fg);
    font-size: 12.5px;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  .err :global(svg) {
    margin-top: 1px;
    color: var(--alarm);
  }
</style>
