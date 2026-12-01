<script>
  // The page being edited, inside a frame as wide as the chosen device (#104). Desktop: no frame,
  // the page takes the window as it always did. The frame is the page's container (container-type),
  // so the layout breakpoints react to its width, not the window's.
  import { DEVICES, preview } from './preview.svelte.js';

  let { children } = $props();
  const dev = $derived(DEVICES.find((d) => d.id === preview.device));
</script>

{#if dev?.width}
  <div class="device-frame" data-device-frame={dev.id} style:width="{dev.width}px">
    {@render children()}
  </div>
{:else}
  {@render children()}
{/if}

<style>
  .device-frame {
    /* the width is the content box: that is what the layout sees */
    box-sizing: content-box;
    container-type: inline-size;
    margin-inline: auto;
    padding: 16px;
    border: 2px solid var(--line-strong);
    border-radius: 28px;
    background: var(--bg);
    box-shadow: var(--shadow);
  }
</style>
