<script>
  // Builder only: the move/resize layer over a widget in edit mode.
  import {
    layout,
    discardCreated,
    requestDelete,
    startInline,
    isLocked,
    frozen,
    ownLocked,
    isEditorHidden,
  } from '../lib/layout.svelte.js';
  import Icon from '../lib/Icon.svelte';
  import InlineEditor from './InlineEditor.svelte';
  import { shown } from './preview.svelte.js';
  import { t } from '../lib/i18n.js';

  // stack: laid out as one column (a stack region, or the process screen); fills: the widget that fills a process
  // screen, whose size is the screen (no grid width or height to resize)
  let { w, g, ed, stack, fills = false, region } = $props();
  // Lock (#107): the badge is part of the edit canvas only (this overlay never renders on the live dashboard)
  const locked = $derived(isLocked(w.id));
  const fixed = $derived(frozen(w.id)); // locked, or a section that holds a locked widget
  // Device previews (#105): a widget hidden on the device being previewed stays as a ghost; on the
  // phone its size is its phone rows, and the tablet preview has no resize.
  const ghost = $derived(shown() !== 'desktop' && g.hideOn.includes(shown()) ? shown() : null);
  const size = $derived(
    shown() === 'phone'
      ? w.type === 'section'
        ? t('header')
        : fills
          ? t('full width')
          : `↕${g.phoneHeight ?? g.height}`
      : fills
        ? t('fills the screen')
        : stack
          ? `↕${g.height}`
          : `${g.width}×${g.height}`,
  );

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
  class:ghost
  class:frame={w.type === 'section'}
  class:locked={fixed}
  class:editor-hidden={isEditorHidden(w.id)}
  data-ghost={ghost ?? undefined}
  onpointerdown={(e) => ed.startMove(e, w)}
  ondblclick={edit}
  role="button"
  tabindex="-1"
  aria-label={t(locked ? 'Move {name} (locked)' : 'Move {name}', { name: ed.label(w) })}
>
  <span class="chip" class:show={w.pending}>
    {#if w.pending}<span class="badge">{w.applied ? t('not deployed') : t('new')}</span>{/if}
    <span class="chip-type">{w.type}</span>
    <span class="chip-name">{ed.label(w)}</span>
    <span class="chip-size">{size}</span>
  </span>
  {#if ghost}<span class="ghost-tag">{t(ghost === 'phone' ? 'hidden on phone' : 'hidden on tablet')}</span>{/if}
  {#if locked}
    <span class="lock" role="img" aria-label={ownLocked(w.id) ? t('Locked') : t('Locked by its section')}>
      <Icon name="lock" size={12} />
    </span>
  {/if}
  {#if w.pending && !w.applied && !locked}
    <button
      class="discard"
      onpointerdown={(e) => e.stopPropagation()}
      onclick={() => (w.type === 'section' ? requestDelete([w.id], [ed.label(w)]) : discardCreated(w.id))}
      title={t('Discard this new widget')}
      aria-label={t('Discard {name}', { name: ed.label(w) })}
    >
      ×
    </button>
  {/if}
  <!-- a section's size is its frame: only on the desktop (on phones and in a tablet flow it is a header) -->
  {#if !fixed && !fills && (w.type === 'section' ? shown() === 'desktop' : shown() !== 'tablet')}
    <span
      class="resize"
      onpointerdown={(e) => ed.startResize(e, w, region)}
      role="button"
      tabindex="-1"
      aria-label={t('Resize {name}', { name: ed.label(w) })}
    ></span>
  {/if}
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
  /* hidden on the previewed device: faded and hatched, with a label (tokens only, both themes) */
  .edit-overlay.ghost::before {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    pointer-events: none;
    background:
      repeating-linear-gradient(135deg, transparent 0 7px, color-mix(in srgb, var(--muted) 35%, transparent) 7px 8px),
      color-mix(in srgb, var(--bg) 62%, transparent);
  }
  .ghost-tag {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    padding: 3px 10px;
    border-radius: 999px;
    border: 1px dashed var(--line-strong);
    background: var(--surface-3);
    color: var(--muted);
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    pointer-events: none;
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
  .edit-overlay.locked {
    cursor: default;
  }
  /* hidden in the layers panel (#107): the tile keeps its cell (nothing reflows) but is neither drawn nor hit-testable,
     so what is underneath can be reached. Edit canvas only: this overlay never renders on the live dashboard. */
  :global(.cell:has(> .edit-overlay.editor-hidden)) {
    visibility: hidden;
  }
  .lock {
    position: absolute;
    top: 6px;
    right: 6px;
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    background: var(--surface-3);
    color: var(--muted);
    pointer-events: none;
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
  /* a section's corner is mostly under its members: its handle sits half outside the frame, where they are not */
  .frame .resize {
    right: -6px;
    bottom: -6px;
  }
  .resize:hover {
    border-color: var(--accent);
  }
</style>
