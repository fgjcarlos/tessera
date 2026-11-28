<script>
  import Icon from '../lib/Icon.svelte';
  import { layout, changes, undo, revert, apply } from '../lib/layout.svelte.js';

  let { page } = $props();
  const count = $derived(Object.keys(changes()).length);
</script>

<div class="toolbar-wrap" role="toolbar" aria-label="Layout editor">
  {#if layout.notice}
    <div class="notice"><Icon name="check" size={15} /> {layout.notice}</div>
  {:else if !layout.linked}
    <div class="notice warn">
      <Icon name="unlink" size={15} /> Preview only. Open it from the <b>Tessera</b> tab in the Node-RED editor to save changes.
    </div>
  {/if}

  <div class="toolbar">
    <span class="title">
      <span class="dot"></span>
      <span class="hidden sm:inline">Layout</span>
      <span class="page">{page?.title ?? ''}</span>
    </span>

    <span class="sep"></span>

    <button class="tb" onclick={undo} disabled={!layout.history.length} title="Undo (Ctrl+Z)">
      <Icon name="undo-2" size={16} />
    </button>
    <button class="tb" onclick={revert} disabled={!count} title="Revert unapplied changes">
      <Icon name="rotate-ccw" size={16} />
    </button>

    <span class="count" class:has={count}>
      {count ? `${count} widget${count > 1 ? 's' : ''} changed` : 'No changes'}
    </span>

    <button class="tb text" onclick={() => apply(false)} disabled={!count || !layout.linked}>Apply</button>
    <button class="tb text primary" onclick={() => apply(true)} disabled={!count || !layout.linked}>
      <Icon name="rocket" size={15} /> Apply & deploy
    </button>
  </div>
</div>

<style>
  .toolbar-wrap {
    position: fixed;
    left: 50%;
    bottom: 20px;
    z-index: 40;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    width: max-content;
    max-width: calc(100vw - 24px);
  }
  .toolbar {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 6px;
    border-radius: 14px;
    background: color-mix(in srgb, var(--surface) 88%, transparent);
    border: 1px solid var(--line-strong);
    box-shadow:
      0 20px 50px -12px rgb(0 0 0 / 0.5),
      0 0 0 1px rgb(0 0 0 / 0.05);
    backdrop-filter: blur(16px);
  }
  .title {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 8px 0 6px;
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .page {
    max-width: 160px;
    overflow: hidden;
    text-overflow: ellipsis;
    font-weight: 500;
    color: var(--muted);
  }
  .sep {
    width: 1px;
    height: 20px;
    margin: 0 4px;
    background: var(--line-strong);
  }
  .tb {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 34px;
    min-width: 34px;
    padding: 0 8px;
    border-radius: 9px;
    font-size: 13px;
    font-weight: 550;
    color: var(--muted);
    transition:
      background-color 0.15s,
      color 0.15s;
  }
  .tb:hover:not(:disabled) {
    background: var(--surface-3);
    color: var(--fg);
  }
  .tb:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .tb.text {
    padding: 0 12px;
    color: var(--fg);
  }
  .tb.primary {
    background: var(--accent);
    color: var(--accent-fg);
  }
  .tb.primary:hover:not(:disabled) {
    background: var(--accent);
    color: var(--accent-fg);
    filter: brightness(1.08);
  }
  .count {
    padding: 0 10px;
    font-size: 12px;
    color: var(--faint);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .count.has {
    color: var(--accent);
    font-weight: 600;
  }
  .notice {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 12px;
    border-radius: 10px;
    background: var(--surface-2);
    border: 1px solid var(--line-strong);
    font-size: 12.5px;
    color: var(--fg);
    box-shadow: 0 10px 30px -10px rgb(0 0 0 / 0.4);
  }
  .notice.warn {
    color: var(--muted);
  }
  @media (max-width: 640px) {
    .count {
      display: none;
    }
  }
</style>
