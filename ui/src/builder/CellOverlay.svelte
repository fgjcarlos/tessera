<script>
  // Builder only: the move/resize layer over a widget in edit mode.
  import { layout, discardCreated, startInline } from '../lib/layout.svelte.js';
  import { REGIONS } from '../lib/regions.js';
  import InlineEditor from './InlineEditor.svelte';

  let { w, g, region, ed } = $props();
  const stack = $derived(REGIONS[region].kind === 'stack');

  // Double-click edits in place the text under the pointer (marked `data-inline` by the widget), else its first one.
  function edit(e) {
    const cell = e.currentTarget.parentElement;
    const hit = document.elementsFromPoint(e.clientX, e.clientY).find((n) => n.dataset?.inline && cell.contains(n));
    startInline(w, hit?.dataset.inline);
  }
</script>

<div
  class="edit-overlay"
  class:active={layout.dragging === w.id}
  class:selected={layout.selected.includes(w.id)}
  onpointerdown={(e) => ed.startMove(e, w)}
  ondblclick={edit}
  role="button"
  tabindex="-1"
  aria-label="Move {ed.label(w)}"
>
  <span class="chip" class:show={w.pending}>
    {#if w.pending}<span class="badge">{w.applied ? 'not deployed' : 'new'}</span>{/if}
    <span class="chip-type">{w.type}</span>
    <span class="chip-name">{ed.label(w)}</span>
    <span class="chip-size">{stack ? `↕${g.height}` : `${g.width}×${g.height}`}</span>
  </span>
  {#if w.pending && !w.applied}
    <button
      class="discard"
      onpointerdown={(e) => e.stopPropagation()}
      onclick={() => discardCreated(w.id)}
      title="Discard this new widget"
      aria-label="Discard {ed.label(w)}"
    >
      ×
    </button>
  {/if}
  <span
    class="resize"
    onpointerdown={(e) => ed.startResize(e, w, region)}
    role="button"
    tabindex="-1"
    aria-label="Resize {ed.label(w)}"
  ></span>
</div>
{#if layout.inline?.id === w.id}<InlineEditor {w} prop={layout.inline.key} />{/if}

<style>
  .edit-overlay {
    position: absolute;
    inset: 0;
    z-index: 5;
    border-radius: 14px;
    cursor: grab;
    touch-action: none;
    outline: 1.5px dashed transparent;
    outline-offset: -1px;
    transition:
      outline-color 0.15s,
      background-color 0.15s,
      box-shadow 0.15s;
  }
  .edit-overlay:hover {
    outline-color: color-mix(in srgb, var(--accent) 70%, transparent);
    background: color-mix(in srgb, var(--accent) 4%, transparent);
  }
  .edit-overlay.selected {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
    background: color-mix(in srgb, var(--accent) 7%, transparent);
  }
  .edit-overlay.selected .chip,
  .edit-overlay.selected .resize {
    opacity: 1;
  }
  .edit-overlay.active {
    cursor: grabbing;
    outline: 2px solid var(--accent);
    background: color-mix(in srgb, var(--accent) 8%, transparent);
    box-shadow: 0 18px 40px -12px rgb(0 0 0 / 0.45);
  }
  .chip {
    position: absolute;
    top: 8px;
    left: 8px;
    display: flex;
    align-items: center;
    gap: 6px;
    max-width: calc(100% - 16px);
    padding: 3px 8px;
    border-radius: 999px;
    background: var(--surface-3);
    border: 1px solid var(--line-strong);
    font-size: 11px;
    line-height: 1.4;
    color: var(--muted);
    pointer-events: none;
    white-space: nowrap;
    opacity: 0;
    transition: opacity 0.15s;
  }
  .edit-overlay:hover .chip,
  .edit-overlay.active .chip {
    opacity: 1;
  }
  .chip.show {
    opacity: 1;
  }
  .badge {
    padding: 0 6px;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-fg);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  :global(.cell.pending) > .edit-overlay {
    outline: 1.5px dashed color-mix(in srgb, var(--accent) 80%, transparent);
    background: color-mix(in srgb, var(--accent) 5%, transparent);
  }
  .discard {
    position: absolute;
    top: 6px;
    right: 6px;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    background: var(--surface-3);
    color: var(--muted);
    font-size: 16px;
    line-height: 1;
    cursor: pointer;
  }
  .discard:hover {
    border-color: var(--alarm);
    color: var(--alarm);
  }
  .chip-type {
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--accent);
  }
  .chip-name {
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--fg);
  }
  .chip-size {
    font-variant-numeric: tabular-nums;
  }
  .resize {
    position: absolute;
    right: 4px;
    bottom: 4px;
    width: 18px;
    height: 18px;
    border-radius: 6px;
    cursor: nwse-resize;
    background:
      linear-gradient(
          135deg,
          transparent 0 55%,
          var(--muted) 55% 62%,
          transparent 62% 72%,
          var(--muted) 72% 79%,
          transparent 79%
        )
        no-repeat center / 12px 12px,
      var(--surface-3);
    border: 1px solid var(--line-strong);
    opacity: 0;
    transition: opacity 0.15s;
  }
  .edit-overlay:hover .resize,
  .edit-overlay.active .resize {
    opacity: 1;
  }
  .resize:hover {
    border-color: var(--accent);
  }
</style>
