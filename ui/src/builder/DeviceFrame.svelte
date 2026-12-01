<script>
  // The page being edited, inside a frame as wide as the chosen device (#104). Desktop: no frame,
  // the page takes the window as it always did. The dashboard's layout breakpoints are @media rules
  // (PageView.svelte, tokens.css): they follow the window. The frame is a named container and carries
  // the same layout rules for its own width, below. They are `!important` on purpose: the window's
  // @media rules are still active inside the frame (a 1440 px window matches the desktop ones, a
  // 700 px window the phone ones) and must lose whatever their specificity, so every property those
  // rules set is set again here, per device. Keep this block in step with them: an e2e spec
  // (preview-parity) compares the preview with a real window of the same width.
  import { DEVICES, preview, frameWidth } from './preview.svelte.js';

  let { children } = $props();
  const dev = $derived(DEVICES.find((d) => d.id === preview.device));
</script>

{#if dev?.width}
  <div class="device-frame" data-device-frame={dev.id} style:width="{frameWidth()}px">
    {@render children()}
  </div>
{:else}
  {@render children()}
{/if}

<style>
  .device-frame {
    /* the width is the content box: that is what the layout sees */
    box-sizing: content-box;
    container: device / inline-size;
    margin-inline: auto;
    padding: 16px;
    border: 2px solid var(--line-strong);
    border-radius: 28px;
    background: var(--bg);
    box-shadow: var(--shadow);
  }

  /* tablet (768–1023 px) and phone (< 768 px): the page is one column of regions, no fit-to-screen,
     no sticky sidebar (PageView: the min-width 1024 rules) */
  @container device (max-width: 1023px) {
    :global(.device-frame .page-grid) {
      grid-template-areas: var(--areas-sm) !important;
      grid-template-columns: minmax(0, 1fr) !important;
      grid-template-rows: none !important;
    }
    :global(.device-frame .page-grid.fit .region) {
      display: block !important;
    }
    :global(.device-frame .page-grid.fit .board.fill) {
      flex: initial !important;
      overflow: visible !important;
      grid-auto-rows: var(--row-h, 104px) !important;
    }
    :global(.device-frame .region.sticky-side) {
      position: relative !important;
      top: auto !important;
      align-self: auto !important;
    }
  }

  /* tablet: the dashboard grid (tokens.css, PageView: the min-width 768 rules), free placement, no phone order */
  @container device (min-width: 768px) and (max-width: 1023px) {
    :global(.device-frame .board) {
      gap: 16px !important;
    }
    :global(.device-frame .board:not(.stack)) {
      grid-template-columns: repeat(var(--grid-cols, 12), minmax(0, 1fr)) !important;
    }
    :global(.device-frame .cell) {
      grid-column: span var(--w) !important;
      grid-row: span var(--h) !important;
      order: 0 !important;
    }
    :global(.device-frame .cell.placed) {
      grid-column: var(--cs) / span var(--w) !important;
      grid-row: var(--rs) / span var(--h) !important;
    }
    :global(.device-frame .board.editing:not(.stack)) {
      background-image: linear-gradient(
        to right,
        color-mix(in srgb, var(--accent) 6%, transparent) 0 calc(100% - 16px),
        transparent 0
      ) !important;
      background-size: calc((100% + 16px) / var(--grid-cols, 12)) 100% !important;
    }
    :global(.device-frame .board.editing:not(.stack):not(.fill)) {
      background-image:
        linear-gradient(to bottom, transparent 0 var(--row-h), var(--bg) var(--row-h) calc(var(--row-h) + 16px)),
        linear-gradient(to right, color-mix(in srgb, var(--accent) 6%, transparent) 0 calc(100% - 16px), transparent 0) !important;
      background-size:
        100% calc(var(--row-h) + 16px),
        calc((100% + 16px) / var(--grid-cols, 12)) 100% !important;
    }
  }

  /* phone: 4 columns, compact widgets take half (--w-sm), the phone order and height */
  @container device (max-width: 767px) {
    :global(.device-frame .board) {
      gap: 12px !important;
    }
    :global(.device-frame .board:not(.stack)) {
      grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
      background-image: none !important;
    }
    :global(.device-frame .cell) {
      grid-column: span var(--w-sm) !important;
      grid-row: span var(--h-sm, var(--h)) !important;
      order: var(--po) !important;
    }
  }
</style>
