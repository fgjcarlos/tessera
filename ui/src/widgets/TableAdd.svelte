<script>
  // The "add row" form of the table (#291), a lazy chunk: a blank row at the foot of the grid with the editable columns'
  // editors (same kinds as the cell editor of Table.svelte) and the #289 cell rules (checkCell; the server checks again).
  // Enter saves, Esc cancels. A blank column is null; a row with no value at all is not sent. Nothing is stored here: the
  // flow answers by sending rows. #340: `kept` (the parent's) holds the values sent and the rows shown then; a refusal
  // (`kept.bad`, set by the parent) reopens the form with them until the rows refresh, its column marked and focused and
  // the reason under the column's title, like the browser's own check. A form opened by hand starts blank.
  import { onMount, untrack } from 'svelte';
  import { checkCell } from '../lib/table-edit.js';
  import Icon from '../lib/Icon.svelte';
  import { t } from '../lib/i18n.js';
  import { msg } from '../lib/i18n-msg.js';

  let { cols, rows, template, kept, onsave, oncancel, onnote } = $props();
  const [start, col] = untrack(() => {
    const r = kept.bad;
    kept.bad = null;
    if (!r || kept.rows !== rows) return [{}];
    const c = cols.find((c) => c.key === r.column);
    if (c) onnote(`${c.title}: ${msg(r.reason)}`);
    return [kept.values, c];
  });
  let values = $state(start);
  let bad = $state(col ? { [col.key]: true } : {});
  let root = $state();
  onMount(() => (root?.querySelector('[aria-invalid]') ?? root?.querySelector('input,select'))?.focus());

  function save() {
    const out = {};
    const errors = {};
    let said = '';
    for (const c of cols) {
      if (!c.editable) continue;
      const raw = values[c.key] ?? '';
      if (String(raw).trim() === '') {
        out[c.key] = null;
        continue;
      }
      const r = checkCell(c, raw);
      if (r.ok) out[c.key] = r.value;
      else ((errors[c.key] = true), (said ||= `${c.title}: ${msg(r.error)}`));
    }
    bad = errors;
    if (!said && Object.values(out).every((v) => v === null)) said = 'Nothing to add';
    if (said) return onnote(said);
    Object.assign(kept, { values: { ...values }, rows });
    onsave(out);
  }
  const onkey = (e) => {
    e.stopPropagation(); // not the page's shortcuts
    if (e.key === 'Escape') (e.preventDefault(), oncancel());
    else if (e.key === 'Enter' && e.target.matches('input,select')) (e.preventDefault(), save());
  };
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_interactive_supports_focus -->
<div
  class="row add"
  data-unsent
  role="row"
  aria-label={t('New row')}
  style:grid-template-columns={template}
  bind:this={root}
  onkeydown={onkey}
>
  {#each cols as c (c.key)}
    <div role="cell" class="td">
      {#if c.editType === 'select' && c.editable}
        <select
          class="edit-in"
          aria-label={c.title}
          aria-invalid={bad[c.key] ? 'true' : undefined}
          bind:value={values[c.key]}
        >
          <option value="">—</option>
          {#each c.options ?? [] as o (o.value)}
            <option value={String(o.value)}>{o.label}</option>
          {/each}
        </select>
      {:else if c.editable}
        <input
          class="edit-in"
          type={c.editType === 'number' ? 'number' : c.editType === 'date' ? 'date' : 'text'}
          step={c.editType === 'number' ? 'any' : undefined}
          min={c.editType === 'number' ? c.min : undefined}
          max={c.editType === 'number' ? c.max : undefined}
          aria-label={c.title}
          aria-invalid={bad[c.key] ? 'true' : undefined}
          bind:value={values[c.key]}
        />
      {/if}
    </div>
  {/each}
  <div role="cell" class="td btns">
    <button type="button" class="ok" aria-label={t('Save')} title={t('Save')} onclick={save}>
      <Icon name="check" size={15} />
    </button>
    <button type="button" aria-label={t('Cancel')} title={t('Cancel')} onclick={oncancel}>
      <Icon name="x" size={15} />
    </button>
  </div>
</div>

<style>
  .row {
    display: grid;
    align-items: center;
    height: 44px;
    padding: 0 8px;
    border-top: 1px solid var(--line-strong);
    background: var(--accent-soft);
  }
  .td {
    display: flex;
    min-width: 0;
    padding: 0 8px;
  }
  .btns {
    gap: 4px;
    padding: 0;
  }
  .btns button {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-8);
    color: var(--muted);
  }
  .btns .ok {
    border-color: var(--accent);
    color: var(--accent);
  }
  .btns button:hover {
    background: var(--surface-3);
  }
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
  .edit-in:focus-visible,
  .btns button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
</style>
