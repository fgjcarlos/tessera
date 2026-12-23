<script>
  // The rows of a list in the inspector (columns, options, form fields): headings, order, remove, and the look of the
  // inputs. What a row holds is the caller's `row(entry, i)`; `details(entry, i)` is an optional second line.
  import Icon from '../lib/Icon.svelte';
  import { moved, without } from './list-edit.js';
  import { t } from '../lib/i18n.js';

  /**
   * `value`: the list, or null when the selected widgets differ (`mixed` says so); `onstep`: a change with its own undo step.
   * `heads`: the headings, the last one over the select, `select` px wide. `el`: the element of the rows.
   */
  let {
    value,
    mixed,
    heads,
    select,
    remove,
    move = [t('Move up'), t('Move down')],
    onstep,
    row,
    details,
    el = $bindable(),
  } = $props();
  const list = $derived(Array.isArray(value) ? value : []);

  function shift(i, d) {
    const next = moved(list, i, d);
    if (next) onstep(next);
  }
</script>

{#if value === null}
  <p class="mixed">{mixed}</p>
{/if}

{#if list.length}
  <div class="heads" style:--sel="{select}px" aria-hidden="true">
    {#each heads as h (h)}<span>{h}</span>{/each}
  </div>
{/if}
<div class="list" class:two={details} style:--sel="{select}px" bind:this={el}>
  {#each list as entry, i (i)}
    <div class="entry">
      <div class="line">
        <div class="order">
          <button onclick={() => shift(i, -1)} disabled={i === 0} aria-label={move[0]}>
            <Icon name="chevron-up" size={11} />
          </button>
          <button onclick={() => shift(i, 1)} disabled={i === list.length - 1} aria-label={move[1]}>
            <Icon name="chevron-down" size={11} />
          </button>
        </div>
        {@render row(entry, i)}
        <button class="rm" onclick={() => onstep(without(list, i))} aria-label={remove}>
          <Icon name="x" size={14} />
        </button>
      </div>
      {#if details}
        <div class="line details">{@render details(entry, i)}</div>
      {/if}
    </div>
  {/each}
</div>

<style>
  .mixed {
    margin: 0 0 6px;
    font-size: 11.5px;
    color: var(--warn);
  }
  .heads {
    display: flex;
    gap: 4px;
    padding: 0 28px 2px 22px;
    font-size: 10.5px;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .heads span {
    flex: 1;
  }
  .heads span:last-child {
    flex: 0 0 var(--sel);
  }
  .list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
  .list.two {
    gap: 6px;
  }
  .two .entry {
    display: grid;
    gap: 4px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--line);
  }
  .line {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .details {
    flex-wrap: wrap;
    padding-left: 22px;
  }
  .order {
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    width: 24px;
  }
  .order button {
    display: grid;
    place-items: center;
    height: 24px;
    border-radius: 4px;
    color: var(--faint);
  }
  .order button:hover:not(:disabled) {
    background: var(--surface-3);
    color: var(--fg);
  }
  .order button:disabled {
    opacity: 0.3;
  }
  .list :global(:is(input:not([type='checkbox']), select)) {
    flex: 1;
    width: 0;
    min-width: 0;
    height: 30px;
    padding: 0 7px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--fg);
    font: inherit;
    font-size: 12.5px;
  }
  .list .details > :global(input:not([type='checkbox'])) {
    flex: 1 1 140px;
  }
  .list :global(input.mono:not([type='checkbox'])) {
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 12px;
  }
  .list .line > :global(select:not([type='checkbox'])) {
    flex: 0 0 var(--sel);
    padding: 0 4px;
    font-size: 11.5px;
  }
  .list :global(:is(input:not([type='checkbox']), select):focus) {
    outline: none;
    border-color: var(--accent);
  }
  .list :global(input::placeholder) {
    color: var(--faint);
  }
  .rm {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 24px;
    height: 30px;
    border-radius: 6px;
    color: var(--muted);
  }
  .rm:hover {
    color: var(--alarm);
  }
</style>
