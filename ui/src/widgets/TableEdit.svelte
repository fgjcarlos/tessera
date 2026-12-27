<script>
  // The inline cell editor of the table (#289), a lazy chunk loaded on the first edit so it is not part of the table's
  // size budget: an input or a select for the cell being edited. `ed` is the parent's edit ({ id, column, text, error });
  // the parent checks and sends the value (`commit`) and handles Enter, Tab and Escape (`editKey`).
  let { c, ed = $bindable(), commit, editKey } = $props();
</script>

{#if c.editType === 'select'}
  <!-- svelte-ignore a11y_autofocus -->
  <select
    class="edit-in"
    data-unsent
    aria-label={c.title}
    aria-invalid={ed.error ? 'true' : undefined}
    autofocus
    bind:value={ed.text}
    onchange={() => commit()}
    onkeydown={(e) => (e.stopPropagation(), editKey(e))}
    onclick={(e) => e.stopPropagation()}
  >
    <option value="">—</option>
    {#each c.options ?? [] as o (o.value)}
      <option value={String(o.value)}>{o.label}</option>
    {/each}
  </select>
{:else}
  <!-- svelte-ignore a11y_autofocus -->
  <input
    class="edit-in"
    data-unsent
    type={c.editType === 'number' ? 'number' : c.editType === 'date' ? 'date' : 'text'}
    step={c.editType === 'number' ? 'any' : undefined}
    min={c.editType === 'number' ? c.min : undefined}
    max={c.editType === 'number' ? c.max : undefined}
    aria-label={c.title}
    aria-invalid={ed.error ? 'true' : undefined}
    autofocus
    bind:value={ed.text}
    onkeydown={(e) => (e.stopPropagation(), editKey(e))}
    onclick={(e) => e.stopPropagation()}
    onblur={() => commit(true)}
  />
{/if}

<style>
  .edit-in {
    width: 100%;
    min-width: 0;
    height: 28px;
    padding: 0 6px;
    border: 1px solid var(--accent);
    border-radius: var(--r-5);
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
  }
  .edit-in[aria-invalid='true'] {
    border-color: var(--alarm);
  }
  .edit-in:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
</style>
