<script>
  // The page being edited, inside a frame as wide as the chosen device (#104). Desktop: no frame,
  // the page takes the window as it always did. The dashboard's layout breakpoints are @media rules
  // (PageView.svelte, tokens.css): they follow the window. The frame is a named container and carries
  // the same layout rules for its own width, below. They are `!important` on purpose: the window's
  // @media rules are still active inside the frame (a 1440 px window matches the desktop ones, a
  // 700 px window the phone ones) and must lose whatever their specificity, so every property those
  // rules set is set again here, per device. Keep this block in step with them: an e2e spec
  // (preview-parity) compares the preview with a real window of the same width.
  import { preview, frameWidth, setSize } from './preview.svelte.js';

  let { children } = $props();
  // The frame is centered: its edge follows the pointer, so the width changes by twice the move. The
  // height hangs from the top.
  let from = null;

  function down(e, dx, dy) {
    e.currentTarget.setPointerCapture(e.pointerId);
    from = { x: e.clientX, y: e.clientY, w: preview.width, h: preview.height, dx, dy };
  }
  function move(e) {
    if (!from) return;
    const w = from.dx ? from.w + 2 * (e.clientX - from.x) : from.w;
    setSize(w, from.dy ? from.h + (e.clientY - from.y) : from.h);
  }
  const up = () => (from = null);
  function key(e, dx, dy) {
    const [x, y] = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key] ?? [];
    if (x === undefined || (x && !dx) || (y && !dy)) return;
    e.preventDefault();
    const step = e.shiftKey ? 50 : 10;
    setSize(preview.width + x * step, preview.height + y * step);
  }
</script>

{#if frameWidth()}
  <div class="device-wrap">
    <div
      class="device-frame"
      data-device-frame={preview.device}
      style:width="{frameWidth()}px"
      style:height="{preview.height}px"
    >
      {@render children()}
    </div>
    <button
      class="grip e"
      aria-label="Frame width"
      title="Drag to resize"
      onpointerdown={(e) => down(e, 1, 0)}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      onkeydown={(e) => key(e, 1, 0)}
    ></button>
    <button
      class="grip s"
      aria-label="Frame height"
      title="Drag to resize"
      onpointerdown={(e) => down(e, 0, 1)}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      onkeydown={(e) => key(e, 0, 1)}
    ></button>
    <button
      class="grip se"
      aria-label="Frame size"
      title="Drag to resize"
      onpointerdown={(e) => down(e, 1, 1)}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      onkeydown={(e) => key(e, 1, 1)}
    ></button>
  </div>
{:else}
  {@render children()}
{/if}

<style>
  .device-wrap {
    position: relative;
    width: fit-content;
    margin-inline: auto;
  }
  .device-frame {
    /* the width is the content box: that is what the layout sees; the page scrolls inside the height */
    box-sizing: content-box;
    container: device / inline-size;
    overflow: auto;
    padding: 16px;
    border: 2px solid var(--line-strong);
    border-radius: 28px;
    background: var(--bg);
    box-shadow: var(--shadow);
  }

  /* the resize grips sit outside the scrolling frame, on its edges and corner */
  .grip {
    position: absolute;
    padding: 0;
    border: 0;
    background: transparent;
    touch-action: none;
  }
  .grip::after {
    content: '';
    position: absolute;
    border-radius: 3px;
    background: var(--line-strong);
    transition: background-color 0.15s;
  }
  .grip:hover::after,
  .grip:focus-visible::after {
    background: var(--accent);
  }
  .grip.e {
    right: -12px;
    top: 28px;
    bottom: 28px;
    width: 12px;
    cursor: ew-resize;
  }
  .grip.e::after {
    left: 4px;
    top: calc(50% - 20px);
    width: 4px;
    height: 40px;
  }
  .grip.s {
    bottom: -12px;
    left: 28px;
    right: 28px;
    height: 12px;
    cursor: ns-resize;
  }
  .grip.s::after {
    top: 4px;
    left: calc(50% - 20px);
    width: 40px;
    height: 4px;
  }
  .grip.se {
    right: -12px;
    bottom: -12px;
    width: 20px;
    height: 20px;
    cursor: nwse-resize;
  }
  .grip.se::after {
    left: 4px;
    top: 4px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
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
