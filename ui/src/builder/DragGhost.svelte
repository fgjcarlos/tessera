<script>
  // Builder only: the floating label that follows a dragged widget.
  let { ed } = $props();
</script>

{#if ed.s.ghost}
  <div class="ghost" style:left="{ed.s.ghost.x + 14}px" style:top="{ed.s.ghost.y + 14}px">{ed.s.ghost.text}</div>
{/if}

<style>
  .ghost {
    position: fixed;
    z-index: 50;
    pointer-events: none;
    padding: 4px 10px;
    border-radius: 8px;
    background: var(--accent);
    color: var(--accent-fg);
    font-size: 12px;
    font-weight: 600;
    box-shadow: 0 8px 24px -6px rgb(0 0 0 / 0.4);
  }
</style>
