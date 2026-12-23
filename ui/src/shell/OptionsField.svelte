<script>
  // Inspector editor for a Dropdown's options: one row per option
  // (label, value, value type), reorder and remove.
  import Icon from '../lib/Icon.svelte';
  import ListEditor from './ListEditor.svelte';
  import { patched } from './list-edit.js';
  import { t } from '../lib/i18n.js';
  import Rich from './Rich.svelte';

  /**
   * value:  option list ({ label, value, type }), or null when the selection differs
   * onedit: live change while typing; onstep: discrete change (own undo step)
   */
  let { value, onedit, onstep, onfocus, onblur } = $props();
  const list = $derived(Array.isArray(value) ? value : []);
  const TYPES = [
    { value: 'str', label: 'abc' },
    { value: 'num', label: '123' },
    { value: 'bool', label: 'bool' },
  ];
  const typeOf = (o) => o.type ?? (typeof o.value === 'number' ? 'num' : typeof o.value === 'boolean' ? 'bool' : 'str');
  const patch = (i, change) => patched(list, i, { type: typeOf(list[i]), ...change });
  let rows = $state();

  async function add() {
    const n = list.length;
    onstep([...list, { label: '', value: `option${n + 1}`, type: 'str' }]);
    await Promise.resolve();
    rows?.querySelectorAll('input.lbl-in')[n]?.focus();
  }
</script>

<ListEditor
  bind:el={rows}
  {value}
  mixed={t('The selected widgets have different options. Editing here replaces them all.')}
  heads={[t('Label'), t('Value'), '']}
  select={54}
  remove={t('Remove option')}
  {onstep}
>
  {#snippet row(o, i)}
    <input
      class="lbl-in"
      type="text"
      value={o.label}
      placeholder={String(o.value ?? '')}
      aria-label={t('Option label')}
      {onfocus}
      {onblur}
      oninput={(e) => onedit(patch(i, { label: e.currentTarget.value }))}
    />
    <input
      class="mono"
      type="text"
      value={String(o.value ?? '')}
      aria-label={t('Option value')}
      {onfocus}
      {onblur}
      oninput={(e) => onedit(patch(i, { value: e.currentTarget.value }))}
    />
    <select
      value={typeOf(o)}
      aria-label={t('Value type')}
      title={t('Type of the value sent as msg.payload')}
      onchange={(e) => onstep(patch(i, { type: e.currentTarget.value }))}
    >
      {#each TYPES as o (o.value)}<option value={o.value}>{t(o.label)}</option>{/each}
    </select>
  {/snippet}
</ListEditor>
<button class="add" onclick={add}><Icon name="plus" size={14} /> {t('Add option')}</button>
<p class="hint"><Rich text={t('Or send <code>msg.options</code> at runtime.')} /></p>

<style>
  .add {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 30px;
    margin-top: 6px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px dashed var(--line-strong);
    color: var(--muted);
    font-size: 12.5px;
  }
  .add:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .hint {
    margin: 6px 0 0;
    font-size: 11.5px;
    color: var(--faint);
  }
  .hint :global(code) {
    font-size: 11px;
  }
</style>
