<script>
  // The dot beside a setting that differs from the last Apply (#166). Not colour alone: the title says it, and the
  // tab's own count is text.
  let { on, field } = $props();
</script>

{#if on}<i class="chg" data-changed={field} title="Changed since the last Apply" aria-hidden="true"></i>{/if}

<style>
  .chg {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 0 2px var(--accent-soft);
  }
</style>
