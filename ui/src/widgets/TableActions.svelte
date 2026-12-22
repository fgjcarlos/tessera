<script>
  // The action buttons of one table row (#290), a lazy chunk: only a table with actions downloads it. Which buttons a
  // row shows comes from its `_actions` (actionState, the same function the server refuses with). A confirmation is
  // inline in the row: the button turns into "<text> Yes No" over the end of the row. Focus lands on No (the safe
  // answer); Esc, No or leaving the group cancel it.
  import { tick, onDestroy } from 'svelte';
  import { actionState } from '../lib/table-actions.js';
  import Icon from '../lib/Icon.svelte';
  import { t } from '../lib/i18n.js';

  let { actions, del = false, row, id, onrun } = $props();

  // the colors are tokens: the config only picks a name from this set (cleanActions)
  const COLOR = {
    accent: 'var(--accent)',
    neutral: 'var(--fg)',
    success: 'var(--ok)',
    warning: 'var(--warn)',
    danger: 'var(--alarm)',
  };
  // #291: the delete button comes last; `_actions.delete` hides or disables it like any action. It replaces a configured
  // action of the same name, and `del` makes the table send a `delete` event, not an `action`.
  const DEL = {
    name: 'delete',
    label: t('Delete'),
    icon: 'trash-2',
    color: 'danger',
    confirm: t('Delete this row?'),
    del: true,
  };
  const list = $derived([
    ...(Array.isArray(actions) ? actions.filter((a) => !del || a.name !== 'delete') : []),
    ...(del ? [DEL] : []),
  ]);
  const shown = $derived(list.map((a) => [a, actionState(row, a.name)]).filter(([, s]) => s !== 'hidden'));

  let asking = $state(null); // the action waiting for its Yes
  let sent = $state(''); // the action just run: a short check mark instead of a double click
  let group = $state();
  let root = $state();
  let timer;
  onDestroy(() => clearTimeout(timer));

  const focusButton = async (name) => {
    await tick();
    for (const b of root?.querySelectorAll('[data-act]') ?? []) if (b.dataset.act === name) b.focus();
  };
  function run(a) {
    asking = null;
    sent = a.name;
    clearTimeout(timer);
    timer = setTimeout(() => (sent = ''), 600);
    onrun(id, a);
  }
  async function click(a, disabled) {
    if (disabled || sent === a.name) return;
    if (!a.confirm) return run(a);
    asking = a;
    await tick();
    group?.querySelector('[data-no]')?.focus();
  }
  function cancel(refocus) {
    const a = asking;
    asking = null;
    if (a && refocus) focusButton(a.name);
  }
  const key = (e) => {
    e.stopPropagation(); // the row's own Enter/Space must not select the row
    if (e.key === 'Escape') (e.preventDefault(), cancel(true));
  };
  const leave = (e) => {
    if (!group?.contains(e.relatedTarget)) cancel(false);
  };
</script>

<span class="act-set" bind:this={root}>
  {#if asking}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="act-ask"
      role="group"
      aria-label={asking.confirm}
      bind:this={group}
      onkeydown={key}
      onclick={(e) => e.stopPropagation()}
      onfocusout={leave}
    >
      <span class="act-text" title={asking.confirm}>{asking.confirm}</span>
      <button type="button" class="act-yes" style:--c={COLOR[asking.color]} onclick={() => run(asking)}>
        {t('Yes')}
      </button>
      <button type="button" class="act-no" data-no onclick={() => cancel(true)}>{t('No')}</button>
    </div>
  {:else}
    {#each shown as [a, st] (a.name)}
      <button
        type="button"
        class="act"
        class:off={st === 'disabled' || sent === a.name}
        style:--c={COLOR[a.color]}
        data-act={a.name}
        aria-label={a.label}
        aria-disabled={st === 'disabled' ? 'true' : undefined}
        title={st === 'disabled' ? `${a.label} (${t('not available')})` : a.label}
        onclick={(e) => (e.stopPropagation(), click(a, st === 'disabled'))}
        onkeydown={(e) => e.stopPropagation()}
      >
        {#if sent === a.name}
          <Icon name="check" size={15} />
        {:else if a.icon}
          <Icon name={a.icon} size={15} />
        {:else}
          <span class="truncate">{a.label}</span>
        {/if}
      </button>
    {/each}
  {/if}
</span>

<style>
  .act-set {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .act {
    display: inline-grid;
    place-items: center;
    min-width: 30px;
    height: 30px;
    padding: 0 8px;
    border: 1px solid color-mix(in srgb, var(--c) 35%, transparent);
    border-radius: var(--r-8);
    color: var(--c);
    font-size: 12.5px;
    font-weight: 600;
  }
  .act:hover {
    background: color-mix(in srgb, var(--c) 13%, transparent);
  }
  .act.off {
    opacity: 0.4;
    border-style: dashed;
    cursor: not-allowed;
  }
  .act.off:hover {
    background: transparent;
  }
  .act:focus-visible,
  .act-ask button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  /* over the end of the row: the row's cells stay readable to its left */
  .act-ask {
    position: absolute;
    inset: 3px 4px 3px auto;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    max-width: calc(100% - 8px);
    padding: 0 6px 0 10px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-8);
    background: var(--surface-3);
    box-shadow: 0 2px 8px color-mix(in srgb, var(--fg) 15%, transparent);
    font-size: 13px;
  }
  .act-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .act-ask button {
    flex-shrink: 0;
    height: 26px;
    padding: 0 10px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-5);
    font-size: 12.5px;
    font-weight: 600;
  }
  .act-yes {
    border-color: var(--c);
    background: color-mix(in srgb, var(--c) 16%, transparent);
    color: var(--c);
  }
</style>
