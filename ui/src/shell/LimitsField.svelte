<script>
  // Inspector editor for a chart's limit lines (#449): value, label and colour of each one.
  import Icon from '../lib/Icon.svelte';
  import ListEditor from './ListEditor.svelte';
  import { patched } from './list-edit.js';
  import { t } from '../lib/i18n.js';

  /**
   * value:  limit list ({ value, label, color, axis? }), or null when the selection differs
   * sides:  the chart has a right axis: each limit says which one it is on
   * onedit: live change while typing; onstep: discrete change (own undo step)
   */
  let { value, colors, sides, onedit, onstep, onfocus, onblur } = $props();
  const list = $derived(Array.isArray(value) ? value : []);
  const patch = (i, change) => patched(list, i, change);
  let rows = $state();

  async function add() {
    const n = list.length;
    onstep([...list, { value: '', label: '', color: 'warning' }]);
    await Promise.resolve();
    rows?.querySelectorAll('input.val-in')[n]?.focus();
  }
</script>

<ListEditor
  bind:el={rows}
  {value}
  mixed={t('The selected charts have different limits. Editing here replaces them all.')}
  heads={[t('Value'), t('Label'), t('Color')]}
  select={84}
  remove={t('Remove limit')}
  {onstep}
  details={sides ? side : undefined}
>
  {#snippet row(l, i)}
    <input
      class="val-in"
      type="number"
      step="any"
      value={l.value}
      aria-label={t('Limit value')}
      {onfocus}
      {onblur}
      oninput={(e) => onedit(patch(i, { value: e.currentTarget.value === '' ? '' : Number(e.currentTarget.value) }))}
    />
    <input
      type="text"
      value={l.label ?? ''}
      placeholder={t('label')}
      aria-label={t('Limit label')}
      {onfocus}
      {onblur}
      oninput={(e) => onedit(patch(i, { label: e.currentTarget.value }))}
    />
    <select
      value={l.color ?? 'warning'}
      aria-label={t('Limit color')}
      onchange={(e) => onstep(patch(i, { color: e.currentTarget.value }))}
    >
      {#each colors as c (c)}<option value={c}>{t(c)}</option>{/each}
    </select>
  {/snippet}
</ListEditor>
{#snippet side(l, i)}
  <select
    style:flex="1 1 140px"
    value={l.axis ?? 'left'}
    aria-label={t('Limit axis')}
    onchange={(e) => onstep(patch(i, { axis: e.currentTarget.value === 'right' ? 'right' : undefined }))}
  >
    <option value="left">{t('Left axis')}</option>
    <option value="right">{t('Right axis')}</option>
  </select>
{/snippet}
<button class="add" onclick={add}><Icon name="plus" size={14} /> {t('Add limit')}</button>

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
</style>
