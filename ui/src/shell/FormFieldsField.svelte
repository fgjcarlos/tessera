<script>
  // Inspector editor for a Form's fields: key, label and type on one row, the
  // type's details (required, options, range, default) on a second; reorder
  // and remove.
  import Icon from '../lib/Icon.svelte';
  import ListEditor from './ListEditor.svelte';
  import { patched } from './list-edit.js';
  import { FIELD_TYPES } from '../lib/form.js';
  import { t } from '../lib/i18n.js';

  let { value, onedit, onstep, onfocus, onblur } = $props();
  const list = $derived(Array.isArray(value) ? value : []);
  const patch = (i, change) => patched(list, i, change);
  const typeOf = (f) => (FIELD_TYPES.includes(f.type) ? f.type : 'text');
  const shown = (v) => (v === null || v === undefined ? '' : String(v));
  // Select options: strings or { label, value } → "R1, R2" (edited back as strings).
  const optionsText = (o) =>
    typeof o === 'string'
      ? o
      : Array.isArray(o)
        ? o.map((x) => (x && typeof x === 'object' ? x.value : x)).join(', ')
        : '';
  const splitOptions = (s) =>
    s
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);

  function add() {
    let n = list.length + 1;
    while (list.some((f) => f.key === `field${n}`)) n++;
    onstep([...list, { key: `field${n}`, label: t('Field {n}', { n }), type: 'text' }]);
  }
</script>

<ListEditor
  {value}
  mixed={t('The selected forms have different fields. Editing here replaces them all.')}
  heads={[t('Key'), t('Label'), t('Type')]}
  select={78}
  remove={t('Remove field')}
  {onstep}
>
  {#snippet row(f, i)}
    <input
      class="mono"
      type="text"
      value={f.key ?? ''}
      placeholder={t('key')}
      aria-label={t('Field key (property in msg.payload)')}
      {onfocus}
      {onblur}
      oninput={(e) => onedit(patch(i, { key: e.currentTarget.value }))}
    />
    <input
      type="text"
      value={f.label ?? ''}
      placeholder={t('label')}
      aria-label={t('Field label')}
      {onfocus}
      {onblur}
      oninput={(e) => onedit(patch(i, { label: e.currentTarget.value }))}
    />
    <select
      value={typeOf(f)}
      aria-label={t('Field type')}
      onchange={(e) =>
        onstep(patch(i, { type: e.currentTarget.value, value: undefined, multiple: undefined, rows: undefined }))}
    >
      {#each FIELD_TYPES as type (type)}<option value={type}>{t(type)}</option>{/each}
    </select>
  {/snippet}
  {#snippet details(f, i)}
    {@const type = typeOf(f)}
    {#if type === 'toggle'}
      <label class="check">
        <input
          type="checkbox"
          checked={f.value === true || f.value === 'true'}
          onchange={(e) => onstep(patch(i, { value: e.currentTarget.checked }))}
        />
        {t('on by default')}
      </label>
    {:else}
      <label class="check">
        <input
          type="checkbox"
          checked={f.required === true || f.required === 'true'}
          onchange={(e) => onstep(patch(i, { required: e.currentTarget.checked }))}
        />
        {t('required')}
      </label>
      {#if type === 'select'}
        <label class="check">
          <input
            type="checkbox"
            checked={f.multiple === true || f.multiple === 'true'}
            onchange={(e) => onstep(patch(i, { multiple: e.currentTarget.checked }))}
          />
          {t('several')}
        </label>
        <input
          type="text"
          value={optionsText(f.options)}
          placeholder={t('options: R1, R2, R3')}
          aria-label={t('Options, separated by commas')}
          {onfocus}
          {onblur}
          oninput={(e) => onedit(patch(i, { options: splitOptions(e.currentTarget.value) }))}
        />
      {:else if type === 'multiline'}
        <label class="mini">
          <span>{t('lines')}</span>
          <input
            type="text"
            inputmode="numeric"
            value={shown(f.rows)}
            placeholder="3"
            aria-label={t('Lines shown')}
            {onfocus}
            {onblur}
            oninput={(e) => onedit(patch(i, { rows: e.currentTarget.value }))}
          />
        </label>
      {:else if type === 'number'}
        <label class="mini">
          <span>{t('min')}</span>
          <input
            type="text"
            inputmode="decimal"
            value={shown(f.min)}
            aria-label={t('Minimum')}
            {onfocus}
            {onblur}
            oninput={(e) => onedit(patch(i, { min: e.currentTarget.value }))}
          />
        </label>
        <label class="mini">
          <span>{t('max')}</span>
          <input
            type="text"
            inputmode="decimal"
            value={shown(f.max)}
            aria-label={t('Maximum')}
            {onfocus}
            {onblur}
            oninput={(e) => onedit(patch(i, { max: e.currentTarget.value }))}
          />
        </label>
      {/if}
      {#if type !== 'select' && type !== 'password'}
        <label class="mini">
          <span>{t('default')}</span>
          <input
            type={type === 'date' ? 'date' : 'text'}
            value={shown(f.value)}
            aria-label={t('Default value')}
            {onfocus}
            {onblur}
            oninput={(e) => onedit(patch(i, { value: e.currentTarget.value }))}
          />
        </label>
      {/if}
    {/if}
  {/snippet}
</ListEditor>
<button class="chip" onclick={add}><Icon name="plus" size={12} />{t('field')}</button>

<style>
  .mini {
    display: flex;
    flex: 1 1 64px;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }
  .mini span {
    flex-shrink: 0;
    font-size: 10.5px;
    letter-spacing: 0.03em;
    text-transform: uppercase;
    color: var(--faint);
  }
  input[type='date'] {
    color-scheme: inherit;
  }
  .check {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 4px;
    font-size: 11.5px;
    color: var(--muted);
    white-space: nowrap;
  }
  .check input {
    accent-color: var(--accent);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    height: 26px;
    margin-top: 8px;
    padding: 0 8px;
    border-radius: 999px;
    border: 1px dashed var(--line-strong);
    color: var(--muted);
    font-size: 12px;
  }
  .chip:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
</style>
