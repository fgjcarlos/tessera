<script>
  // A row of the settings dialog: the name of the setting, the dot when it changed (#166) and its control.
  import ChangedDot from '../builder/ChangedDot.svelte';

  /** `wrap`: the row is a <label> of its one control; `group`: the controls are a group with this name (`describedby`). */
  let { label, field, changed, wrap = false, group = '', describedby, children } = $props();
</script>

{#snippet body()}
  <span class="lab">{label}<ChangedDot on={changed?.has(field)} {field} /></span>
  <div class="ctl">{@render children()}</div>
{/snippet}

{#if wrap}
  <label class="row">{@render body()}</label>
{:else}
  <div class="row" role={group ? 'group' : undefined} aria-label={group || undefined} aria-describedby={describedby}>
    {@render body()}
  </div>
{/if}

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    padding: 2px 4px;
    font-size: 12.5px;
    color: var(--muted);
  }
  .lab {
    flex: 0 0 116px;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .ctl {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
</style>
