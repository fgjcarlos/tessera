<script>
  // Inspector editor for a Table's columns: key, title, format; reorder and
  // remove. Empty list = automatic columns from the rows.
  import Icon from '../lib/Icon.svelte';
  import ListEditor from './ListEditor.svelte';
  import { patched } from './list-edit.js';
  import { t } from '../lib/i18n.js';

  let { value, rows = [], onedit, onstep, onfocus, onblur } = $props();
  const list = $derived(Array.isArray(value) ? value : []);
  const FORMATS = ['text', 'number', 'date', 'badge'];
  const patch = (i, change) => patched(list, i, change);

  // Suggest the keys of the current rows that aren't columns yet.
  const keys = $derived.by(() => {
    const ks = [];
    for (const r of rows.slice(0, 50)) for (const k of Object.keys(r ?? {})) if (!ks.includes(k)) ks.push(k);
    return ks.filter((k) => !k.startsWith('_') && !list.some((c) => c.key === k));
  });

  function add(key = '') {
    const sample = rows.find((r) => r?.[key] != null)?.[key];
    const format = typeof sample === 'number' ? 'number' : 'text';
    onstep([...list, { key, title: '', format, align: format === 'number' ? 'right' : 'left' }]);
  }
</script>

{#if !list.length}
  <p class="hint">{t('Automatic: one column per row property. Add columns to choose, rename and format them.')}</p>
{/if}
<ListEditor
  {value}
  mixed={t('The selected tables have different columns. Editing here replaces them all.')}
  heads={[t('Key'), t('Title'), t('Format')]}
  select={64}
  remove={t('Remove column')}
  move={[t('Move left'), t('Move right')]}
  {onstep}
>
  {#snippet row(c, i)}
    <input
      class="mono"
      type="text"
      value={c.key}
      placeholder={t('key')}
      aria-label={t('Column key')}
      {onfocus}
      {onblur}
      oninput={(e) => onedit(patch(i, { key: e.currentTarget.value }))}
    />
    <input
      type="text"
      value={c.title ?? ''}
      placeholder={t('title')}
      aria-label={t('Column title')}
      {onfocus}
      {onblur}
      oninput={(e) => onedit(patch(i, { title: e.currentTarget.value }))}
    />
    <select
      value={c.format ?? 'text'}
      aria-label={t('Column format')}
      onchange={(e) => {
        const format = e.currentTarget.value;
        onstep(patch(i, { format, align: format === 'number' ? 'right' : (c.align ?? 'left') }));
      }}
    >
      {#each FORMATS as f (f)}<option value={f}>{t(f)}</option>{/each}
    </select>
  {/snippet}
</ListEditor>
<div class="adds">
  {#each keys.slice(0, 8) as k (k)}
    <button class="chip" onclick={() => add(k)} title={t('Add a column for {name}', { name: k })}>
      <Icon name="plus" size={12} />{k}
    </button>
  {/each}
  <button class="chip ghost" onclick={() => add()}><Icon name="plus" size={12} />{t('column')}</button>
</div>

<style>
  .hint {
    margin: 0 0 6px;
    font-size: 11.5px;
    line-height: 1.45;
    color: var(--faint);
  }
  .adds {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-top: 8px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    height: 26px;
    padding: 0 8px;
    border-radius: 999px;
    border: 1px solid var(--line-strong);
    background: var(--surface-2);
    color: var(--muted);
    font-size: 12px;
  }
  .chip:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .chip.ghost {
    border-style: dashed;
    background: transparent;
  }
</style>
